/**
 * Floating UI for career autofill: the "Fill application?" chip and the
 * "Filled N fields · Undo" toast. Rendered inside a closed shadow root so
 * host page styles can't leak in (and ours can't leak out).
 */

export const AUTOFILL_UI_HOST_ATTR = "data-macro-autofill-ui";

const STYLES = `
:host { all: initial; }
.wrap {
  position: fixed;
  z-index: 2147483646;
  font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  color: #1c1c1e;
  background: rgba(255, 255, 255, 0.97);
  border: 1px solid rgba(0, 0, 0, 0.12);
  border-radius: 12px;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.16);
  padding: 8px 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100vw - 24px);
  box-sizing: border-box;
  animation: in 140ms ease-out;
}
@keyframes in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
.text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
button {
  all: unset;
  cursor: pointer;
  font: inherit;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 8px;
  white-space: nowrap;
  color: #007aff;
}
button:hover { background: rgba(0, 122, 255, 0.08); }
button:focus-visible { outline: 2px solid #007aff; outline-offset: 1px; }
button.primary { background: #007aff; color: #fff; }
button.primary:hover { background: #0062cc; }
button.subtle { color: #6e6e73; font-weight: 500; }
button.close { color: #8e8e93; padding: 2px 6px; font-weight: 400; }
.toast { bottom: 16px; left: 50%; transform: translateX(-50%); animation: none; }
@media (prefers-color-scheme: dark) {
  .wrap { color: #f2f2f7; background: rgba(44, 44, 46, 0.97); border-color: rgba(255, 255, 255, 0.14); }
  button { color: #0a84ff; }
  button.primary { background: #0a84ff; color: #fff; }
  button.subtle, button.close { color: #aeaeb2; }
}
`;

let host: HTMLElement | null = null;
let root: ShadowRoot | null = null;
let chipEl: HTMLElement | null = null;
let chipAnchor: HTMLElement | null = null;
let toastEl: HTMLElement | null = null;
let toastTimer: number | undefined;
let repositionQueued = false;

function ensureRoot(): ShadowRoot {
  if (root && host?.isConnected) return root;
  host = document.createElement("div");
  host.setAttribute(AUTOFILL_UI_HOST_ATTR, "");
  root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = STYLES;
  root.appendChild(style);
  document.documentElement.appendChild(host);
  return root;
}

function teardownIfEmpty(): void {
  if (!chipEl && !toastEl && host) {
    host.remove();
    host = null;
    root = null;
  }
}

function makeButton(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.textContent = label;
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return btn;
}

/** Keep the chip near the top-right of its form, clamped to the viewport. */
function positionChip(): void {
  if (!chipEl) return;
  const margin = 12;
  const chipRect = chipEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let top = vh - chipRect.height - margin;
  let left = vw - chipRect.width - margin;

  if (chipAnchor?.isConnected) {
    const r = chipAnchor.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      top = r.top - chipRect.height - 8;
      if (top < margin) top = r.top + 8;
      left = r.right - chipRect.width;
    }
  }

  top = Math.min(Math.max(top, margin), vh - chipRect.height - margin);
  left = Math.min(Math.max(left, margin), vw - chipRect.width - margin);
  chipEl.style.top = `${Math.round(top)}px`;
  chipEl.style.left = `${Math.round(left)}px`;
}

function queueReposition(): void {
  if (repositionQueued) return;
  repositionQueued = true;
  requestAnimationFrame(() => {
    repositionQueued = false;
    positionChip();
  });
}

export interface ChipHandlers {
  onFill: () => void;
  onNotNow: () => void;
  onNever: () => void;
}

export function isChipVisible(): boolean {
  return chipEl !== null;
}

export function showChip(anchor: HTMLElement, fieldCount: number, handlers: ChipHandlers): void {
  const shadow = ensureRoot();
  chipAnchor = anchor;

  if (!chipEl) {
    chipEl = document.createElement("div");
    chipEl.className = "wrap";
    chipEl.setAttribute("role", "dialog");
    chipEl.setAttribute("aria-label", "Macro Manager autofill");
    shadow.appendChild(chipEl);
    window.addEventListener("scroll", queueReposition, { capture: true, passive: true });
    window.addEventListener("resize", queueReposition, { passive: true });
  }

  chipEl.replaceChildren(
    Object.assign(document.createElement("span"), {
      className: "text",
      textContent: `Fill application with your profile? (${fieldCount} field${fieldCount === 1 ? "" : "s"})`,
    }),
    makeButton("Fill", "primary", handlers.onFill),
    makeButton("Not now", "subtle", handlers.onNotNow),
    makeButton("Never on this site", "subtle", handlers.onNever)
  );
  positionChip();
}

export function hideChip(): void {
  if (!chipEl) return;
  chipEl.remove();
  chipEl = null;
  chipAnchor = null;
  window.removeEventListener("scroll", queueReposition, { capture: true });
  window.removeEventListener("resize", queueReposition);
  teardownIfEmpty();
}

export function hideToast(): void {
  window.clearTimeout(toastTimer);
  if (!toastEl) return;
  toastEl.remove();
  toastEl = null;
  teardownIfEmpty();
}

export function showFilledToast(count: number, onUndo: () => void, durationMs = 7000): void {
  const shadow = ensureRoot();
  hideToast();
  toastEl = document.createElement("div");
  toastEl.className = "wrap toast";
  toastEl.setAttribute("role", "status");
  toastEl.append(
    Object.assign(document.createElement("span"), {
      className: "text",
      textContent: `Filled ${count} field${count === 1 ? "" : "s"}`,
    }),
    makeButton("Undo", "", () => {
      hideToast();
      onUndo();
    }),
    makeButton("✕", "close", hideToast)
  );
  shadow.appendChild(toastEl);
  toastTimer = window.setTimeout(hideToast, durationMs);
}

export function showInfoToast(message: string, durationMs = 2500): void {
  const shadow = ensureRoot();
  hideToast();
  toastEl = document.createElement("div");
  toastEl.className = "wrap toast";
  toastEl.setAttribute("role", "status");
  toastEl.append(Object.assign(document.createElement("span"), { className: "text", textContent: message }));
  shadow.appendChild(toastEl);
  toastTimer = window.setTimeout(hideToast, durationMs);
}
