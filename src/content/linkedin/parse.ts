/**
 * LinkedIn job pages as plain data: which jobs page this is, where the job cards are, and what each card says.
 * Read-only: nothing here changes the page.
 */

import { SELECTORS as S } from "./selectors";

export type JobsPage = "search" | "searchResults" | "collections" | "view";

export interface JobCard {
  jobId: string;
  title: string;
  company: string;
  /** Raw text, e.g. "Tel Aviv-Yafo, Tel Aviv District, Israel (Hybrid)". */
  location: string;
  workplace?: "onsite" | "hybrid" | "remote";
  promoted: boolean;
  viewed: boolean;
  applied: boolean;
  easyApply: boolean;
  /** "3 days ago", "Reposted 1 week ago". */
  postedText?: string;
  reposted: boolean;
  /** "Actively reviewing applicants", "Be an early applicant", "Over 100 applicants"… */
  insight?: string;
  verified: boolean;
  salaryText?: string;
}

/** The job pages the filter runs on; null everywhere else. */
export function detectPage(url: URL): JobsPage | null {
  const path = url.pathname;
  if (/^\/jobs\/search-results(\/|$)/.test(path)) return "searchResults";
  if (/^\/jobs\/search(\/|$)/.test(path)) return "search";
  if (/^\/jobs\/collections(\/|$)/.test(path)) return "collections";
  if (/^\/jobs\/view\/./.test(path)) return "view";
  return null;
}

export function jobIdFromHref(href: string | null | undefined): string | null {
  return href?.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d+)(?=[/?#]|$)/)?.[1] ?? null;
}

/** Job id of a card host: classic data attributes, or the new layout's componentkey suffix. */
export function cardJobId(card: Element): string | null {
  const key = card.getAttribute("componentkey");
  if (key?.startsWith(S.newLayoutCardPrefix)) return key.slice(S.newLayoutCardPrefix.length) || null;
  return card.getAttribute("data-occludable-job-id") ?? card.getAttribute("data-job-id");
}

/** Every job card on the page with its job id, keyed by host element (the <li>, or the new layout's outer card). */
export function findCards(root: ParentNode): Map<Element, string> {
  const hosts = new Map<Element, string>();
  for (const match of Array.from(root.querySelectorAll(S.card))) {
    const host = match.closest(S.listItem) ?? match;
    const id = cardJobId(host) ?? cardJobId(match);
    if (id && !hosts.has(host)) hosts.set(host, id);
  }
  for (const match of Array.from(root.querySelectorAll(S.newLayoutCard))) {
    // LinkedIn nests a second element with the same key inside each card; the outer one is the card.
    if (match.parentElement?.closest(S.newLayoutCard)) continue;
    const id = cardJobId(match);
    if (id) hosts.set(match, id);
  }
  return hosts;
}

/** Visible text of an element, one entry per text node, in reading order (consecutive repeats dropped). */
export function textLines(el: Element): string[] {
  const lines: string[] = [];
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const skipped = node.parentElement?.closest(S.skipText);
    if (skipped && el.contains(skipped)) continue;
    if (text !== lines[lines.length - 1]) lines.push(text);
  }
  return lines;
}

/** First non-empty match. "" when a hook exists but is empty, null when no hook matched (LinkedIn changed its markup). */
function pick(card: Element, selectors: readonly string[]): string | null {
  let found = false;
  for (const selector of selectors) {
    const el = card.querySelector(selector);
    if (!el) continue;
    found = true;
    const text = textLines(el)[0];
    if (text) return text;
  }
  return found ? "" : null;
}

const WORKPLACE = /\((on-?site|hybrid|remote)\)/i;
const POSTED = /^(reposted\s+)?(just now|\d+\s+(minute|hour|day|week|month|year)s?\s+ago)$/i;
const INSIGHT = /actively (reviewing|recruiting)|early applicant|\bapplicants?\b|work here|\balum/i;
const SALARY = /[$€£₪]\s?\d|\d\s?k\s?\/\s?(yr|hr|mo)/i;

/**
 * Card host → JobCard, or null while LinkedIn hasn't rendered the card's content yet.
 * Footer flags are read from text, so they work on both layouts; English UI only, like the Viewed/Applied badge.
 */
export function parseCard(host: Element, jobId: string): JobCard | null {
  const lines = textLines(host);
  if (lines.length === 0) return null;
  // Without class hooks (new layout, or after a redesign) the title is the first line, company and location follow it.
  const title = pick(host, S.title) || lines[0];
  const at = title ? lines.indexOf(title) : -1;
  const rest = at >= 0 ? lines.slice(at + 1) : [];
  const has = (re: RegExp) => lines.some((line) => re.test(line));
  const workplace = lines.join(" ").match(WORKPLACE)?.[1].toLowerCase().replace("-", "");
  return {
    jobId,
    title,
    company: pick(host, S.company) ?? rest[0] ?? "",
    location: pick(host, S.location) ?? rest[1] ?? "",
    workplace: workplace as JobCard["workplace"],
    promoted: has(/^promoted$/i),
    viewed: has(/^viewed$/i),
    applied: has(/^applied$/i),
    easyApply: has(/^easy apply$/i),
    postedText: lines.find((line) => POSTED.test(line)),
    reposted: has(/^reposted\b/i),
    insight: lines.find((line) => INSIGHT.test(line)),
    verified: (host.textContent ?? "").includes("with verification"),
    salaryText: lines.find((line) => SALARY.test(line)),
  };
}

/**
 * Cards on the page, each parsed once per session: complete parses are cached by job id, so scrolling back
 * or a recycled node costs nothing. Incomplete ones aren't cached since the card may still be rendering.
 */
export function collectCards(
  hosts: Map<Element, string>,
  cache: Map<string, JobCard>
): { cards: JobCard[]; fresh: JobCard[] } {
  const cards: JobCard[] = [];
  const fresh: JobCard[] = [];
  for (const [host, id] of hosts) {
    let card = cache.get(id);
    if (!card) {
      const parsed = parseCard(host, id);
      if (!parsed) continue;
      card = parsed;
      if (card.title && card.company) {
        cache.set(id, card);
        fresh.push(card);
      }
    }
    cards.push(card);
  }
  return { cards, fresh };
}

export interface DetailText {
  jobId: string;
  /** One line per paragraph, list item or <br>, bullets kept: section splitting needs the line breaks. */
  descriptionText: string;
  /** "28 applicants", "Over 100 applicants". */
  applicantsText?: string;
}

const BLOCK_TAGS = /^(P|LI|DIV|BR|HR|H[1-6]|UL|OL|SECTION|ARTICLE|TR|BLOCKQUOTE)$/;
const APPLICANTS = /\b(?:over\s+)?\d[\d,]*\+?\s+applicants?\b/i;

/** Text of an element with one line per block element, whitespace collapsed inside each line. */
export function blockText(el: Element): string {
  let out = "";
  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent;
      return;
    }
    if (!(node instanceof Element) || node.matches(S.skipText)) return;
    const block = BLOCK_TAGS.test(node.tagName);
    if (block) out += "\n";
    node.childNodes.forEach(visit);
    if (block) out += "\n";
  };
  el.childNodes.forEach(visit);
  return out
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** The description element of the open job and the job it belongs to, or null when that can't be told for sure. */
function findDetail(root: ParentNode, url: URL): { jobId: string; container: Element } | null {
  // New layout: the section's key names its job, so it can't be confused with the job the URL points at.
  const section = root.querySelector(S.newLayoutDescription);
  if (section) {
    const jobId = section.getAttribute("componentkey")!.slice(S.newLayoutDescriptionPrefix.length);
    return /^\d+$/.test(jobId) ? { jobId, container: section } : null;
  }
  const container = S.description.map((selector) => root.querySelector(selector)).find(Boolean);
  if (!container) return null;
  const viewId = jobIdFromHref(url.pathname);
  if (viewId) return { jobId: viewId, container };
  // The classic pane lags behind the URL while switching jobs: trust it only when its title links to the same job.
  const current = url.searchParams.get("currentJobId");
  const linked = jobIdFromHref(container.closest(S.detailPane)?.querySelector(S.jobLink)?.getAttribute("href"));
  return current && linked === current ? { jobId: current, container } : null;
}

/** The detail column around a description: the largest ancestor that holds no job cards. */
function paneOf(el: Element): Element {
  let pane = el;
  while (pane.parentElement && !pane.parentElement.querySelector(`${S.card}, ${S.newLayoutCard}`)) pane = pane.parentElement;
  return pane;
}

/**
 * The open job's description, once LinkedIn has rendered it; null before that, so the next scan tries again.
 * `skip` saves re-reading the text of a job already read this session.
 */
export function readDetail(root: ParentNode, url: URL, skip?: (jobId: string) => boolean): DetailText | null {
  const found = findDetail(root, url);
  if (!found || skip?.(found.jobId)) return null;
  const descriptionText = blockText(found.container);
  if (!descriptionText) return null;
  const applicantsText = textLines(paneOf(found.container))
    .map((line) => line.match(APPLICANTS)?.[0])
    .find(Boolean);
  return { jobId: found.jobId, descriptionText, ...(applicantsText && { applicantsText }) };
}

export const HEALTH_FIELDS = ["title", "company", "location"] as const;
export type HealthField = (typeof HEALTH_FIELDS)[number];

/** Fields missing on more than half the cards: LinkedIn has probably changed its markup. */
export function degradedFields(cards: JobCard[], minCards = 5): HealthField[] {
  if (cards.length < minCards) return [];
  return HEALTH_FIELDS.filter((field) => cards.filter((card) => !card[field]).length > cards.length / 2);
}
