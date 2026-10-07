import React, { useCallback, useEffect, useRef, useState } from "react";
import logo from "~/assets/logo.svg";
import { BRAND } from "~/brand/tokens";
import "./ui.css";

export function Brand({ size = 22, tagline = false }: { size?: number; tagline?: boolean }) {
  return (
    <span className="sk-brand">
      <img className="sk-logo" src={logo} width={size} height={size} alt="" />
      <span>
        <span className="sk-wordmark" style={{ fontSize: Math.round(size * 0.82) }}>
          {BRAND.name}
        </span>
        {tagline && <div className="sk-tagline">{BRAND.tagline}</div>}
      </span>
    </span>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="sk-kbd">{children}</kbd>;
}

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

export function Switch({ checked, onChange, label, disabled }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      className={`sk-switch ${checked ? "on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="sk-switch-knob" />
    </button>
  );
}

interface SegmentedProps<T extends string> {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}

export function Segmented<T extends string>({ value, options, onChange, label }: SegmentedProps<T>) {
  return (
    <div className="sk-segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={`sk-segmented-option ${value === o.value ? "active" : ""}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

interface ModalProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  actions?: React.ReactNode;
}

export function Modal({ title, onClose, children, actions }: ModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="sk-modal-overlay" onMouseDown={onClose}>
      <div className="sk-modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <h2 className="sk-modal-title">{title}</h2>
        <div className="sk-modal-body">{children}</div>
        {actions && <div className="sk-modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

interface ConfirmProps {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }: ConfirmProps) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      actions={
        <>
          <button type="button" className="sk-btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="sk-btn sk-btn-danger" onClick={onConfirm} autoFocus>
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="sk-hint">{message}</p>
    </Modal>
  );
}

export type ToastType = "positive" | "negative" | "normal";

interface ToastState {
  message: string;
  type: ToastType;
  action?: { label: string; onClick: () => void };
}

/** Single-slot toast; a new toast replaces the current one and restarts its timer. */
export function useToast() {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<number>();

  const showToast = useCallback((message: string, type: ToastType = "normal", action?: ToastState["action"]) => {
    window.clearTimeout(timerRef.current);
    setToast({ message, type, action });
    timerRef.current = window.setTimeout(() => setToast(null), action ? 5000 : 3000);
  }, []);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const node = toast && (
    <div className={`sk-toast ${toast.type}`} role="status">
      <span>{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className="sk-toast-action"
          onClick={() => {
            const { onClick } = toast.action!;
            window.clearTimeout(timerRef.current);
            setToast(null);
            onClick();
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );

  return { showToast, toastNode: node };
}
