import React, { useEffect, useState } from "react";
import { getLfSettings, type Preset } from "~/utils/linkedinFilter";
import { buildSearchUrl } from "~/utils/linkedinUrl";

/** Saved LinkedIn searches; a click opens the search in the current tab. */
export function LinkedInPresets() {
  const [presets, setPresets] = useState<Preset[]>([]);

  useEffect(() => {
    getLfSettings()
      .then((s) => setPresets(s.presets))
      .catch((error) => console.error("Snapkey: failed to load LinkedIn presets:", error));
  }, []);

  if (presets.length === 0) return null;

  const open = async (preset: Preset) => {
    const url = buildSearchUrl(preset.params);
    // tabs.update with a url needs no "tabs" permission; a new tab covers a window with no active tab.
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await (tab?.id !== undefined ? chrome.tabs.update(tab.id, { url }) : chrome.tabs.create({ url }));
    window.close();
  };

  return (
    <div className="sk-settings-group">
      <div className="sk-label">LinkedIn searches</div>
      <div className="sk-tag-list">
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="sk-btn sk-btn-sm sk-btn-soft"
            title={buildSearchUrl(preset.params)}
            onClick={() => open(preset).catch((error) => console.error("Snapkey: failed to open preset:", error))}
          >
            {preset.name}
          </button>
        ))}
      </div>
    </div>
  );
}
