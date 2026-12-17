/**
 * LinkedIn job color-coding: tints job cards the user has viewed or applied to.
 *
 * A job's state is the strongest (applied > viewed) of:
 *  - LinkedIn's own badge in the card footer ("Viewed" / "Applied"),
 *  - Snapkey's job history, recorded when the user opens a job or LinkedIn reports an application.
 *    It keeps the colors when LinkedIn drops its badge, and covers list items LinkedIn hasn't
 *    rendered yet (only items near the viewport get content; the empty <li> keeps the job id).
 *
 * The page is only touched through one data attribute and one <style>. No nodes are moved, so this
 * coexists with LinkedIn's own scripts and with other job-board extensions that edit the cards.
 *
 * The same scan feeds the job filter (./linkedin/*): parsed cards → rules → dim / hide / badges. The open job's
 * description adds details (years, stack, signals) and, when the user opts in, an LLM score from the background.
 * Jobs LinkedIn itself shows as applied also land in the job tracker, so it agrees with LinkedIn's "Applied" list.
 * Either feature keeps the observer running; each one can be switched off on its own.
 */

import type { ExtensionSettings } from "../utils/settings";
import { DEFAULT_SETTINGS, getSettings, onSettingsChanged } from "../utils/settings";
import type { JobHistory, JobState } from "../utils/jobHistory";
import { SELECTORS as S } from "./linkedin/selectors";
import type { HealthField, JobCard } from "./linkedin/parse";
import {
  cardJobId,
  collectCards,
  degradedFields,
  detectPage,
  findAppliedJobs,
  findCards,
  isAppliedTrackerPage,
  jobIdFromHref,
  readDetail,
  textLines,
  walkAppliedPages,
} from "./linkedin/parse";
import { dedupeKey, evaluate, minYears, stackCoverage } from "./linkedin/rules";
import { extractDetails } from "./linkedin/extract";
import { clearFilter, LF_BADGE_ATTR, renderFilter, renderImport, type CardExtras } from "./linkedin/filterUi";
import { jobData, loadJobData, requestScore, saveDetails, sweepJobData, type JobData } from "../utils/linkedinCache";
import type { FilterStats, LfSettings, Profile, Verdict } from "../utils/linkedinFilter";
import { getLfSettings, getProfile, LF_MESSAGES, onLfSettingsChanged, onProfileChanged, updateLfSettings } from "../utils/linkedinFilter";
import type { Tracker, TrackerStatus } from "../utils/linkedinTracker";
import { getTracker, isAppliedStatus, onTrackerChanged, removeTrackedJob, updateTrackedJob } from "../utils/linkedinTracker";
import { getAppliedIndex, JT_MESSAGES, JT_PULL_MS, matchApplied, onAppliedIndexChanged, type AppliedIndexCache } from "../utils/jobTracker";
import {
  getJobHistory,
  isLinkedInHost,
  isUpgrade,
  onJobHistoryChanged,
  recordJobStates,
  strongestState,
} from "../utils/jobHistory";

export const JOB_STATE_ATTR = "data-snapkey-job";
const STYLE_ID = "snapkey-job-highlight";

/** "Application status" on /jobs/view/ pages, which have hashed class names: "Applied on company site", "Applied 3 days ago". */
const APPLIED_STATUS_TEXT = /^applied\s+(on|via|to|\d|an?\s|yesterday|today|just)/i;
/** Longest status line worth matching; anything longer is a whole card or section. */
const MAX_STATUS_LENGTH = 60;

const jobUrl = (jobId: string) => `https://www.linkedin.com/jobs/view/${jobId}/`;

const SCAN_DEBOUNCE_MS = 200;
const SCAN_THROTTLE_MS = 500;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

let settings: ExtensionSettings | null = null;
let history: JobHistory = {};
let observer: MutationObserver | null = null;
let scanTimer: number | undefined;
let lastScanAt = 0;
/** Parsed cards by job id, kept for the session: LinkedIn recycles card nodes, job ids stay. */
const parsedCards = new Map<string, JobCard>();
const warnedHealth = new Set<string>();
let lf: LfSettings | null = null;
let profile: Profile | null = null;
/** Card hosts and health from the last scan, so a settings change re-runs the rules without touching the DOM. */
let lastCards = new Map<Element, string>();
let lastDegraded: HealthField[] = [];
/** Normalized company + title → first job id seen this session. */
const dedupeFirst = new Map<string, string>();
let tracker: Tracker = {};
/** Job Tracker's applied index, as the background last cached it. */
let jtIndex: AppliedIndexCache | null = null;
let jtPulledAt = 0;
/**
 * Normalized company + title → tracked job id, so a repost of a job saved or applied to in an earlier session counts as a duplicate.
 * shortcut: jobs only viewed in earlier sessions aren't remembered; store (company, title) per job if that's wanted.
 */
let trackedKeys = new Map<string, string>();
/** Latest verdict of every job evaluated this session, for the popup's stats. */
const sessionVerdicts = new Map<string, Verdict>();
/** Description text of jobs opened this session, for LLM scoring on click. Memory only, never stored. */
const descriptions = new Map<string, string>();
/** Why the last LLM score failed (no key, budget, auth…), shown in the filter bar until one succeeds. */
let scoreNotice: string | undefined;

const logError = (what: string) => (error: unknown) => console.error(`Snapkey: failed to ${what}:`, error);

/**
 * LinkedIn's own badge: the classic footer class, or a bare "Viewed" / "Applied" line on new-layout cards.
 * English UI only; other languages rely on Snapkey's history.
 */
function readBadge(card: Element): JobState | null {
  const text = card.matches(S.newLayoutCard)
    ? textLines(card)
        .filter((line) => /^(viewed|applied)$/i.test(line))
        .join(" ")
    : (card.querySelector(S.badge)?.textContent ?? "");
  if (/\bapplied\b/i.test(text)) return "applied";
  if (/\bviewed\b/i.test(text)) return "viewed";
  return null;
}

/** Job id of the card a click landed on, unless it hit a control inside the card (hide, save, dismiss…) or our badge. */
function clickedJobId(target: EventTarget | null): string | null {
  if (!(target instanceof Element) || target.closest(`[${LF_BADGE_ATTR}]`)) return null;
  const card = target.closest(S.card) ?? target.closest(S.newLayoutCard);
  if (!card) return null;
  // New-layout cards are themselves role=button, so they don't count as a control inside the card.
  const control = target.closest("button, [role='button']");
  if (control && control !== card && !control.matches(S.newLayoutCard) && card.contains(control)) return null;
  return cardJobId(card);
}

/**
 * The status line can be split across elements ("<span>Applied</span> <span>on company site</span>"),
 * so each "Applied…" text node is checked together with its parent and grandparent while they stay short.
 */
function hasAppliedStatusText(scope: Node): boolean {
  const walker = (scope.ownerDocument ?? document).createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!/^\s*applied\b/i.test(node.textContent ?? "")) continue;
    let el = node.parentElement;
    for (let depth = 0; el && depth < 2; depth++, el = el.parentElement) {
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text.length > MAX_STATUS_LENGTH) break;
      if (APPLIED_STATUS_TEXT.test(text)) return true;
    }
  }
  return false;
}

/** The open job, if LinkedIn shows it as applied: the /jobs/view/<id> page, or the detail pane of search results. */
function detectAppliedJob(root: ParentNode, url: URL): string | null {
  const viewId = jobIdFromHref(url.pathname);
  if (viewId) {
    const main = root.querySelector("main") ?? root;
    return main.querySelector(S.appliedBanner) || hasAppliedStatusText(main as Node) ? viewId : null;
  }
  const paneId = url.searchParams.get("currentJobId");
  if (!paneId) return null;
  for (const banner of Array.from(root.querySelectorAll(S.appliedBanner))) {
    // The pane can lag behind the URL while switching jobs: trust it only when its title links to the same job.
    const pane = banner.closest(S.detailPane);
    if (pane && jobIdFromHref(pane.querySelector(S.jobLink)?.getAttribute("href")) === paneId) return paneId;
  }
  return null;
}

export interface ScanPlan {
  /** Every job card on the page with the state it should show (null = uncolored). */
  paints: [Element, JobState | null][];
  /** States to add to the job history. */
  updates: Record<string, JobState>;
  /** Card hosts with their job ids. */
  cards: Map<Element, string>;
}

function planScan(root: ParentNode, url: URL, known: JobHistory): ScanPlan {
  const updates: Record<string, JobState> = {};
  const note = (id: string, state: JobState) => {
    if (isUpgrade(strongestState(known[id]?.state, updates[id]), state)) updates[id] = state;
  };

  // Opening /jobs/view/<id> is an explicit view. The search pane's currentJobId is not:
  // LinkedIn auto-selects the first result, so search views are recorded from clicks instead.
  const viewId = jobIdFromHref(url.pathname);
  if (viewId) note(viewId, "viewed");
  const openId = viewId ?? url.searchParams.get("currentJobId");
  if (openId && known[openId]?.state !== "applied") {
    const applied = detectAppliedJob(root, url);
    if (applied) note(applied, "applied");
  }

  const cards = findCards(root);
  for (const [host, id] of cards) {
    const badge = readBadge(host);
    if (badge) note(id, badge);
  }

  const paints = Array.from(cards, ([host, id]): [Element, JobState | null] => [
    host,
    strongestState(known[id]?.state, updates[id]),
  ]);
  return { paints, updates, cards };
}

const safeColor = (value: string, fallback: string) => (HEX_COLOR.test(value) ? value : fallback);

function highlightCss(s: Pick<ExtensionSettings, "jobHighlightViewedColor" | "jobHighlightAppliedColor">): string {
  const viewed = safeColor(s.jobHighlightViewedColor, DEFAULT_SETTINGS.jobHighlightViewedColor);
  const applied = safeColor(s.jobHighlightAppliedColor, DEFAULT_SETTINGS.jobHighlightAppliedColor);
  const any = `[${JOB_STATE_ATTR}]`;
  // ::before, not ::after: LinkedIn already uses the list item's ::after.
  return `
[${JOB_STATE_ATTR}="viewed"] { --snapkey-job-color: ${viewed}; }
[${JOB_STATE_ATTR}="applied"] { --snapkey-job-color: ${applied}; }
:where(${any}) { position: relative; }
${any} { background-color: color-mix(in srgb, var(--snapkey-job-color) 14%, transparent) !important; }
${any}::before {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 4px;
  background: var(--snapkey-job-color);
  pointer-events: none;
  z-index: 1;
}`;
}

const highlightOn = () => !!settings?.jobHighlightEnabled;
const filterOn = () => !!lf?.enabled;
const isActive = () => highlightOn() || filterOn();

function record(updates: Record<string, JobState>): void {
  if (Object.keys(updates).length === 0) return;
  // Update the cache right away so the next scan doesn't record the same states again.
  const at = Date.now();
  for (const [id, state] of Object.entries(updates)) history[id] = { state, at };
  recordJobStates(updates).catch((error) => console.error("Snapkey: failed to save job history:", error));
}

function syncStyle(): void {
  let style = document.getElementById(STYLE_ID);
  if (!highlightOn() || !settings) {
    style?.remove();
    return;
  }
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ID;
    (document.head ?? document.documentElement).appendChild(style);
  }
  const css = highlightCss(settings);
  if (style.textContent !== css) style.textContent = css;
}

/** Parses the cards on job-search pages for the job filter, and warns once per page and field if LinkedIn's markup broke. */
function readCards(cards: Map<Element, string>, url: URL): void {
  lastCards = cards;
  lastDegraded = [];
  if (!detectPage(url)) return;
  // Years and scores of jobs read in earlier sessions; re-render once they arrive.
  if (filterOn()) loadJobData(cards.values()).then((found) => found && runFilter(), logError("read cached job details"));
  const { cards: parsed, fresh } = collectCards(cards, parsedCards);
  if (fresh.length > 0 && import.meta.env.MODE === "development") console.table(fresh);
  lastDegraded = degradedFields(parsed);
  for (const field of lastDegraded) {
    const key = `${url.pathname} ${field}`;
    if (warnedHealth.has(key)) continue;
    warnedHealth.add(key);
    console.warn(`Snapkey: LinkedIn's job cards changed, "${field}" is missing on most of them. Update src/content/linkedin/selectors.ts.`);
  }
}

/** "Title | Company | LinkedIn" (job pages may prefix a notification count): the open job when it has no card. */
function titleAndCompany(jobId: string): [string, string] {
  const card = parsedCards.get(jobId);
  if (card) return [card.title, card.company];
  const parts = document.title.replace(/^\(\d+\)\s*/, "").split(" | ");
  return parts.length >= 3 ? [parts[0], parts[1]] : ["", ""];
}

function score(jobId: string): void {
  const descriptionText = descriptions.get(jobId);
  if (!descriptionText || !lf?.llm.enabled) return;
  const [title, company] = titleAndCompany(jobId);
  requestScore({ jobId, title, company, descriptionText }).then(() => {
    const scoring = jobData(jobId)?.scoring;
    scoreNotice = typeof scoring === "object" ? scoring.error : undefined;
    runFilter();
  }, logError("score job"));
  runFilter();
}

/** Reads the open job's description once per session: details for the rules, and the LLM score when automatic. */
function readOpenJob(url: URL): void {
  if (!filterOn() || !lf || !detectPage(url)) return;
  const detail = readDetail(document, url, (id) => descriptions.has(id));
  if (!detail) return;
  descriptions.set(detail.jobId, detail.descriptionText);
  // Its LLM score may be cached from an earlier session (the open job can be one without a card).
  loadJobData([detail.jobId]).then((found) => found && runFilter(), logError("read cached job details"));
  saveDetails(extractDetails(detail.jobId, detail.descriptionText, detail.applicantsText)).catch(logError("save job details"));
  if (lf.llm.enabled && lf.llm.autoScore) score(detail.jobId);
}

/** This job (or its company) in Job Tracker's applied index; null with the sync off or before the card is parsed. */
function jtMatch(jobId: string) {
  const card = parsedCards.get(jobId);
  return lf?.jobTracker.enabled && card ? matchApplied(jtIndex, card) : null;
}

/** Asks the background to refresh the index, at most every JT_PULL_MS, while a jobs page is open. Fails quietly. */
function pullJobTracker(): void {
  const url = new URL(location.href);
  if (!lf?.jobTracker.enabled || !(detectPage(url) || isAppliedTrackerPage(url)) || Date.now() - jtPulledAt < JT_PULL_MS) return;
  jtPulledAt = Date.now();
  chrome.runtime.sendMessage({ type: JT_MESSAGES.PULL }).catch(() => undefined);
}

/** Tracker status, and LLM state: its verdict line, a pending or failed score, or a Score control once the description was read. */
function cardExtras(jobId: string, data: JobData | undefined, title: string): CardExtras {
  const extras: CardExtras = { status: tracker[jobId]?.status, title };
  if (!lf?.llm.enabled) return extras;
  if (data?.llm) extras.note = data.llm.one_line_verdict;
  else if (data?.scoring) extras.llm = data.scoring;
  else if (descriptions.has(jobId)) extras.llm = "ready";
  return extras;
}

function setTracker(next: Tracker): void {
  tracker = next;
  trackedKeys = new Map();
  // The earliest tracked job is the original, later ones with the same key are its reposts.
  // shortcut: `at` moves with every status change; store a tracked-at time if that misorders reposts.
  for (const [id, job] of Object.entries(next).sort(([, a], [, b]) => a.at - b.at)) {
    const key = dedupeKey(job);
    if (!trackedKeys.has(key)) trackedKeys.set(key, id);
  }
}

function isDuplicate(card: JobCard): boolean {
  const key = dedupeKey(card);
  const tracked = trackedKeys.get(key);
  if (tracked !== undefined && tracked !== card.jobId) return true;
  const first = dedupeFirst.get(key);
  if (first === undefined) dedupeFirst.set(key, card.jobId);
  return first !== undefined && first !== card.jobId;
}

function patchLf(patch: Partial<LfSettings>): void {
  if (lf) lf = { ...lf, ...patch };
  runFilter();
  updateLfSettings(patch).catch((error) => console.error("Snapkey: failed to save job filter settings:", error));
}

/** Rules over the last scan's parsed cards → page. Only filter pages are touched; anywhere else the filter is cleared. */
function runFilter(): void {
  if (!filterOn() || !lf || !profile || !detectPage(new URL(location.href))) {
    clearFilter();
    return;
  }
  const ctx = { settings: lf, profile, now: Date.now(), tracker };
  const verdicts: [Element, Verdict, CardExtras?][] = [];
  for (const [host, id] of lastCards) {
    const card = parsedCards.get(id);
    if (!card || !host.isConnected) continue;
    const data = jobData(id);
    // Cached LLM results count only while LLM scoring is on; the description regexes are the fallback.
    const input = {
      card,
      details: data?.details,
      llm: lf.llm.enabled ? data?.llm : undefined,
      historyState: history[id]?.state,
      jt: jtMatch(id),
    };
    const verdict = evaluate(input, { ...ctx, isDuplicate: isDuplicate(card) });
    sessionVerdicts.set(id, verdict);
    verdicts.push([host, verdict, cardExtras(id, data, card.title)]);
  }
  renderFilter({
    settings: lf,
    verdicts,
    degraded: lastDegraded,
    notice: lf.llm.enabled ? scoreNotice : undefined,
    onPatch: patchLf,
    onScore: (host) => {
      const id = lastCards.get(host);
      if (id) score(id);
    },
    onStatus: track,
  });
}

/** Status from a card's badge → tracker, with what the CSV export needs about the job at this moment. */
function track(host: Element, status: TrackerStatus | null): void {
  const id = lastCards.get(host);
  const card = id === undefined ? undefined : parsedCards.get(id);
  if (!id || !card) return;
  if (!status) {
    removeTrackedJob(id).catch(logError("untrack job"));
    return;
  }
  const data = jobData(id);
  const llm = lf?.llm.enabled ? data?.llm : undefined;
  const coverage = data?.details && profile ? stackCoverage(data.details, profile) : null;
  updateTrackedJob(id, {
    status,
    title: card.title,
    company: card.company,
    url: jobUrl(id),
    score: sessionVerdicts.get(id)?.score,
    yrs: minYears({ card, details: data?.details, llm }),
    missingMustHaves: llm?.missing_must_haves ?? coverage?.missing ?? [],
  }).catch(logError("track job"));
}

/** Applied jobs pushed to the tracker this session, so a scan doesn't write them again before the tracker change arrives. */
const syncedApplied = new Set<string>();

/** A job LinkedIn reports as applied → tracker, unless it already has an applied-family status the user chose. */
function trackApplied(id: string, title: string, company: string, appliedAt: number): void {
  if (syncedApplied.has(id) || isAppliedStatus(tracker[id]?.status)) return;
  syncedApplied.add(id);
  updateTrackedJob(id, { status: "applied", title, company, url: jobUrl(id), appliedAt }).catch(logError("track applied job"));
}

/**
 * Jobs LinkedIn shows as applied (card badge, the open job's banner, or an earlier session's history) → tracker.
 * Cards without a title haven't rendered yet; the next scan gets them.
 */
function syncLinkedInApplied({ paints, updates, cards }: ScanPlan): void {
  const ids = new Set(Object.keys(updates).filter((id) => updates[id] === "applied"));
  for (const [host, state] of paints) if (state === "applied") ids.add(cards.get(host)!);
  for (const id of ids) {
    const [title, company] = titleAndCompany(id);
    if (title) trackApplied(id, title, company, history[id]?.at ?? Date.now());
  }
}

/** LinkedIn's own applied-jobs list → tracker, one page at a time as the user pages through it. */
function syncAppliedTrackerPage(url: URL): void {
  if (!isAppliedTrackerPage(url)) return;
  for (const job of findAppliedJobs(document)) trackApplied(job.jobId, job.title, job.company, job.appliedAt);
}

let importState = { running: false, seen: 0, done: false };

/** "Import all" on the applied list: pages through it and tracks every job on the way. */
function importAllApplied(): void {
  if (importState.running) return;
  importState = { running: true, seen: 0, done: false };
  renderImportPill();
  walkAppliedPages(document, (jobs) => {
    for (const job of jobs) trackApplied(job.jobId, job.title, job.company, job.appliedAt);
    importState = { ...importState, seen: importState.seen + jobs.length };
    renderImportPill();
  }).then(
    (seen) => {
      importState = { running: false, seen, done: true };
      renderImportPill();
      if (lf?.jobTracker.enabled) chrome.runtime.sendMessage({ type: JT_MESSAGES.PUSH_ALL }).catch(() => undefined);
    },
    (error) => {
      importState = { running: false, seen: 0, done: false };
      renderImportPill();
      logError("import applied jobs")(error);
    }
  );
}

function renderImportPill(): void {
  renderImport(isAppliedTrackerPage(new URL(location.href)) ? { ...importState, onImport: importAllApplied } : null);
}

/**
 * Popup → this tab: counts over the jobs evaluated this session. No answer off job pages or with the filter off.
 * shortcut: jobs scrolled past keep the verdict they had then; re-evaluate them all if exact counts after a rule change matter.
 */
function answerStats(message: unknown, _sender: chrome.runtime.MessageSender, sendResponse: (stats: FilterStats) => void): void {
  if ((message as { type?: unknown } | null)?.type !== LF_MESSAGES.STATS) return;
  if (!filterOn() || !detectPage(new URL(location.href))) return;
  const count = (action: Verdict["action"]) => [...sessionVerdicts.values()].filter((v) => v.action === action).length;
  sendResponse({
    processed: sessionVerdicts.size,
    hidden: count("hide"),
    dimmed: count("dim"),
    collapsed: count("collapse"),
    highlighted: count("highlight"),
  });
}

function scan(): void {
  lastScanAt = Date.now();
  syncStyle();
  const url = new URL(location.href);
  const { paints, updates, cards } = planScan(document, url, history);
  readCards(cards, url);
  for (const [host, planned] of paints) {
    // Job Tracker's applications get the applied tint too; the filter chip says where it came from.
    const state = !highlightOn() ? null : jtMatch(cards.get(host)!)?.kind === "job" ? "applied" : planned;
    if (!state) host.removeAttribute(JOB_STATE_ATTR);
    else if (host.getAttribute(JOB_STATE_ATTR) !== state) host.setAttribute(JOB_STATE_ATTR, state);
  }
  record(updates);
  syncLinkedInApplied({ paints, updates, cards });
  syncAppliedTrackerPage(url);
  renderImportPill();
  readOpenJob(url);
  pullJobTracker();
  runFilter();
}

/** Throttled: at most one scan per SCAN_THROTTLE_MS, with a short debounce to batch DOM bursts. */
function scheduleScan(): void {
  if (scanTimer !== undefined || !isActive()) return;
  const delay = Math.max(SCAN_DEBOUNCE_MS, lastScanAt + SCAN_THROTTLE_MS - Date.now());
  scanTimer = window.setTimeout(() => {
    scanTimer = undefined;
    scan();
  }, delay);
}

function onClick(event: MouseEvent): void {
  if (!event.isTrusted || !isActive()) return;
  const id = clickedJobId(event.target);
  if (!id || !isUpgrade(history[id]?.state, "viewed")) return;
  record({ [id]: "viewed" });
  scheduleScan();
}

function applyState(): void {
  syncStyle();
  if (!highlightOn()) document.querySelectorAll(`[${JOB_STATE_ATTR}]`).forEach((el) => el.removeAttribute(JOB_STATE_ATTR));
  runFilter();
  if (isActive()) {
    if (!observer) {
      // LinkedIn is a single-page app: route changes, card rendering and badge updates all show up as mutations.
      observer = new MutationObserver(scheduleScan);
      observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    }
    scheduleScan();
  } else {
    observer?.disconnect();
    observer = null;
    window.clearTimeout(scanTimer);
    scanTimer = undefined;
  }
}

export async function initializeLinkedInJobs(): Promise<void> {
  if (window.top !== window || !isLinkedInHost(location.hostname)) return;
  let tracked: Tracker;
  [settings, history, lf, profile, tracked, jtIndex] = await Promise.all([
    getSettings(),
    getJobHistory(),
    getLfSettings(),
    getProfile(),
    getTracker(),
    getAppliedIndex(),
  ]);
  setTracker(tracked);
  if (lf.enabled) sweepJobData().catch(logError("clear expired job details"));

  document.addEventListener("click", onClick, true);
  onSettingsChanged((next) => {
    settings = next;
    applyState();
  });
  onJobHistoryChanged((next) => {
    history = next;
    scheduleScan();
  });
  onLfSettingsChanged((next) => {
    lf = next;
    applyState();
  });
  onProfileChanged((next) => {
    profile = next;
    runFilter();
  });
  onTrackerChanged((next) => {
    setTracker(next);
    runFilter();
  });
  onAppliedIndexChanged((next) => {
    jtIndex = next;
    scheduleScan();
  });
  // An idle jobs page has no mutations to scan on, so the 10-minute pull also runs on a timer.
  window.setInterval(pullJobTracker, 60_000);
  chrome.runtime.onMessage.addListener(answerStats);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyState, { once: true });
  } else {
    applyState();
  }
}

/** Internals exposed for unit tests only. Not part of the content-script API. */
export const __testing = { planScan, readBadge, clickedJobId, detectAppliedJob, highlightCss, titleAndCompany };
