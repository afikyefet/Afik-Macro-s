/**
 * LinkedIn jobs the user has viewed or applied to, keyed by LinkedIn job id.
 * Kept in chrome.storage.local (not sync): it grows with every job opened.
 */

export type JobState = "viewed" | "applied";

export interface JobRecord {
  state: JobState;
  /** When this state was recorded (ms). */
  at: number;
}

export type JobHistory = Record<string, JobRecord>;

export const JOB_HISTORY_KEY = "snapkey:linkedinJobs";
/** Past this many jobs the oldest viewed entries are dropped first, then the oldest applied ones. */
const MAX_JOBS = 5000;

const RANK: Record<JobState, number> = { viewed: 1, applied: 2 };

export const isLinkedInHost = (hostname: string) => /(^|\.)linkedin\.com$/i.test(hostname);

/** True when `next` adds information over `current`; applied never goes back to viewed. */
export function isUpgrade(current: JobState | null | undefined, next: JobState): boolean {
  return !current || RANK[next] > RANK[current];
}

export function strongestState(...states: (JobState | null | undefined)[]): JobState | null {
  let best: JobState | null = null;
  for (const state of states) if (state && isUpgrade(best, state)) best = state;
  return best;
}

export async function getJobHistory(): Promise<JobHistory> {
  const raw = await chrome.storage.local.get(JOB_HISTORY_KEY);
  return (raw[JOB_HISTORY_KEY] as JobHistory | undefined) ?? {};
}

/** Writes run one at a time: each is a read-modify-write, so overlapping calls would drop each other's states. */
let writeQueue: Promise<void> = Promise.resolve();

/**
 * Merge new states into the stored history. Only upgrades are written.
 * Serialized within one page; two tabs writing at the same instant can still drop a state.
 */
export function recordJobStates(updates: Record<string, JobState>): Promise<void> {
  const run = writeQueue.then(() => writeJobStates(updates));
  writeQueue = run.catch(() => undefined);
  return run;
}

async function writeJobStates(updates: Record<string, JobState>): Promise<void> {
  const history = await getJobHistory();
  const now = Date.now();
  let changed = false;
  for (const [id, state] of Object.entries(updates)) {
    if (!isUpgrade(history[id]?.state, state)) continue;
    history[id] = { state, at: now };
    changed = true;
  }
  if (!changed) return;

  const ids = Object.keys(history);
  if (ids.length > MAX_JOBS) {
    ids
      .sort((a, b) => RANK[history[a].state] - RANK[history[b].state] || history[a].at - history[b].at)
      .slice(0, ids.length - MAX_JOBS)
      .forEach((id) => delete history[id]);
  }
  await chrome.storage.local.set({ [JOB_HISTORY_KEY]: history });
}

export async function clearJobHistory(): Promise<void> {
  await chrome.storage.local.remove(JOB_HISTORY_KEY);
}

export function onJobHistoryChanged(cb: (history: JobHistory) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== "local" || !changes[JOB_HISTORY_KEY]) return;
    cb((changes[JOB_HISTORY_KEY].newValue as JobHistory | undefined) ?? {});
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
