import React, { useEffect, useState } from "react";
import { Segmented, Switch } from "~/components/controls";
import {
  DEFAULT_LF_SETTINGS,
  getLfSettings,
  LF_LLM_KEY,
  onLfSettingsChanged,
  updateLfSettings,
  type LlmSettings,
} from "~/utils/linkedinFilter";
import { getLlmUsageToday, LLM_BUDGET_KEY } from "../background/llm";

const SCORE_OPTIONS = [
  { value: "click", label: "On click" },
  { value: "open", label: "When I open a job" },
] as const;

const MAX_BUDGET = 1000;

/** The stored key, shown only as its last 4 characters. */
async function readKeyTail(): Promise<string | null> {
  const key = (await chrome.storage.local.get(LF_LLM_KEY))[LF_LLM_KEY];
  return typeof key === "string" && key ? key.slice(-4) : null;
}

/** LLM scoring settings for the LinkedIn filter. The key is written here and read only by the background worker. */
export function LinkedInLlmPanel({ onError }: { onError?: (message: string) => void }) {
  const [llm, setLlm] = useState<LlmSettings>(DEFAULT_LF_SETTINGS.llm);
  const [keyTail, setKeyTail] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState("");
  const [model, setModel] = useState(llm.model);
  const [usage, setUsage] = useState(0);

  useEffect(() => {
    const load = () => {
      getLfSettings().then((s) => {
        setLlm(s.llm);
        setModel(s.llm.model);
      });
      readKeyTail().then(setKeyTail);
      getLlmUsageToday().then(setUsage);
    };
    load();
    const unsubscribe = onLfSettingsChanged((s) => setLlm(s.llm));
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== "local") return;
      if (changes[LF_LLM_KEY]) readKeyTail().then(setKeyTail);
      if (changes[LLM_BUDGET_KEY]) getLlmUsageToday().then(setUsage);
    };
    chrome.storage.onChanged.addListener(onStorage);
    return () => {
      unsubscribe();
      chrome.storage.onChanged.removeListener(onStorage);
    };
  }, []);

  const fail = (message: string) => (error: unknown) => {
    console.error(message, error);
    onError?.(message);
  };

  const patch = (change: Partial<LlmSettings>) => {
    setLlm((current) => ({ ...current, ...change }));
    // Read fresh settings so other panels' edits made meanwhile aren't overwritten.
    getLfSettings()
      .then((s) => updateLfSettings({ llm: { ...s.llm, ...change } }))
      .catch(fail("Couldn't save LLM settings."));
  };

  const saveKey = () => {
    const key = keyDraft.trim();
    if (!key) return;
    chrome.storage.local
      .set({ [LF_LLM_KEY]: key })
      .then(() => setKeyDraft(""))
      .catch(fail("Couldn't save the API key."));
  };

  const removeKey = () => {
    chrome.storage.local.remove(LF_LLM_KEY).catch(fail("Couldn't remove the API key."));
  };

  const saveModel = () => {
    const next = model.trim();
    if (next && next !== llm.model) patch({ model: next });
    else setModel(llm.model);
  };

  return (
    <div className="sk-settings-group">
      <div className="sk-row">
        <div>
          <div className="sk-row-title">Score jobs with Claude</div>
          <p className="sk-hint">
            Sends the job text and your filter profile to Anthropic with your own API key. Off by default.
          </p>
        </div>
        <Switch label="Score jobs with Claude" checked={llm.enabled} onChange={(enabled) => patch({ enabled })} />
      </div>

      <div className="sk-label">Anthropic API key</div>
      {keyTail ? (
        <div className="sk-row">
          <p className="sk-hint">Key saved, ending in …{keyTail}</p>
          <button type="button" className="sk-btn sk-btn-sm sk-btn-ghost" onClick={removeKey}>
            Remove
          </button>
        </div>
      ) : (
        <p className="sk-hint">No key saved.</p>
      )}
      <div className="sk-add-site">
        <input
          type="password"
          className="sk-input sk-input-sm"
          placeholder={keyTail ? "Replace key" : "sk-ant-…"}
          aria-label="Anthropic API key"
          autoComplete="off"
          spellCheck={false}
          value={keyDraft}
          onChange={(e) => setKeyDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && saveKey()}
        />
        <button type="button" className="sk-btn sk-btn-sm" onClick={saveKey} disabled={!keyDraft.trim()}>
          Save key
        </button>
      </div>
      <p className="sk-hint">Stored only on this device. Only Snapkey's background worker reads it; LinkedIn pages never see it.</p>

      <div className="sk-row">
        <div>
          <div className="sk-row-title">Model</div>
          <p className="sk-hint">Default {DEFAULT_LF_SETTINGS.llm.model}</p>
        </div>
        <input
          className="sk-input sk-input-sm"
          aria-label="Model"
          spellCheck={false}
          value={model}
          onChange={(e) => setModel(e.target.value)}
          onBlur={saveModel}
          onKeyDown={(e) => e.key === "Enter" && saveModel()}
        />
      </div>

      <div className="sk-row">
        <div>
          <div className="sk-row-title">Daily budget</div>
          <p className="sk-hint">
            Max calls per day. Used today: {usage} / {llm.dailyBudget}
          </p>
        </div>
        <input
          type="number"
          className="sk-input sk-input-sm sk-number"
          aria-label="Daily budget"
          min={1}
          max={MAX_BUDGET}
          value={llm.dailyBudget}
          onChange={(e) => {
            const n = Math.round(Number(e.target.value));
            if (e.target.value !== "" && Number.isFinite(n)) patch({ dailyBudget: Math.min(MAX_BUDGET, Math.max(1, n)) });
          }}
        />
      </div>

      <div className="sk-label">Score a job</div>
      <Segmented
        label="Score a job"
        value={llm.autoScore ? "open" : "click"}
        options={SCORE_OPTIONS}
        onChange={(value) => patch({ autoScore: value === "open" })}
      />
      <p className="sk-hint">
        {llm.autoScore
          ? "Every job you open is scored once and cached for 14 days. Uses more of the budget."
          : "Jobs are scored only when you click Score on the job's badge."}
      </p>
    </div>
  );
}
