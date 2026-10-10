import { describe, expect, it } from "vitest";
import { dedupeKey, evaluate, normalizeName, postedDays, RULES, type RuleContext, type RuleInput } from "../src/content/linkedin/rules";
import type { JobCard } from "../src/content/linkedin/parse";
import { DEFAULT_LF_SETTINGS, DEFAULT_PROFILE, type LfSettings, type RuleId } from "../src/utils/linkedinFilter";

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
