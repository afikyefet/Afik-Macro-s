/**
 * What Snapkey knows about a LinkedIn job beyond its card, by job id: description details (lf:d:<jobId>, written
 * here) and LLM scores (lf:llm:<jobId>, written by the background). Both are read in one storage call per scan, so
 * cards show years and scores after a reload without reopening the job or paying for a new LLM call.
 * Content-script side: never reads the API key, and description text is never stored.
 */

import { LF_LLM_CACHE_PREFIX, LF_MESSAGES, type JobDetails, type LlmResult, type ScoreJobRequest, type ScoreJobResponse } from "./linkedinFilter";

export const DETAILS_PREFIX = "lf:d:";
const SWEPT_KEY = "lf:cacheSweptAt";
const TTL_MS = 14 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface JobData {
  details?: JobDetails;
  llm?: LlmResult;
  /** An LLM score asked for from this page: still waiting, or why it failed. */
  scoring?: "pending" | { error: string };
}

const jobs = new Map<string, JobData>();
/** Ids whose storage entries were read (or are being read) this session. */
const looked = new Set<string>();

function entry(jobId: string): JobData {
  let data = jobs.get(jobId);
  if (!data) jobs.set(jobId, (data = {}));
  return data;
}

export const jobData = (jobId: string): JobData | undefined => jobs.get(jobId);

const fresh = (at: unknown, now: number) => typeof at === "number" && now - at < TTL_MS;

/** Reads the cache for ids not looked up yet, in one storage call. Resolves true when it found anything new. */
export async function loadJobData(ids: Iterable<string>, now = Date.now()): Promise<boolean> {
  const unknown = [...new Set(ids)].filter((id) => !looked.has(id));
  if (unknown.length === 0) return false;
  // Marked before the read so overlapping scans don't read the same ids again.
  unknown.forEach((id) => looked.add(id));
  let stored: Record<string, unknown>;
  try {
    stored = await chrome.storage.local.get(unknown.flatMap((id) => [DETAILS_PREFIX + id, LF_LLM_CACHE_PREFIX + id]));
  } catch (error) {
    unknown.forEach((id) => looked.delete(id));
    throw error;
  }
  let found = false;
  for (const id of unknown) {
    const details = stored[DETAILS_PREFIX + id] as JobDetails | undefined;
    const llm = stored[LF_LLM_CACHE_PREFIX + id] as { result?: LlmResult; at?: number } | undefined;
    const data = entry(id);
    // A job opened or scored while the read was in flight keeps its newer data.
    if (details && fresh(details.extractedAt, now) && !data.details) {
      data.details = details;
      found = true;
    }
    if (llm?.result && fresh(llm.at, now) && !data.llm) {
      data.llm = llm.result;
      found = true;
    }
  }
  return found;
}

/** Keeps freshly extracted details for this session and, for 14 days, in storage. */
export function saveDetails(details: JobDetails): Promise<void> {
  entry(details.jobId).details = details;
  return chrome.storage.local.set({ [DETAILS_PREFIX + details.jobId]: details });
}

/**
 * Drops expired details and LLM scores, at most once a day across tabs.
 * Lists keys only: reading every value would pull the LLM API key into the content script.
 */
export async function sweepJobData(now = Date.now()): Promise<void> {
  const { [SWEPT_KEY]: sweptAt } = await chrome.storage.local.get(SWEPT_KEY);
  if (typeof sweptAt === "number" && now - sweptAt < DAY_MS) return;
  await chrome.storage.local.set({ [SWEPT_KEY]: now });
  // shortcut: storage.getKeys needs Chrome 130+; older browsers skip the sweep and keep expired entries (~1 KB each).
  const local = chrome.storage.local as unknown as { getKeys?: () => Promise<string[]> };
  const keys = (await local.getKeys?.()) ?? [];
  const cacheKeys = keys.filter((key) => key.startsWith(DETAILS_PREFIX) || key.startsWith(LF_LLM_CACHE_PREFIX));
  if (cacheKeys.length === 0) return;
  const stored = await chrome.storage.local.get(cacheKeys);
  const expired = cacheKeys.filter((key) => {
    const value = stored[key] as { extractedAt?: number; at?: number } | undefined;
    return !fresh(key.startsWith(DETAILS_PREFIX) ? value?.extractedAt : value?.at, now);
  });
  if (expired.length > 0) await chrome.storage.local.remove(expired);
}

/**
 * Asks the background to score a job; the result lands in jobData(jobId).llm, a failure in .scoring.error.
 * A job already scored or waiting for its score isn't sent again.
 */
export async function requestScore(request: Omit<ScoreJobRequest, "type">): Promise<void> {
  const data = entry(request.jobId);
  if (data.llm || data.scoring === "pending") return;
  data.scoring = "pending";
  let response: ScoreJobResponse | undefined;
  try {
    response = await chrome.runtime.sendMessage({ type: LF_MESSAGES.SCORE_JOB, ...request } satisfies ScoreJobRequest);
  } catch {
    // The extension was reloaded or updated since this page loaded; its old content script can't reach it.
  }
  if (response?.ok) {
    data.llm = response.result;
    delete data.scoring;
  } else {
    data.scoring = { error: response?.message ?? "Couldn't reach Snapkey. Reload the page and try again." };
  }
}

/** Test-only: forget everything this session learned. */
export function resetJobData(): void {
  jobs.clear();
  looked.clear();
}
