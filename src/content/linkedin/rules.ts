/**
 * Job filter rules: one pure function per rule id, and the engine that turns their results into a Verdict.
 * Rules read only their input and settings, so re-running them on a settings change needs no DOM work.
 */

import type { JobState } from "../../utils/jobHistory";
import type {
  JobDetails,
  LfSettings,
  LlmResult,
  Profile,
  Reason,
  RuleId,
  Verdict,
  Workplace,
} from "../../utils/linkedinFilter";
import type { JobCard } from "./parse";

export interface RuleInput {
  card: JobCard;
  details?: JobDetails;
  llm?: LlmResult;
  /** Snapkey's own job history for this job. */
  historyState?: JobState | null;
}

export interface RuleContext {
  settings: LfSettings;
  profile: Profile;
  now: number;
  /** Same company + title already seen earlier this session under another job id. */
  isDuplicate?: boolean;
}

export type RuleResult = Omit<Reason, "ruleId">;
export type Rule = (input: RuleInput, ctx: RuleContext) => RuleResult | null;

const block = (label: string): RuleResult => ({ label, severity: "block" });

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Compiled once per word list: settings arrays keep their identity until the settings change. */
const matchers = new WeakMap<readonly string[], RegExp | null>();

/** Whole-word, case-insensitive. Works for terms with punctuation ("Sr.", "C#") and any script. */
function wordMatcher(words: readonly string[]): RegExp | null {
  if (!matchers.has(words)) {
    const terms = words.map((w) => w.trim()).filter(Boolean).map(escape);
    matchers.set(words, terms.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${terms.join("|")})(?![\\p{L}\\p{N}])`, "iu") : null);
  }
  return matchers.get(words) ?? null;
}

/** "Acme Ltd." / "ACME, Inc" → "acme". */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+(ltd|inc|llc|corp|co|gmbh|limited|בע מ)$/u, "");
}

export const dedupeKey = (card: Pick<JobCard, "company" | "title">) =>
  `${normalizeName(card.company)}|${normalizeName(card.title)}`;

const POSTED_UNIT_DAYS: Record<string, number> = { minute: 0, hour: 0, day: 1, week: 7, month: 30, year: 365 };

/** "3 days ago", "Reposted 2 weeks ago", "just now" → whole days; null when unknown. */
export function postedDays(text: string | undefined): number | null {
  if (!text) return null;
  if (/just now/i.test(text)) return 0;
  const match = text.match(/(\d+)\s+(minute|hour|day|week|month|year)s?\s+ago/i);
  return match ? Number(match[1]) * POSTED_UNIT_DAYS[match[2].toLowerCase()] : null;
}

const WORKPLACE_LABEL: Record<Workplace, string> = { onsite: "On-site", hybrid: "Hybrid", remote: "Remote" };

/**
 * Rules by id. The engine runs those whose `settings.rules[id]` is on.
 * Description and tracker rules (DETAIL_RULE_IDS, appliedCompany) slot in here as more entries.
 */
export const RULES: Partial<Record<RuleId, Rule>> = {
  titleExclude: ({ card }, { settings }) => {
    const hit = wordMatcher(settings.titleExclude)?.exec(card.title);
    if (!hit) return null;
    // Label with the configured word ("Senior"), not the title's casing.
    const word = settings.titleExclude.find((w) => w.trim().toLowerCase() === hit[1].toLowerCase()) ?? hit[1];
    return block(`${word} title`);
  },
  titleInclude: ({ card }, { settings }) => {
    const matcher = wordMatcher(settings.titleInclude);
    return matcher && !matcher.test(card.title) ? block("Off-target title") : null;
  },
  companyBlock: ({ card }, { settings }) => {
    const company = normalizeName(card.company);
    return company && settings.companyBlock.some((c) => normalizeName(c) === company) ? block("Blocked company") : null;
  },
  hidePromoted: ({ card }) => (card.promoted ? block("Promoted") : null),
  hideViewed: ({ card, historyState }) => (card.viewed || historyState === "viewed" ? block("Viewed") : null),
  hideApplied: ({ card, historyState }) => (card.applied || historyState === "applied" ? block("Applied") : null),
  easyApplyOnly: ({ card }) => (card.easyApply ? null : block("No Easy Apply")),
  workplace: ({ card }, { settings }) =>
    card.workplace && !settings.workplaceAllowed.includes(card.workplace) ? block(WORKPLACE_LABEL[card.workplace]) : null,
  locationExclude: ({ card }, { settings }) => {
    const location = card.location.toLowerCase();
    const term = settings.locationExclude.find((t) => t.trim() && location.includes(t.trim().toLowerCase()));
    return term ? block(term.trim()) : null;
  },
  maxAge: ({ card }, { settings }) => {
    const days = postedDays(card.postedText);
    return days !== null && days > settings.maxAgeDays ? block(`${days}d old`) : null;
  },
  hideReposted: ({ card }) => (card.reposted ? block("Reposted") : null),
  dedupe: (_, { isDuplicate }) => (isDuplicate ? { label: "Duplicate", severity: "warn" } : null),
};

/** Runs every enabled rule. Any block → the global mode (dim or hide); otherwise any boost → highlight. */
export function evaluate(input: RuleInput, ctx: RuleContext): Verdict {
  const reasons: Reason[] = [];
  for (const [ruleId, rule] of Object.entries(RULES) as [RuleId, Rule][]) {
    if (!ctx.settings.rules[ruleId]) continue;
    const result = rule(input, ctx);
    if (result) reasons.push({ ruleId, ...result });
  }
  const action = reasons.some((r) => r.severity === "block")
    ? ctx.settings.mode
    : reasons.some((r) => r.severity === "boost")
      ? "highlight"
      : "show";
  return { action, reasons };
}
