import React, { useRef, useState } from "react";
import type { Macro } from "~/types/macro";
import { createMacro, saveMacro } from "~/utils/storage";
import { AVAILABLE_VARIABLES } from "~/utils/variables";
import { Kbd, Modal } from "./controls";

interface MacroEditorProps {
  /** Macro to edit, or null to create a new one. */
  macro: Macro | null;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}

export function MacroEditor({ macro, onClose, onSaved, onError }: MacroEditorProps) {
  const [name, setName] = useState(macro?.name ?? "");
  const [content, setContent] = useState(macro?.content ?? "");
  const [tags, setTags] = useState<string[]>(macro?.tags ?? []);
  const [newTag, setNewTag] = useState("");
  const [saving, setSaving] = useState(false);
  const contentRef = useRef<HTMLTextAreaElement>(null);

  const canSave = name.trim() !== "" && content.trim() !== "" && !saving;

  const addTag = () => {
    const t = newTag.trim();
    if (t && !tags.includes(t)) setTags([...tags, t]);
    setNewTag("");
  };

  const insertVariable = (variable: string) => {
    const el = contentRef.current;
    if (!el) return setContent((c) => c + variable);
    const { selectionStart: start, selectionEnd: end } = el;
    setContent((c) => c.slice(0, start) + variable + c.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + variable.length, start + variable.length);
    });
  };

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const toSave = macro
        ? { ...macro, name: name.trim(), content: content.trim(), tags, updatedAt: Date.now() }
        : createMacro(name.trim(), content.trim(), tags);
      await saveMacro(toSave);
      onSaved(macro ? "Macro updated" : "Macro created");
      onClose();
    } catch (error) {
      console.error("Error saving macro:", error);
      onError("Couldn't save the macro");
      setSaving(false);
    }
  };

  return (
    <Modal
      title={macro ? "Edit macro" : "New macro"}
      onClose={onClose}
      actions={
        <>
          <button type="button" className="sk-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="sk-btn sk-btn-primary" onClick={save} disabled={!canSave}>
            {macro ? "Save" : "Create"}
            <Kbd>Ctrl+↵</Kbd>
          </button>
        </>
      }
    >
      <div
        className="sk-modal-body"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          }
        }}
      >
        <input
          className="sk-input"
          placeholder="Name, e.g. intro"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
        <textarea
          ref={contentRef}
          className="sk-input"
          placeholder="Content…"
          rows={6}
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
        <div className="sk-var-list" aria-label="Insert variable">
          {AVAILABLE_VARIABLES.map((v) => (
            <button
              key={v.variable}
              type="button"
              className="sk-var"
              title={v.description}
              onClick={() => insertVariable(v.variable)}
            >
              {v.variable}
            </button>
          ))}
        </div>
        <div className="sk-label">Tags</div>
        {tags.length > 0 && (
          <div className="sk-tag-list">
            {tags.map((t) => (
              <span key={t} className="sk-tag-pill">
                {t}
                <button
                  type="button"
                  className="sk-chip-remove"
                  onClick={() => setTags(tags.filter((x) => x !== t))}
                  aria-label={`Remove tag ${t}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="sk-inline">
          <input
            className="sk-input sk-input-sm"
            placeholder="Add tag"
            value={newTag}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                addTag();
              }
            }}
          />
          <button type="button" className="sk-btn sk-btn-sm" onClick={addTag} disabled={!newTag.trim()}>
            Add
          </button>
        </div>
      </div>
    </Modal>
  );
}
