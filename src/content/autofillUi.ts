/**
 * Floating UI for career autofill: the "Fill this application?" chip and the
 * "Filled N · Undo" toast. Rendered inside a closed shadow root so host page styles
 * can't leak in (and ours can't leak out). Styled with the Snapkey tokens.
 */

import { BRAND, tokensCss } from "../brand/tokens";

export const AUTOFILL_UI_HOST_ATTR = "data-snapkey-autofill-ui";

const STYLES = `
${tokensCss(":host")}
:host { all: initial; }
* { box-sizing: border-box; }

.card {
  position: fixed;
  z-index: 2147483646;
  font: 13px/1.4 var(--sk-font);
  color: var(--sk-text);
  background: var(--sk-glass);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
  backdrop-filter: blur(18px) saturate(160%);
  border: 1px solid var(--sk-border-strong);
  box-shadow: var(--sk-shadow);
  -webkit-font-smoothing: antialiased;
  animation: sk-in 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
@keyframes sk-in { from { opacity: 0; transform: translateY(6px) scale(0.98); } to { opacity: 1; transform: none; } }

/* Chip */
.chip {
  width: max-content;
  max-width: min(380px, calc(100vw - 24px));
  padding: 12px;
  border-radius: var(--sk-radius-lg);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.brand { display: flex; align-items: center; gap: 8px; }
.mark {
  width: 20px; height: 20px; flex: none;
  border-radius: 6px;
  background: var(--sk-gradient);
  display: grid; place-items: center;
  color: #fff; font-weight: 800; font-size: 12px; letter-spacing: -0.02em;
  box-shadow: 0 2px 8px var(--sk-accent-soft);
}
.wordmark { font-weight: 700; letter-spacing: -0.01em; }
.title { color: var(--sk-text-muted); margin-left: auto; padding-left: 12px; font-size: 12px; }
.pills { display: flex; flex-wrap: wrap; gap: 6px; }
.pill {
  display: inline-flex; align-items: center; gap: 4px;
  max-width: 100%;
  padding: 2px 9px;
  border-radius: var(--sk-radius-pill);
  background: var(--sk-accent-soft);
  color: var(--sk-text);
  font-size: 12px; font-weight: 500;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.pill.file { font-family: var(--sk-mono); font-size: 11.5px; }
.note { color: var(--sk-text-muted); font-size: 12px; }
.actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

button {
  all: unset;
  box-sizing: border-box;
  cursor: pointer;
  font: 600 13px/1 var(--sk-font);
  padding: 7px 12px;
  border-radius: var(--sk-radius-pill);
  white-space: nowrap;
  color: var(--sk-text-muted);
  transition: background-color 120ms, color 120ms;
}
button:hover { background: var(--sk-accent-soft); color: var(--sk-text); }
button:focus-visible { outline: 2px solid var(--sk-accent); outline-offset: 2px; }
button.primary { background: var(--sk-gradient); color: var(--sk-accent-text); padding: 7px 16px; }
button.primary:hover { filter: brightness(1.08); color: var(--sk-accent-text); }
button.link { color: var(--sk-accent); padding: 4px 8px; }
button.icon { padding: 4px 7px; font-weight: 400; }

/* Toast */
.toast {
  left: 0; right: 0; bottom: 20px;
  margin: 0 auto;
  width: max-content;
  max-width: calc(100vw - 24px);
  padding: 6px 6px 6px 14px;
  border-radius: var(--sk-radius-pill);
  overflow: hidden;
}
.toast.has-note { border-radius: var(--sk-radius-md); }
.toast-row { display: flex; align-items: center; gap: 8px; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--sk-success); box-shadow: 0 0 0 3px color-mix(in srgb, var(--sk-success) 25%, transparent); }
.dot.info { background: var(--sk-accent); box-shadow: 0 0 0 3px var(--sk-accent-soft); }
.toast-text { font-weight: 600; white-space: nowrap; }
.sep { color: var(--sk-text-muted); }
.toast .note { padding: 2px 8px 4px 16px; max-width: 360px; }
.bar {
  position: absolute; left: 0; bottom: 0; height: 2px; width: 100%;
  background: var(--sk-gradient);
  transform-origin: left;
  animation: sk-progress var(--sk-duration, 7000ms) linear forwards;
}
.toast:hover .bar, .toast:focus-within .bar { animation-play-state: paused; }
@keyframes sk-progress { from { transform: scaleX(1); } to { transform: scaleX(0); } }

@media (prefers-reduced-motion: reduce) {
  .card { animation: none; }
  .bar { display: none; }
  button { transition: none; }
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

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeButton(label: string, className: string, onClick: () => void, ariaLabel?: string): HTMLButtonElement {
  const btn = el("button", className, label);
  btn.type = "button";
  if (ariaLabel) btn.setAttribute("aria-label", ariaLabel);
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

export interface ChipOptions {
  /** Text fields that will be filled. */
  fieldCount: number;
  /** File names that will be attached, e.g. ["resume.pdf"]. */
  attachments: string[];
  /** Secondary line, e.g. why a file can't be attached. */
  note?: string;
  onFill: () => void;
  onNotNow: () => void;
  onNever: () => void;
}

export function showChip(anchor: HTMLElement, options: ChipOptions): void {
  const shadow = ensureRoot();
  chipAnchor = anchor;

  if (!chipEl) {
    chipEl = el("div", "card chip");
    chipEl.setAttribute("role", "dialog");
    chipEl.setAttribute("aria-label", `${BRAND.name} autofill`);
    shadow.appendChild(chipEl);
    window.addEventListener("scroll", queueReposition, { capture: true, passive: true });
    window.addEventListener("resize", queueReposition, { passive: true });
  }

  const brand = el("div", "brand");
  const mark = el("span", "mark", BRAND.name[0]);
  mark.setAttribute("aria-hidden", "true");
  brand.append(mark, el("span", "wordmark", BRAND.name), el("span", "title", "Fill this application?"));

  const pills = el("div", "pills");
  if (options.fieldCount > 0) {
    pills.append(el("span", "pill", `${options.fieldCount} field${options.fieldCount === 1 ? "" : "s"}`));
  }
  for (const name of options.attachments) {
    const pill = el("span", "pill file", `📎 ${name}`);
    pill.title = name;
    pills.append(pill);
  }

  const actions = el("div", "actions");
  actions.append(
    makeButton("Fill", "primary", options.onFill),
    makeButton("Not now", "", options.onNotNow),
    makeButton("Never on this site", "", options.onNever)
  );

  chipEl.replaceChildren(brand, pills, ...(options.note ? [el("div", "note", options.note)] : []), actions);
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
  toastTimer = undefined;
  if (!toastEl) return;
  toastEl.remove();
  toastEl = null;
  teardownIfEmpty();
}

/** Show a toast that auto-dismisses after durationMs; hovering or focusing it pauses the countdown. */
function presentToast(content: HTMLElement[], note: string | undefined, durationMs: number): void {
  const shadow = ensureRoot();
  hideToast();

  const toast = el("div", note ? "card toast has-note" : "card toast");
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  toast.style.setProperty("--sk-duration", `${durationMs}ms`);

  const row = el("div", "toast-row");
  row.append(...content);
  toast.append(row);
  if (note) toast.append(el("div", "note", note));
  toast.append(el("div", "bar"));

  let remaining = durationMs;
  let startedAt = Date.now();
  const start = () => {
    startedAt = Date.now();
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(hideToast, remaining);
  };
  const pause = () => {
    window.clearTimeout(toastTimer);
    remaining = Math.max(0, remaining - (Date.now() - startedAt));
  };
  let hovered = false;
  let focused = false;
  const update = (nextHovered: boolean, nextFocused: boolean) => {
    const wasPaused = hovered || focused;
    hovered = nextHovered;
    focused = nextFocused;
    const paused = hovered || focused;
    if (paused && !wasPaused) pause();
    else if (!paused && wasPaused) start();
  };
  toast.addEventListener("mouseenter", () => update(true, focused));
  toast.addEventListener("mouseleave", () => update(false, focused));
  toast.addEventListener("focusin", () => update(hovered, true));
  toast.addEventListener("focusout", () => update(hovered, false));

  toastEl = toast;
  shadow.appendChild(toast);
  start();
}

export function showFilledToast(count: number, onUndo: () => void, note?: string, durationMs = 7000): void {
  presentToast(
    [
      el("span", "dot"),
      el("span", "toast-text", `Filled ${count}`),
      el("span", "sep", "·"),
      makeButton("Undo", "link", () => {
        hideToast();
        onUndo();
      }),
      makeButton("✕", "icon", hideToast, "Dismiss"),
    ],
    note,
    note ? durationMs + 3000 : durationMs
  );
}

export function showInfoToast(message: string, durationMs = 4000): void {
  presentToast(
    [el("span", "dot info"), el("span", "toast-text", message), makeButton("✕", "icon", hideToast, "Dismiss")],
    undefined,
    durationMs
  );
}
