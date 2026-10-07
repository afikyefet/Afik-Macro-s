/**
 * Snapkey design tokens — single source of truth for every surface:
 * popup, options page, and the in-page overlays (suggestions, autofill chip, toasts).
 *
 * In-page UI lives in shadow DOM / injected <style> tags, so it consumes `tokensCss()`.
 * Extension pages import `./tokens.css`, which mirrors these values.
 * Keep both files in sync when changing a value.
 */

export const BRAND = {
  name: "Snapkey",
  tagline: "Type less. Apply faster.",
  shortcutHint: "Ctrl+Space",
} as const;

export const FONT_SANS =
  "'Inter', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
export const FONT_MONO =
  "'JetBrains Mono', ui-monospace, 'SFMono-Regular', Consolas, 'Liberation Mono', monospace";

/** Dark-first palette (default). */
export const DARK = {
  bg: "#0b0d12", // app background
  surface: "#141821", // cards, overlay body
  surface2: "#1c2130", // hover, inputs
  glass: "rgba(20, 24, 33, 0.78)", // floating overlays (with backdrop blur)
  border: "rgba(255, 255, 255, 0.08)",
  borderStrong: "rgba(255, 255, 255, 0.16)",
  text: "#e8ebf2",
  textMuted: "#8b93a7",
  accent: "#7c5cff", // electric violet
  accent2: "#22d3ee", // cyan, used in the gradient only
  accentText: "#ffffff",
  accentSoft: "rgba(124, 92, 255, 0.16)",
  success: "#34d399",
  danger: "#f87171",
  warning: "#fbbf24",
  shadow: "0 12px 40px rgba(0, 0, 0, 0.45), 0 2px 8px rgba(0, 0, 0, 0.3)",
} as const;

export const LIGHT: Record<keyof typeof DARK, string> = {
  bg: "#f6f7fb",
  surface: "#ffffff",
  surface2: "#eef0f6",
  glass: "rgba(255, 255, 255, 0.82)",
  border: "rgba(15, 18, 30, 0.08)",
  borderStrong: "rgba(15, 18, 30, 0.16)",
  text: "#12151f",
  textMuted: "#5d6578",
  accent: "#6a48ff",
  accent2: "#0891b2",
  accentText: "#ffffff",
  accentSoft: "rgba(106, 72, 255, 0.10)",
  success: "#059669",
  danger: "#dc2626",
  warning: "#d97706",
  shadow: "0 12px 40px rgba(15, 18, 30, 0.14), 0 2px 8px rgba(15, 18, 30, 0.08)",
};

export const RADIUS = { sm: "8px", md: "12px", lg: "16px", pill: "999px" } as const;
export const GRADIENT = "linear-gradient(135deg, var(--sk-accent) 0%, var(--sk-accent-2) 100%)";

function toVars(palette: Record<string, string>): string {
  return Object.entries(palette)
    .map(([k, v]) => `--sk-${k.replace(/[A-Z0-9]/g, (c) => "-" + c.toLowerCase())}: ${v};`)
    .join(" ");
}

/**
 * CSS custom properties (prefixed --sk-) for a given selector, e.g. ":host" inside
 * a shadow root or "#snapkey-overlay" for an injected style tag.
 * Dark by default; follows the OS light theme.
 */
export function tokensCss(selector = ":host"): string {
  const shared = `--sk-font: ${FONT_SANS}; --sk-mono: ${FONT_MONO}; --sk-radius-sm: ${RADIUS.sm}; --sk-radius-md: ${RADIUS.md}; --sk-radius-lg: ${RADIUS.lg}; --sk-radius-pill: ${RADIUS.pill}; --sk-gradient: ${GRADIENT};`;
  return `${selector} { ${shared} ${toVars(DARK)} }
@media (prefers-color-scheme: light) { ${selector} { ${toVars(LIGHT)} } }`;
}
