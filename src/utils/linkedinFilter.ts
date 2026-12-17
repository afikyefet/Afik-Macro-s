/**
 * LinkedIn job filter: shared types, defaults and storage. The content script, popup, options page and
 * background all go through this module. Everything is in chrome.storage.local under lf:* keys, so the
 * feature can be switched off or removed without touching other Snapkey data.
 */

export type Workplace = "onsite" | "hybrid" | "remote";
/** What happens to a card a rule blocks. Dim by default so nothing disappears silently. */
export type FilterMode = "hide" | "dim" | "collapse";

/** Rules that need only the card in the list. */
export const CARD_RULE_IDS = [
  "titleExclude",
  "titleInclude",
  "companyBlock",
  "hidePromoted",
  "hideViewed",
  "hideApplied",
  "easyApplyOnly",
  "workplace",
  "locationExclude",
  "maxAge",
  "hideReposted",
  "dedupe",
] as const;
/** Rules that need the job description (opened jobs, or cached details). */
export const DETAIL_RULE_IDS = [
  "maxYoe",
  "warnYoe",
  "primaryLanguageBlock",
  "bodySeniority",
  "hebrewRequired",
  "clearance",
  "eliteUnit",
  "degreeRequired",
  "agency",
  "stackScore",
] as const;
/** Rules that need Snapkey's own tracker. */
export const TRACKER_RULE_IDS = ["appliedCompany"] as const;

export type RuleId = (typeof CARD_RULE_IDS)[number] | (typeof DETAIL_RULE_IDS)[number] | (typeof TRACKER_RULE_IDS)[number];

export interface Preset {
  id: string;
  name: string;
  /** LinkedIn search query params, e.g. { keywords: "...", f_TPR: "r86400", sortBy: "DD" }. */
  params: Record<string, string>;
}

export interface LlmSettings {
  enabled: boolean;
  provider: "anthropic";
  model: string;
  /** Max provider calls per local day. */
  dailyBudget: number;
  /** Score as soon as a job is opened; otherwise only on click. */
  autoScore: boolean;
}

export interface LfSettings {
  schemaVersion: number;
  enabled: boolean;
  mode: FilterMode;
  rules: Record<RuleId, boolean>;
  /** Whole-word, case-insensitive. */
  titleExclude: string[];
  /** When on, a title must contain at least one of these. */
  titleInclude: string[];
  companyBlock: string[];
  workplaceAllowed: Workplace[];
  /** Case-insensitive substrings of the location text. */
  locationExclude: string[];
  maxAgeDays: number;
  /** appliedCompany: block jobs at companies applied to within this many days. */
  appliedCompanyDays: number;
  presets: Preset[];
  llm: LlmSettings;
  /** Job Tracker (localhost app): the shared list of applications Snapkey reads and reports to. */
  jobTracker: { enabled: boolean; url: string };
}

/** The candidate the filter and the LLM score against (spec §7). */
export interface Profile {
  titleTargets: string[];
  /** yearsDev is computed from this (YYYY-MM-DD), so it stays correct over time. */
  devStartDate: string;
  yearsTotalTech: number;
  /** maxYoe blocks jobs asking for more years than this. */
  maxYearsAcceptable: number;
  stackStrong: string[];
  stackSome: string[];
  stackNone: string[];
  blockedPrimaryLanguages: string[];
  boostDomains: string[];
  languages: string[];
  degree: string;
  location: string;
  workplace: Workplace[];
}

export interface Reason {
  ruleId: RuleId | "llm";
  /** Short chip text: "Senior title", "4+ yrs", "Promoted". */
  label: string;
  severity: "block" | "warn" | "boost" | "info";
}

export interface Verdict {
  action: "show" | "highlight" | FilterMode;
  /** 0–100 once description data exists. */
  score?: number;
  reasons: Reason[];
}

/** What the description says (spec Phase 4). Cached by job id; holds no raw description text. */
export interface JobDetails {
  jobId: string;
  language: "he" | "en" | "mixed";
  yoe: { min: number | null; max: number | null; raw: string[]; scoped: { tech: string; years: number }[] };
  mustHave: string[];
  niceToHave: string[];
  primaryLanguages: string[];
  signals: {
    seniorityBody: string[];
    hebrewRequired: boolean;
    clearance: boolean;
    eliteUnit: boolean;
    degreeRequired: "required" | "or-equivalent" | "none";
    agency: boolean;
    officeDays?: number;
  };
  applicantsText?: string;
  extractedAt: number;
}

/** LLM output (spec Phase 5 schema). */
export interface LlmResult {
  min_years_overall: number | null;
  seniority: "junior" | "mid" | "senior" | "lead" | "unclear";
  role_family: "frontend-leaning" | "balanced" | "backend-heavy" | "devops" | "other";
  company_type: "product" | "consultancy" | "agency" | "unclear";
  domain_tags: string[];
  must_have: string[];
  nice_to_have: string[];
  primary_backend_language: string | null;
  hebrew_required: boolean;
  red_flags: string[];
  match_score: number;
  missing_must_haves: string[];
  one_line_verdict: string;
}

/**
 * Content script → background. Answered through sendResponse with a ScoreJobResponse.
 * The API key never leaves the background: it is not in any message, in either direction.
 */
export const LF_MESSAGES = {
  SCORE_JOB: "lf:scoreJob",
  /** Popup → the LinkedIn tab's top frame. Answered with FilterStats on job pages; no answer elsewhere. */
  STATS: "lf:stats",
} as const;

/** This page's filter counts, for the popup. */
export interface FilterStats {
  processed: number;
  hidden: number;
  dimmed: number;
  collapsed: number;
  highlighted: number;
}

export interface ScoreJobRequest {
  type: typeof LF_MESSAGES.SCORE_JOB;
  jobId: string;
  title: string;
  company: string;
  descriptionText: string;
}

export type ScoreJobResponse =
  | { ok: true; result: LlmResult; cached: boolean }
  | { ok: false; error: "disabled" | "no-key" | "auth" | "budget" | "failed"; message: string };

export const LF_SETTINGS_KEY = "lf:settings";
export const LF_PROFILE_KEY = "lf:profile";
/** Read only in the background service worker. The options page writes it; content scripts never touch it. */
export const LF_LLM_KEY = "lf:llmKey";
/** LLM scores by job id as { result, at }: written by the background, read by the content script's cache. */
export const LF_LLM_CACHE_PREFIX = "lf:llm:";
export const LF_SCHEMA_VERSION = 1;

export const DEFAULT_PROFILE: Profile = {
  titleTargets: ["Full Stack Developer", "Full-Stack Engineer", "Frontend Developer", "Web Developer"],
  devStartDate: "2025-08-01",
  yearsTotalTech: 1.8,
  maxYearsAcceptable: 3,
  stackStrong: [
    "TypeScript", "JavaScript", "React", "Next.js", "Node.js", "NestJS", "PostgreSQL", "Angular", "Playwright",
    "Strapi", "Auth0", "Redis", "Tailwind CSS", "Zustand", "Docker", "Git", "GitHub Actions", "Turborepo",
  ],
  stackSome: [
    "Express", "MongoDB", "Redux", "SCSS", "BigQuery", "GCP", "AWS S3", "Go", "Shopify", "Liquid", "n8n",
    "LLM/RAG", "Azure DevOps",
  ],
  stackNone: ["Kubernetes", "Kafka", "GraphQL", "TypeORM", "Python", "Java", "C#", ".NET", "microservices"],
  blockedPrimaryLanguages: ["Java", "C#", ".NET", "Python", "PHP", "Ruby"],
  boostDomains: ["e-commerce", "AI products", "SaaS", "health"],
  languages: ["Hebrew (native)", "English (fluent)"],
  degree: "B.Sc. CS in progress",
  location: "Tel Aviv",
  workplace: ["hybrid", "onsite", "remote"],
};

export const DEFAULT_LF_SETTINGS: LfSettings = {
  schemaVersion: LF_SCHEMA_VERSION,
  enabled: true,
  mode: "dim",
  rules: {
    titleExclude: true,
    titleInclude: false,
    companyBlock: true,
    hidePromoted: false,
    hideViewed: false,
    hideApplied: true,
    easyApplyOnly: false,
    workplace: false,
    locationExclude: false,
    maxAge: false,
    hideReposted: false,
    dedupe: true,
    maxYoe: true,
    warnYoe: true,
    primaryLanguageBlock: true,
    bodySeniority: true,
    hebrewRequired: true,
    clearance: true,
    eliteUnit: true,
    degreeRequired: true,
    agency: true,
    stackScore: true,
    appliedCompany: true,
  },
  titleExclude: ["Senior", "Sr.", "Staff", "Principal", "Lead", "Manager", "Head", "Architect", "Director", "VP"],
  titleInclude: ["full stack", "fullstack", "full-stack", "frontend", "front end", "front-end", "web"],
  companyBlock: [],
  workplaceAllowed: ["onsite", "hybrid", "remote"],
  locationExclude: [],
  maxAgeDays: 14,
  appliedCompanyDays: 90,
  presets: [
    { id: "tlv-24h", name: "TLV · last 24h · newest", params: { location: "Tel Aviv", f_TPR: "r86400", sortBy: "DD" } },
    { id: "tlv-1h", name: "TLV · last hour", params: { location: "Tel Aviv", f_TPR: "r3600", sortBy: "DD" } },
    {
      id: "hybrid-remote-no-senior",
      name: "Hybrid/remote · no senior",
      params: {
        keywords: '("full stack" OR fullstack OR "full-stack" OR frontend) NOT (senior OR lead OR staff OR principal)',
        location: "Israel",
        f_WT: "2,3",
        sortBy: "DD",
      },
    },
  ],
  llm: {
    enabled: false,
    provider: "anthropic",
    model: "claude-haiku-5-5",
    dailyBudget: 150,
    autoScore: false,
  },
  jobTracker: { enabled: true, url: "http://localhost:3210" },
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Legal-form suffixes that vary between listings of the same company ("בע״מ" arrives as "בע מ" after punctuation). */
const LEGAL_SUFFIX = /\s(ltd|limited|inc|incorporated|llc|corp|corporation|co|plc|gmbh|בע מ)$/u;

/**
 * Case- and punctuation-insensitive name for comparing companies and titles across listings:
 * "GreenVibe Technologies, LTD." → "greenvibe technologies", "Full-Stack Developer!" → "full stack developer".
 */
export function normalizeName(name: string): string {
  let out = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  for (let prev = ""; prev !== out; ) {
    prev = out;
    out = out.replace(LEGAL_SUFFIX, "").trim();
  }
  return out;
}

/** Years since devStartDate, one decimal. */
export function yearsDev(profile: Pick<Profile, "devStartDate">, now = Date.now()): number {
  const start = Date.parse(profile.devStartDate);
  if (Number.isNaN(start) || start > now) return 0;
  return Math.round(((now - start) / (365.25 * DAY_MS)) * 10) / 10;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/**
 * Stored settings of any version → current settings. Missing fields come from the defaults, so adding a
 * setting needs no migration. Renames and reshapes go here as `if (version < N)` steps before the merge.
 */
export function migrateLfSettings(raw: unknown): LfSettings {
  const stored = (isObject(raw) ? raw : {}) as Partial<LfSettings>;
  return {
    ...DEFAULT_LF_SETTINGS,
    ...stored,
    rules: { ...DEFAULT_LF_SETTINGS.rules, ...(isObject(stored.rules) ? stored.rules : {}) },
    llm: { ...DEFAULT_LF_SETTINGS.llm, ...(isObject(stored.llm) ? stored.llm : {}) },
    jobTracker: { ...DEFAULT_LF_SETTINGS.jobTracker, ...(isObject(stored.jobTracker) ? stored.jobTracker : {}) },
    schemaVersion: LF_SCHEMA_VERSION,
  };
}

export async function getLfSettings(): Promise<LfSettings> {
  const raw = await chrome.storage.local.get(LF_SETTINGS_KEY);
  return migrateLfSettings(raw[LF_SETTINGS_KEY]);
}

export async function updateLfSettings(patch: Partial<LfSettings>): Promise<LfSettings> {
  const next = { ...(await getLfSettings()), ...patch };
  await chrome.storage.local.set({ [LF_SETTINGS_KEY]: next });
  return next;
}

export function onLfSettingsChanged(cb: (settings: LfSettings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes[LF_SETTINGS_KEY]) cb(migrateLfSettings(changes[LF_SETTINGS_KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

const withProfileDefaults = (raw: unknown): Profile => ({ ...DEFAULT_PROFILE, ...(isObject(raw) ? raw : {}) });

export async function getProfile(): Promise<Profile> {
  const raw = await chrome.storage.local.get(LF_PROFILE_KEY);
  return withProfileDefaults(raw[LF_PROFILE_KEY]);
}

export async function saveProfile(profile: Profile): Promise<void> {
  await chrome.storage.local.set({ [LF_PROFILE_KEY]: profile });
}

export function onProfileChanged(cb: (profile: Profile) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes[LF_PROFILE_KEY]) cb(withProfileDefaults(changes[LF_PROFILE_KEY].newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
