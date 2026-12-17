import { describe, expect, it } from "vitest";
import { dedupeKey, evaluate, postedDays, RULES, stackCoverage, type RuleContext, type RuleInput } from "../src/content/linkedin/rules";
import type { JobCard } from "../src/content/linkedin/parse";
import { DEFAULT_LF_SETTINGS, DEFAULT_PROFILE, normalizeName, type JobDetails, type LfSettings, type LlmResult, type RuleId } from "../src/utils/linkedinFilter";

const card = (over: Partial<JobCard> = {}): JobCard => ({
  jobId: "1",
  title: "Full Stack Developer",
  company: "Acme",
  location: "Tel Aviv-Yafo, Israel (Hybrid)",
  workplace: "hybrid",
  promoted: false,
  viewed: false,
  applied: false,
  easyApply: true,
  reposted: false,
  verified: false,
  ...over,
});

const ALL_OFF = Object.fromEntries(Object.keys(DEFAULT_LF_SETTINGS.rules).map((id) => [id, false])) as Record<RuleId, boolean>;

function ctx(settings: Partial<LfSettings> = {}, extra: Partial<RuleContext> = {}): RuleContext {
  return { settings: { ...DEFAULT_LF_SETTINGS, ...settings }, profile: DEFAULT_PROFILE, now: 0, ...extra };
}

/** Runs one rule directly, whatever its toggle says. */
const run = (id: RuleId, input: Partial<RuleInput> & { card?: Partial<JobCard> }, settings: Partial<LfSettings> = {}, extra: Partial<RuleContext> = {}) =>
  RULES[id]!({ ...input, card: card(input.card) }, ctx(settings, extra));

/** Evaluates with only the given rules on. */
const only = (ids: RuleId[], c: Partial<JobCard>, settings: Partial<LfSettings> = {}, input: Partial<RuleInput> = {}) =>
  evaluate({ ...input, card: card(c) }, ctx({ ...settings, rules: { ...ALL_OFF, ...Object.fromEntries(ids.map((id) => [id, true])) } }));

describe("titleExclude", () => {
  it("matches whole words, case-insensitively, and labels with the configured word", () => {
    expect(run("titleExclude", { card: { title: "senior Frontend Engineer" } })).toEqual({ label: "Senior title", severity: "block" });
    expect(run("titleExclude", { card: { title: "Team Lead, Web" } })?.label).toBe("Lead title");
    expect(run("titleExclude", { card: { title: "Sr. Full Stack Developer" } })?.label).toBe("Sr. title");
    expect(run("titleExclude", { card: { title: "Engineering Manager" } })?.label).toBe("Manager title");
  });

  it("ignores the word inside other words", () => {
    for (const title of ["Leading Web Developer", "Headless CMS Developer", "Seniority-agnostic Dev", "Full Stack Developer"]) {
      expect(run("titleExclude", { card: { title } }), title).toBeNull();
    }
  });

  it("does nothing with an empty list", () => {
    expect(run("titleExclude", { card: { title: "Senior Dev" } }, { titleExclude: [] })).toBeNull();
  });
});

describe("titleInclude", () => {
  it("blocks titles that match none of the targets", () => {
    expect(run("titleInclude", { card: { title: "Data Engineer" } })).toEqual({ label: "Off-target title", severity: "block" });
    expect(run("titleInclude", { card: { title: "Fullstack Engineer" } })).toBeNull();
    expect(run("titleInclude", { card: { title: "Front-End Developer" } })).toBeNull();
    expect(run("titleInclude", { card: { title: "Web Developer" } })).toBeNull();
  });

  it("allows everything when the list is empty", () => {
    expect(run("titleInclude", { card: { title: "Data Engineer" } }, { titleInclude: [] })).toBeNull();
  });
});

describe("companyBlock", () => {
  it("matches normalized names", () => {
    const settings = { companyBlock: ["Acme Ltd.", "גלובקס בע\"מ"] };
    expect(run("companyBlock", { card: { company: "ACME" } }, settings)?.label).toBe("Blocked company");
    expect(run("companyBlock", { card: { company: "Acme, Inc" } }, settings)?.label).toBe("Blocked company");
    expect(run("companyBlock", { card: { company: "גלובקס" } }, settings)?.label).toBe("Blocked company");
    expect(run("companyBlock", { card: { company: "Acme Labs" } }, settings)).toBeNull();
    expect(run("companyBlock", { card: { company: "" } }, { companyBlock: [""] })).toBeNull();
  });
});

describe("flag rules", () => {
  it("hidePromoted / hideReposted / easyApplyOnly", () => {
    expect(run("hidePromoted", { card: { promoted: true } })?.label).toBe("Promoted");
    expect(run("hidePromoted", {})).toBeNull();
    expect(run("hideReposted", { card: { reposted: true } })?.label).toBe("Reposted");
    expect(run("hideReposted", {})).toBeNull();
    expect(run("easyApplyOnly", { card: { easyApply: false } })?.label).toBe("No Easy Apply");
    expect(run("easyApplyOnly", {})).toBeNull();
  });

  it("hideViewed / hideApplied use LinkedIn's flag or Snapkey's history", () => {
    expect(run("hideViewed", { card: { viewed: true } })?.label).toBe("Viewed");
    expect(run("hideViewed", { historyState: "viewed" })?.label).toBe("Viewed");
    expect(run("hideViewed", { historyState: null })).toBeNull();
    expect(run("hideApplied", { card: { applied: true } })?.label).toBe("Applied");
    expect(run("hideApplied", { historyState: "applied" })?.label).toBe("Applied");
    expect(run("hideApplied", { historyState: "viewed" })).toBeNull();
  });
});

describe("workplace / locationExclude", () => {
  it("blocks workplaces outside the allowed set, never unknown ones", () => {
    const settings = { workplaceAllowed: ["hybrid", "remote"] as LfSettings["workplaceAllowed"] };
    expect(run("workplace", { card: { workplace: "onsite" } }, settings)?.label).toBe("On-site");
    expect(run("workplace", { card: { workplace: "remote" } }, settings)).toBeNull();
    expect(run("workplace", { card: { workplace: undefined } }, settings)).toBeNull();
  });

  it("matches location substrings case-insensitively", () => {
    const settings = { locationExclude: [" haifa ", "Jerusalem"] };
    expect(run("locationExclude", { card: { location: "Haifa, Israel" } }, settings)?.label).toBe("haifa");
    expect(run("locationExclude", { card: { location: "Tel Aviv" } }, settings)).toBeNull();
    expect(run("locationExclude", { card: { location: "Tel Aviv" } }, { locationExclude: ["  "] })).toBeNull();
  });
});

describe("maxAge", () => {
  it("parses LinkedIn's posted text into days", () => {
    expect(postedDays("just now")).toBe(0);
    expect(postedDays("5 minutes ago")).toBe(0);
    expect(postedDays("3 hours ago")).toBe(0);
    expect(postedDays("1 day ago")).toBe(1);
    expect(postedDays("Reposted 2 weeks ago")).toBe(14);
    expect(postedDays("1 month ago")).toBe(30);
    expect(postedDays(undefined)).toBeNull();
    expect(postedDays("recently")).toBeNull();
  });

  it("blocks jobs older than the limit, and keeps unknown ages", () => {
    expect(run("maxAge", { card: { postedText: "3 weeks ago" } }, { maxAgeDays: 14 })).toEqual({ label: "21d old", severity: "block" });
    expect(run("maxAge", { card: { postedText: "2 weeks ago" } }, { maxAgeDays: 14 })).toBeNull();
    expect(run("maxAge", { card: { postedText: undefined } }, { maxAgeDays: 0 })).toBeNull();
  });
});

describe("dedupe", () => {
  it("warns on duplicates only", () => {
    expect(run("dedupe", {}, {}, { isDuplicate: true })).toEqual({ label: "Duplicate", severity: "warn" });
    expect(run("dedupe", {}, {}, { isDuplicate: false })).toBeNull();
  });

  it("keys by normalized company and title", () => {
    expect(dedupeKey({ company: "Acme Ltd", title: "Full-Stack Developer!" })).toBe(dedupeKey({ company: "ACME", title: "full stack developer" }));
    expect(normalizeName("  Wix.com  Ltd. ")).toBe("wix com");
  });
});

describe("appliedCompany", () => {
  const DAY = 86_400_000;
  const job = (company: string, appliedAt?: number) =>
    ({ status: appliedAt === undefined ? "saved" : "applied", note: "", title: "Dev", company, url: "", at: 0, appliedAt }) as const;
  const tracker = { "1": job("GreenVibe Technologies LTD", 10 * DAY), "2": job("Saved Only Inc") };

  it("blocks jobs at a company applied to within the window, matching normalized names", () => {
    const at = { now: 50 * DAY, tracker };
    expect(run("appliedCompany", { card: { company: "greenvibe technologies" } }, { appliedCompanyDays: 90 }, at)).toEqual({
      label: "Applied to company",
      severity: "block",
    });
    expect(run("appliedCompany", { card: { company: "GreenVibe Technologies" } }, { appliedCompanyDays: 30 }, at)).toBeNull();
    expect(run("appliedCompany", { card: { company: "Saved Only" } }, {}, at)).toBeNull();
  });

  it("does nothing without a tracker", () => {
    expect(run("appliedCompany", { card: { company: "GreenVibe Technologies LTD" } })).toBeNull();
  });
});

describe("evaluate", () => {
  it("shows a card nothing flags", () => {
    expect(evaluate({ card: card() }, ctx())).toEqual({ action: "show", reasons: [] });
  });

  it("collects every enabled rule's reason, in rule order", () => {
    const verdict = only(["titleExclude", "hidePromoted", "hideReposted"], { title: "Senior Dev", promoted: true, reposted: true });
    expect(verdict.action).toBe("dim");
    expect(verdict.reasons.map((r) => r.ruleId)).toEqual(["titleExclude", "hidePromoted", "hideReposted"]);
  });

  it("skips rules that are switched off", () => {
    expect(only([], { title: "Senior Dev", promoted: true }).reasons).toEqual([]);
  });

  it("uses the global mode for blocked cards", () => {
    expect(only(["hidePromoted"], { promoted: true }, { mode: "hide" }).action).toBe("hide");
    expect(only(["hidePromoted"], { promoted: true }, { mode: "dim" }).action).toBe("dim");
  });

  it("keeps a card with only warnings visible", () => {
    const verdict = evaluate({ card: card() }, ctx({ rules: { ...ALL_OFF, dedupe: true } }, { isDuplicate: true }));
    expect(verdict).toEqual({ action: "show", reasons: [{ ruleId: "dedupe", label: "Duplicate", severity: "warn" }] });
  });

  it("highlights boosted cards unless something blocks them", () => {
    const boost = { ...RULES };
    try {
      RULES.stackScore = () => ({ label: "Stack match", severity: "boost" });
      expect(only(["stackScore"], {}).action).toBe("highlight");
      expect(only(["stackScore", "hidePromoted"], { promoted: true }).action).toBe("dim");
    } finally {
      delete RULES.stackScore;
      Object.assign(RULES, boost);
    }
  });

  it("defaults: dims senior titles and applied jobs, leaves a target job alone", () => {
    expect(evaluate({ card: card({ title: "Senior Full Stack Engineer" }) }, ctx()).action).toBe("dim");
    expect(evaluate({ card: card(), historyState: "applied" }, ctx()).action).toBe("dim");
    expect(evaluate({ card: card({ promoted: true, viewed: true }) }, ctx()).action).toBe("show");
  });
});

const NOW = Date.parse("2026-10-11"); // DEFAULT_PROFILE has 1.2 years of development by then

const details = (over: Partial<JobDetails> = {}, signals: Partial<JobDetails["signals"]> = {}, yoeMin: number | null = null): JobDetails => ({
  jobId: "1",
  language: "en",
  yoe: { min: yoeMin, max: null, raw: [], scoped: [] },
  mustHave: [],
  niceToHave: [],
  primaryLanguages: [],
  signals: { seniorityBody: [], hebrewRequired: false, clearance: false, eliteUnit: false, degreeRequired: "none", agency: false, ...signals },
  extractedAt: NOW,
  ...over,
});

const llm = (over: Partial<LlmResult> = {}): LlmResult => ({
  min_years_overall: null,
  seniority: "mid",
  role_family: "balanced",
  company_type: "product",
  domain_tags: [],
  must_have: [],
  nice_to_have: [],
  primary_backend_language: null,
  hebrew_required: false,
  red_flags: [],
  match_score: 64,
  missing_must_haves: [],
  one_line_verdict: "",
  ...over,
});

describe("years of experience", () => {
  it("maxYoe blocks above the profile's max acceptable years", () => {
    expect(run("maxYoe", { details: details({}, {}, 4) })).toEqual({ label: "4+ yrs", severity: "block" });
    expect(run("maxYoe", { details: details({}, {}, 3) })).toBeNull();
    expect(run("maxYoe", { details: details() })).toBeNull();
    expect(run("maxYoe", {})).toBeNull();
  });

  it("warnYoe warns above the profile's years and labels the rest", () => {
    expect(run("warnYoe", { details: details({}, {}, 2) }, {}, { now: NOW })).toEqual({ label: "2+ yrs", severity: "warn" });
    expect(run("warnYoe", { details: details({}, {}, 1) }, {}, { now: NOW })).toEqual({ label: "1+ yrs", severity: "info" });
    expect(run("warnYoe", { details: details({}, {}, 0) }, {}, { now: NOW })).toBeNull();
  });

  it("warnYoe stays quiet when maxYoe already blocks on the same number", () => {
    expect(run("warnYoe", { details: details({}, {}, 5) }, {}, { now: NOW })).toBeNull();
    const maxOff = { rules: { ...DEFAULT_LF_SETTINGS.rules, maxYoe: false } };
    expect(run("warnYoe", { details: details({}, {}, 5) }, maxOff, { now: NOW })?.severity).toBe("warn");
  });

  it("takes the LLM's years over the regex, including no requirement at all", () => {
    expect(run("maxYoe", { details: details({}, {}, 2), llm: llm({ min_years_overall: 5 }) })?.label).toBe("5+ yrs");
    expect(run("maxYoe", { details: details({}, {}, 5), llm: llm({ min_years_overall: null }) })).toBeNull();
  });
});

describe("primaryLanguageBlock", () => {
  it("blocks when every primary language is blocked", () => {
    expect(run("primaryLanguageBlock", { details: details({ primaryLanguages: ["Java"], mustHave: ["Java", "Spring"] }) })).toEqual({
      label: "Java role",
      severity: "block",
    });
    expect(run("primaryLanguageBlock", { details: details({ primaryLanguages: ["Java", "C#"] }) })?.label).toBe("Java/C# role");
  });

  it("does not block a mix with an allowed language, a TS/JS must-have, or no languages at all", () => {
    expect(run("primaryLanguageBlock", { details: details({ primaryLanguages: ["Java", "Go"] }) })).toBeNull();
    expect(run("primaryLanguageBlock", { details: details({ primaryLanguages: ["Python"], mustHave: ["Python", "TypeScript"] }) })).toBeNull();
    expect(run("primaryLanguageBlock", { details: details() })).toBeNull();
    expect(run("primaryLanguageBlock", {})).toBeNull();
  });
});

describe("description signals", () => {
  it("flags seniority, clearance, elite unit, degree and agency as warnings, Hebrew as info", () => {
    expect(run("bodySeniority", { details: details({}, { seniorityBody: ["mentoring"] }) })).toEqual({ label: "Senior duties", severity: "warn" });
    expect(run("clearance", { details: details({}, { clearance: true }) })).toEqual({ label: "Clearance", severity: "warn" });
    expect(run("eliteUnit", { details: details({}, { eliteUnit: true }) })).toEqual({ label: "Elite unit", severity: "warn" });
    expect(run("degreeRequired", { details: details({}, { degreeRequired: "required" }) })).toEqual({ label: "Degree required", severity: "warn" });
    expect(run("degreeRequired", { details: details({}, { degreeRequired: "or-equivalent" }) })).toBeNull();
    expect(run("agency", { details: details({}, { agency: true }) })).toEqual({ label: "Agency", severity: "warn" });
    expect(run("hebrewRequired", { details: details({}, { hebrewRequired: true }) })).toEqual({ label: "Hebrew", severity: "info" });
    for (const id of ["bodySeniority", "clearance", "eliteUnit", "degreeRequired", "agency", "hebrewRequired"] as RuleId[]) {
      expect(run(id, { details: details() }), id).toBeNull();
      expect(run(id, {}), id).toBeNull();
    }
  });

  it("takes seniority and Hebrew from the LLM when there is one, and adds its agency call", () => {
    expect(run("bodySeniority", { details: details({}, { seniorityBody: ["mentoring"] }), llm: llm({ seniority: "mid" }) })).toBeNull();
    expect(run("bodySeniority", { details: details(), llm: llm({ seniority: "lead" }) })?.label).toBe("Lead level");
    expect(run("hebrewRequired", { details: details({}, { hebrewRequired: true }), llm: llm() })).toBeNull();
    expect(run("agency", { llm: llm({ company_type: "agency" }) })?.label).toBe("Agency");
  });
});

describe("stack score", () => {
  it("weighs must-haves twice and nice-to-haves once against the profile's stack", () => {
    // Must: React (known), Kafka (not known) → 2 of 4; nice: Redis and Go (both known) → 2 of 2.
    expect(stackCoverage(details({ mustHave: ["React", "Kafka"], niceToHave: ["Redis", "Go"] }), DEFAULT_PROFILE)).toEqual({
      score: 67,
      missing: ["Kafka"],
    });
    expect(stackCoverage(details(), DEFAULT_PROFILE)).toBeNull();
  });

  it("lists missing must-haves, or boosts a full match", () => {
    expect(run("stackScore", { details: details({ mustHave: ["React", "Kafka", "Go"] }) })).toEqual({ label: "Missing Kafka", severity: "warn" });
    expect(run("stackScore", { details: details({ mustHave: ["React", "Node.js", "PostgreSQL"] }) })).toEqual({ label: "Stack match", severity: "boost" });
  });

  it("puts the stack score on the verdict, or the LLM's score when there is one", () => {
    const d = details({ mustHave: ["React", "Kafka"] });
    expect(only(["stackScore"], {}, {}, { details: d }).score).toBe(50);
    expect(only(["stackScore"], {}, {}, { details: d, llm: llm({ match_score: 88 }) }).score).toBe(88);
    expect(only([], {}, {}, { details: d }).score).toBeUndefined();
    expect(only([], {}, {}, { details: d, llm: llm({ match_score: 88 }) }).score).toBe(88);
    expect(only(["stackScore"], {}).score).toBeUndefined();
  });
});

describe("evaluate with description data", () => {
  it("dims a senior-years Java job and badges a good one with its years", () => {
    const java = evaluate(
      { card: card(), details: details({ primaryLanguages: ["Java"], mustHave: ["Java"] }, {}, 6) },
      ctx({}, { now: NOW })
    );
    expect(java.action).toBe("dim");
    expect(java.reasons.map((r) => r.label)).toEqual(["6+ yrs", "Java role", "Missing Java"]);

    const good = evaluate({ card: card(), details: details({ mustHave: ["React", "TypeScript"] }, {}, 1) }, ctx({}, { now: NOW }));
    expect(good).toEqual({
      action: "highlight",
      score: 100,
      reasons: [
        { ruleId: "warnYoe", label: "1+ yrs", severity: "info" },
        { ruleId: "stackScore", label: "Stack match", severity: "boost" },
      ],
    });
  });
});
