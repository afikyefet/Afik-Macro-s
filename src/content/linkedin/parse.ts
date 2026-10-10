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

/** Job id of a /jobs/view/ link or a search link that selects a job (?currentJobId=). */
function linkJobId(href: string | null): string | null {
  return jobIdFromHref(href) ?? href?.match(/[?&]currentJobId=(\d+)/)?.[1] ?? null;
}

export function cardJobId(card: Element): string | null {
  return card.getAttribute("data-occludable-job-id") ?? card.getAttribute("data-job-id");
}

/** Every job card on the page with its job id, keyed by host element (the <li> when there is one). */
export function findCards(root: ParentNode, page: JobsPage | null): Map<Element, string> {
  const hosts = new Map<Element, string>();
  for (const match of Array.from(root.querySelectorAll(S.card))) {
    const host = match.closest(S.listItem) ?? match;
    const id = cardJobId(host) ?? cardJobId(match);
    if (id && !hosts.has(host)) hosts.set(host, id);
  }
  if (page === "searchResults") findNewLayoutCards(root, hosts);
  return hosts;
}

/**
 * New layout: a card is the outermost componentkey element around a job link that holds no other job.
 * shortcut: inferred without a saved page of this layout; check it against a snapshot once one is in tests/fixtures/linkedin/.
 */
function findNewLayoutCards(root: ParentNode, hosts: Map<Element, string>): void {
  const holdsOtherJob = (el: Element, id: string) =>
    Array.from(el.querySelectorAll(S.anyJobLink)).some((a) => {
      const other = linkJobId(a.getAttribute("href"));
      return other !== null && other !== id;
    });

  for (const link of Array.from(root.querySelectorAll(S.anyJobLink))) {
    const id = linkJobId(link.getAttribute("href"));
    if (!id) continue;
    let card: Element | null = null;
    for (let el = link.parentElement; el && !holdsOtherJob(el, id); el = el.parentElement) {
      if (el.matches(S.newLayoutCard)) card = el;
    }
    // The detail pane links its own title too; its heading tells it apart from a card.
    if (card && !hosts.has(card) && !card.querySelector("h1")) hosts.set(card, id);
  }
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
const INSIGHT = /actively (reviewing|recruiting)|early applicant|\bapplicants?\b|work here|\balumn/i;
const SALARY = /[$€£₪]\s?\d|\d\s?k\s?\/\s?(yr|hr|mo)/i;

/**
 * Card host → JobCard, or null while LinkedIn hasn't rendered the card's content yet.
 * Footer flags are read from text, so they work on both layouts; English UI only, like the Viewed/Applied badge.
 */
export function parseCard(host: Element, jobId: string): JobCard | null {
  const lines = textLines(host);
  if (lines.length === 0) return null;
  const link = host.querySelector(S.anyJobLink);
  const title = pick(host, S.title) || (link && textLines(link)[0]) || "";
  // Without class hooks (new layout, or after a redesign) company and location are the lines after the title.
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

export const HEALTH_FIELDS = ["title", "company", "location"] as const;
export type HealthField = (typeof HEALTH_FIELDS)[number];

/** Fields missing on more than half the cards: LinkedIn has probably changed its markup. */
export function degradedFields(cards: JobCard[], minCards = 5): HealthField[] {
  if (cards.length < minCards) return [];
  return HEALTH_FIELDS.filter((field) => cards.filter((card) => !card[field]).length > cards.length / 2);
}
