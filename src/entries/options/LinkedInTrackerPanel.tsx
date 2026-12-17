import React, { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog, Segmented } from "~/components/controls";
import {
  getTracker,
  onTrackerChanged,
  removeTrackedJob,
  TRACKER_STATUSES,
  trackerToCsv,
  updateTrackedJob,
  type TrackedJob,
  type Tracker,
  type TrackerStatus,
} from "~/utils/linkedinTracker";

/** Jobs you've saved or applied to: status, notes and a CSV export. */

type Filter = TrackerStatus | "all";

const STATUS_LABEL: Record<TrackerStatus, string> = {
  saved: "Saved",
  applied: "Applied",
  interviewing: "Interviewing",
  rejected: "Rejected",
};
const FILTER_OPTIONS: readonly { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  ...TRACKER_STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] })),
];

const ellipsis: React.CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

function downloadCsv(jobs: TrackedJob[]): void {
  const url = URL.createObjectURL(new Blob([trackerToCsv(jobs)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `snapkey-linkedin-jobs-${new Date().toLocaleDateString("sv-SE")}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url));
}

/** Note input that saves when it loses focus, so typing doesn't write on every key. */
function NoteField({ note, onSave }: { note: string; onSave: (note: string) => void }) {
  const [draft, setDraft] = useState(note);
  useEffect(() => setDraft(note), [note]);
  return (
    <input
      className="sk-input sk-input-sm"
      aria-label="Note"
      placeholder="Note"
      value={draft}
      dir="auto"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== note && onSave(draft)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

export function LinkedInTrackerPanel({ onError, onSaved }: { onError: (message: string) => void; onSaved: () => void }) {
  const [tracker, setTracker] = useState<Tracker>({});
  const [filter, setFilter] = useState<Filter>("all");
  const [removing, setRemoving] = useState<string | null>(null);
  // The section passes fresh callbacks each render; a ref keeps the storage subscription from restarting.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    getTracker()
      .then(setTracker)
      .catch(() => onErrorRef.current("Couldn't load tracked jobs"));
    return onTrackerChanged(setTracker);
  }, []);

  const jobs = useMemo(
    () =>
      Object.entries(tracker)
        .filter(([, job]) => filter === "all" || job.status === filter)
        .sort(([, a], [, b]) => b.at - a.at),
    [tracker, filter]
  );

  const update = (jobId: string, patch: Partial<TrackedJob>) =>
    updateTrackedJob(jobId, patch).then(onSaved, () => onError("Couldn't save the job"));

  return (
    <div className="sk-settings-group">
      <div className="sk-row">
        <div>
          <div className="sk-row-title">Tracked jobs</div>
          <p className="sk-hint">
            Jobs you marked on LinkedIn, with their status and your notes. Kept on this device only. Jobs LinkedIn shows as
            applied are added by themselves; to pull in older applications, page through{" "}
            <a href="https://www.linkedin.com/jobs-tracker/?stage=applied" target="_blank" rel="noreferrer">
              LinkedIn's applied list
            </a>
            .
          </p>
        </div>
        <button
          type="button"
          className="sk-btn sk-btn-sm"
          disabled={jobs.length === 0}
          onClick={() => downloadCsv(jobs.map(([, job]) => job))}
          title="Download the jobs shown below as a CSV file"
        >
          Export CSV
        </button>
      </div>

      <Segmented label="Show jobs" value={filter} options={FILTER_OPTIONS} onChange={setFilter} />

      {jobs.length === 0 && (
        <p className="sk-hint">
          {filter === "all" ? "No tracked jobs yet. Mark a job's status from its card on LinkedIn." : "No jobs with this status."}
        </p>
      )}
      {jobs.map(([jobId, job]) => (
        <div key={jobId} className="sk-row">
          <div style={{ minWidth: 0, flex: 1, display: "grid", gap: 4 }}>
            <div className="sk-row-title" style={ellipsis} dir="auto">
              {job.url ? (
                <a href={job.url} target="_blank" rel="noreferrer">
                  {job.title || `Job ${jobId}`}
                </a>
              ) : (
                job.title || `Job ${jobId}`
              )}
            </div>
            <p className="sk-hint" style={ellipsis} dir="auto">
              {[job.company, job.score !== undefined && `score ${job.score}`, typeof job.yrs === "number" && `${job.yrs}+ yrs`]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <NoteField note={job.note} onSave={(note) => update(jobId, { note })} />
          </div>
          <div className="sk-inline">
            <select
              className="sk-select"
              aria-label={`Status of ${job.title || `job ${jobId}`}`}
              value={job.status}
              onChange={(e) => update(jobId, { status: e.target.value as TrackerStatus })}
            >
              {TRACKER_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABEL[status]}
                </option>
              ))}
            </select>
            <button type="button" className="sk-btn sk-btn-sm sk-btn-danger-ghost" onClick={() => setRemoving(jobId)}>
              Remove
            </button>
          </div>
        </div>
      ))}

      {removing && (
        <ConfirmDialog
          title="Remove tracked job?"
          message={`"${tracker[removing]?.title || `Job ${removing}`}" and its note will be removed from the tracker.`}
          confirmLabel="Remove"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const jobId = removing;
            setRemoving(null);
            removeTrackedJob(jobId).then(onSaved, () => onError("Couldn't remove the job"));
          }}
        />
      )}
    </div>
  );
}
