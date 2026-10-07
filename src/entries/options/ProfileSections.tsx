import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CAREER_PROFILE_KEY,
  DEFAULT_CAREER_PROFILE,
  getCareerProfile,
  saveCareerProfile,
  type CareerProfile,
} from "~/utils/careerProfile";
import {
  ACCEPTED_DOCUMENT_TYPES,
  MAX_DOCUMENT_BYTES,
  getDocument,
  onDocumentsChanged,
  removeDocument,
  saveDocument,
  type DocumentSlot,
  type StoredDocument,
} from "~/utils/resumeStore";
import { Switch } from "~/components/controls";
import type { SettingsApi } from "~/components/settingsPanels";

type ProfileKey = keyof CareerProfile;
type FieldKind = "text" | "email" | "tel" | "url";

const PROFILE_FIELDS: { key: ProfileKey; label: string; kind: FieldKind; placeholder: string; wide?: boolean }[] = [
  { key: "firstName", label: "First name", kind: "text", placeholder: "Jane" },
  { key: "lastName", label: "Last name", kind: "text", placeholder: "Doe" },
  { key: "email", label: "Email", kind: "email", placeholder: "jane@example.com" },
  { key: "phone", label: "Phone", kind: "tel", placeholder: "+1 555 123 4567" },
  { key: "linkedin", label: "LinkedIn", kind: "url", placeholder: "https://linkedin.com/in/…", wide: true },
  { key: "website", label: "Website", kind: "url", placeholder: "https://example.com", wide: true },
  { key: "resumeFileName", label: "Resume file name", kind: "text", placeholder: "Jane_Doe_Resume.pdf", wide: true },
];

const SAVE_DEBOUNCE_MS = 800;

function validate(kind: FieldKind, value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "Enter a valid email address";
  if (kind === "tel" && !/^\+?[\d\s().-]{6,}$/.test(v)) return "Enter a valid phone number";
  if (kind === "url") {
    try {
      const url = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`);
      if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) throw new Error();
    } catch {
      return "Enter a valid URL";
    }
  }
  return null;
}

/** Add https:// to bare URLs like "example.com" once they're valid. */
function normalize(kind: FieldKind, value: string): string {
  const v = value.trim();
  if (kind === "url" && v && !/^[a-z]+:\/\//i.test(v) && !validate(kind, v)) return `https://${v}`;
  return v;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** Flash a "Saved" badge for a moment after each save. */
export function useSavedFlash() {
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (savedAt === null) return;
    setVisible(true);
    const t = window.setTimeout(() => setVisible(false), 2500);
    return () => window.clearTimeout(t);
  }, [savedAt]);
  return { markSaved: useCallback(() => setSavedAt(Date.now()), []), savedVisible: visible };
}

export function ProfileSection({ onSaved }: { onSaved: () => void }) {
  const [draft, setDraft] = useState<CareerProfile>(DEFAULT_CAREER_PROFILE);
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<ProfileKey, string>>>({});
  const [confirmReset, setConfirmReset] = useState(false);
  const saveTimerRef = useRef<number>();
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    getCareerProfile().then((p) => {
      setDraft(p);
      setLoaded(true);
    });
    // Pick up edits from elsewhere (e.g. a resume upload), unless the user has unsaved typing here.
    const onProfile = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== "sync" || !changes[CAREER_PROFILE_KEY] || saveTimerRef.current) return;
      setDraft({ ...DEFAULT_CAREER_PROFILE, ...(changes[CAREER_PROFILE_KEY].newValue ?? {}) });
    };
    chrome.storage.onChanged.addListener(onProfile);
    return () => {
      chrome.storage.onChanged.removeListener(onProfile);
      window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  /** Persist the draft, keeping the previously stored value for any invalid field. */
  const persist = useCallback(async () => {
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = undefined;
    const current = draftRef.current;
    const stored = await getCareerProfile();
    const next = { ...stored };
    const nextErrors: Partial<Record<ProfileKey, string>> = {};
    for (const f of PROFILE_FIELDS) {
      const err = validate(f.kind, current[f.key]);
      if (err) nextErrors[f.key] = err;
      else next[f.key] = normalize(f.kind, current[f.key]);
    }
    setErrors(nextErrors);
    if (PROFILE_FIELDS.some((f) => next[f.key] !== stored[f.key])) {
      await saveCareerProfile(next);
      onSaved();
    }
  }, [onSaved]);

  const handleChange = (key: ProfileKey, value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(persist, SAVE_DEBOUNCE_MS);
  };

  const handleBlur = (key: ProfileKey, kind: FieldKind) => {
    const updated = { ...draftRef.current, [key]: normalize(kind, draftRef.current[key]) };
    draftRef.current = updated;
    setDraft(updated);
    persist();
  };

  const handleReset = async () => {
    setConfirmReset(false);
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = undefined;
    // Keep the uploaded resume's name; it reflects a real file, not a default.
    const resume = await getDocument("resume");
    const next = { ...DEFAULT_CAREER_PROFILE, ...(resume ? { resumeFileName: resume.name } : {}) };
    await saveCareerProfile(next);
    setDraft(next);
    setErrors({});
    onSaved();
  };

  return (
    <div className="panel sk-card">
      <div className="profile-grid">
        {PROFILE_FIELDS.map((f) => (
          <label key={f.key} className={`field ${f.wide ? "wide" : ""}`}>
            <span className="sk-label">{f.label}</span>
            <input
              type={f.kind === "url" ? "text" : f.kind}
              inputMode={f.kind === "url" ? "url" : undefined}
              className={`sk-input ${errors[f.key] ? "invalid" : ""}`}
              value={draft[f.key]}
              placeholder={f.placeholder}
              disabled={!loaded}
              aria-invalid={!!errors[f.key]}
              onChange={(e) => handleChange(f.key, e.target.value)}
              onBlur={() => handleBlur(f.key, f.kind)}
            />
            {errors[f.key] ? (
              <span className="field-error">{errors[f.key]}</span>
            ) : (
              f.key === "resumeFileName" && <span className="sk-hint">Set automatically when you upload a resume.</span>
            )}
          </label>
        ))}
      </div>
      <div className="panel-footer">
        {confirmReset ? (
          <>
            <span className="confirm-text">Replace all fields with the defaults?</span>
            <button type="button" className="sk-btn sk-btn-sm" onClick={() => setConfirmReset(false)}>
              Cancel
            </button>
            <button type="button" className="sk-btn sk-btn-sm sk-btn-danger" onClick={handleReset}>
              Reset
            </button>
          </>
        ) : (
          <button
            type="button"
            className="sk-btn sk-btn-sm sk-btn-danger-ghost"
            onClick={() => setConfirmReset(true)}
            disabled={!loaded}
          >
            Reset to defaults
          </button>
        )}
      </div>
    </div>
  );
}

interface DocumentCardProps {
  slot: DocumentSlot;
  title: string;
  description: string;
  doc: StoredDocument | null;
  onUploaded?: (doc: StoredDocument) => void;
}

function DocumentCard({ slot, title, description, doc, onUploaded }: DocumentCardProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const accepted = ACCEPTED_DOCUMENT_TYPES.split(",").map((t) => t.trim().toLowerCase());

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
    if (!accepted.includes(ext)) {
      setError(`“${file.name}” isn't a supported file. Use ${accepted.join(", ")}.`);
      return;
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      setError(
        `“${file.name}” is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_DOCUMENT_BYTES)}. ` +
          "Try exporting a smaller PDF."
      );
      return;
    }
    setBusy(true);
    try {
      const saved = await saveDocument(slot, file);
      onUploaded?.(saved);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(
        /quota/i.test(msg) ? "Not enough extension storage for this file. Remove another document or use a smaller file." : msg
      );
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleRemove = async () => {
    setConfirmRemove(false);
    setError(null);
    await removeDocument(slot);
  };

  return (
    <div
      className={`doc-card sk-card ${dragging ? "dragging" : ""} ${doc ? "has-file" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        handleFile(e.dataTransfer.files[0]);
      }}
    >
      <div>
        <div className="doc-title">{title}</div>
        <p className="sk-hint">{description}</p>
      </div>

      {doc ? (
        <div className="doc-file">
          <div className="doc-icon">{doc.name.split(".").pop()?.toUpperCase().slice(0, 4)}</div>
          <div className="doc-meta">
            <a className="doc-name" href={doc.dataUrl} download={doc.name} title="Download">
              {doc.name}
            </a>
            <p className="sk-hint">
              {formatBytes(doc.size)} · Updated {formatDate(doc.updatedAt)}
            </p>
          </div>
        </div>
      ) : (
        <button type="button" className="doc-drop" onClick={() => inputRef.current?.click()} disabled={busy}>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 16V4m0 0L7 9m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{busy ? "Uploading…" : "Drop a file or click to choose"}</span>
          <span className="sk-hint">
            {accepted.join(" ")} · up to {formatBytes(MAX_DOCUMENT_BYTES)}
          </span>
        </button>
      )}

      {error && (
        <div className="doc-error" role="alert">
          {error}
        </div>
      )}

      <div className="doc-actions">
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_DOCUMENT_TYPES}
          hidden
          onChange={(e) => handleFile(e.target.files?.[0])}
        />
        {confirmRemove ? (
          <>
            <span className="confirm-text">Remove {title.toLowerCase()}?</span>
            <button type="button" className="sk-btn sk-btn-sm" onClick={() => setConfirmRemove(false)}>
              Cancel
            </button>
            <button type="button" className="sk-btn sk-btn-sm sk-btn-danger" onClick={handleRemove}>
              Remove
            </button>
          </>
        ) : (
          doc && (
            <>
              <button
                type="button"
                className="sk-btn sk-btn-sm sk-btn-soft"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
              >
                {busy ? "Uploading…" : "Replace"}
              </button>
              <button type="button" className="sk-btn sk-btn-sm sk-btn-danger-ghost" onClick={() => setConfirmRemove(true)}>
                Remove
              </button>
            </>
          )
        )}
      </div>
    </div>
  );
}

export function DocumentsSection({ settingsApi, onSaved }: { settingsApi: SettingsApi; onSaved: () => void }) {
  const [resume, setResume] = useState<StoredDocument | null>(null);
  const [coverLetter, setCoverLetter] = useState<StoredDocument | null>(null);
  const { settings, patch } = settingsApi;

  useEffect(() => {
    getDocument("resume").then(setResume);
    getDocument("coverLetter").then(setCoverLetter);
    return onDocumentsChanged((docs) => {
      setResume(docs.resume ?? null);
      setCoverLetter(docs.coverLetter ?? null);
    });
  }, []);

  const handleResumeUploaded = async (doc: StoredDocument) => {
    const profile = await getCareerProfile();
    await saveCareerProfile({ ...profile, resumeFileName: doc.name });
    onSaved();
  };

  return (
    <>
      <div className="panel sk-card">
        <div className="sk-row">
          <div>
            <div className="sk-row-title">Auto-attach resume</div>
            <p className="sk-hint">Attach these files to upload fields on application forms</p>
          </div>
          <Switch
            label="Auto-attach resume"
            checked={settings.autofillAttachFiles}
            onChange={(autofillAttachFiles) => patch({ autofillAttachFiles })}
          />
        </div>
      </div>
      <div className="doc-grid">
        <DocumentCard
          slot="resume"
          title="Resume"
          description="Attached to resume / CV upload fields"
          doc={resume}
          onUploaded={handleResumeUploaded}
        />
        <DocumentCard
          slot="coverLetter"
          title="Cover letter"
          description="Attached to cover letter upload fields"
          doc={coverLetter}
        />
      </div>
      <p className="sk-hint">Files are stored locally in this browser. They're only sent when a form you submit includes them.</p>
    </>
  );
}
