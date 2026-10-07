import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Macro } from "~/types/macro";
import { STORAGE_KEY } from "~/types/macro";
import { deleteMacro, exportMacros, getAllMacros, importMacros } from "~/utils/storage";
import { ConfirmDialog, Modal } from "~/components/controls";
import { MacroEditor } from "~/components/MacroEditor";

interface MacrosSectionProps {
  showToast: (message: string, type?: "positive" | "negative" | "normal") => void;
}

function relativeTime(ts?: number): string {
  if (!ts) return "Never";
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

export function MacrosSection({ showToast }: MacrosSectionProps) {
  const [macros, setMacros] = useState<Macro[]>([]);
  const [query, setQuery] = useState("");
  // undefined = closed, null = new macro
  const [editing, setEditing] = useState<Macro | null | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<Macro | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState("");
  const [importMerge, setImportMerge] = useState(true);

  const load = useCallback(() => getAllMacros().then(setMacros), []);

  useEffect(() => {
    load();
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && changes[STORAGE_KEY]) load();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return macros
      .filter(
        (m) =>
          !q ||
          m.name.toLowerCase().includes(q) ||
          m.content.toLowerCase().includes(q) ||
          m.tags.some((t) => t.toLowerCase().includes(q))
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [macros, query]);

  const handleExport = async () => {
    try {
      const blob = new Blob([await exportMacros()], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `snapkey-macros-${new Date().toISOString().split("T")[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Macros exported", "positive");
    } catch (error) {
      console.error("Error exporting macros:", error);
      showToast("Failed to export macros", "negative");
    }
  };

  const handleImport = async () => {
    try {
      const count = await importMacros(importText, importMerge);
      showToast(`Imported ${count} macro${count === 1 ? "" : "s"}`, "positive");
      setShowImport(false);
      setImportText("");
    } catch (error) {
      console.error("Error importing macros:", error);
      showToast("Import failed. Check the JSON format.", "negative");
    }
  };

  const handleDelete = async (macro: Macro) => {
    setDeleteTarget(null);
    try {
      await deleteMacro(macro.id);
      showToast("Macro deleted", "positive");
    } catch {
      showToast("Couldn't delete the macro", "negative");
    }
  };

  return (
    <>
      <div className="macros-toolbar">
        <input
          className="sk-input"
          placeholder={`Search ${macros.length} macro${macros.length === 1 ? "" : "s"}…`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search macros"
        />
        <button type="button" className="sk-btn" onClick={() => setShowImport(true)}>
          Import
        </button>
        <button type="button" className="sk-btn" onClick={handleExport} disabled={macros.length === 0}>
          Export
        </button>
        <button type="button" className="sk-btn sk-btn-primary" onClick={() => setEditing(null)}>
          New macro
        </button>
      </div>

      <div className="macro-table sk-card">
        {filtered.length === 0 ? (
          <div className="macro-table-empty">
            {macros.length === 0 ? "No macros yet. Create one or import a backup." : "No macros match your search."}
          </div>
        ) : (
          filtered.map((m) => (
            <div key={m.id} className="macro-row">
              <button type="button" className="macro-row-main" onClick={() => setEditing(m)} title="Edit">
                <span className="macro-row-name">{m.name}</span>
                <span className="macro-row-content">{m.content}</span>
                {m.tags.length > 0 && (
                  <span className="macro-row-tags">
                    {m.tags.map((t) => (
                      <span key={t}>#{t}</span>
                    ))}
                  </span>
                )}
              </button>
              <div className="macro-row-stats">
                <span>{m.usageCount ?? 0} uses</span>
                <span>{relativeTime(m.lastUsed)}</span>
              </div>
              <div className="macro-row-actions">
                <button type="button" className="sk-btn sk-btn-ghost sk-btn-sm" onClick={() => setEditing(m)}>
                  Edit
                </button>
                <button type="button" className="sk-btn sk-btn-danger-ghost sk-btn-sm" onClick={() => setDeleteTarget(m)}>
                  Delete
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {editing !== undefined && (
        <MacroEditor
          macro={editing}
          onClose={() => setEditing(undefined)}
          onSaved={(msg) => showToast(msg, "positive")}
          onError={(msg) => showToast(msg, "negative")}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Delete macro"
          message={`Delete “${deleteTarget.name}”? This can't be undone.`}
          confirmLabel="Delete"
          onConfirm={() => handleDelete(deleteTarget)}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      {showImport && (
        <Modal
          title="Import macros"
          onClose={() => setShowImport(false)}
          actions={
            <>
              <button type="button" className="sk-btn" onClick={() => setShowImport(false)}>
                Cancel
              </button>
              <button type="button" className="sk-btn sk-btn-primary" onClick={handleImport} disabled={!importText.trim()}>
                Import
              </button>
            </>
          }
        >
          <input
            type="file"
            accept=".json,application/json"
            className="sk-hint"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) file.text().then(setImportText);
            }}
          />
          <textarea
            className="sk-input"
            rows={8}
            placeholder="…or paste exported JSON here"
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
          />
          <label className="sk-inline sk-hint">
            <input
              type="checkbox"
              className="sk-checkbox"
              checked={importMerge}
              onChange={(e) => setImportMerge(e.target.checked)}
            />
            Merge with existing macros (otherwise replace them)
          </label>
        </Modal>
      )}
    </>
  );
}
