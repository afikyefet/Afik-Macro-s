/**
 * Dev builds only: logs how LinkedIn's own filter UI changes the search URL, to verify the param map in
 * src/utils/linkedinUrl.ts. Toggle a filter on a LinkedIn jobs page and read the console table.
 */

import { URL_PARAMS } from "../../utils/linkedinUrl";

/** Params that change with every click or visit, not with a filter. */
const IGNORED = new Set(["currentJobId", "refId", "trackingId", "origin", "originToLandingJobPostings"]);
const POLL_MS = 1000;

export interface ParamChange {
  param: string;
  before: string | null;
  after: string | null;
  meaning: string;
  verified: boolean | null;
}

export function diffParams(before: URLSearchParams, after: URLSearchParams): ParamChange[] {
  const changes: ParamChange[] = [];
  for (const param of new Set([...before.keys(), ...after.keys()])) {
    const [was, now] = [before.get(param), after.get(param)];
    if (IGNORED.has(param) || was === now) continue;
    const info = URL_PARAMS[param];
    changes.push({
      param,
      before: was,
      after: now,
      meaning: info?.label ?? "unknown: add it to URL_PARAMS",
      verified: info?.verified ?? null,
    });
  }
  return changes;
}

/** Polls the URL: LinkedIn changes it through history.pushState, which fires no event. */
export function startParamProbe(): void {
  let last = new URL(location.href);
  window.setInterval(() => {
    if (location.href === last.href) return;
    const next = new URL(location.href);
    // Same jobs page only: moving between pages drops every param and would just be noise.
    const samePage = next.pathname === last.pathname && next.pathname.startsWith("/jobs/");
    const changes = samePage ? diffParams(last.searchParams, next.searchParams) : [];
    last = next;
    if (changes.length > 0) console.table(changes);
  }, POLL_MS);
}
