import { describe, expect, it } from "vitest";
import { appliedSyncItems, matchApplied, type AppliedIndexCache, type AppliedIndexItem } from "../src/utils/jobTracker";
import { RULES } from "../src/content/linkedin/rules";
import { DEFAULT_LF_SETTINGS, DEFAULT_PROFILE } from "../src/utils/linkedinFilter";
import type { TrackedJob } from "../src/utils/linkedinTracker";

const item = (o: Partial<AppliedIndexItem>): AppliedIndexItem => ({
  id: 1, company: "Abra", companyKey: "abra", role: "Full Stack Developer", status: "Applied",
  first_applied: "2026-12-01", url: "", linkedinJobId: "", ...o,
});
const index: AppliedIndexCache = {
  updatedAt: null,
  fetchedAt: 1,
  items: [
    item({ id: 1, linkedinJobId: "111" }),
    item({ id: 2, company: "Mertens (Malam Team)", companyKey: "mertens", role: "Frontend Developer", first_applied: "2026-11-02" }),
  ],
};

describe("matchApplied", () => {
  it("matches by LinkedIn job id", () => {
    expect(matchApplied(index, { jobId: "111", company: "Other", title: "x" })).toMatchObject({ kind: "job", item: { id: 1 } });
  });
  it("matches company key + title, any case and spacing", () => {
    expect(matchApplied(index, { jobId: "9", company: "abra (R&D / Devalore group)", title: "full  stack developer" }))
      .toMatchObject({ kind: "job", item: { id: 1 } });
  });
  it("uses the server's alias key as well as its own", () => {
    expect(matchApplied(index, { jobId: "9", company: "Mertens", title: "Frontend Developer" })).toMatchObject({ kind: "job", item: { id: 2 } });
  });
  it("another role at a known company is a company match", () => {
    expect(matchApplied(index, { jobId: "9", company: "Abra Ltd", title: "QA" })).toMatchObject({ kind: "company", item: { id: 1 } });
  });
  it("no index or unknown company → null", () => {
    expect(matchApplied(null, { jobId: "111", company: "Abra", title: "x" })).toBeNull();
    expect(matchApplied(index, { jobId: "9", company: "Wix", title: "x" })).toBeNull();
  });
});

describe("appliedSyncItems", () => {
  const job = (o: Partial<TrackedJob>): TrackedJob => ({ status: "saved", note: "", title: "Dev", company: "Acme", url: "u", at: 1, ...o });
  it("sends jobs that reached or moved within an applied status, only once per change", () => {
    const before = { a: job({}), b: job({ status: "applied" }), c: job({ status: "applied" }) };
    const after = { a: job({ status: "applied", appliedAt: 5 }), b: job({ status: "applied", note: "x" }), c: job({ status: "interviewing" }), d: job({ status: "saved" }) };
    expect(appliedSyncItems(before, after)).toEqual([
      { company: "Acme", role: "Dev", url: "u", linkedinJobId: "a", appliedAt: 5, status: "applied" },
      { company: "Acme", role: "Dev", url: "u", linkedinJobId: "c", appliedAt: undefined, status: "interviewing" },
    ]);
  });
  it("skips jobs without a company (the server would reject the whole batch)", () => {
    expect(appliedSyncItems({}, { a: job({ status: "applied", company: " " }) })).toEqual([]);
  });
});

describe("Job Tracker rule labels", () => {
  const ctx = { settings: DEFAULT_LF_SETTINGS, profile: DEFAULT_PROFILE, now: Date.now(), tracker: {} };
  const card = { jobId: "9", title: "QA", company: "Abra", applied: false } as never;
  it("an indexed job is labelled apart from LinkedIn's own Applied", () => {
    expect(RULES.hideApplied!({ card, jt: { kind: "job", item: item({}) } }, ctx)).toEqual({ label: "Applied · Job Tracker", severity: "block" });
  });
  it("another role at the company is a soft hint", () => {
    expect(RULES.appliedCompany!({ card, jt: { kind: "company", item: item({}) } }, ctx)).toEqual({
      label: "Applied to Full Stack Developer on 2026-12-01",
      severity: "warn",
    });
  });
});
