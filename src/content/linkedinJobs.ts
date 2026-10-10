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
 */

import type { ExtensionSettings } from "../utils/settings";
import { DEFAULT_SETTINGS, getSettings, onSettingsChanged } from "../utils/settings";
import type { JobHistory, JobState } from "../utils/jobHistory";
import { SELECTORS as S } from "./linkedin/selectors";
import type { JobCard } from "./linkedin/parse";
import { cardJobId, collectCards, degradedFields, detectPage, findCards, jobIdFromHref } from "./linkedin/parse";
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

/** LinkedIn's own badge. English UI only; other languages rely on Snapkey's history. */
function readBadge(card: Element): JobState | null {
  const text = card.querySelector(S.badge)?.textContent ?? "";
  if (/\bapplied\b/i.test(text)) return "applied";
  if (/\bviewed\b/i.test(text)) return "viewed";
  return null;
}

/** Job id of the card a click landed on, unless it hit a control inside the card (hide, save, dismiss…). */
function clickedJobId(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const card = target.closest(S.card);
  if (!card) return null;
  const control = target.closest("button, [role='button']");
  if (control && control !== card && card.contains(control)) return null;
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

  const cards = findCards(root, detectPage(url));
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

const isActive = () => !!settings?.jobHighlightEnabled;

function record(updates: Record<string, JobState>): void {
  if (Object.keys(updates).length === 0) return;
  // Update the cache right away so the next scan doesn't record the same states again.
  const at = Date.now();
  for (const [id, state] of Object.entries(updates)) history[id] = { state, at };
  recordJobStates(updates).catch((error) => console.error("Snapkey: failed to save job history:", error));
}

function syncStyle(): void {
  let style = document.getElementById(STYLE_ID);
  if (!isActive() || !settings) {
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
  if (!detectPage(url)) return;
  const { cards: parsed, fresh } = collectCards(cards, parsedCards);
  if (fresh.length > 0 && import.meta.env.MODE === "development") console.table(fresh);
  for (const field of degradedFields(parsed)) {
    const key = `${url.pathname} ${field}`;
    if (warnedHealth.has(key)) continue;
    warnedHealth.add(key);
    console.warn(`Snapkey: LinkedIn's job cards changed, "${field}" is missing on most of them. Update src/content/linkedin/selectors.ts.`);
  }
}

function scan(): void {
  lastScanAt = Date.now();
  syncStyle();
  const url = new URL(location.href);
  const { paints, updates, cards } = planScan(document, url, history);
  for (const [host, state] of paints) {
    if (!state) host.removeAttribute(JOB_STATE_ATTR);
    else if (host.getAttribute(JOB_STATE_ATTR) !== state) host.setAttribute(JOB_STATE_ATTR, state);
  }
  record(updates);
  readCards(cards, url);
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
    document.querySelectorAll(`[${JOB_STATE_ATTR}]`).forEach((el) => el.removeAttribute(JOB_STATE_ATTR));
  }
}

export async function initializeLinkedInJobs(): Promise<void> {
  if (window.top !== window || !isLinkedInHost(location.hostname)) return;
  [settings, history] = await Promise.all([getSettings(), getJobHistory()]);

  document.addEventListener("click", onClick, true);
  onSettingsChanged((next) => {
    settings = next;
    applyState();
  });
  onJobHistoryChanged((next) => {
    history = next;
    scheduleScan();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyState, { once: true });
  } else {
    applyState();
  }
}

/** Internals exposed for unit tests only. Not part of the content-script API. */
export const __testing = { planScan, readBadge, clickedJobId, detectAppliedJob, highlightCss };
