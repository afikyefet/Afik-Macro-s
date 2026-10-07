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
import { Segmented, Switch } from "./controls";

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

export type { SettingsApi };
