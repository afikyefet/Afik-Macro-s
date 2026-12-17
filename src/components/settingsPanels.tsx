import React, { useCallback, useEffect, useRef, useState } from "react";
import { BRAND } from "~/brand/tokens";
import {
  DEFAULT_SETTINGS,
  getSettings,
  onSettingsChanged,
  updateSettings,
  type AutocompleteTrigger,
  type AutofillFieldKey,
  type AutofillMode,
  type ExtensionSettings,
} from "~/utils/settings";
import { clearJobHistory, getJobHistory, onJobHistoryChanged, type JobHistory } from "~/utils/jobHistory";
import { ConfirmDialog, Segmented, Switch } from "./controls";

export const TRIGGER_OPTIONS: readonly { value: AutocompleteTrigger; label: string; pill: string; hint: string }[] = [
  { value: "focus", label: "On focus", pill: "On focus", hint: "Shows macros as soon as you click into a field." },
  { value: "typing", label: "While typing", pill: "While typing", hint: "Shows macros once you start typing in a field." },
  {
    value: "shortcut",
    label: BRAND.shortcutHint,
    pill: `${BRAND.shortcutHint} only`,
    hint: `Only opens when you press ${BRAND.shortcutHint} in a field.`,
  },
  { value: "off", label: "Off", pill: "Suggestions off", hint: "The suggestions popup never opens." },
];

export const AUTOFILL_MODE_OPTIONS: readonly { value: AutofillMode; label: string; hint: string }[] = [
  { value: "auto", label: "Auto", hint: "Fills matching form fields automatically." },
  { value: "ask", label: "Ask first", hint: "Asks before filling a detected form." },
  { value: "off", label: "Off", hint: "Never fills forms on its own. “Fill this page” still works." },
];

export const AUTOFILL_FIELDS: readonly { key: AutofillFieldKey; label: string }[] = [
  { key: "firstName", label: "First name" },
  { key: "lastName", label: "Last name" },
  { key: "fullName", label: "Full name" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "website", label: "Website" },
];

export type BlockListKey = "autocompleteBlockedSites" | "autofillBlockedSites";

export const normalizeHost = (host: string) =>
  host
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/^www\./, "");

/** Live settings with optimistic writes. */
export function useSettings(onError?: (message: string) => void) {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    getSettings().then(setSettings);
    return onSettingsChanged(setSettings);
  }, []);

  const patch = useCallback((p: Partial<ExtensionSettings>) => {
    setSettings((prev) => ({ ...prev, ...p }));
    updateSettings(p).catch((error) => {
      console.error("Error saving settings:", error);
      onErrorRef.current?.("Failed to save settings");
      getSettings().then(setSettings);
    });
  }, []);

  const setSiteBlocked = useCallback(
    (key: BlockListKey, host: string, blocked: boolean) => {
      const h = normalizeHost(host);
      if (!h) return;
      const list = settingsRef.current[key].filter((x) => x !== h);
      patch({ [key]: blocked ? [...list, h] : list });
    },
    [patch]
  );

  return { settings, patch, setSiteBlocked };
}

type SettingsApi = ReturnType<typeof useSettings>;

function BlockedSites({
  sites,
  onAdd,
  onRemove,
}: {
  sites: string[];
  onAdd: (host: string) => void;
  onRemove: (host: string) => void;
}) {
  const [value, setValue] = useState("");
  const add = () => {
    if (!normalizeHost(value)) return;
    onAdd(value);
    setValue("");
  };
  return (
    <div className="sk-blocked">
      <div className="sk-label">Disabled on</div>
      {sites.length === 0 ? (
        <p className="sk-hint">No sites. Add one below or use the toggles in the popup.</p>
      ) : (
        <ul className="sk-blocked-list">
          {sites.map((host) => (
            <li key={host} className="sk-chip">
              {host}
              <button
                type="button"
                className="sk-chip-remove"
                onClick={() => onRemove(host)}
                aria-label={`Re-enable on ${host}`}
                title={`Re-enable on ${host}`}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="sk-add-site">
        <input
          className="sk-input sk-input-sm"
          placeholder="example.com"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <button type="button" className="sk-btn sk-btn-sm" onClick={add} disabled={!normalizeHost(value)}>
          Add
        </button>
      </div>
    </div>
  );
}

export function SuggestionsSettings({ settings, patch, setSiteBlocked }: SettingsApi) {
  return (
    <div className="sk-settings-group">
      <div className="sk-label">Suggestions popup opens</div>
      <Segmented
        label="Suggestions popup opens"
        value={settings.autocompleteTrigger}
        options={TRIGGER_OPTIONS}
        onChange={(autocompleteTrigger) => patch({ autocompleteTrigger })}
      />
      <p className="sk-hint">{TRIGGER_OPTIONS.find((o) => o.value === settings.autocompleteTrigger)?.hint}</p>
      {settings.autocompleteTrigger === "typing" && (
        <div className="sk-row">
          <div>
            <div className="sk-row-title">Characters before opening</div>
            <p className="sk-hint">How much you type before suggestions appear</p>
          </div>
          <input
            type="number"
            className="sk-input sk-input-sm sk-number"
            min={1}
            max={10}
            value={settings.autocompleteMinChars}
            onChange={(e) => {
              const n = Math.round(Number(e.target.value));
              if (e.target.value !== "" && Number.isFinite(n)) {
                patch({ autocompleteMinChars: Math.min(10, Math.max(1, n)) });
              }
            }}
          />
        </div>
      )}
      <div className="sk-row">
        <div>
          <div className="sk-row-title">Inline ghost suggestions</div>
          <p className="sk-hint">Faded completion text; press Tab to accept</p>
        </div>
        <Switch
          label="Inline ghost suggestions"
          checked={settings.inlineSuggestions}
          onChange={(inlineSuggestions) => patch({ inlineSuggestions })}
        />
      </div>
      <BlockedSites
        sites={settings.autocompleteBlockedSites}
        onAdd={(h) => setSiteBlocked("autocompleteBlockedSites", h, true)}
        onRemove={(h) => setSiteBlocked("autocompleteBlockedSites", h, false)}
      />
    </div>
  );
}

export function AutofillSettings({ settings, patch, setSiteBlocked }: SettingsApi) {
  const off = settings.autofillMode === "off";
  return (
    <div className="sk-settings-group">
      <div className="sk-label">Profile autofill</div>
      <Segmented
        label="Profile autofill"
        value={settings.autofillMode}
        options={AUTOFILL_MODE_OPTIONS}
        onChange={(autofillMode) => patch({ autofillMode })}
      />
      <p className="sk-hint">{AUTOFILL_MODE_OPTIONS.find((o) => o.value === settings.autofillMode)?.hint}</p>

      <div className="sk-label">Fields to fill</div>
      <div className={`sk-field-grid ${off ? "disabled" : ""}`}>
        {AUTOFILL_FIELDS.map((f) => (
          <label key={f.key} className="sk-field-option">
            <input
              type="checkbox"
              className="sk-checkbox"
              checked={settings.autofillFields[f.key] !== false}
              disabled={off}
              onChange={(e) => patch({ autofillFields: { ...settings.autofillFields, [f.key]: e.target.checked } })}
            />
            {f.label}
          </label>
        ))}
      </div>

      <div className="sk-row">
        <div>
          <div className="sk-row-title">Don't overwrite filled fields</div>
          <p className="sk-hint">Leave anything you've already typed untouched</p>
        </div>
        <Switch
          label="Don't overwrite filled fields"
          checked={settings.autofillSkipFilled}
          disabled={off}
          onChange={(autofillSkipFilled) => patch({ autofillSkipFilled })}
        />
      </div>
      <div className="sk-row">
        <div>
          <div className="sk-row-title">Auto-attach resume</div>
          <p className="sk-hint">Attach your uploaded resume and cover letter to file fields</p>
        </div>
        <Switch
          label="Auto-attach resume"
          checked={settings.autofillAttachFiles}
          disabled={off}
          onChange={(autofillAttachFiles) => patch({ autofillAttachFiles })}
        />
      </div>
      <BlockedSites
        sites={settings.autofillBlockedSites}
        onAdd={(h) => setSiteBlocked("autofillBlockedSites", h, true)}
        onRemove={(h) => setSiteBlocked("autofillBlockedSites", h, false)}
      />
    </div>
  );
}

type JobColorKey = "jobHighlightViewedColor" | "jobHighlightAppliedColor";

export const JOB_COLOR_OPTIONS: readonly { key: JobColorKey; label: string; hint: string }[] = [
  { key: "jobHighlightViewedColor", label: "Viewed", hint: "Jobs you've opened" },
  { key: "jobHighlightAppliedColor", label: "Applied", hint: "Jobs you've applied to" },
];

/**
 * Color drafts so the preview follows the picker live. Saved once the pick settles:
 * dragging a color input fires dozens of events and sync storage caps writes per minute.
 */
function useColorDrafts(settings: ExtensionSettings, patch: SettingsApi["patch"]) {
  const [drafts, setDrafts] = useState<Partial<Record<JobColorKey, string>>>({});
  const pending = useRef<Partial<Record<JobColorKey, string>>>({});
  const timerRef = useRef<number>();
  const patchRef = useRef(patch);
  patchRef.current = patch;

  const flush = useCallback(() => {
    window.clearTimeout(timerRef.current);
    const changes = pending.current;
    pending.current = {};
    if (Object.keys(changes).length === 0) return;
    patchRef.current(changes);
    setDrafts({});
  }, []);

  // Save a pick still in flight when the section closes.
  useEffect(() => flush, [flush]);

  const setColor = useCallback(
    (key: JobColorKey, value: string) => {
      setDrafts((d) => ({ ...d, [key]: value }));
      pending.current[key] = value;
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(flush, 300);
    },
    [flush]
  );

  return { color: (key: JobColorKey) => drafts[key] ?? settings[key], setColor };
}

function JobPreview({ viewed, applied }: { viewed: string; applied: string }) {
  const rows = [
    { title: "Frontend Engineer", state: "Not opened", color: null },
    { title: "Full Stack Developer", state: "Viewed", color: viewed },
    { title: "Software Engineer", state: "Applied", color: applied },
  ];
  return (
    <div className="sk-job-preview" aria-hidden="true">
      {rows.map((row) => (
        <div
          key={row.state}
          className={`sk-job-card ${row.color ? "marked" : ""}`}
          style={row.color ? ({ "--sk-job-color": row.color } as React.CSSProperties) : undefined}
        >
          <span className="sk-job-logo" />
          <span>
            <span className="sk-job-title">{row.title}</span>
            <span className="sk-job-state">{row.state}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

const countStates = (history: JobHistory) => {
  const records = Object.values(history);
  return { viewed: records.filter((r) => r.state === "viewed").length, applied: records.filter((r) => r.state === "applied").length };
};

export function JobHighlightSettings({ settings, patch }: SettingsApi) {
  const off = !settings.jobHighlightEnabled;
  const { color, setColor } = useColorDrafts(settings, patch);
  const [counts, setCounts] = useState<{ viewed: number; applied: number } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    getJobHistory().then((h) => setCounts(countStates(h)));
    return onJobHistoryChanged((h) => setCounts(countStates(h)));
  }, []);

  const remembered = counts ? counts.viewed + counts.applied : 0;

  return (
    <div className="sk-settings-group">
      <div className="sk-row">
        <div>
          <div className="sk-row-title">Color-code job listings</div>
          <p className="sk-hint">Tint LinkedIn job cards you've already viewed or applied to</p>
        </div>
        <Switch
          label="Color-code job listings"
          checked={settings.jobHighlightEnabled}
          onChange={(jobHighlightEnabled) => patch({ jobHighlightEnabled })}
        />
      </div>

      <div className="sk-label">Colors</div>
      <div className={`sk-job-colors ${off ? "disabled" : ""}`}>
        <div className="sk-color-list">
          {JOB_COLOR_OPTIONS.map((o) => {
            const value = color(o.key);
            return (
              <div key={o.key} className="sk-color-row">
                <input
                  type="color"
                  className="sk-color"
                  value={value}
                  disabled={off}
                  onChange={(e) => setColor(o.key, e.target.value)}
                  aria-label={`${o.label} color`}
                />
                <div>
                  <div className="sk-row-title">{o.label}</div>
                  <p className="sk-hint">{o.hint}</p>
                </div>
                <code className="sk-color-value">{value}</code>
                {value !== DEFAULT_SETTINGS[o.key] && (
                  <button
                    type="button"
                    className="sk-btn sk-btn-ghost sk-btn-sm"
                    disabled={off}
                    onClick={() => setColor(o.key, DEFAULT_SETTINGS[o.key])}
                  >
                    Reset
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <JobPreview viewed={color("jobHighlightViewedColor")} applied={color("jobHighlightAppliedColor")} />
      </div>

      <div className="sk-label">History</div>
      <div className="sk-row">
        <p className="sk-hint">
          {counts === null
            ? "Loading…"
            : remembered === 0
              ? "No jobs remembered yet. Jobs you open or apply to on LinkedIn are remembered here."
              : `Remembering ${remembered} job${remembered === 1 ? "" : "s"}: ${counts.viewed} viewed, ${counts.applied} applied.`}{" "}
          LinkedIn's own “Viewed” and “Applied” labels are always colored too.
        </p>
        <button
          type="button"
          className="sk-btn sk-btn-sm"
          disabled={remembered === 0}
          onClick={() => setConfirmClear(true)}
        >
          Clear history
        </button>
      </div>

      {confirmClear && (
        <ConfirmDialog
          title="Clear job history"
          message={`Forget the ${remembered} job${remembered === 1 ? "" : "s"} Snapkey remembers? Jobs LinkedIn itself marks as viewed or applied stay colored.`}
          confirmLabel="Clear"
          onConfirm={() => {
            setConfirmClear(false);
            clearJobHistory().catch((error) => console.error("Error clearing job history:", error));
          }}
          onCancel={() => setConfirmClear(false)}
        />
      )}
    </div>
  );
}

export type { SettingsApi };
