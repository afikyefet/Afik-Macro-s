import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DETAILS_PREFIX,
  jobData,
  loadJobData,
  requestScore,
  resetJobData,
  saveDetails,
  sweepJobData,
} from "../src/utils/linkedinCache";
import { LF_LLM_CACHE_PREFIX, LF_LLM_KEY, LF_MESSAGES, type JobDetails, type LlmResult } from "../src/utils/linkedinFilter";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-10-11T12:00:00Z");

const details = (jobId: string, extractedAt = NOW): JobDetails => ({
  jobId,
  language: "en",
  yoe: { min: 3, max: null, raw: ["3+ years"], scoped: [] },
  mustHave: ["React"],
  niceToHave: [],
  primaryLanguages: ["JavaScript"],
  signals: { seniorityBody: [], hebrewRequired: false, clearance: false, eliteUnit: false, degreeRequired: "none", agency: false },
  extractedAt,
});

const RESULT: LlmResult = {
  min_years_overall: 2,
  seniority: "mid",
  role_family: "balanced",
  company_type: "product",
  domain_tags: [],
  must_have: [],
  nice_to_have: [],
  primary_backend_language: null,
  hebrew_required: false,
  red_flags: [],
  match_score: 77,
  missing_must_haves: [],
  one_line_verdict: "Solid fit.",
};

let store: Record<string, unknown>;
let local: {
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  getKeys?: ReturnType<typeof vi.fn>;
};
let sendMessage: ReturnType<typeof vi.fn>;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

beforeEach(() => {
  resetJobData();
  store = {};
  local = {
    get: vi.fn(async (keys: string | string[]) =>
      Object.fromEntries([keys].flat().filter((k) => k in store).map((k) => [k, clone(store[k])]))
    ),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(store, clone(items));
    }),
    remove: vi.fn(async (keys: string[]) => keys.forEach((k) => delete store[k])),
    getKeys: vi.fn(async () => Object.keys(store)),
  };
  sendMessage = vi.fn();
  vi.stubGlobal("chrome", { storage: { local }, runtime: { sendMessage } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadJobData", () => {
  it("reads details and LLM scores for new ids in one storage call", async () => {
    store[DETAILS_PREFIX + "1"] = details("1");
    store[LF_LLM_CACHE_PREFIX + "2"] = { result: RESULT, at: NOW };

    expect(await loadJobData(["1", "2", "3"], NOW)).toBe(true);
    expect(local.get).toHaveBeenCalledTimes(1);
    expect(jobData("1")?.details?.jobId).toBe("1");
    expect(jobData("2")?.llm?.match_score).toBe(77);
    expect(jobData("3")).toEqual({});
  });

  it("reads each id once per session, found or not", async () => {
    await loadJobData(["1", "2"], NOW);
    expect(await loadJobData(["2", "1"], NOW)).toBe(false);
    expect(local.get).toHaveBeenCalledTimes(1);
    await loadJobData(["2", "3"], NOW);
    expect(local.get).toHaveBeenLastCalledWith([DETAILS_PREFIX + "3", LF_LLM_CACHE_PREFIX + "3"]);
  });

  it("ignores entries older than 14 days", async () => {
    store[DETAILS_PREFIX + "1"] = details("1", NOW - 15 * DAY);
    store[LF_LLM_CACHE_PREFIX + "1"] = { result: RESULT, at: NOW - 15 * DAY };
    expect(await loadJobData(["1"], NOW)).toBe(false);
    expect(jobData("1")).toEqual({});
  });

  it("keeps details saved while the read was in flight", async () => {
    store[DETAILS_PREFIX + "1"] = { ...details("1"), mustHave: ["Old"] };
    const loading = loadJobData(["1"], NOW);
    await saveDetails({ ...details("1"), mustHave: ["New"] });
    await loading;
    expect(jobData("1")?.details?.mustHave).toEqual(["New"]);
  });

});

describe("saveDetails", () => {
  it("keeps details in memory and storage", async () => {
    await saveDetails(details("9"));
    expect(jobData("9")?.details?.jobId).toBe("9");
    expect(store[DETAILS_PREFIX + "9"]).toEqual(details("9"));
  });
});

describe("sweepJobData", () => {
  it("removes expired details and scores, without reading any other value", async () => {
    store[DETAILS_PREFIX + "old"] = details("old", NOW - 20 * DAY);
    store[DETAILS_PREFIX + "new"] = details("new", NOW - DAY);
    store[LF_LLM_CACHE_PREFIX + "old"] = { result: RESULT, at: NOW - 20 * DAY };
    store[LF_LLM_KEY] = "sk-ant-secret";
    store["lf:llmBudget"] = { day: "2026-10-11", count: 3 };

    await sweepJobData(NOW);

    expect(Object.keys(store).sort()).toEqual([DETAILS_PREFIX + "new", LF_LLM_KEY, "lf:cacheSweptAt", "lf:llmBudget"].sort());
    const requested = local.get.mock.calls.flatMap(([keys]) => [keys].flat());
    expect(requested).not.toContain(LF_LLM_KEY);
    expect(requested).not.toContain(null);
  });

  it("runs at most once a day", async () => {
    await sweepJobData(NOW);
    store[DETAILS_PREFIX + "old"] = details("old", NOW - 20 * DAY);
    await sweepJobData(NOW + DAY / 2);
    expect(store[DETAILS_PREFIX + "old"]).toBeDefined();
    await sweepJobData(NOW + DAY + 1);
    expect(store[DETAILS_PREFIX + "old"]).toBeUndefined();
  });

  it("skips the sweep where the browser can't list keys", async () => {
    delete local.getKeys;
    store[DETAILS_PREFIX + "old"] = details("old", NOW - 20 * DAY);
    await sweepJobData(NOW);
    expect(store[DETAILS_PREFIX + "old"]).toBeDefined();
  });
});

describe("requestScore", () => {
  const request = { jobId: "5", title: "Full Stack Developer", company: "Acme", descriptionText: "Requirements:\nReact" };

  it("sends the job to the background and keeps the result", async () => {
    sendMessage.mockResolvedValue({ ok: true, result: RESULT, cached: false });
    const pending = requestScore(request);
    expect(jobData("5")?.scoring).toBe("pending");
    await pending;
    expect(sendMessage).toHaveBeenCalledWith({ type: LF_MESSAGES.SCORE_JOB, ...request });
    expect(jobData("5")).toEqual({ llm: RESULT });
  });

  it("does not ask twice while waiting, nor again once scored", async () => {
    sendMessage.mockResolvedValue({ ok: true, result: RESULT, cached: false });
    await Promise.all([requestScore(request), requestScore(request)]);
    await requestScore(request);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("keeps the background's error and allows a retry", async () => {
    sendMessage.mockResolvedValueOnce({ ok: false, error: "budget", message: "Daily LLM budget of 150 calls is used up." });
    await requestScore(request);
    expect(jobData("5")?.scoring).toEqual({ error: "Daily LLM budget of 150 calls is used up." });

    sendMessage.mockResolvedValueOnce({ ok: true, result: RESULT, cached: true });
    await requestScore(request);
    expect(jobData("5")).toEqual({ llm: RESULT });
  });

  it("reports a background that can't be reached", async () => {
    sendMessage.mockRejectedValueOnce(new Error("Extension context invalidated."));
    await requestScore(request);
    expect(jobData("5")?.scoring).toEqual({ error: expect.stringContaining("Reload the page") });

    sendMessage.mockResolvedValueOnce(undefined);
    await requestScore(request);
    expect(jobData("5")?.scoring).toEqual({ error: expect.stringContaining("Reload the page") });
  });
});
