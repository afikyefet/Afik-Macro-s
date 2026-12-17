import React, { useEffect, useState } from "react";
import { ConfirmDialog, type ToastType } from "~/components/controls";
import { getLfSettings, onLfSettingsChanged, updateLfSettings, type Preset } from "~/utils/linkedinFilter";
import { buildKeywords, buildSearchUrl, URL_PARAMS } from "~/utils/linkedinUrl";

/** Saved LinkedIn searches: LinkedIn's own URL filters, opened from here or from the popup. */

type ShowToast = (message: string, type?: ToastType) => void;

const splitTerms = (text: string) =>
  text
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

const stack: React.CSSProperties = { display: "grid", gap: 6 };
const fieldset: React.CSSProperties = { ...stack, border: 0, margin: 0, padding: 0, minWidth: 0 };
const urlText: React.CSSProperties = { wordBreak: "break-all" };

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div style={stack}>
      <label className="sk-label" htmlFor={id}>
        {label}
      </label>
      {children}
    </div>
  );
}

/** Options of a fixed-value param, plus the stored value when it's a custom one (f_TPR takes any rN). */
function valueOptions(param: string, current: string, empty: string) {
  const values: Record<string, string> = { "": empty, ...URL_PARAMS[param].values };
  if (current && !(current in values)) values[current] = current;
  return Object.entries(values).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));
}

function PresetEditor({
  draft,
  onChange,
  onSave,
  onCancel,
}: {
  draft: Preset;
  onChange: (draft: Preset) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const [builder, setBuilder] = useState({ titleVariants: "", include: "", exclude: "" });
  const params = draft.params;
  const set = (key: string, value: string) => onChange({ ...draft, params: { ...params, [key]: value } });
  const toggle = (key: string, value: string, on: boolean) => {
    const rest = (params[key] ?? "").split(",").filter((v) => v && v !== value);
    set(key, (on ? [...rest, value] : rest).sort().join(","));
  };
  const built = buildKeywords({
    titleVariants: splitTerms(builder.titleVariants),
    include: splitTerms(builder.include),
    exclude: splitTerms(builder.exclude),
  });
  const url = buildSearchUrl(params);

  return (
    <div className="sk-settings-group">
      <Field id="lf-preset-name" label="Name">
        <input
          id="lf-preset-name"
          className="sk-input"
          value={draft.name}
          placeholder="TLV · last 24h · newest"
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
        />
      </Field>

      <Field id="lf-preset-keywords" label="Keywords">
        <textarea
          id="lf-preset-keywords"
          className="sk-input"
          rows={2}
          value={params.keywords ?? ""}
          placeholder='("full stack" OR frontend) NOT (senior OR lead)'
          onChange={(e) => set("keywords", e.target.value)}
        />
        <p className="sk-hint">Boolean search: AND, OR, NOT, "quotes" and parentheses. Or build it below.</p>
      </Field>

      <fieldset style={fieldset}>
        <legend className="sk-label">Keyword builder (comma-separated)</legend>
        {(
          [
            ["titleVariants", "Title variants (any)", "full stack, fullstack, full-stack"],
            ["include", "Must mention (any)", "react, angular"],
            ["exclude", "Exclude", "senior, lead, java, .net"],
          ] as const
        ).map(([key, label, placeholder]) => (
          <input
            key={key}
            className="sk-input sk-input-sm"
            aria-label={label}
            placeholder={`${label}: ${placeholder}`}
            value={builder[key]}
            onChange={(e) => setBuilder({ ...builder, [key]: e.target.value })}
          />
        ))}
        {built && <p className="sk-hint" style={urlText}>{built}</p>}
        <div className="sk-inline">
          <button type="button" className="sk-btn sk-btn-sm" disabled={!built} onClick={() => set("keywords", built)}>
            Use as keywords
          </button>
        </div>
      </fieldset>

      <Field id="lf-preset-location" label="Location">
        <input
          id="lf-preset-location"
          className="sk-input"
          value={params.location ?? ""}
          placeholder="Tel Aviv"
          onChange={(e) => set("location", e.target.value)}
        />
      </Field>

      <div className="sk-inline">
        <Field id="lf-preset-posted" label="Posted">
          <select
            id="lf-preset-posted"
            className="sk-select"
            value={params.f_TPR ?? ""}
            onChange={(e) => set("f_TPR", e.target.value)}
          >
            {valueOptions("f_TPR", params.f_TPR ?? "", "Any time")}
          </select>
        </Field>
        <Field id="lf-preset-sort" label="Sort">
          <select
            id="lf-preset-sort"
            className="sk-select"
            value={params.sortBy ?? ""}
            onChange={(e) => set("sortBy", e.target.value)}
          >
            {valueOptions("sortBy", params.sortBy ?? "", "Default")}
          </select>
        </Field>
      </div>

      {(["f_WT", "f_E", "f_JT"] as const).map((param) => (
        <fieldset key={param} style={fieldset}>
          <legend className="sk-label">{URL_PARAMS[param].label}</legend>
          <div className="sk-field-grid">
            {Object.entries(URL_PARAMS[param].values ?? {}).map(([value, label]) => (
              <label key={value} className="sk-field-option">
                <input
                  type="checkbox"
                  className="sk-checkbox"
                  checked={(params[param] ?? "").split(",").includes(value)}
                  onChange={(e) => toggle(param, value, e.target.checked)}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      <label className="sk-field-option">
        <input
          type="checkbox"
          className="sk-checkbox"
          checked={params.f_AL === "true"}
          onChange={(e) => set("f_AL", e.target.checked ? "true" : "")}
        />
        Easy Apply only
      </label>

      <div style={stack}>
        <div className="sk-label">LinkedIn URL</div>
        <p className="sk-hint" style={urlText}>
          {url}
        </p>
        <p className="sk-hint">LinkedIn shows at most ~1,000 results per search, so narrow presets beat broad ones.</p>
      </div>

      <div className="sk-inline">
        <button type="button" className="sk-btn sk-btn-primary" onClick={onSave} disabled={!draft.name.trim()}>
          Save preset
        </button>
        <a className="sk-btn" href={url} target="_blank" rel="noreferrer">
          Open
        </a>
        <button type="button" className="sk-btn sk-btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function LinkedInPresetsPanel({ showToast }: { showToast: ShowToast }) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [draft, setDraft] = useState<Preset | null>(null);
  const [deleting, setDeleting] = useState<Preset | null>(null);

  useEffect(() => {
    getLfSettings()
      .then((s) => setPresets(s.presets))
      .catch(() => showToast("Couldn't load presets", "negative"));
    return onLfSettingsChanged((s) => setPresets(s.presets));
  }, [showToast]);

  const save = async (next: Preset[], message: string): Promise<boolean> => {
    try {
      await updateLfSettings({ presets: next });
      setPresets(next);
      showToast(message, "positive");
      return true;
    } catch {
      showToast("Couldn't save presets", "negative");
      return false;
    }
  };

  const saveDraft = async () => {
    if (!draft?.name.trim()) return;
    const params = Object.fromEntries(Object.entries(draft.params).filter(([, v]) => v.trim()));
    const clean: Preset = { ...draft, name: draft.name.trim(), params };
    const next = presets.some((p) => p.id === clean.id)
      ? presets.map((p) => (p.id === clean.id ? clean : p))
      : [...presets, clean];
    if (await save(next, "Preset saved")) setDraft(null);
  };

  return (
    <div className="sk-settings-group">
      <div className="sk-row">
        <div>
          <div className="sk-row-title">Search presets</div>
          <p className="sk-hint">Saved LinkedIn searches with LinkedIn's own filters. Open them here or from the popup.</p>
        </div>
        <button
          type="button"
          className="sk-btn sk-btn-sm"
          onClick={() => setDraft({ id: crypto.randomUUID(), name: "", params: {} })}
        >
          New preset
        </button>
      </div>

      {presets.length === 0 && !draft && <p className="sk-hint">No presets yet.</p>}
      {presets.map((preset) => (
        <div key={preset.id} className="sk-row">
          <div style={{ minWidth: 0 }}>
            <div className="sk-row-title">{preset.name}</div>
            <p className="sk-hint" style={urlText}>
              {buildSearchUrl(preset.params)}
            </p>
          </div>
          <div className="sk-inline">
            <a className="sk-btn sk-btn-sm" href={buildSearchUrl(preset.params)} target="_blank" rel="noreferrer">
              Open
            </a>
            <button
              type="button"
              className="sk-btn sk-btn-sm sk-btn-ghost"
              onClick={() => setDraft({ ...preset, params: { ...preset.params } })}
            >
              Edit
            </button>
            <button type="button" className="sk-btn sk-btn-sm sk-btn-danger-ghost" onClick={() => setDeleting(preset)}>
              Delete
            </button>
          </div>
        </div>
      ))}

      {draft && <PresetEditor draft={draft} onChange={setDraft} onSave={saveDraft} onCancel={() => setDraft(null)} />}

      {deleting && (
        <ConfirmDialog
          title="Delete preset?"
          message={`"${deleting.name}" will be removed.`}
          confirmLabel="Delete"
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            const target = deleting;
            setDeleting(null);
            if (await save(presets.filter((p) => p.id !== target.id), "Preset deleted")) {
              if (draft?.id === target.id) setDraft(null);
            }
          }}
        />
      )}
    </div>
  );
}
