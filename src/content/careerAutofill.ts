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
import type { DocumentSlot, StoredDocument } from "../utils/resumeStore";
import { documentToFile, getDocument, onDocumentsChanged } from "../utils/resumeStore";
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
  // Cover letter first: its section text often mentions "resume" too.
  { key: "coverLetter", patterns: [/cover letter/i, /coverletter/i, /motivation letter/i] },
  { key: "resume", patterns: [/r[eé]sum[eé]\b/i, /\bcv\b/i, /curriculum vitae/i] },
  { key: "portfolio", patterns: [/portfolio/i] },
];

const TEXT_FIELD_MATCHERS: FieldMatcher[] = [
  { key: "firstName", patterns: [/first name/i, /given name/i, /forename/i] },
  { key: "lastName", patterns: [/last name/i, /family name/i, /surname/i] },
  { key: "email", patterns: [/email/i, /e-mail/i] },
  { key: "phone", patterns: [/phone/i, /mobile/i, /cell/i, /\btel\b/i, /telephone/i] },
  // normalizeText splits camelCase, so "LinkedIn" arrives as "linked in".
  { key: "linkedin", patterns: [/linked ?in/i] },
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
let lastFill: UndoEntry[] = [];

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

/**
 * Custom upload widgets usually hide the <input type=file> and put the label text
 * ("Resume/CV", "Attach cover letter") in a nearby wrapper. Walk up a few levels and
 * use the nearest short block of text.
 */
function matchByNearbyText(element: HTMLElement): FieldKey | null {
  let node: HTMLElement | null = element.parentElement;
  for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
    const text = normalizeText(node.textContent || "");
    if (text.length > 300) break;
    const key = text ? matchesPatterns(text, FILE_FIELD_MATCHERS) : null;
    if (key) return key;
  }
  return null;
}

function matchFieldKey(element: HTMLElement): FieldKey | null {
  const descriptor = getElementDescriptor(element);

  if (isFileInput(element)) {
    return matchesPatterns(descriptor, FILE_FIELD_MATCHERS) ?? matchByNearbyText(element);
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

interface PlannedAttach {
  slot: DocumentSlot;
  /** The file input, or a drop target when the page exposes no reachable input. */
  target: HTMLElement;
  viaDrop: boolean;
}

interface ScanResult {
  container: HTMLElement;
  fills: PlannedFill[];
  attaches: PlannedAttach[];
  /** File inputs we won't attach to: they just get a filename hint. */
  hints: Array<{ element: HTMLInputElement; hint: string }>;
  /** Why something wasn't attached (shown in the chip / toast). */
  notes: string[];
}

interface Scan {
  results: ScanResult[];
  /** A career form was found but stored documents haven't been loaded yet. */
  needsDocuments: boolean;
}

type UndoEntry =
  | { kind: "text"; element: FillableField; previous: string; filled: string }
  | { kind: "file"; element: HTMLInputElement; file: File };

interface ScanOptions {
  /** Explicit user action (popup "Fill now"): relaxed detection, may refill fields we filled before. */
  manual: boolean;
}

const MISSING_RESUME_NOTE = "Add your resume in the extension popup to auto-attach";
const SLOT_LABELS: Record<DocumentSlot, string> = { resume: "resume", coverLetter: "cover letter" };
const DROPZONE_SELECTOR = [
  '[class*="dropzone" i]',
  '[class*="drop-zone" i]',
  '[class*="file-drop" i]',
  '[data-testid*="dropzone" i]',
  '[data-automation-id*="file-upload" i]',
].join(", ");

/**
 * Stored resume / cover letter. null = not loaded yet: they can be several MB, so they're
 * only read from storage once a career form is actually detected on the page.
 */
let documents: Partial<Record<DocumentSlot, StoredDocument>> | null = null;
let documentsLoading: Promise<void> | null = null;
/** Slots already dropped onto a dropzone this page (drops can't be verified or undone). */
const droppedSlots = new Set<DocumentSlot>();

function ensureDocuments(): Promise<void> {
  if (documents) return Promise.resolve();
  documentsLoading ??= Promise.all([getDocument("resume"), getDocument("coverLetter")])
    .then(([resume, coverLetter]) => {
      documents = {};
      if (resume) documents.resume = resume;
      if (coverLetter) documents.coverLetter = coverLetter;
    })
    .catch((error) => {
      console.error("Failed to load stored documents for career autofill:", error);
      documents = {};
    })
    .finally(() => {
      documentsLoading = null;
    });
  return documentsLoading;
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

/** Does the input's `accept` attribute allow this document? */
function acceptsDocument(input: HTMLInputElement, doc: StoredDocument): boolean {
  const tokens = input.accept
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const name = doc.name.toLowerCase();
  const type = doc.type.toLowerCase();
  return tokens.some((token) => {
    if (token.startsWith(".")) return name.endsWith(token);
    if (token.endsWith("/*")) return type.startsWith(token.slice(0, -1));
    return type === token;
  });
}

function attachEnabled(): boolean {
  return settings?.autofillAttachFiles !== false;
}

function planFileInput(
  input: HTMLInputElement,
  key: FieldKey,
  profile: CareerProfile,
  options: ScanOptions,
  result: ScanResult
): void {
  if (input.disabled || (input.files?.length ?? 0) > 0) return;
  if (!options.manual && (handledFields.has(input) || userEditedFields.has(input))) return;

  const slot = key === "resume" || key === "coverLetter" ? key : null;
  const doc = slot ? documents?.[slot] : undefined;

  if (!slot || !doc || !attachEnabled()) {
    if (!input.hasAttribute(FILE_HINT_ATTR)) {
      result.hints.push({ element: input, hint: key === "resume" ? profile.resumeFileName : "" });
    }
    if (slot === "resume" && documents && !doc && attachEnabled()) result.notes.push(MISSING_RESUME_NOTE);
    return;
  }

  if (!acceptsDocument(input, doc)) {
    const label = SLOT_LABELS[slot];
    result.notes.push(
      `${label[0].toUpperCase()}${label.slice(1)} not attached: this site only accepts ${input.accept}`
    );
    return;
  }

  result.attaches.push({ slot, target: input, viaDrop: false });
}

/** A visible custom dropzone for this slot that has no file input we could use instead. */
function findDropzone(container: HTMLElement, slot: DocumentSlot): HTMLElement | null {
  for (const zone of Array.from(container.querySelectorAll<HTMLElement>(DROPZONE_SELECTOR))) {
    if (zone.querySelector('input[type="file"]') || !isVisible(zone)) continue;
    const key = matchesPatterns(normalizeText(zone.textContent || ""), FILE_FIELD_MATCHERS) ?? matchByNearbyText(zone);
    if (key === slot) return zone;
  }
  return null;
}

function getScanContainers(): HTMLElement[] {
  const containers = getCandidateContainers();
  // Many ATS pages (React SPAs) render application fields without a <form>.
  if (containers.length === 0 && document.body) containers.push(document.body);
  return containers;
}

function scanForms(profile: CareerProfile, options: ScanOptions): Scan {
  const scan: Scan = { results: [], needsDocuments: false };

  for (const container of getScanContainers()) {
    const fields = getCandidateFields(container);
    if (fields.length === 0) continue;

    const keyed = fields.map((field) => ({ field, key: matchFieldKey(field) }));
    // A single unlabelled upload on an application form is almost always the resume.
    const unlabelledFiles = keyed.filter((entry) => entry.key === null && isFileInput(entry.field));
    if (unlabelledFiles.length === 1 && !keyed.some((entry) => entry.key === "resume")) {
      unlabelledFiles[0].key = "resume";
    }
    const matched = keyed.filter((entry): entry is { field: HTMLElement; key: FieldKey } => entry.key !== null);
    const matches = new Set(matched.map((entry) => entry.key));

    if (options.manual) {
      if (scoreCareerContainer(container, matches) < MANUAL_MIN_SCORE) continue;
    } else {
      if (!hasCareerIndicator(container, matches)) continue;
      if (scoreCareerContainer(container, matches) < MIN_CAREER_SCORE) continue;
    }

    if (attachEnabled() && documents === null) {
      scan.needsDocuments = true;
      continue;
    }

    const result: ScanResult = { container, fills: [], attaches: [], hints: [], notes: [] };
    const slotsWithInput = new Set<FieldKey>();

    for (const { field, key } of matched) {
      if (isFileInput(field)) {
        slotsWithInput.add(key);
        planFileInput(field, key, profile, options, result);
        continue;
      }
      if (key === "resume" || key === "coverLetter" || key === "portfolio") continue;
      if (!isFieldEnabled(key) || !isEditableTextField(field)) continue;
      const value = getProfileValue(profile, key);
      if (canFill(field, value, options)) result.fills.push({ element: field, value });
    }

    // Fallback: upload widgets with no reachable <input type=file>.
    if (attachEnabled() && documents) {
      for (const slot of ["resume", "coverLetter"] as const) {
        if (slotsWithInput.has(slot) || droppedSlots.has(slot) || !documents[slot]) continue;
        const zone = findDropzone(container, slot);
        if (zone) result.attaches.push({ slot, target: zone, viaDrop: true });
      }
    }

    if (result.fills.length || result.attaches.length || result.hints.length || result.notes.length) {
      scan.results.push(result);
    }
  }

  return scan;
}

/** Scan, loading stored documents first if a career form needs them. */
async function scanWithDocuments(profile: CareerProfile, options: ScanOptions): Promise<ScanResult[]> {
  const scan = scanForms(profile, options);
  if (!scan.needsDocuments) return scan.results;
  await ensureDocuments();
  return scanForms(profile, options).results;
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

function setInputFiles(input: HTMLInputElement, files: FileList): void {
  input.files = files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function attachFile(input: HTMLInputElement, file: File): boolean {
  try {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    // Check before dispatching: some widgets read the file on change and then reset the input.
    if ((input.files?.length ?? 0) === 0) return false;
    setInputFiles(input, transfer.files);
    return true;
  } catch (error) {
    console.warn("Career autofill: couldn't attach file", error);
    return false;
  }
}

function dropFile(zone: HTMLElement, file: File): boolean {
  try {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    for (const type of ["dragenter", "dragover", "drop"]) {
      zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }
    return true;
  } catch (error) {
    console.warn("Career autofill: couldn't drop file", error);
    return false;
  }
}

/** File names of the documents a fill would attach, resume first. */
function getAttachmentNames(results: ScanResult[]): string[] {
  const slots = new Set(results.flatMap((r) => r.attaches.map((a) => a.slot)));
  return (["resume", "coverLetter"] as const)
    .filter((slot) => slots.has(slot))
    .map((slot) => documents?.[slot]?.name ?? SLOT_LABELS[slot]);
}

function getNotes(results: ScanResult[]): string[] {
  return Array.from(new Set(results.flatMap((r) => r.notes)));
}

/**
 * @param explicit the user asked for this fill (chip / popup): report even when nothing was filled.
 */
function applyFills(results: ScanResult[], explicit: boolean): number {
  const record: UndoEntry[] = [];
  const notes = getNotes(results);
  let count = 0;

  for (const result of results) {
    for (const { element, value } of result.fills) {
      if (!element.isConnected) continue;
      const previous = element.value;
      setNativeValue(element, value);
      element.setAttribute(AUTOFILL_ATTR, "true");
      handledFields.add(element);
      record.push({ kind: "text", element, previous, filled: element.value });
      count++;
    }

    for (const { slot, target, viaDrop } of result.attaches) {
      const doc = documents?.[slot];
      if (!doc || !target.isConnected) continue;
      let file: File;
      try {
        file = documentToFile(doc);
      } catch (error) {
        console.error("Career autofill: stored document is unreadable", error);
        notes.push(`Couldn't read your stored ${SLOT_LABELS[slot]}`);
        continue;
      }

      if (viaDrop) {
        if (droppedSlots.has(slot)) continue;
        droppedSlots.add(slot);
        if (dropFile(target, file)) count++;
        continue;
      }

      const input = target as HTMLInputElement;
      if ((input.files?.length ?? 0) > 0) continue;
      handledFields.add(input);
      if (attachFile(input, file)) {
        input.setAttribute(AUTOFILL_ATTR, "true");
        record.push({ kind: "file", element: input, file });
        count++;
      } else {
        notes.push(`Couldn't attach your ${SLOT_LABELS[slot]} here`);
      }
    }

    for (const { element, hint } of result.hints) {
      element.setAttribute(FILE_HINT_ATTR, hint || "file");
      if (hint) element.title = `Attach ${hint}`;
    }
  }

  const note = Array.from(new Set(notes)).join(" · ") || undefined;
  if (count > 0) {
    lastFill = record;
    showFilledToast(count, () => undoLastCareerFill(), note);
  } else if (explicit) {
    showInfoToast(note ?? "Nothing to fill on this page");
  }
  return count;
}

function isSameFile(a: File, b: File): boolean {
  return a === b || (a.name === b.name && a.size === b.size && a.lastModified === b.lastModified);
}

/** Restore values from the most recent fill. Fields the user changed since are left alone. */
export function undoLastCareerFill(): number {
  let restored = 0;
  for (const entry of lastFill) {
    const { element } = entry;
    if (!element.isConnected) continue;

    if (entry.kind === "text") {
      if (element.value !== entry.filled) continue;
      setNativeValue(element, entry.previous);
    } else {
      const files = entry.element.files;
      if (!files || files.length !== 1 || !isSameFile(files[0], entry.file)) continue;
      setInputFiles(entry.element, new DataTransfer().files);
    }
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
export async function fillCareerFormsNow(): Promise<number> {
  if (!profileCache) return 0;
  hideChip();
  return applyFills(await scanWithDocuments(profileCache, { manual: true }), true);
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

async function runScan(): Promise<void> {
  lastScanAt = Date.now();
  if (!isActive() || !profileCache) {
    hideChip();
    return;
  }

  const results = await scanWithDocuments(profileCache, { manual: false });
  // Settings may have changed while documents were loading.
  if (!isActive() || !settings) return;

  if (settings.autofillMode === "auto") {
    applyFills(results, false);
    return;
  }

  // "ask" mode
  if (chipDismissed) return;
  const fieldCount = results.reduce((sum, r) => sum + r.fills.length, 0);
  const attachments = getAttachmentNames(results);
  if (fieldCount === 0 && attachments.length === 0) {
    hideChip();
    return;
  }

  showChip(results.find((r) => r.fills.length || r.attaches.length)?.container ?? results[0].container, {
    fieldCount,
    attachments,
    note: getNotes(results).join(" · ") || undefined,
    onFill: () => {
      hideChip();
      if (!profileCache) return;
      // Rescan so we use the page's current state, not the one from when the chip appeared.
      scanWithDocuments(profileCache, { manual: false })
        .then((fresh) => applyFills(fresh, true))
        .catch((error) => console.error("Career autofill failed:", error));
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
    runScan().catch((error) => console.error("Career autofill scan failed:", error));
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
  let pending: Promise<number>;
  if (type === CAREER_AUTOFILL_MESSAGES.FILL_NOW) pending = fillCareerFormsNow();
  else if (type === CAREER_AUTOFILL_MESSAGES.UNDO) pending = Promise.resolve(undoLastCareerFill());
  else return false;

  // Content script runs in every frame: the frame that did something answers; the top
  // frame answers 0 as a fallback, late enough for a subframe still loading documents.
  const isTopFrame = window.top === window;
  pending
    .then((count) => {
      if (count > 0) sendResponse({ filled: count });
      else if (isTopFrame) window.setTimeout(() => sendResponse({ filled: 0 }), 1000);
    })
    .catch((error) => {
      console.error("Career autofill failed:", error);
      if (isTopFrame) sendResponse({ filled: 0 });
    });
  return true;
}

export async function initializeCareerAutofill(): Promise<void> {
  [settings, profileCache] = await Promise.all([getSettings(), getCareerProfile()]);

  document.addEventListener("input", trackUserEdits, true);
  chrome.runtime.onMessage.addListener(handleMessage);

  onSettingsChanged((next) => {
    settings = next;
    applyState();
  });

  onDocumentsChanged((docs) => {
    // Only keep them if this page already needed them; otherwise they load lazily.
    if (documents) documents = docs;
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

/** Internals exposed for unit tests only. Not part of the content-script API. */
export const __testing = {
  matchFieldKey,
  acceptsDocument,
  scanForms,
  applyFills,
  trackUserEdits,
  markUserEdited: (element: HTMLElement) => userEditedFields.add(element),
  setState(state: {
    settings: ExtensionSettings;
    profile: CareerProfile;
    documents?: Partial<Record<DocumentSlot, StoredDocument>> | null;
  }): void {
    settings = state.settings;
    profileCache = state.profile;
    documents = state.documents === undefined ? {} : state.documents;
    lastFill = [];
    chipDismissed = false;
    droppedSlots.clear();
  },
};
