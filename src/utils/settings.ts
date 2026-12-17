/**
 * Shared extension settings (single source of truth).
 * Content scripts, popup and background all read/write through this module.
 */

/** When the macro suggestion overlay is allowed to open. */
export type AutocompleteTrigger =
  | "focus" // open as soon as an input is focused (old behaviour)
  | "typing" // open only after the user starts typing in the field
  | "shortcut" // open only via keyboard shortcut (Ctrl+Space / extension command)
  | "off"; // never open

/** How career autofill applies profile data. */
export type AutofillMode =
  | "auto" // fill matching fields automatically
  | "ask" // show a small "Fill this form?" prompt, fill on confirm
  | "off"; // never fill

export type AutofillFieldKey =
  | "firstName"
  | "lastName"
  | "fullName"
  | "email"
  | "phone"
  | "linkedin"
  | "website";

export interface ExtensionSettings {
  autocompleteTrigger: AutocompleteTrigger;
  /** Minimum typed characters before the overlay opens in "typing" mode. */
  autocompleteMinChars: number;
  /** Show the inline ghost-text tab-completion hint. */
  inlineSuggestions: boolean;

  autofillMode: AutofillMode;
  /** Per-field opt-out; missing key = enabled. */
  autofillFields: Partial<Record<AutofillFieldKey, boolean>>;
  /** Never overwrite a field that already has a value. */
  autofillSkipFilled: boolean;
  /** Attach the stored resume / cover letter to matching file inputs. */
  autofillAttachFiles: boolean;

  /** Hostnames where autocomplete is disabled entirely. */
  autocompleteBlockedSites: string[];
  /** Hostnames where autofill is disabled entirely. */
  autofillBlockedSites: string[];

  /** Tint LinkedIn job cards you've viewed or applied to. */
  jobHighlightEnabled: boolean;
  /** Card colors as #rrggbb (what <input type="color"> produces). */
  jobHighlightViewedColor: string;
  jobHighlightAppliedColor: string;
}

export const SETTINGS_KEY = "settings";

export const DEFAULT_SETTINGS: ExtensionSettings = {
  autocompleteTrigger: "typing",
  autocompleteMinChars: 1,
  inlineSuggestions: true,
  autofillMode: "ask",
  autofillFields: {},
  autofillSkipFilled: true,
  autofillAttachFiles: true,
  autocompleteBlockedSites: [],
  autofillBlockedSites: [],
  jobHighlightEnabled: true,
  jobHighlightViewedColor: "#f59e0b",
  jobHighlightAppliedColor: "#10b981",
};

/** Migrate legacy boolean keys (autocompleteEnabled / careerAutofillEnabled). */
function migrate(raw: Record<string, unknown>): Partial<ExtensionSettings> {
  const out: Partial<ExtensionSettings> = {};
  if (raw.autocompleteEnabled === false) out.autocompleteTrigger = "off";
  if (raw.careerAutofillEnabled === false) out.autofillMode = "off";
  return out;
}

export async function getSettings(): Promise<ExtensionSettings> {
  const raw = await chrome.storage.sync.get([
    SETTINGS_KEY,
    "autocompleteEnabled",
    "careerAutofillEnabled",
  ]);
  const stored = raw[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(stored ? {} : migrate(raw)), ...(stored ?? {}) };
}

export async function updateSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const next = { ...(await getSettings()), ...patch };
  await chrome.storage.sync.set({ [SETTINGS_KEY]: next });
  return next;
}

/** Subscribe to settings changes. Returns an unsubscribe function. */
export function onSettingsChanged(cb: (settings: ExtensionSettings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== "sync" || !changes[SETTINGS_KEY]) return;
    cb({ ...DEFAULT_SETTINGS, ...(changes[SETTINGS_KEY].newValue ?? {}) });
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export function isSiteBlocked(list: string[], hostname = location.hostname): boolean {
  const host = hostname.replace(/^www\./, "");
  return list.some((h) => host === h || host.endsWith("." + h));
}
