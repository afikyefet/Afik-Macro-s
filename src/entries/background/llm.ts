/**
 * LLM job scoring (opt-in). Background service worker only: the API key is read here and never leaves,
 * not in any message and not in any error text. One Messages API call per job, cached by job id,
 * capped by a daily call budget.
 */

import {
  getLfSettings,
  getProfile,
  LF_LLM_KEY,
  LF_MESSAGES,
  yearsDev,
  type LlmResult,
  type ScoreJobRequest,
  type ScoreJobResponse,
} from "../../utils/linkedinFilter";

export const LLM_CACHE_PREFIX = "lf:llm:";
export const LLM_BUDGET_KEY = "lf:llmBudget";

const API_URL = "https://api.anthropic.com/v1/messages";
const TOOL_NAME = "report_job_fit";
const CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_DESCRIPTION_CHARS = 12_000;
const MAX_VERDICT_CHARS = 120;
const RETRIES = 2;
const MAX_RETRY_DELAY_MS = 30_000;

export const SYSTEM_PROMPT =
  'You evaluate job listings for one specific candidate. Use only the listing text and the candidate profile JSON. Be literal: a requirement is "must have" only if the listing presents it as required. Years: report the overall minimum the listing requires, not tech-specific minimums, unless no overall number exists. Score fit 0–100: hard requirements the candidate fails (years far above, primary language not in profile) cap the score at 40. Never invent requirements. Return only the tool call.';

const stringArray = { type: "array", items: { type: "string" } };
const nullable = (type: string) => ({ anyOf: [{ type }, { type: "null" }] });
const SENIORITY = ["junior", "mid", "senior", "lead", "unclear"] as const;
const ROLE_FAMILY = ["frontend-leaning", "balanced", "backend-heavy", "devops", "other"] as const;
const COMPANY_TYPE = ["product", "consultancy", "agency", "unclear"] as const;

/** Spec Phase 5 output. Strict tool use rejects min/max/maxLength, so the score range and verdict length are enforced in parseResult. */
export const RESULT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "min_years_overall", "seniority", "role_family", "company_type", "domain_tags", "must_have", "nice_to_have",
    "primary_backend_language", "hebrew_required", "red_flags", "match_score", "missing_must_haves", "one_line_verdict",
  ],
  properties: {
    min_years_overall: nullable("number"),
    seniority: { type: "string", enum: SENIORITY },
    role_family: { type: "string", enum: ROLE_FAMILY },
    company_type: { type: "string", enum: COMPANY_TYPE },
    domain_tags: stringArray,
    must_have: stringArray,
    nice_to_have: stringArray,
    primary_backend_language: nullable("string"),
    hebrew_required: { type: "boolean" },
    red_flags: stringArray,
    match_score: { type: "integer", description: "Fit from 0 to 100." },
    missing_must_haves: stringArray,
    one_line_verdict: { type: "string", description: `At most ${MAX_VERDICT_CHARS} characters.` },
  },
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

/** Tool input → LlmResult, clamped to the schema. Null when there is no usable score. */
export function parseResult(input: unknown): LlmResult | null {
  if (!isObject(input) || typeof input.match_score !== "number" || !Number.isFinite(input.match_score)) return null;
  const years = input.min_years_overall;
  return {
    min_years_overall: typeof years === "number" && Number.isFinite(years) && years >= 0 ? years : null,
    seniority: oneOf(input.seniority, SENIORITY, "unclear"),
    role_family: oneOf(input.role_family, ROLE_FAMILY, "other"),
    company_type: oneOf(input.company_type, COMPANY_TYPE, "unclear"),
    domain_tags: strings(input.domain_tags),
    must_have: strings(input.must_have),
    nice_to_have: strings(input.nice_to_have),
    primary_backend_language: typeof input.primary_backend_language === "string" ? input.primary_backend_language : null,
    hebrew_required: input.hebrew_required === true,
    red_flags: strings(input.red_flags),
    match_score: Math.min(100, Math.max(0, Math.round(input.match_score))),
    missing_must_haves: strings(input.missing_must_haves),
    one_line_verdict: typeof input.one_line_verdict === "string" ? input.one_line_verdict.slice(0, MAX_VERDICT_CHARS) : "",
  };
}

/** Headings that open a section with nothing to score: benefits and equal-opportunity boilerplate. */
const BOILERPLATE_HEADING =
  /^(benefits|perks|what we offer|we offer|why (join|work)|our benefits|equal (employment )?opportunity|eeo|diversity|הטבות|אנחנו מציעים|מה אנחנו מציעים)/i;
/** Headings that end a skipped section. Benefit bullets are short lines too, so only a known heading does. */
const SECTION_HEADING =
  /^(about|requirements|qualifications|responsibilities|what you('ll| will) (do|need|bring)|who you are|you have|must have|nice to have|advantage|bonus|preferred|the role|job description|תיאור|דרישות|תחומי אחריות|יתרון)/i;
const EEO_SENTENCE = /equal (employment )?opportunit|without regard to|reasonable accommodation|e-verify|protected veteran/i;
const MAX_HEADING_CHARS = 60;

/** Drops benefits sections and EEO sentences, collapses whitespace and caps the length. Sections need the original line breaks. */
export function prepareDescription(text: string): string {
  const kept: string[] = [];
  let skipping = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    if (line.length <= MAX_HEADING_CHARS) {
      if (BOILERPLATE_HEADING.test(line)) skipping = true;
      else if (SECTION_HEADING.test(line)) skipping = false;
    }
    if (skipping) continue;
    const sentences = line.split(/(?<=[.!?])\s+/).filter((sentence) => !EEO_SENTENCE.test(sentence));
    if (sentences.length > 0) kept.push(sentences.join(" "));
  }
  return kept.join("\n").slice(0, MAX_DESCRIPTION_CHARS);
}

const escapeXml = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function buildUserMessage(profile: unknown, req: Pick<ScoreJobRequest, "title" | "company" | "descriptionText">): string {
  return (
    `<profile>${JSON.stringify(profile)}</profile>` +
    `<listing title="${escapeXml(req.title)}" company="${escapeXml(req.company)}">${escapeXml(prepareDescription(req.descriptionText))}</listing>`
  );
}

/** Message boundary check: everything here comes from a content script running on linkedin.com. */
export function isScoreJobRequest(message: unknown): message is ScoreJobRequest {
  return (
    isObject(message) &&
    message.type === LF_MESSAGES.SCORE_JOB &&
    typeof message.jobId === "string" &&
    /^\d{1,20}$/.test(message.jobId) &&
    typeof message.title === "string" &&
    typeof message.company === "string" &&
    typeof message.descriptionText === "string"
  );
}

// sv-SE formats as YYYY-MM-DD, in local time.
export const todayKey = () => new Date().toLocaleDateString("sv-SE");

export async function getLlmUsageToday(): Promise<number> {
  const stored = (await chrome.storage.local.get(LLM_BUDGET_KEY))[LLM_BUDGET_KEY] as { day: string; count: number } | undefined;
  return stored?.day === todayKey() ? stored.count : 0;
}

/** Reservations run one at a time: each is a read-modify-write, so parallel scores could overspend. */
let budgetQueue: Promise<unknown> = Promise.resolve();

function reserveCall(limit: number): Promise<boolean> {
  const run = budgetQueue.then(async () => {
    const used = await getLlmUsageToday();
    if (used >= limit) return false;
    await chrome.storage.local.set({ [LLM_BUDGET_KEY]: { day: todayKey(), count: used + 1 } });
    return true;
  });
  budgetQueue = run.catch(() => undefined);
  return run;
}

type ScoreError = Extract<ScoreJobResponse, { ok: false }>;
const failed = (message: string): ScoreError => ({ ok: false, error: "failed", message });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function retryDelay(res: Response | null, attempt: number): number {
  const seconds = Number(res?.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, MAX_RETRY_DELAY_MS) : 1000 * 2 ** attempt;
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: unknown } };
    return typeof body.error?.message === "string" ? body.error.message : "";
  } catch {
    return "";
  }
}

async function callApi(key: string, model: string, budget: number, userMessage: string): Promise<LlmResult | ScoreError> {
  for (let attempt = 0; ; attempt++) {
    if (!(await reserveCall(budget))) {
      return { ok: false, error: "budget", message: `Daily LLM budget of ${budget} calls is used up. Scoring resumes tomorrow, or raise the budget in Snapkey settings.` };
    }
    let res: Response | null = null;
    try {
      res = await fetch(API_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
          // The key is the user's own, stored on this device; the call comes from the extension's service worker.
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model,
          max_tokens: 8000,
          system: SYSTEM_PROMPT,
          tools: [
            {
              name: TOOL_NAME,
              description: "Report how well the job listing fits the candidate. Call it exactly once.",
              input_schema: RESULT_SCHEMA,
              strict: true,
            },
          ],
          // Not a forced tool_choice: Opus 5.5, Sonnet 5.5 and Fable 5.1 reject it, and the model is user-selectable.
          tool_choice: { type: "auto", disable_parallel_tool_use: true },
          messages: [{ role: "user", content: userMessage }],
        }),
      });
    } catch {
      // Network failure: retried below like a 5xx.
    }

    if (res && (res.status === 401 || res.status === 403)) {
      return { ok: false, error: "auth", message: "Anthropic rejected the API key. Check it in Snapkey settings." };
    }
    if (!res || res.status === 429 || res.status >= 500) {
      if (attempt < RETRIES) {
        await sleep(retryDelay(res, attempt));
        continue;
      }
      return failed(res ? `Anthropic API is busy (HTTP ${res.status}). Try again later.` : "Couldn't reach the Anthropic API.");
    }
    if (!res.ok) {
      const detail = await errorMessage(res);
      return failed(`Anthropic API error (HTTP ${res.status})${detail ? `: ${detail}` : ""}`);
    }

    const data = (await res.json()) as { stop_reason?: string; content?: { type: string; name?: string; input?: unknown }[] };
    if (data.stop_reason === "refusal") return failed("The model declined to score this listing.");
    const call = data.content?.find((block) => block.type === "tool_use" && block.name === TOOL_NAME);
    return parseResult(call?.input) ?? failed("The model didn't return a usable score.");
  }
}

interface CacheEntry {
  result: LlmResult;
  at: number;
}

async function score(req: ScoreJobRequest): Promise<ScoreJobResponse> {
  const settings = await getLfSettings();
  if (!settings.enabled || !settings.llm.enabled) {
    return { ok: false, error: "disabled", message: "LLM scoring is off. Turn it on in Snapkey settings." };
  }

  const cacheKey = LLM_CACHE_PREFIX + req.jobId;
  // shortcut: expired entries are only overwritten, never swept; the daily budget bounds growth. Add a sweep if storage use matters.
  const cached = (await chrome.storage.local.get(cacheKey))[cacheKey] as CacheEntry | undefined;
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return { ok: true, result: cached.result, cached: true };

  const key = (await chrome.storage.local.get(LF_LLM_KEY))[LF_LLM_KEY];
  if (typeof key !== "string" || !key.trim()) {
    return { ok: false, error: "no-key", message: "Add your Anthropic API key in Snapkey settings to score jobs." };
  }

  const profile = await getProfile();
  const outcome = await callApi(
    key.trim(),
    settings.llm.model,
    settings.llm.dailyBudget,
    buildUserMessage({ ...profile, yearsDev: yearsDev(profile) }, req)
  );
  // Error text comes from the API; make sure it can't carry the key to the content script.
  if ("error" in outcome) return { ...outcome, message: outcome.message.split(key.trim()).join("[key]") };

  await chrome.storage.local.set({ [cacheKey]: { result: outcome, at: Date.now() } satisfies CacheEntry });
  return { ok: true, result: outcome, cached: false };
}

/** A job opened and clicked at once asks twice; both get the one call. */
const inFlight = new Map<string, Promise<ScoreJobResponse>>();

export function handleScoreJob(req: ScoreJobRequest): Promise<ScoreJobResponse> {
  const pending = inFlight.get(req.jobId);
  if (pending) return pending;
  const run = score(req)
    .catch((error: unknown): ScoreJobResponse => failed(error instanceof Error ? error.message : "Scoring failed."))
    .finally(() => inFlight.delete(req.jobId));
  inFlight.set(req.jobId, run);
  return run;
}
