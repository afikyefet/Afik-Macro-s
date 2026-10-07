import type { CareerAutofillFillResponse, CareerProfile } from "../utils/careerProfile";
import {
  CAREER_AUTOFILL_MESSAGES,
  CAREER_PROFILE_KEY,
  DEFAULT_CAREER_PROFILE,
  getCareerProfile,
} from "../utils/careerProfile";
import { getFieldLabel } from "../utils/context";
import type { AutofillFieldKey, ExtensionSettings } from "../utils/settings";
import { getSettings, isSiteBlocked, onSettingsChanged, updateSettings } from "../utils/settings";
import {
  AUTOFILL_UI_HOST_ATTR,
  hideChip,
  hideToast,
  showChip,
  showFilledToast,
  showInfoToast,
} from "./autofillUi";

type FieldKey =
  | "firstName"
  | "lastName"
  | "fullName"
  | "email"
  | "phone"
  | "linkedin"
  | "website"
  | "resume"
  | "coverLetter"
  | "portfolio";

interface FieldMatcher {
  key: FieldKey;
  patterns: RegExp[];
}

const AUTOFILL_ATTR = "data-career-autofilled";
const FILE_HINT_ATTR = "data-career-autofill-file";
const MIN_CAREER_SCORE = 6;

const ATS_HOST_PATTERNS = [
  /greenhouse/i,
  /comeet/i,
  /lever/i,
  /workable/i,
  /smartrecruiters/i,
  /jobvite/i,
  /icims/i,
  /bamboohr/i,
  /ashby/i,
  /workday/i,
  /teamtailor/i,
  /personio/i,
  /recruitee/i,
];

const FILE_FIELD_MATCHERS: FieldMatcher[] = [
  { key: "resume", patterns: [/resume\b/i, /\bcv\b/i, /curriculum vitae/i] },
  { key: "coverLetter", patterns: [/cover letter/i, /coverletter/i] },
  { key: "portfolio", patterns: [/portfolio/i] },
];

const TEXT_FIELD_MATCHERS: FieldMatcher[] = [
  { key: "firstName", patterns: [/first name/i, /given name/i, /forename/i] },
  { key: "lastName", patterns: [/last name/i, /family name/i, /surname/i] },
  { key: "email", patterns: [/email/i, /e-mail/i] },
  { key: "phone", patterns: [/phone/i, /mobile/i, /cell/i, /\btel\b/i, /telephone/i] },
  { key: "linkedin", patterns: [/linkedin/i] },
  { key: "website", patterns: [/website/i, /personal site/i, /portfolio/i, /homepage/i, /\burl\b/i] },
];

const FULL_NAME_HINT = /\bfull name\b|\byour name\b|\bname\b/i;
const FULL_NAME_BLOCK = /\b(first|last|family|given|company|business|position|job|title)\b/i;

/** Text-field keys that map to a per-field toggle in settings. */
const TOGGLEABLE_KEYS = new Set<FieldKey>(["firstName", "lastName", "fullName", "email", "phone", "linkedin", "website"]);
const SCAN_THROTTLE_MS = 600;
const MANUAL_MIN_SCORE = 3;

let settings: ExtensionSettings | null = null;
let profileCache: CareerProfile | null = null;
let observer: MutationObserver | null = null;
let scanTimer: number | undefined;
let lastScanAt = 0;
/** "Not now" / "Never" pressed: don't show the chip again on this page load. */
let chipDismissed = false;
/** Fields we've already filled: automatic mode never touches them again on this page. */
const handledFields = new WeakSet<HTMLElement>();
/** Fields the user has typed into: never overwrite. */
const userEditedFields = new WeakSet<HTMLElement>();
let lastFill: Array<{ element: HTMLInputElement | HTMLTextAreaElement; previous: string; filled: string }> = [];

function normalizeText(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_\-]+/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();
}

function getAriaLabelledByText(element: HTMLElement): string {
  const ids = element.getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
  const text = ids
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
  return text;
}

function getElementDescriptor(element: HTMLElement): string {
  const parts: string[] = [];

  if (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
  ) {
    if (element.name) parts.push(element.name);
    if (element.id) parts.push(element.id);
    if ("placeholder" in element && element.placeholder) parts.push(element.placeholder);
    const ariaLabel = element.getAttribute("aria-label");
    if (ariaLabel) parts.push(ariaLabel);
    const labelledBy = getAriaLabelledByText(element);
    if (labelledBy) parts.push(labelledBy);
    const label = getFieldLabel(element);
    if (label) parts.push(label);
    const autocomplete = element.getAttribute("autocomplete");
    if (autocomplete) parts.push(autocomplete);
  }

  return normalizeText(parts.join(" "));
}

function isFileInput(element: HTMLElement): element is HTMLInputElement {
  return element instanceof HTMLInputElement && element.type.toLowerCase() === "file";
}

function isEditableTextField(
  element: HTMLElement
): element is HTMLInputElement | HTMLTextAreaElement {
  if (element instanceof HTMLInputElement) {
    const type = element.type.toLowerCase();
    const blockedTypes = new Set([
      "hidden",
      "password",
      "checkbox",
      "radio",
      "submit",
      "button",
      "image",
      "reset",
      "file",
    ]);
    return !blockedTypes.has(type) && !element.readOnly && !element.disabled;
  }

  if (element instanceof HTMLTextAreaElement) {
    return !element.readOnly && !element.disabled;
  }

  return false;
}

function matchesPatterns(text: string, matchers: FieldMatcher[]): FieldKey | null {
  for (const matcher of matchers) {
    if (matcher.patterns.some((pattern) => pattern.test(text))) {
      return matcher.key;
    }
  }
  return null;
}

function matchAutocompleteKey(autocomplete: string): FieldKey | null {
  const value = autocomplete.toLowerCase();
  if (!value) return null;

  if (value.includes("given-name")) return "firstName";
  if (value.includes("family-name")) return "lastName";
  if (value.includes("email")) return "email";
  if (value.includes("tel")) return "phone";
  if (value.includes("url")) return "website";
  if (value === "name") return "fullName";

  return null;
}

function matchFieldKey(element: HTMLElement): FieldKey | null {
  const descriptor = getElementDescriptor(element);

  if (isFileInput(element)) {
    return matchesPatterns(descriptor, FILE_FIELD_MATCHERS);
  }

  if (element instanceof HTMLInputElement) {
    const type = element.type.toLowerCase();
    if (type === "email") return "email";
    if (type === "tel") return "phone";
  }

  const autocomplete = element.getAttribute("autocomplete") ?? "";
  const autocompleteKey = matchAutocompleteKey(autocomplete);
  const textKey = matchesPatterns(descriptor, TEXT_FIELD_MATCHERS);
  if (textKey) return textKey;
  if (autocompleteKey) return autocompleteKey;

  if (FULL_NAME_HINT.test(descriptor) && !FULL_NAME_BLOCK.test(descriptor)) {
    return "fullName";
  }

  return null;
}

function getCandidateContainers(): HTMLElement[] {
  const containers = new Set<HTMLElement>();
  document.querySelectorAll("form").forEach((form) => containers.add(form));
  document.querySelectorAll("[role=\"form\"]").forEach((form) => containers.add(form as HTMLElement));
  return Array.from(containers);
}

function getCandidateFields(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll("input, textarea, select")) as HTMLElement[];
}

function hasCareerIndicator(container: HTMLElement, matches: Set<FieldKey>): boolean {
  if (matches.has("resume") || matches.has("coverLetter") || matches.has("portfolio")) {
    return true;
  }

  const host = window.location.hostname.toLowerCase();
  const action = container instanceof HTMLFormElement ? container.action.toLowerCase() : "";
  if (ATS_HOST_PATTERNS.some((pattern) => pattern.test(host) || pattern.test(action))) {
    return true;
  }

  const idClass = normalizeText(`${container.id} ${container.className}`);
  if (/\b(apply|application|career|job)\b/.test(idClass)) {
    return true;
  }

  const textSample = normalizeText((container.textContent || "").slice(0, 2000));
  return /\b(apply|application|resume|cv|cover letter|portfolio)\b/.test(textSample);
}

function scoreCareerContainer(container: HTMLElement, matches: Set<FieldKey>): number {
  let score = 0;

  if (matches.has("firstName")) score += 2;
  if (matches.has("lastName")) score += 2;
  if (matches.has("email")) score += 2;
  if (matches.has("phone")) score += 1;
  if (matches.has("linkedin") || matches.has("website")) score += 1;
  if (matches.has("resume") || matches.has("coverLetter") || matches.has("portfolio")) score += 2;

  const identityCount = ["firstName", "lastName", "fullName", "email", "phone"].filter((key) =>
    matches.has(key as FieldKey)
  ).length;
  if (identityCount >= 3) score += 2;

  const host = window.location.hostname.toLowerCase();
  const action = container instanceof HTMLFormElement ? container.action.toLowerCase() : "";
  if (ATS_HOST_PATTERNS.some((pattern) => pattern.test(host) || pattern.test(action))) {
    score += 2;
  }

  const textSample = normalizeText((container.textContent || "").slice(0, 2000));
  if (/\b(apply|application)\b/.test(textSample)) {
    score += 1;
  }

  return score;
}

function getProfileValue(profile: CareerProfile, key: FieldKey): string {
  switch (key) {
    case "firstName":
      return profile.firstName;
    case "lastName":
      return profile.lastName;
    case "fullName":
      return `${profile.firstName} ${profile.lastName}`.trim();
    case "email":
      return profile.email;
    case "phone":
      return profile.phone;
    case "linkedin":
      return profile.linkedin;
    case "website":
      return profile.website;
    case "resume":
      return profile.resumeFileName;
    default:
      return "";
  }
}

type FillableField = HTMLInputElement | HTMLTextAreaElement;

interface PlannedFill {
  element: FillableField;
  value: string;
}

interface ScanResult {
  container: HTMLElement;
  fills: PlannedFill[];
  fileFields: Array<{ element: HTMLInputElement; hint: string }>;
}

interface ScanOptions {
  /** Explicit user action (popup "Fill now"): relaxed detection, may refill fields we filled before. */
  manual: boolean;
}

function isVisible(element: HTMLElement): boolean {
  // Skips honeypot / off-screen template fields.
  return element.getClientRects().length > 0;
}

function isFieldEnabled(key: FieldKey): boolean {
  if (!TOGGLEABLE_KEYS.has(key)) return true;
  return settings?.autofillFields[key as AutofillFieldKey] !== false;
}

function canFill(element: FillableField, value: string, { manual }: ScanOptions): boolean {
  if (!value || !isVisible(element)) return false;
  const current = element.value.trim();
  if (current === value) return false;
  const skipFilled = settings?.autofillSkipFilled ?? true;

  if (manual) {
    // Never overwrite something the user typed; otherwise respect skipFilled.
    if (current && (skipFilled || userEditedFields.has(element))) return false;
    return true;
  }

  // Automatic: each field at most once per page, and never one the user has touched
  // (so clearing a filled field doesn't make us fight the user).
  if (handledFields.has(element) || userEditedFields.has(element)) return false;
  if (element.hasAttribute(AUTOFILL_ATTR)) return false;
  if (current && skipFilled) return false;
  return true;
}

function getScanContainers(): HTMLElement[] {
  const containers = getCandidateContainers();
  // Many ATS pages (React SPAs) render application fields without a <form>.
  if (containers.length === 0 && document.body) containers.push(document.body);
  return containers;
}

function scanForms(profile: CareerProfile, options: ScanOptions): ScanResult[] {
  const results: ScanResult[] = [];

  for (const container of getScanContainers()) {
    const fields = getCandidateFields(container);
    if (fields.length === 0) continue;

    const keyed = fields
      .map((field) => ({ field, key: matchFieldKey(field) }))
      .filter((entry): entry is { field: HTMLElement; key: FieldKey } => entry.key !== null);
    const matches = new Set(keyed.map((entry) => entry.key));

    if (options.manual) {
      if (scoreCareerContainer(container, matches) < MANUAL_MIN_SCORE) continue;
    } else {
      if (!hasCareerIndicator(container, matches)) continue;
      if (scoreCareerContainer(container, matches) < MIN_CAREER_SCORE) continue;
    }

    const result: ScanResult = { container, fills: [], fileFields: [] };
    for (const { field, key } of keyed) {
      if (key === "resume" || key === "coverLetter" || key === "portfolio") {
        if (isFileInput(field) && !field.hasAttribute(FILE_HINT_ATTR)) {
          result.fileFields.push({ element: field, hint: key === "resume" ? profile.resumeFileName : "" });
        }
        continue;
      }
      if (!isFieldEnabled(key) || !isEditableTextField(field)) continue;
      const value = getProfileValue(profile, key);
      if (canFill(field, value, options)) result.fills.push({ element: field, value });
    }

    if (result.fills.length > 0) results.push(result);
  }

  return results;
}

/** Set a value so framework-controlled inputs (React/Vue) pick it up. */
function setNativeValue(element: FillableField, value: string): void {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(element, value);
  else element.value = value;
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function applyFills(results: ScanResult[]): number {
  const record: typeof lastFill = [];

  for (const result of results) {
    for (const { element, value } of result.fills) {
      if (!element.isConnected) continue;
      const previous = element.value;
      setNativeValue(element, value);
      element.setAttribute(AUTOFILL_ATTR, "true");
      handledFields.add(element);
      record.push({ element, previous, filled: element.value });
    }
    for (const { element, hint } of result.fileFields) {
      element.setAttribute(FILE_HINT_ATTR, hint || "file");
      if (hint) element.title = `Attach ${hint}`;
    }
  }

  if (record.length > 0) {
    lastFill = record;
    showFilledToast(record.length, () => undoLastCareerFill());
  }
  return record.length;
}

/** Restore values from the most recent fill. Fields the user changed since are left alone. */
export function undoLastCareerFill(): number {
  let restored = 0;
  for (const { element, previous, filled } of lastFill) {
    if (!element.isConnected || element.value !== filled) continue;
    setNativeValue(element, previous);
    element.removeAttribute(AUTOFILL_ATTR);
    restored++;
    // Stays in handledFields so automatic mode won't immediately refill it.
  }
  lastFill = [];
  hideToast();
  return restored;
}

/**
 * Explicit "fill now" (e.g. from the popup). Ignores mode and site blocklist, but still
 * respects per-field toggles and never overwrites user-typed values.
 */
export function fillCareerFormsNow(): number {
  if (!profileCache) return 0;
  hideChip();
  return applyFills(scanForms(profileCache, { manual: true }));
}

function isActive(): boolean {
  return (
    !!settings &&
    !!profileCache &&
    settings.autofillMode !== "off" &&
    !isSiteBlocked(settings.autofillBlockedSites)
  );
}

function blockCurrentSite(): void {
  const host = window.location.hostname.replace(/^www\./, "");
  if (!host) return;
  const list = settings?.autofillBlockedSites ?? [];
  if (!list.includes(host)) {
    updateSettings({ autofillBlockedSites: [...list, host] }).catch((error) => {
      console.error("Failed to block site for career autofill:", error);
    });
  }
  showInfoToast(`Autofill turned off on ${host}`);
}

function runScan(): void {
  lastScanAt = Date.now();
  if (!isActive() || !settings || !profileCache) {
    hideChip();
    return;
  }

  const results = scanForms(profileCache, { manual: false });

  if (settings.autofillMode === "auto") {
    applyFills(results);
    return;
  }

  // "ask" mode
  if (chipDismissed) return;
  const count = results.reduce((sum, r) => sum + r.fills.length, 0);
  if (count === 0) {
    hideChip();
    return;
  }

  showChip(results[0].container, count, {
    onFill: () => {
      hideChip();
      if (!profileCache) return;
      // Rescan so we use the page's current state, not the one from when the chip appeared.
      applyFills(scanForms(profileCache, { manual: false }));
    },
    onNotNow: () => {
      chipDismissed = true;
      hideChip();
    },
    onNever: () => {
      chipDismissed = true;
      hideChip();
      blockCurrentSite();
    },
  });
}

/** Throttled: at most one scan per SCAN_THROTTLE_MS, with a short debounce to batch DOM bursts. */
function scheduleScan(): void {
  if (scanTimer !== undefined || !isActive()) return;
  const delay = Math.max(150, lastScanAt + SCAN_THROTTLE_MS - Date.now());
  scanTimer = window.setTimeout(() => {
    scanTimer = undefined;
    runScan();
  }, delay);
}

function isOwnUiNode(node: Node): boolean {
  return node instanceof Element && node.hasAttribute(AUTOFILL_UI_HOST_ATTR);
}

function startObserver(): void {
  if (observer) return;
  observer = new MutationObserver((mutations) => {
    const relevant = mutations.some(
      (m) => ![...Array.from(m.addedNodes), ...Array.from(m.removedNodes)].every(isOwnUiNode)
    );
    if (relevant) scheduleScan();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

function stopObserver(): void {
  observer?.disconnect();
  observer = null;
  window.clearTimeout(scanTimer);
  scanTimer = undefined;
}

function applyState(): void {
  if (isActive()) {
    startObserver();
    scheduleScan();
  } else {
    stopObserver();
    hideChip();
  }
}

function trackUserEdits(event: Event): void {
  if (!event.isTrusted) return;
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    userEditedFields.add(target);
  }
}

function handleMessage(
  message: unknown,
  _sender: chrome.runtime.MessageSender,
  sendResponse: (response: CareerAutofillFillResponse) => void
): boolean {
  const type = (message as { type?: string } | null)?.type;
  let count: number;
  if (type === CAREER_AUTOFILL_MESSAGES.FILL_NOW) count = fillCareerFormsNow();
  else if (type === CAREER_AUTOFILL_MESSAGES.UNDO) count = undoLastCareerFill();
  else return false;

  // Content script runs in every frame; let the frame that did something answer first,
  // and have the top frame answer 0 as a fallback.
  if (count > 0) {
    sendResponse({ filled: count });
    return false;
  }
  if (window.top === window) {
    window.setTimeout(() => sendResponse({ filled: 0 }), 300);
    return true;
  }
  return false;
}

export async function initializeCareerAutofill(): Promise<void> {
  [settings, profileCache] = await Promise.all([getSettings(), getCareerProfile()]);

  document.addEventListener("input", trackUserEdits, true);
  chrome.runtime.onMessage.addListener(handleMessage);

  onSettingsChanged((next) => {
    settings = next;
    applyState();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !changes[CAREER_PROFILE_KEY]) return;
    const nextProfile = changes[CAREER_PROFILE_KEY].newValue as Partial<CareerProfile> | undefined;
    profileCache = { ...DEFAULT_CAREER_PROFILE, ...(nextProfile ?? {}) };
    applyState();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyState, { once: true });
  } else {
    applyState();
  }
}
