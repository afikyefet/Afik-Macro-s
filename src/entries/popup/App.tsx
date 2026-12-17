import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Macro } from "~/types/macro";
import { BRAND } from "~/brand/tokens";
import { deleteMacro, getAllMacros, getAllTags, incrementMacroUsage } from "~/utils/storage";
import { processMacroVariables } from "~/utils/variables";
import { isSiteBlocked } from "~/utils/settings";
import { isLinkedInHost } from "~/utils/jobHistory";
import { LinkedInPresets } from "./LinkedInPresets";
import { getLfSettings, LF_MESSAGES, onLfSettingsChanged, updateLfSettings, type FilterStats } from "~/utils/linkedinFilter";
import { getAppliedIndex } from "~/utils/jobTracker";
import { CAREER_AUTOFILL_MESSAGES, type CareerAutofillFillResponse } from "~/utils/careerProfile";
import { Brand, ConfirmDialog, Kbd, Switch, useToast } from "~/components/controls";
import { MacroEditor } from "~/components/MacroEditor";
import { TRIGGER_OPTIONS, normalizeHost, useSettings } from "~/components/settingsPanels";
import { openOptions } from "~/components/openOptions";
import "./App.css";

type SortOrder = "usage" | "recent" | "alphabetical";

const isTypingTarget = (el: EventTarget | null) =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;

function App() {
  const [macros, setMacros] = useState<Macro[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [sortOrder, setSortOrder] = useState<SortOrder>("alphabetical");
  const [selectedIndex, setSelectedIndex] = useState(0);
  // undefined = closed, null = new macro
  const [editing, setEditing] = useState<Macro | null | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<Macro | null>(null);
  const [currentHost, setCurrentHost] = useState<string | null>(null);
  const [activeTabId, setActiveTabId] = useState<number | null>(null);
  const [isFilling, setIsFilling] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const { showToast, toastNode } = useToast();
  const { settings, patch, setSiteBlocked } = useSettings((msg) => showToast(msg, "negative"));
  const modalOpen = editing !== undefined || deleteTarget !== null;
  // null until loaded
  const [filterEnabled, setFilterEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    getLfSettings().then((s) => setFilterEnabled(s.enabled));
    return onLfSettingsChanged((s) => setFilterEnabled(s.enabled));
  }, []);

  const [filterStats, setFilterStats] = useState<FilterStats | null>(null);
  const [jtOffline, setJtOffline] = useState(false);

  useEffect(() => {
    Promise.all([getLfSettings(), getAppliedIndex()]).then(([s, index]) => setJtOffline(s.jobTracker.enabled && !!index?.offlineSince));
  }, []);

  useEffect(() => {
    setFilterStats(null);
    if (activeTabId === null || !filterEnabled || !currentHost || !isLinkedInHost(currentHost)) return;
    // Only LinkedIn job pages answer; elsewhere, or before the content script loads, there's nothing to show.
    chrome.tabs
      .sendMessage(activeTabId, { type: LF_MESSAGES.STATS }, { frameId: 0 })
      .then((stats: FilterStats | undefined) => setFilterStats(stats ?? null))
      .catch(() => undefined);
  }, [activeTabId, currentHost, filterEnabled]);

  const setFilter = (enabled: boolean) => {
    setFilterEnabled(enabled);
    updateLfSettings({ enabled }).catch((error) => {
      console.error("Error saving job filter settings:", error);
      showToast("Failed to save settings", "negative");
      setFilterEnabled(!enabled);
    });
  };

  const loadMacros = useCallback(async () => {
    const [m, t] = await Promise.all([getAllMacros(), getAllTags()]);
    setMacros(m);
    setAllTags(t);
  }, []);

  useEffect(() => {
    loadMacros();
    const onChange = (_: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local") loadMacros();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, [loadMacros]);

  useEffect(() => {
    // Popups sometimes ignore autoFocus while the window is still opening.
    const t = window.setTimeout(() => searchInputRef.current?.focus(), 60);
    chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (tab?.id !== undefined) setActiveTabId(tab.id);
      try {
        const url = new URL(tab?.url ?? "");
        if (url.protocol === "http:" || url.protocol === "https:") setCurrentHost(normalizeHost(url.hostname));
      } catch {
        // chrome://, new tab, etc. have no usable hostname
      }
    });
    return () => window.clearTimeout(t);
  }, []);

  const filteredMacros = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = macros.filter(
      (m) =>
        (q === "" || m.name.toLowerCase().includes(q) || m.content.toLowerCase().includes(q)) &&
        selectedTags.every((t) => m.tags.includes(t))
    );
    return filtered.sort((a, b) => {
      if (q) {
        // Name matches first while searching, so Enter picks the obvious one.
        const rank = (m: Macro) => (m.name.toLowerCase().startsWith(q) ? 0 : m.name.toLowerCase().includes(q) ? 1 : 2);
        const diff = rank(a) - rank(b);
        if (diff) return diff;
      }
      if (sortOrder === "usage") return (b.usageCount || 0) - (a.usageCount || 0);
      if (sortOrder === "recent") return (b.lastUsed || b.createdAt) - (a.lastUsed || a.createdAt);
      return a.name.localeCompare(b.name);
    });
  }, [macros, searchQuery, selectedTags, sortOrder]);

  useEffect(() => setSelectedIndex(0), [searchQuery, selectedTags, sortOrder]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${selectedIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const handleCopyMacro = useCallback(
    async (macro: Macro) => {
      try {
        await navigator.clipboard.writeText(await processMacroVariables(macro.content));
        await incrementMacroUsage(macro.id);
        showToast(`Copied “${macro.name}”`, "positive");
      } catch (error) {
        console.error("Error copying macro:", error);
        showToast("Failed to copy macro to clipboard", "negative");
      }
    },
    [showToast]
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (modalOpen) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setEditing(null);
        return;
      }
      if ((mod && e.key.toLowerCase() === "f") || (e.key === "/" && !isTypingTarget(e.target))) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      if (e.key === "Escape" && searchQuery) {
        e.preventDefault();
        setSearchQuery("");
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, filteredMacros.length - 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
        return;
      }
      const selected = filteredMacros[selectedIndex];
      if (!selected) return;
      if (e.key === "Enter" && (e.target === searchInputRef.current || !isTypingTarget(e.target))) {
        e.preventDefault();
        handleCopyMacro(selected);
        return;
      }
      if (e.key === "Delete" && !isTypingTarget(e.target)) {
        e.preventDefault();
        setDeleteTarget(selected);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [filteredMacros, selectedIndex, modalOpen, searchQuery, handleCopyMacro]);

  const handleDeleteMacro = async (macro: Macro) => {
    setDeleteTarget(null);
    try {
      await deleteMacro(macro.id);
      showToast("Macro deleted", "positive");
    } catch {
      showToast("Couldn't delete the macro", "negative");
    }
  };

  // Manual fill works regardless of autofillMode; fails on pages without the content script.
  const handleFillPage = async () => {
    if (activeTabId === null) return;
    setIsFilling(true);
    try {
      const res = (await chrome.tabs.sendMessage(activeTabId, {
        type: CAREER_AUTOFILL_MESSAGES.FILL_NOW,
      })) as CareerAutofillFillResponse | undefined;
      const filled = res?.filled ?? 0;
      if (filled > 0) {
        showToast(`Filled ${filled} field${filled === 1 ? "" : "s"}`, "positive", {
          label: "Undo",
          onClick: async () => {
            try {
              await chrome.tabs.sendMessage(activeTabId, { type: CAREER_AUTOFILL_MESSAGES.UNDO });
              showToast("Autofill undone");
            } catch {
              showToast("Couldn't undo on this page", "negative");
            }
          },
        });
      } else {
        showToast("No matching fields on this page");
      }
    } catch {
      showToast("Can't fill on this page", "negative");
    } finally {
      setIsFilling(false);
    }
  };

  const toggleTag = (tag: string) =>
    setSelectedTags((tags) => (tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag]));

  const trigger = TRIGGER_OPTIONS.find((o) => o.value === settings.autocompleteTrigger);

  return (
    <div className="app">
      <header className="header">
        <Brand size={22} />
        <div className="header-actions">
          <button
            type="button"
            className="sk-btn sk-btn-primary sk-btn-sm"
            onClick={() => setEditing(null)}
            title="New macro (Ctrl+N)"
          >
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
            </svg>
            New
          </button>
          <button
            type="button"
            className="sk-btn sk-btn-ghost sk-btn-sm sk-icon-btn"
            onClick={() => openOptions("suggestions")}
            title="Settings"
            aria-label="Settings"
          >
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M6.7 1.5h2.6l.4 1.9 1.3.7 1.8-.7 1.3 2.3-1.4 1.3v1.5l1.4 1.3-1.3 2.3-1.8-.7-1.3.7-.4 1.9H6.7l-.4-1.9-1.3-.7-1.8.7-1.3-2.3L3.3 8.8V7.2L1.9 5.9l1.3-2.3 1.8.7 1.3-.7z"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinejoin="round"
              />
              <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.25" />
            </svg>
          </button>
        </div>
      </header>

      {/* Current site */}
      <section className="site sk-card" aria-label="This site">
        <div className="site-top">
          <span className={`site-dot ${currentHost ? "live" : ""}`} aria-hidden="true" />
          <span className="site-host" title={currentHost ?? undefined}>
            {currentHost ?? "No website in this tab"}
          </span>
          <button
            type="button"
            className={`mode-pill mode-${settings.autocompleteTrigger}`}
            onClick={() => openOptions("suggestions")}
            title="When suggestions open. Click to change"
          >
            {trigger?.pill}
          </button>
        </div>
        {currentHost && (
          <div className="site-toggles">
            <div className="site-toggle">
              <span>Suggestions here</span>
              <Switch
                label="Suggestions on this site"
                checked={!isSiteBlocked(settings.autocompleteBlockedSites, currentHost)}
                disabled={settings.autocompleteTrigger === "off"}
                onChange={(on) => setSiteBlocked("autocompleteBlockedSites", currentHost, !on)}
              />
            </div>
            <div className="site-toggle">
              <span>Autofill here</span>
              <Switch
                label="Autofill on this site"
                checked={!isSiteBlocked(settings.autofillBlockedSites, currentHost)}
                disabled={settings.autofillMode === "off"}
                onChange={(on) => setSiteBlocked("autofillBlockedSites", currentHost, !on)}
              />
            </div>
            {isLinkedInHost(currentHost) && (
              <div className="site-toggle wide">
                <span className="job-legend">
                  Color-code jobs
                  <span
                    className="job-dot"
                    style={{ background: settings.jobHighlightViewedColor }}
                    title="Viewed"
                    role="img"
                    aria-label="Viewed"
                  />
                  <span
                    className="job-dot"
                    style={{ background: settings.jobHighlightAppliedColor }}
                    title="Applied"
                    role="img"
                    aria-label="Applied"
                  />
                  <button
                    type="button"
                    className="sk-btn sk-btn-ghost sk-btn-sm job-colors-btn"
                    onClick={() => openOptions("linkedin")}
                    title="Change job highlight colors"
                  >
                    Colors
                  </button>
                </span>
                <Switch
                  label="Color-code viewed and applied LinkedIn jobs"
                  checked={settings.jobHighlightEnabled}
                  onChange={(jobHighlightEnabled) => patch({ jobHighlightEnabled })}
                />
              </div>
            )}
            {isLinkedInHost(currentHost) && (
              <div className="site-toggle wide">
                <span className="job-legend">
                  Filter jobs
                  <button
                    type="button"
                    className="sk-btn sk-btn-ghost sk-btn-sm job-colors-btn"
                    onClick={() => openOptions("linkedin")}
                    title="Edit job filter rules"
                  >
                    Rules
                  </button>
                </span>
                <Switch
                  label="Filter LinkedIn jobs: dim or hide jobs that don't fit"
                  checked={!!filterEnabled}
                  disabled={filterEnabled === null}
                  onChange={setFilter}
                />
              </div>
            )}
            {filterStats && (
              <p className="job-stats" aria-live="polite">
                {filterStats.processed} jobs checked · {filterStats.dimmed} dimmed · {filterStats.hidden} hidden ·{" "}
                {filterStats.collapsed} collapsed · {filterStats.highlighted} highlighted
              </p>
            )}
            {jtOffline && isLinkedInHost(currentHost) && (
              <p className="job-stats">Job Tracker offline · using the last copy</p>
            )}
            {isLinkedInHost(currentHost) && <LinkedInPresets />}
          </div>
        )}
        <div className="site-actions">
          {currentHost && (
            <button
              type="button"
              className="sk-btn sk-btn-soft sk-btn-sm fill-btn"
              onClick={handleFillPage}
              disabled={isFilling || activeTabId === null}
              title="Fill profile fields on this page now"
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
              </svg>
              {isFilling ? "Filling…" : "Fill this page"}
            </button>
          )}
          <button
            type="button"
            className="sk-btn sk-btn-sm"
            onClick={() => openOptions("profile")}
            title="Edit your autofill profile, resume and cover letter"
          >
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="5.5" r="2.75" stroke="currentColor" strokeWidth="1.4" />
              <path d="M2.75 13.5C3.5 11 5.5 9.75 8 9.75s4.5 1.25 5.25 3.75" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            Profile
          </button>
        </div>
      </section>

      {/* Search */}
      <div className="search">
        <svg className="search-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M11 11L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <input
          ref={searchInputRef}
          type="text"
          className="sk-input search-input"
          placeholder="Search macros…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          autoFocus
          spellCheck={false}
          aria-label="Search macros"
          aria-controls="macro-list"
          aria-activedescendant={filteredMacros[selectedIndex] ? `macro-${filteredMacros[selectedIndex].id}` : undefined}
        />
        {searchQuery ? (
          <button
            type="button"
            className="search-clear"
            onClick={() => {
              setSearchQuery("");
              searchInputRef.current?.focus();
            }}
            aria-label="Clear search"
          >
            ×
          </button>
        ) : (
          <span className="search-kbd">
            <Kbd>/</Kbd>
          </span>
        )}
      </div>

      <div className="toolbar">
        <div className="tag-filters">
          {allTags.map((tag) => (
            <button
              key={tag}
              type="button"
              className={`tag-filter ${selectedTags.includes(tag) ? "active" : ""}`}
              onClick={() => toggleTag(tag)}
              aria-pressed={selectedTags.includes(tag)}
            >
              #{tag}
            </button>
          ))}
        </div>
        <select
          className="sk-select"
          value={sortOrder}
          onChange={(e) => setSortOrder(e.target.value as SortOrder)}
          aria-label="Sort macros"
        >
          <option value="alphabetical">A–Z</option>
          <option value="usage">Most used</option>
          <option value="recent">Recent</option>
        </select>
      </div>

      {/* Macro list */}
      <div className="list" ref={listRef} id="macro-list" role="listbox" aria-label="Macros">
        {filteredMacros.length === 0 ? (
          <div className="empty">
            <div className="empty-title">{macros.length === 0 ? "No macros yet" : "No matches"}</div>
            <p className="sk-hint">
              {macros.length === 0
                ? "Save text you type often and expand it anywhere."
                : "Try a different search or clear the tag filters."}
            </p>
            {macros.length === 0 && (
              <button type="button" className="sk-btn sk-btn-primary" onClick={() => setEditing(null)}>
                Create your first macro
              </button>
            )}
          </div>
        ) : (
          filteredMacros.map((macro, index) => (
            <div
              key={macro.id}
              id={`macro-${macro.id}`}
              data-index={index}
              role="option"
              aria-selected={selectedIndex === index}
              className={`macro ${selectedIndex === index ? "selected" : ""}`}
              onClick={() => handleCopyMacro(macro)}
              onMouseMove={() => selectedIndex !== index && setSelectedIndex(index)}
              title="Click or press Enter to copy"
            >
              <div className="macro-head">
                <span className="macro-name">{macro.name}</span>
                {!!macro.usageCount && <span className="macro-usage">×{macro.usageCount}</span>}
                <div className="macro-actions">
                  <button
                    type="button"
                    className="sk-btn sk-btn-ghost sk-btn-sm sk-icon-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditing(macro);
                    }}
                    title="Edit"
                    aria-label={`Edit ${macro.name}`}
                  >
                    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M10.5 2.5l3 3L6 13H3v-3z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="sk-btn sk-btn-ghost sk-btn-sm sk-icon-btn danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteTarget(macro);
                    }}
                    title="Delete"
                    aria-label={`Delete ${macro.name}`}
                  >
                    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </div>
              </div>
              <div className="macro-content">{macro.content}</div>
              {macro.tags.length > 0 && (
                <div className="macro-tags">
                  {macro.tags.slice(0, 3).map((tag) => (
                    <span key={tag} className="macro-tag">
                      #{tag}
                    </span>
                  ))}
                  {macro.tags.length > 3 && <span className="macro-tag">+{macro.tags.length - 3}</span>}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <footer className="footer">
        <span>
          <Kbd>↑↓</Kbd> select <Kbd>↵</Kbd> copy
        </span>
        <span>
          <Kbd>{BRAND.shortcutHint}</Kbd> in any field
        </span>
      </footer>

      {toastNode}

      {editing !== undefined && (
        <MacroEditor
          macro={editing}
          onClose={() => {
            setEditing(undefined);
            searchInputRef.current?.focus();
          }}
          onSaved={(msg) => showToast(msg, "positive")}
          onError={(msg) => showToast(msg, "negative")}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete macro"
          message={`Delete “${deleteTarget.name}”? This can't be undone.`}
          confirmLabel="Delete"
          onConfirm={() => handleDeleteMacro(deleteTarget)}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

export default App;
