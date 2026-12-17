/**
 * Job filter rules: one pure function per rule id, and the engine that turns their results into a Verdict.
 * Rules read only their input and settings, so re-running them on a settings change needs no DOM work.
 */

import type { JobState } from "../../utils/jobHistory";
import { normalizeName, yearsDev } from "../../utils/linkedinFilter";
import { companyAppliedWithin, type Tracker } from "../../utils/linkedinTracker";
import type { JtMatch } from "../../utils/jobTracker";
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
import { matchStack } from "./stack";

export interface RuleInput {
  card: JobCard;
  details?: JobDetails;
  llm?: LlmResult;
  /** Snapkey's own job history for this job. */
  historyState?: JobState | null;
  /** This job, or another job at its company, in Job Tracker's applied index. */
  jt?: JtMatch | null;
}

export interface RuleContext {
  settings: LfSettings;
  profile: Profile;
  now: number;
  /** Same company + title already seen under another job id, this session or in the tracker. */
  isDuplicate?: boolean;
  /** Snapkey's job tracker (saved / applied / …). */
  tracker?: Tracker;
}

export type RuleResult = Omit<Reason, "ruleId">;
export type Rule = (input: RuleInput, ctx: RuleContext) => RuleResult | null;

const block = (label: string): RuleResult => ({ label, severity: "block" });
const warn = (label: string): RuleResult => ({ label, severity: "warn" });
const info = (label: string): RuleResult => ({ label, severity: "info" });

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

/** The LLM wins over the description regexes for years, seniority and score; the regexes are the fallback. */
export const minYears = ({ details, llm }: RuleInput): number | null => (llm ? llm.min_years_overall : details?.yoe.min ?? null);

const yearsLabel = (years: number) => `${years}+ yrs`;

/** Profile skills in the stack dictionary's spelling, so both sides of the comparison match. */
const profileSkills = new WeakMap<Profile, Set<string>>();
function knownStack(profile: Profile): Set<string> {
  let skills = profileSkills.get(profile);
  if (!skills) {
    // Joined as a list: short ambiguous names (Go, Express, Liquid) only match in list context.
    skills = new Set(matchStack([...profile.stackStrong, ...profile.stackSome].join(", ")));
    profileSkills.set(profile, skills);
  }
  return skills;
}

/** Weighted coverage of the listing's stack: must-haves count twice, nice-to-haves once. Null with nothing to compare. */
export function stackCoverage(details: JobDetails, profile: Profile): { score: number; missing: string[] } | null {
  const total = details.mustHave.length * 2 + details.niceToHave.length;
  if (total === 0) return null;
  const known = knownStack(profile);
  const missing = details.mustHave.filter((tech) => !known.has(tech));
  const covered = (details.mustHave.length - missing.length) * 2 + details.niceToHave.filter((tech) => known.has(tech)).length;
  return { score: Math.round((covered / total) * 100), missing };
}

const STACK_MATCH_SCORE = 80;
const WEB_LANGUAGES = ["TypeScript", "JavaScript"];

/**
 * Rules by id. The engine runs those whose `settings.rules[id]` is on; description rules return null until the
 * job's details are known.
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
  hideApplied: ({ card, historyState, jt }) =>
    card.applied || historyState === "applied" ? block("Applied") : jt?.kind === "job" ? block("Applied · Job Tracker") : null,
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
  dedupe: (_, { isDuplicate }) => (isDuplicate ? warn("Duplicate") : null),
  appliedCompany: ({ card, jt }, { settings, tracker, now }) => {
    if (tracker && companyAppliedWithin(tracker, card.company, settings.appliedCompanyDays, now)) return block("Applied to company");
    // Softer: Job Tracker knows another application here, maybe older than the window or made outside LinkedIn.
    return jt?.kind === "company" ? warn(`Applied to ${jt.item.role || "a job here"}${jt.item.first_applied ? ` on ${jt.item.first_applied}` : ""}`) : null;
  },

  maxYoe: (input, { profile }) => {
    const years = minYears(input);
    return years !== null && years > profile.maxYearsAcceptable ? block(yearsLabel(years)) : null;
  },
  // Also the plain "N+ yrs" chip on jobs within reach; stays quiet when maxYoe already blocks on the same number.
  warnYoe: (input, { settings, profile, now }) => {
    const years = minYears(input);
    if (years === null || years <= 0) return null;
    if (settings.rules.maxYoe && years > profile.maxYearsAcceptable) return null;
    return years > yearsDev(profile, now) ? warn(yearsLabel(years)) : info(yearsLabel(years));
  },
  primaryLanguageBlock: ({ details }, { profile }) => {
    const languages = details?.primaryLanguages ?? [];
    if (languages.length === 0 || details!.mustHave.some((tech) => WEB_LANGUAGES.includes(tech))) return null;
    const blocked = new Set(profile.blockedPrimaryLanguages.map((l) => l.toLowerCase()));
    return languages.every((l) => blocked.has(l.toLowerCase())) ? block(`${languages.join("/")} role`) : null;
  },
  bodySeniority: ({ details, llm }) => {
    if (llm) return llm.seniority === "senior" || llm.seniority === "lead" ? warn(`${llm.seniority === "lead" ? "Lead" : "Senior"} level`) : null;
    return details?.signals.seniorityBody.length ? warn("Senior duties") : null;
  },
  hebrewRequired: ({ details, llm }) => ((llm ? llm.hebrew_required : details?.signals.hebrewRequired) ? info("Hebrew") : null),
  clearance: ({ details }) => (details?.signals.clearance ? warn("Clearance") : null),
  eliteUnit: ({ details }) => (details?.signals.eliteUnit ? warn("Elite unit") : null),
  degreeRequired: ({ details }) => (details?.signals.degreeRequired === "required" ? warn("Degree required") : null),
  agency: ({ details, llm }) => (details?.signals.agency || llm?.company_type === "agency" ? warn("Agency") : null),
  stackScore: ({ details }, { profile }) => {
    const coverage = details && stackCoverage(details, profile);
    if (!coverage) return null;
    if (coverage.missing.length) return warn(`Missing ${coverage.missing.join(", ")}`);
    return coverage.score >= STACK_MATCH_SCORE ? { label: "Stack match", severity: "boost" } : null;
  },
};

/** Runs every enabled rule. Any block → the global mode (dim, hide or collapse); otherwise any boost → highlight. */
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
  // The LLM's score whenever there is one (it is its own opt-in); otherwise the stack coverage when that rule is on.
  const score = input.llm
    ? input.llm.match_score
    : ctx.settings.rules.stackScore && input.details
      ? stackCoverage(input.details, ctx.profile)?.score
      : undefined;
  return { action, reasons, ...(score !== undefined && { score }) };
}
