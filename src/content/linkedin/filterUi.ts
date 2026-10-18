/**
 * In-page UI of the job filter. LinkedIn's own nodes only ever get one `data-lf` attribute (dim / hide / highlight
 * through one <style>) and a badge element appended inside the card; nothing is moved or removed, so clearFilter()
 * restores the page exactly. Badges and the filter bar render in closed shadow roots, like the autofill chip.
 * The bar floats bottom-left instead of sitting in LinkedIn's layout: no layout shift, and it works on every layout.
 */

import { tokensCss } from "../../brand/tokens";
import type { LfSettings, Reason, RuleId, Verdict } from "../../utils/linkedinFilter";
import { TRACKER_STATUSES, type TrackerStatus } from "../../utils/linkedinTracker";
import type { HealthField } from "./parse";

export const LF_ATTR = "data-lf";
export const LF_BADGE_ATTR = "data-lf-badge";
const BAR_ATTR = "data-lf-bar";
const IMPORT_ATTR = "data-lf-import";
/** On <html> while "show hidden" is on. */
const PEEK_ATTR = "data-lf-peek";
const STYLE_ID = "lf-style";

/** LLM state shown on a card besides its verdict. */
export interface CardExtras {
  /** The LLM's one-line verdict, shown with the reasons. */
  note?: string;
  /** "ready" offers a Score control; an error offers it again as a retry. */
  llm?: "ready" | "pending" | { error: string };
  /** The job's status in Snapkey's tracker; the reasons panel always offers to set it. */
  status?: TrackerStatus;
  /** Job title, shown when the card is collapsed to one line. */
  title?: string;
}

export interface FilterView {
  settings: LfSettings;
  /** Card host → verdict, for the cards on the page now. */
  verdicts: [Element, Verdict, CardExtras?][];
  degraded: HealthField[];
  /** Shown in the bar, e.g. why LLM scoring failed. */
  notice?: string;
  onPatch: (patch: Partial<LfSettings>) => void;
  onScore?: (host: Element) => void;
  /** null = stop tracking. */
  onStatus?: (host: Element, status: TrackerStatus | null) => void;
}

const PAGE_CSS = `
:where([${LF_ATTR}]) { position: relative; }
[${LF_ATTR}="dim"] { opacity: 0.38; transition: opacity 120ms; }
[${LF_ATTR}="dim"]:hover, [${LF_ATTR}="dim"]:focus-within { opacity: 0.92; }
html:not([${PEEK_ATTR}]) [${LF_ATTR}="hide"] { display: none !important; }
html[${PEEK_ATTR}] [${LF_ATTR}="hide"] { opacity: 0.38; outline: 1px dashed rgba(127, 127, 127, 0.6); outline-offset: -1px; }
[${LF_ATTR}="highlight"] { box-shadow: inset 0 0 0 2px #7c5cff; }
[${LF_ATTR}="collapse"] > :not([${LF_BADGE_ATTR}]) { display: none !important; }
/* contain: inline-size keeps the nowrap chips out of the list column's min-content width; without it a narrow window grows the column and scrolls sideways. */
[${LF_ATTR}="collapse"] > [${LF_BADGE_ATTR}] { position: static !important; display: block; width: 100%; min-width: 0; box-sizing: border-box; padding: 10px 12px; contain: inline-size; }
[${LF_BADGE_ATTR}="quiet"] { opacity: 0; transition: opacity 120ms; }
:hover > [${LF_BADGE_ATTR}="quiet"], [${LF_BADGE_ATTR}="quiet"]:focus-within { opacity: 1; }`;

const SEVERITY_WORD: Record<Reason["severity"], string> = { block: "Filtered", warn: "Heads-up", boost: "Match", info: "Info" };

const BADGE_CSS = `
${tokensCss(":host")}
:host { all: initial; color: inherit; }
* { box-sizing: border-box; }
.badge { position: relative; display: flex; gap: 4px; align-items: center; min-width: 0; font: 600 11px/1.2 var(--sk-font); }
.badge.row { gap: 6px; }
.badge.row .chip { flex: 0 1 auto; }
.chip.score, .chip.more, .chip.chev { flex: none; }
.badge:focus-visible { outline: 2px solid var(--sk-accent); outline-offset: 2px; border-radius: var(--sk-radius-pill); }
.chip {
  display: inline-flex; align-items: center; gap: 4px;
  max-width: 130px; padding: 3px 7px;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent); border-radius: var(--sk-radius-pill);
  background: color-mix(in srgb, currentColor 7%, transparent);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; unicode-bidi: isolate;
}
.chip::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--c, currentColor); opacity: var(--dot, 1); }
.chip.more { --dot: 0.5; }
.block { --c: var(--sk-danger); } .warn { --c: var(--sk-warning); } .boost { --c: var(--sk-success); } .info { --c: var(--sk-accent); }
.chip.score { background: var(--sk-gradient); color: var(--sk-accent-text); border-color: transparent; }
.chip.score::before, .chip.more::before, .chip.chev::before { display: none; }
.name { flex: 1 1 auto; min-width: 40%; font: 600 14px/1.25 var(--sk-font); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; unicode-bidi: isolate; }
.chip.chev { width: 28px; height: 28px; padding: 0; justify-content: center; border-color: transparent; border-radius: 50%; background: transparent; opacity: 0.75; }
button.chip.chev:hover { border-color: transparent; background: color-mix(in srgb, currentColor 10%, transparent); opacity: 1; }
.chip.chev svg { width: 16px; height: 16px; transition: transform 120ms; }
.chip.chev[aria-expanded="true"] svg { transform: rotate(180deg); }
.why {
  display: none; position: absolute; bottom: calc(100% + 6px); inset-inline-end: 0; z-index: 1;
  width: max-content; max-width: 280px; padding: 8px 10px;
  border: 1px solid var(--sk-border-strong); border-radius: var(--sk-radius-md);
  background: var(--sk-surface); color: var(--sk-text); box-shadow: var(--sk-shadow); font-weight: 400; white-space: normal;
}
.badge:hover .why, .badge:focus .why, .badge.open .why { display: block; }
.why-title { font-weight: 700; margin-bottom: 4px; }
.why ul { margin: 0; padding: 0; list-style: none; display: grid; gap: 3px; }
.why li { display: flex; gap: 6px; align-items: baseline; unicode-bidi: isolate; }
.why li::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--c); transform: translateY(-1px); }
.why .kind { color: var(--sk-text-muted); }
.why p { margin: 6px 0 0; unicode-bidi: isolate; }
.why .err { color: var(--sk-danger); }
button.chip { font: inherit; cursor: pointer; }
button.chip:hover { border-color: var(--sk-accent); }
.status { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 8px; }
.status button.chip::before { display: none; }
.status button[aria-pressed="true"] { border-color: var(--sk-accent); background: var(--sk-accent-soft); }`;

const BAR_CSS = `
${tokensCss(":host")}
:host { all: initial; }
* { box-sizing: border-box; }
.bar {
  position: fixed; left: 16px; bottom: 16px; z-index: 2147483000;
  font: 13px/1.35 var(--sk-font); color: var(--sk-text);
  background: var(--sk-glass); -webkit-backdrop-filter: blur(18px) saturate(160%); backdrop-filter: blur(18px) saturate(160%);
  border: 1px solid var(--sk-border-strong); box-shadow: var(--sk-shadow);
  border-radius: var(--sk-radius-lg); -webkit-font-smoothing: antialiased;
}
.bar.collapsed { border-radius: var(--sk-radius-pill); }
.panel { display: grid; gap: 10px; padding: 12px; width: 300px; max-width: calc(100vw - 32px); }
.head { display: flex; align-items: center; gap: 8px; }
.mark { width: 20px; height: 20px; flex: none; border-radius: 6px; background: var(--sk-gradient); display: grid; place-items: center; color: #fff; font: 800 12px/1 var(--sk-font); }
.title { font-weight: 700; }
.count { color: var(--sk-text-muted); margin-inline-start: auto; }
.warn-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--sk-warning); flex: none; }
.health { padding: 8px 10px; border-radius: var(--sk-radius-sm); background: color-mix(in srgb, var(--sk-warning) 18%, transparent); font-size: 12px; }
.row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.label { color: var(--sk-text-muted); font-size: 12px; margin-inline-end: auto; }
.toggles { display: flex; flex-wrap: wrap; gap: 6px; }
button {
  all: unset; box-sizing: border-box; cursor: pointer;
  font: 600 12px/1 var(--sk-font); padding: 6px 10px; border-radius: var(--sk-radius-pill);
  color: var(--sk-text-muted); border: 1px solid var(--sk-border); white-space: nowrap;
  transition: background-color 120ms, color 120ms;
}
button:hover { background: var(--sk-accent-soft); color: var(--sk-text); }
button:focus-visible { outline: 2px solid var(--sk-accent); outline-offset: 2px; }
button[aria-pressed="true"] { background: var(--sk-accent-soft); color: var(--sk-text); border-color: var(--sk-accent); }
button.pill { display: flex; align-items: center; gap: 8px; padding: 6px 12px 6px 6px; border: none; color: var(--sk-text); font-size: 13px; }
button.icon { padding: 4px 8px; border: none; font-weight: 400; }
button.off { color: var(--sk-danger); border-color: transparent; }
button:disabled { cursor: default; }
.foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.hint { color: var(--sk-text-muted); font-size: 11px; }`;

/** Rules the bar can flip without opening settings, as "filter X" toggles. */
const QUICK_RULES: readonly { id: RuleId; label: string }[] = [
  { id: "titleExclude", label: "Senior titles" },
  { id: "hidePromoted", label: "Promoted" },
  { id: "hideViewed", label: "Viewed" },
  { id: "hideApplied", label: "Applied" },
  { id: "hideReposted", label: "Reposted" },
  { id: "easyApplyOnly", label: "Easy Apply only" },
];

const MAX_CHIPS = 3;

const STATUS_LABEL: Record<TrackerStatus, string> = { saved: "Saved", applied: "Applied", interviewing: "Interviewing", rejected: "Rejected" };

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

interface Badge {
  el: HTMLElement;
  root: ShadowRoot;
  sig: string;
}

const badges = new WeakMap<Element, Badge>();
/** Collapsed cards the user opened with the chevron; LinkedIn re-rendering a card collapses it again. */
const expandedCards = new WeakSet<Element>();
let barHost: HTMLElement | null = null;
let barRoot: ShadowRoot | null = null;
let barSig = "";
let expanded = false;
let current: FilterView | null = null;

function syncStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = PAGE_CSS;
  (document.head ?? document.documentElement).appendChild(style);
}

function llmChip(llm: CardExtras["llm"]): string {
  if (llm === "ready") return `<button type="button" class="chip info" data-action="score">Score</button>`;
  if (llm === "pending") return `<span class="chip info">Scoring…</span>`;
  return llm ? `<button type="button" class="chip warn" data-action="score">Retry score</button>` : "";
}

function statusHtml(status: TrackerStatus | undefined): string {
  const buttons = TRACKER_STATUSES.map(
    (s) => `<button type="button" class="chip" data-action="status:${s}" aria-pressed="${s === status}">${STATUS_LABEL[s]}</button>`
  );
  if (status) buttons.push(`<button type="button" class="chip" data-action="status:none">Untrack</button>`);
  return `<div class="status" role="group" aria-label="Track this job">${buttons.join("")}</div>`;
}

const CHEVRON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

/** `collapsed`: null on cards that aren't collapsible, else whether the card is shut right now. */
function badgeHtml(verdict: Verdict, extras: CardExtras = {}, collapsed: boolean | null = null): string {
  const max = collapsed ? 2 : MAX_CHIPS;
  const chips = verdict.reasons.slice(0, max).map((r) => `<span class="chip ${r.severity}" dir="auto">${escapeHtml(r.label)}</span>`);
  if (verdict.reasons.length > max) chips.push(`<span class="chip more">+${verdict.reasons.length - max}</span>`);
  if (verdict.score !== undefined) chips.unshift(`<span class="chip score">${Math.round(verdict.score)}</span>`);
  if (extras.status) chips.unshift(`<span class="chip boost">${STATUS_LABEL[extras.status]}</span>`);
  chips.push(llmChip(extras.llm));
  if (!chips.some(Boolean)) chips.push(`<span class="chip more">Track</span>`);
  if (collapsed !== null) {
    if (collapsed) chips.unshift(`<span class="name" dir="auto">${escapeHtml(extras.title ?? "")}</span>`);
    const label = collapsed ? "Show job" : "Collapse job";
    chips.push(`<button type="button" class="chip chev" data-action="toggle" aria-expanded="${!collapsed}" aria-label="${label}" title="${label}">${CHEVRON}</button>`);
  }
  const title =
    verdict.action === "hide" ? "Hidden by Snapkey" : verdict.action === "dim" ? "Dimmed by Snapkey" : verdict.action === "collapse" ? "Collapsed by Snapkey" : "Snapkey";
  const items = verdict.reasons
    .map((r) => `<li class="${r.severity}"><span class="kind">${SEVERITY_WORD[r.severity]}</span><span dir="auto">${escapeHtml(r.label)}</span></li>`)
    .join("");
  const note = extras.note ? `<p dir="auto">${escapeHtml(extras.note)}</p>` : "";
  const error = typeof extras.llm === "object" ? `<p class="err">${escapeHtml(extras.llm.error)}</p>` : "";
  return `${chips.join("")}<div class="why" role="tooltip"><div class="why-title">${title}</div><ul>${items}</ul>${note}${error}${statusHtml(extras.status)}</div>`;
}

function createBadge(host: Element): Badge {
  const el = document.createElement("span");
  el.setAttribute(LF_BADGE_ATTR, "");
  // Inline so LinkedIn's stylesheets can't move it; inline-end follows the page direction (RTL-safe).
  el.style.cssText = "position:absolute;inset-inline-end:8px;bottom:6px;z-index:2;";
  const root = el.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>${BADGE_CSS}</style><div class="badge" tabindex="0"></div>`;
  const box = root.querySelector(".badge")!;
  // Clicking the badge shows the reasons; it must not also open the job underneath (new-layout cards are role=button).
  box.addEventListener("click", (event) => {
    event.stopPropagation();
    event.preventDefault();
    const action = (event.target as Element).closest<HTMLElement>("[data-action]")?.dataset.action;
    if (action === "score") current?.onScore?.(host);
    else if (action?.startsWith("status:")) current?.onStatus?.(host, action === "status:none" ? null : (action.slice(7) as TrackerStatus));
    else if (action === "toggle") {
      if (!expandedCards.delete(host)) expandedCards.add(host);
      const entry = current?.verdicts.find(([h]) => h === host);
      if (entry) paintCard(...entry);
    } else box.classList.toggle("open");
  });
  box.addEventListener("keydown", (event) => {
    const { key } = event as KeyboardEvent;
    if (key !== "Enter" && key !== " ") return;
    event.stopPropagation();
    // Buttons (Score, status) turn Enter / Space into their own click.
    if ((event.target as Element).closest("[data-action]")) return;
    event.preventDefault();
    box.classList.toggle("open");
  });
  return { el, root, sig: "" };
}

function paintCard(host: Element, verdict: Verdict, extras: CardExtras = {}): void {
  const quiet =
    verdict.action === "show" && verdict.reasons.length === 0 && verdict.score === undefined && !extras.llm && !extras.note && !extras.status;
  // A clean card gets a badge only to offer tracking, and it shows on hover / keyboard focus.
  if (quiet && !current?.onStatus) {
    unpaintCard(host);
    return;
  }
  // A card without a parsed title has nothing to collapse to; it dims instead.
  const collapsible = verdict.action === "collapse" && !!extras.title;
  const collapsed = collapsible ? !expandedCards.has(host) : null;
  const attr = collapsible ? (collapsed ? "collapse" : "show") : verdict.action === "collapse" ? "dim" : verdict.action;
  if (host.getAttribute(LF_ATTR) !== attr) host.setAttribute(LF_ATTR, attr);
  let badge = badges.get(host);
  if (!badge) {
    badge = createBadge(host);
    badges.set(host, badge);
  }
  // LinkedIn re-renders cards and can drop the badge; it is re-attached on the next pass.
  if (badge.el.parentElement !== host) host.appendChild(badge.el);
  const mode = quiet ? "quiet" : "";
  if (badge.el.getAttribute(LF_BADGE_ATTR) !== mode) badge.el.setAttribute(LF_BADGE_ATTR, mode);
  const sig = JSON.stringify([verdict.action, verdict.score, verdict.reasons, extras, collapsed]);
  if (badge.sig === sig) return;
  badge.sig = sig;
  const box = badge.root.querySelector(".badge")!;
  box.innerHTML = badgeHtml(verdict, extras, collapsed);
  box.classList.toggle("row", collapsed === true);
  box.setAttribute("aria-label", `Snapkey: ${verdict.reasons.map((r) => r.label).join(", ") || "no flags"}`);
}

function unpaintCard(host: Element): void {
  host.removeAttribute(LF_ATTR);
  badges.get(host)?.el.remove();
}

function barHtml(view: FilterView, filtered: number, hidden: number): string {
  const { settings, degraded, notice } = view;
  const peek = document.documentElement.hasAttribute(PEEK_ATTR);
  const noun = { dim: "dimmed", hide: "hidden", collapse: "collapsed" }[settings.mode];
  const health = degraded.length
    ? `<div class="health" role="status">LinkedIn layout changed, the filter may be degraded (${escapeHtml(degraded.join(", "))} not found).</div>`
    : "";
  const noticeHtml = notice ? `<div class="health" role="status">${escapeHtml(notice)}</div>` : "";

  if (!expanded) {
    return `<div class="bar collapsed"><button class="pill" data-action="expand" aria-expanded="false" title="Snapkey job filter">
      <span class="mark">S</span><span>${filtered} ${noun}</span>${degraded.length || notice ? '<span class="warn-dot" aria-label="Warning"></span>' : ""}
    </button></div>`;
  }

  const toggles = QUICK_RULES.map(
    (r) => `<button data-action="rule:${r.id}" aria-pressed="${settings.rules[r.id]}">${r.label}</button>`
  ).join("");
  const peekButton =
    settings.mode === "hide"
      ? `<button data-action="peek" aria-pressed="${peek}">Show hidden (${hidden})</button>`
      : "";
  return `<div class="bar" role="region" aria-label="Snapkey job filter"><div class="panel">
    <div class="head"><span class="mark">S</span><span class="title">Job filter</span>
      <span class="count">${filtered} ${noun}</span>
      <button class="icon" data-action="collapse" aria-label="Collapse" aria-expanded="true">–</button></div>
    ${health}${noticeHtml}
    <div class="row"><span class="label">Filtered jobs are</span>
      <button data-action="mode:dim" aria-pressed="${settings.mode === "dim"}">Dimmed</button>
      <button data-action="mode:hide" aria-pressed="${settings.mode === "hide"}">Hidden</button>
      <button data-action="mode:collapse" aria-pressed="${settings.mode === "collapse"}">Collapsed</button>
      ${peekButton}</div>
    <div class="toggles" aria-label="Filter">${toggles}</div>
    <div class="foot"><span class="hint">More rules in Snapkey settings</span>
      <button class="off" data-action="off">Turn filter off</button></div>
  </div></div>`;
}

function onBarClick(event: Event): void {
  const action = (event.target as Element | null)?.closest<HTMLElement>("[data-action]")?.dataset.action;
  if (!action || !current) return;
  const { settings, onPatch } = current;
  if (action === "expand" || action === "collapse") {
    expanded = action === "expand";
  } else if (action === "peek") {
    document.documentElement.toggleAttribute(PEEK_ATTR);
  } else if (action === "off") {
    onPatch({ enabled: false });
    return;
  } else if (action.startsWith("mode:")) {
    onPatch({ mode: action.slice(5) as LfSettings["mode"] });
    return;
  } else if (action.startsWith("rule:")) {
    const id = action.slice(5) as RuleId;
    onPatch({ rules: { ...settings.rules, [id]: !settings.rules[id] } });
    return;
  }
  renderBar(current);
}

function renderBar(view: FilterView): void {
  if (!barRoot || !barHost?.isConnected) {
    barHost = document.createElement("div");
    barHost.setAttribute(BAR_ATTR, "");
    barRoot = barHost.attachShadow({ mode: "closed" });
    barRoot.innerHTML = `<style>${BAR_CSS}</style><div class="host" dir="ltr"></div>`;
    barRoot.addEventListener("click", onBarClick);
    document.documentElement.appendChild(barHost);
    barSig = "";
  }
  const actions = view.verdicts.map(([, v]) => v.action);
  const hidden = actions.filter((a) => a === "hide").length;
  const filtered = hidden + actions.filter((a) => a === "dim" || a === "collapse").length;
  const html = barHtml(view, filtered, hidden);
  if (html === barSig) return;
  barSig = html;
  // Keep keyboard focus on the button that was pressed.
  const focused = (barRoot.activeElement as HTMLElement | null)?.dataset.action;
  barRoot.querySelector(".host")!.innerHTML = html;
  if (focused) barRoot.querySelector<HTMLElement>(`[data-action="${focused}"]`)?.focus();
}

export interface ImportView {
  running: boolean;
  /** Jobs seen so far (all of them once done). */
  seen: number;
  done: boolean;
  onImport: () => void;
}

let importHost: HTMLElement | null = null;
let importRoot: ShadowRoot | null = null;
let importSig = "";

/** One pill on LinkedIn's applied-jobs list that imports every page into the tracker; null removes it. */
export function renderImport(view: ImportView | null): void {
  if (!view) {
    importHost?.remove();
    importHost = importRoot = null;
    importSig = "";
    return;
  }
  if (!importRoot || !importHost?.isConnected) {
    importHost = document.createElement("div");
    importHost.setAttribute(IMPORT_ATTR, "");
    importRoot = importHost.attachShadow({ mode: "closed" });
    importRoot.innerHTML = `<style>${BAR_CSS}</style><div class="host" dir="ltr"></div>`;
    importRoot.addEventListener("click", (event) => {
      if ((event.target as Element | null)?.closest("[data-action='import']")) view.onImport();
    });
    document.documentElement.appendChild(importHost);
    importSig = "";
  }
  const label = view.running ? `Importing… ${view.seen} jobs` : view.done ? `Imported ${view.seen} applied jobs` : "Import all applied jobs";
  const html = `<div class="bar collapsed"><button class="pill" data-action="import" ${view.running ? "disabled" : ""} title="Snapkey: add every page of this list to the job tracker">
    <span class="mark">S</span><span>${label}</span></button></div>`;
  if (html === importSig) return;
  importSig = html;
  importRoot.querySelector(".host")!.innerHTML = html;
}

/** Paints every card's verdict and the filter bar. Cheap to call on every scan: unchanged cards cost a compare. */
export function renderFilter(view: FilterView): void {
  current = view;
  syncStyle();
  const painted = new Set<Element>();
  for (const [host, verdict, extras] of view.verdicts) {
    painted.add(host);
    paintCard(host, verdict, extras);
  }
  // Cards that left the verdict list (filter page changed, card re-keyed) lose their marks.
  document.querySelectorAll(`[${LF_ATTR}]`).forEach((host) => painted.has(host) || unpaintCard(host));
  renderBar(view);
}

/** Removes every trace of the filter from the page. */
export function clearFilter(): void {
  current = null;
  document.querySelectorAll(`[${LF_ATTR}]`).forEach((el) => el.removeAttribute(LF_ATTR));
  document.querySelectorAll(`[${LF_BADGE_ATTR}]`).forEach((el) => el.remove());
  document.documentElement.removeAttribute(PEEK_ATTR);
  document.getElementById(STYLE_ID)?.remove();
  barHost?.remove();
  barHost = null;
  barRoot = null;
  barSig = "";
}

/** Internals exposed for unit tests only. Closed shadow roots are otherwise unreachable. */
export const __testing = {
  badgeRoot: (host: Element) => badges.get(host)?.root ?? null,
  barRoot: () => barRoot,
  importRoot: () => importRoot,
  reset: () => {
    clearFilter();
    renderImport(null);
    expanded = false;
  },
};
