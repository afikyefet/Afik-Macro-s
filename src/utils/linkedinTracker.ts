/**
 * Personal job tracker: a status and note per LinkedIn job, plus what the CSV export needs.
 * chrome.storage.local only: sync storage holds Snapkey's small settings, and the tracker would
 * outgrow sync's quotas (8 KB per item, 100 KB in total).
 */

import { recordJobStates } from "./jobHistory";

export const TRACKER_STATUSES = ["saved", "applied", "interviewing", "rejected"] as const;
export type TrackerStatus = (typeof TRACKER_STATUSES)[number];

export interface TrackedJob {
  status: TrackerStatus;
  note: string;
  title: string;
  company: string;
  url: string;
  /** When the status last changed (ms). */
  at: number;
  /** First time the job reached an applied status (ms); kept through interviewing/rejected for the company rule. */
  appliedAt?: number;
  /** Snapshots for the CSV, taken when the job was tracked. */
  score?: number;
  yrs?: number | null;
  missingMustHaves?: string[];
}

/** Keyed by LinkedIn job id. */
export type Tracker = Record<string, TrackedJob>;

export const TRACKER_KEY = "lf:tracker";

/** Interviewing and rejected only happen after applying. */
const APPLIED_STATUSES: ReadonlySet<TrackerStatus> = new Set(["applied", "interviewing", "rejected"]);
const DAY_MS = 24 * 60 * 60 * 1000;

export async function getTracker(): Promise<Tracker> {
  const raw = await chrome.storage.local.get(TRACKER_KEY);
  return (raw[TRACKER_KEY] as Tracker | undefined) ?? {};
}

/** Writes run one at a time: each is a read-modify-write, so overlapping calls would drop each other's changes. */
let writeQueue: Promise<void> = Promise.resolve();

function write(change: (tracker: Tracker) => boolean): Promise<void> {
  const run = writeQueue.then(async () => {
    const tracker = await getTracker();
    if (change(tracker)) await chrome.storage.local.set({ [TRACKER_KEY]: tracker });
  });
  writeQueue = run.catch(() => undefined);
  return run;
}

/**
 * Track a job or change it (status, note, snapshot fields). A new job starts as "saved".
 * An applied status also goes into Snapkey's job history, so the card tint agrees with the tracker.
 */
export async function updateTrackedJob(
  jobId: string,
  patch: Partial<Omit<TrackedJob, "at" | "appliedAt">>
): Promise<void> {
  const now = Date.now();
  let applied = false;
  await write((tracker) => {
    const current = tracker[jobId] as TrackedJob | undefined;
    const base: TrackedJob = current ?? { status: "saved", note: "", title: "", company: "", url: "", at: now };
    const next: TrackedJob = { ...base, ...patch };
    const statusChanged = !current || next.status !== current.status;
    if (statusChanged) next.at = now;
    if (APPLIED_STATUSES.has(next.status)) {
      next.appliedAt ??= now;
      applied = statusChanged;
    }
    tracker[jobId] = next;
    return true;
  });
  if (applied) await recordJobStates({ [jobId]: "applied" });
}

export function removeTrackedJob(jobId: string): Promise<void> {
  return write((tracker) => {
    if (!(jobId in tracker)) return false;
    delete tracker[jobId];
    return true;
  });
}

export function onTrackerChanged(cb: (tracker: Tracker) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes[TRACKER_KEY]) cb((changes[TRACKER_KEY].newValue as Tracker | undefined) ?? {});
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Legal-form suffixes that vary between listings of the same company. */
const COMPANY_SUFFIX = /[\s,]*(?:\b(?:ltd|limited|inc|incorporated|llc|corp|corporation|co|plc|gmbh)\b\.?|בע["״']?מ)$/;

/** "GreenVibe Technologies LTD" and "greenvibe technologies, ltd." → "greenvibe technologies". */
export function normalizeCompany(name: string): string {
  let out = name.toLowerCase().replace(/\s+/g, " ").trim();
  for (let prev = ""; prev !== out; ) {
    prev = out;
    out = out.replace(COMPANY_SUFFIX, "").trim();
  }
  return out;
}

/** Normalized company → latest applied time. Cached per tracker object, which each storage change replaces. */
const companyIndexes = new WeakMap<Tracker, Map<string, number>>();

function companyIndex(tracker: Tracker): Map<string, number> {
  let index = companyIndexes.get(tracker);
  if (!index) {
    index = new Map();
    for (const job of Object.values(tracker)) {
      const company = normalizeCompany(job.company);
      if (!company || job.appliedAt === undefined) continue;
      index.set(company, Math.max(job.appliedAt, index.get(company) ?? 0));
    }
    companyIndexes.set(tracker, index);
  }
  return index;
}

/** appliedCompany rule: did the user apply to any job at this company in the last `days` days? */
export function companyAppliedWithin(tracker: Tracker, company: string, days: number, now = Date.now()): boolean {
  const key = normalizeCompany(company);
  const at = key ? companyIndex(tracker).get(key) : undefined;
  return at !== undefined && now - at <= days * DAY_MS;
}

const CSV_COLUMNS = ["title", "company", "url", "score", "yrs", "missing must-haves", "status", "note"];

/** RFC 4180 quoting; cells that Sheets/Excel would run as a formula get a leading apostrophe. */
function csvCell(value: unknown): string {
  let text = value === undefined || value === null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV with a UTF-8 BOM, so Sheets and Excel keep Hebrew intact. */
export function trackerToCsv(jobs: TrackedJob[]): string {
  const rows = [
    CSV_COLUMNS,
    ...jobs.map((job) => [
      job.title,
      job.company,
      job.url,
      job.score,
      job.yrs,
      (job.missingMustHaves ?? []).join("; "),
      job.status,
      job.note,
    ]),
  ];
  return "﻿" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
