/**
 * Job Tracker sync (docs: job-tracker/docs/shared-source-spec.md, Part B). Job Tracker's database is the source of
 * truth for what Afik applied to; Snapkey reads its applied index and reports applications to it.
 * All network calls run in the background service worker; content scripts only read the cached index.
 */

import { companyKey, roleKey } from "./companyKey";
import { getLfSettings } from "./linkedinFilter";
import { isAppliedStatus, type Tracker } from "./linkedinTracker";

export interface AppliedIndexItem {
  id: number;
  company: string;
  companyKey: string;
  role: string;
  status: string;
  first_applied: string;
  url: string;
  linkedinJobId: string;
}

export interface AppliedIndexCache {
  updatedAt: string | null;
  items: AppliedIndexItem[];
  /** Last successful fetch (ms). */
  fetchedAt: number;
  /** Set when the last fetch failed; the items are then the last good copy. */
  offlineSince?: number;
}

/** One item of POST /api/sync/applied. */
export interface SyncItem {
  company: string;
  role: string;
  url: string;
  linkedinJobId: string;
  appliedAt?: number;
  status: string;
}

export const JT_INDEX_KEY = "jt:appliedIndex";
export const JT_QUEUE_KEY = "jt:queue";
export const JT_MESSAGES = {
  /** Content script → background: a LinkedIn jobs page is open, refresh the index and send the queue. */
  PULL: "jt:pull",
  /** Content script → background: "Import all applied jobs" finished, send every applied job in the tracker. */
  PUSH_ALL: "jt:pushAll",
} as const;
export const JT_PULL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 5000;

export async function getAppliedIndex(): Promise<AppliedIndexCache | null> {
  const raw = await chrome.storage.local.get(JT_INDEX_KEY);
  return (raw[JT_INDEX_KEY] as AppliedIndexCache | undefined) ?? null;
}

export function onAppliedIndexChanged(cb: (index: AppliedIndexCache | null) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes[JT_INDEX_KEY]) cb((changes[JT_INDEX_KEY].newValue as AppliedIndexCache | undefined) ?? null);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

// ---- Matching (content script) ----

export type JtMatch = { kind: "job" | "company"; item: AppliedIndexItem };

interface Lookup {
  byJobId: Map<string, AppliedIndexItem>;
  byRole: Map<string, AppliedIndexItem>;
  /** Latest application per company. */
  byCompany: Map<string, AppliedIndexItem>;
}

const lookups = new WeakMap<AppliedIndexCache, Lookup>();

function lookup(index: AppliedIndexCache): Lookup {
  let found = lookups.get(index);
  if (found) return found;
  found = { byJobId: new Map(), byRole: new Map(), byCompany: new Map() };
  for (const item of index.items) {
    if (item.linkedinJobId) found.byJobId.set(item.linkedinJobId, item);
    // The server's key may include an alias Snapkey doesn't know, so the item answers to both.
    for (const key of new Set([item.companyKey, companyKey(item.company)])) {
      if (!key) continue;
      found.byRole.set(`${key}|${roleKey(item.role)}`, item);
      const latest = found.byCompany.get(key);
      if (!latest || item.first_applied > latest.first_applied) found.byCompany.set(key, item);
    }
  }
  lookups.set(index, found);
  return found;
}

/** This job in the index (by LinkedIn id, or company + title), else another application at its company. */
export function matchApplied(
  index: AppliedIndexCache | null,
  card: { jobId: string; company: string; title: string }
): JtMatch | null {
  if (!index) return null;
  const { byJobId, byRole, byCompany } = lookup(index);
  const key = companyKey(card.company);
  const job = byJobId.get(card.jobId) ?? (key ? byRole.get(`${key}|${roleKey(card.title)}`) : undefined);
  if (job) return { kind: "job", item: job };
  const other = key ? byCompany.get(key) : undefined;
  return other ? { kind: "company", item: other } : null;
}

// ---- Sync (background) ----

/** Jobs that reached an applied status (or moved within them) between two tracker states. */
export function appliedSyncItems(before: Tracker, after: Tracker): SyncItem[] {
  const items: SyncItem[] = [];
  for (const [id, job] of Object.entries(after)) {
    if (!isAppliedStatus(job.status) || job.status === before[id]?.status || !job.company.trim()) continue;
    items.push({ company: job.company, role: job.title, url: job.url, linkedinJobId: id, appliedAt: job.appliedAt, status: job.status });
  }
  return items;
}

/** Storage writes run one at a time: each is a read-modify-write. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task);
  chain = run.catch(() => undefined);
  return run;
}

async function getQueue(): Promise<SyncItem[]> {
  const raw = await chrome.storage.local.get(JT_QUEUE_KEY);
  return (raw[JT_QUEUE_KEY] as SyncItem[] | undefined) ?? [];
}

/** Adds items to the unsent queue (sync on only); a newer item for the same LinkedIn job replaces the older one. */
export function enqueueSync(items: SyncItem[]): Promise<void> {
  if (!items.length) return Promise.resolve();
  return serial(async () => {
    if (!(await getLfSettings()).jobTracker.enabled) return;
    const ids = new Set(items.map((i) => i.linkedinJobId));
    const queue = (await getQueue()).filter((i) => !ids.has(i.linkedinJobId));
    await chrome.storage.local.set({ [JT_QUEUE_KEY]: [...queue, ...items] });
  });
}

const endpoint = (base: string, path: string) => new URL(path, base).toString();

/** Sends the queue in one batch. Kept on network errors and 5xx; dropped on 4xx, which a retry can't fix. */
function flushQueue(base: string): Promise<void> {
  return serial(async () => {
    const sent = await getQueue();
    if (!sent.length) return;
    const res = await fetch(endpoint(base, "/api/sync/applied"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "snapkey", items: sent }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 500) throw new Error(`Job Tracker sync: HTTP ${res.status}`);
    if (!res.ok) console.error("Snapkey: Job Tracker rejected the sync batch, dropping it:", res.status, await res.text());
    // enqueueSync waits for this to finish, so the queue is still exactly what was sent.
    await chrome.storage.local.set({ [JT_QUEUE_KEY]: [] });
  });
}

async function pullIndex(base: string): Promise<void> {
  const cached = await getAppliedIndex();
  try {
    const res = await fetch(endpoint(base, "/api/applied-index"), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { updatedAt?: string | null; items?: unknown };
    if (!Array.isArray(body.items)) throw new Error("no items");
    const next: AppliedIndexCache = { updatedAt: body.updatedAt ?? null, items: body.items as AppliedIndexItem[], fetchedAt: Date.now() };
    await chrome.storage.local.set({ [JT_INDEX_KEY]: next });
  } catch {
    // Offline: keep the last good items, mark when it went offline (the popup shows one line; nothing on LinkedIn).
    if (cached?.offlineSince) return;
    await chrome.storage.local.set({ [JT_INDEX_KEY]: { updatedAt: null, items: [], fetchedAt: 0, ...cached, offlineSince: Date.now() } });
  }
}

/** Refresh the index and send the queue, when Job Tracker sync is on. Never throws. */
export async function syncJobTracker(): Promise<void> {
  const { jobTracker } = await getLfSettings();
  if (!jobTracker.enabled) return;
  await flushQueue(jobTracker.url).catch(() => undefined);
  await pullIndex(jobTracker.url);
}
