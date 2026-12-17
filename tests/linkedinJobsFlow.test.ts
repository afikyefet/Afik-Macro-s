// @vitest-environment-options {"url": "https://www.linkedin.com/jobs/search-results/?keywords=full%20stack"}
import { readFileSync } from "fs";
import path from "path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { initializeLinkedInJobs } from "../src/content/linkedinJobs";
import { __testing as ui } from "../src/content/linkedin/filterUi";
import { DETAILS_PREFIX } from "../src/utils/linkedinCache";
import { JOB_HISTORY_KEY } from "../src/utils/jobHistory";
import { TRACKER_KEY } from "../src/utils/linkedinTracker";
import { DEFAULT_LF_SETTINGS, LF_LLM_KEY, LF_MESSAGES, LF_SETTINGS_KEY, type LlmResult } from "../src/utils/linkedinFilter";

// The whole content-side flow on the captured new-layout page: scan → parse cards → read the open job's
// description → details → rules → badges, then LLM scoring on click through a mocked background.

const JOB = "4473487960";
const store: Record<string, unknown> = {
  // Job Tracker sync off: its pull message would be counted with the scoring calls (tests/jobTracker.test.ts covers it).
  [LF_SETTINGS_KEY]: { ...DEFAULT_LF_SETTINGS, llm: { ...DEFAULT_LF_SETTINGS.llm, enabled: true }, jobTracker: { ...DEFAULT_LF_SETTINGS.jobTracker, enabled: false } },
  // The content script must never read this.
  [LF_LLM_KEY]: "sk-ant-secret",
};
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const requested: unknown[] = [];
const sendMessage = vi.fn();
const onMessage = vi.fn();
const storageListener = vi.fn();

const RESULT: LlmResult = {
  min_years_overall: 4,
  seniority: "senior",
  role_family: "balanced",
  company_type: "product",
  domain_tags: [],
  must_have: [],
  nice_to_have: [],
  primary_backend_language: null,
  hebrew_required: false,
  red_flags: [],
  match_score: 41,
  missing_must_haves: ["AWS"],
  one_line_verdict: "Strong stack match, but asks for 4+ years.",
};

const host = () => document.querySelector(`[componentkey="job-card-component-ref-${JOB}"]`)!;
const badge = () => ui.badgeRoot(host());
const chips = () => Array.from(badge()?.querySelectorAll(".badge > .chip") ?? []).map((c) => c.textContent);

beforeAll(async () => {
  vi.stubGlobal("chrome", {
    storage: {
      sync: { get: vi.fn(async () => ({})), set: vi.fn() },
      local: {
        get: vi.fn(async (keys: string | string[]) => {
          requested.push(keys);
          return Object.fromEntries([keys].flat().filter((k) => k in store).map((k) => [k, clone(store[k])]));
        }),
        set: vi.fn(async (items: Record<string, unknown>) => Object.assign(store, clone(items))),
        remove: vi.fn(),
        getKeys: vi.fn(async () => Object.keys(store)),
      },
      onChanged: { addListener: storageListener, removeListener: vi.fn() },
    },
    runtime: { sendMessage, onMessage: { addListener: onMessage } },
  });
  document.body.innerHTML = readFileSync(path.join(__dirname, "fixtures", "linkedin", "search-results.html"), "utf-8");
  await initializeLinkedInJobs();
});

describe("job filter on a live-shaped page", () => {
  it("reads the open job's description into badges on its card, and caches the details", async () => {
    await vi.waitFor(() => expect(chips()).toContain("4+ yrs"));
    // Stack score: React and Node.js known, AWS missing → (2 + 2) / (3 × 2).
    expect(chips()).toEqual(["67", "Senior title", "4+ yrs", "Missing AWS", "Score"]);
    expect(host().getAttribute("data-lf")).toBe("dim");
    expect(store[DETAILS_PREFIX + JOB]).toMatchObject({ jobId: JOB, yoe: { min: 4 }, applicantsText: "28 applicants" });
    // Description text stays in memory: only extracted fields are stored.
    expect(JSON.stringify(store[DETAILS_PREFIX + JOB])).not.toContain("Synthetic fixture text");
  });

  it("scores on click through the background and shows the LLM's score and verdict", async () => {
    sendMessage.mockResolvedValue({ ok: true, result: RESULT, cached: false });
    badge()!.querySelector<HTMLElement>('[data-action="score"]')!.click();

    await vi.waitFor(() => expect(chips()[0]).toBe("41"));
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const message = sendMessage.mock.calls[0][0];
    expect(message).toMatchObject({ type: LF_MESSAGES.SCORE_JOB, jobId: JOB, title: "Senior Full Stack Engineer", company: "GreenVibe Technologies LTD" });
    expect(message.descriptionText).toContain("• 4+ years of work experience with Amazon Web Services (AWS)");
    expect(badge()!.querySelector(".why p")!.textContent).toBe(RESULT.one_line_verdict);
    expect(chips()).toContain("Senior level");
  });

  it("puts a job LinkedIn shows as applied into the tracker without touching the others", async () => {
    const tracked = () => store[TRACKER_KEY] as Record<string, unknown> | undefined;
    await vi.waitFor(() => expect(tracked()?.["4436033772"]).toBeDefined());
    expect(tracked()!["4436033772"]).toMatchObject({
      status: "applied",
      title: "Full Stack Engineer",
      company: "Astelia",
      url: "https://www.linkedin.com/jobs/view/4436033772/",
    });
    expect(Object.keys(tracked()!)).toEqual(["4436033772"]);
  });

  it("tracks a job from its badge with a snapshot for the CSV, and marks it applied in the job history", async () => {
    badge()!.querySelector<HTMLElement>('[data-action="status:applied"]')!.click();
    await vi.waitFor(() => expect((store[TRACKER_KEY] as Record<string, unknown>)?.[JOB]).toBeDefined());
    expect((store[TRACKER_KEY] as Record<string, unknown>)[JOB]).toMatchObject({
      status: "applied",
      title: "Senior Full Stack Engineer",
      company: "GreenVibe Technologies LTD",
      url: `https://www.linkedin.com/jobs/view/${JOB}/`,
      score: 41,
      yrs: 4,
      missingMustHaves: ["AWS"],
    });
    await vi.waitFor(() => expect((store[JOB_HISTORY_KEY] as Record<string, { state: string }>)?.[JOB]?.state).toBe("applied"));
  });

  it("answers the popup's stats request with this session's counts", () => {
    const listener = onMessage.mock.calls[0][0];
    const sendResponse = vi.fn();
    listener({ type: LF_MESSAGES.STATS }, {}, sendResponse);
    expect(sendResponse).toHaveBeenCalledWith({ processed: 6, hidden: 0, dimmed: expect.any(Number), collapsed: 0, highlighted: 0 });
    expect(sendResponse.mock.calls[0][0].dimmed).toBeGreaterThan(0);

    const other = vi.fn();
    listener({ type: "something-else" }, {}, other);
    expect(other).not.toHaveBeenCalled();
  });

  it("marks a repost of a job tracked in an earlier session as a duplicate", async () => {
    const earlier = { status: "saved", note: "", title: "Full Stack Engineer", company: "Astelia Ltd.", url: "", at: 1 };
    const tracker = { ...(store[TRACKER_KEY] as object), "1000000001": earlier };
    for (const [listener] of storageListener.mock.calls) listener({ [TRACKER_KEY]: { newValue: tracker } }, "local");
    const reasons = () => {
      const card = document.querySelector('[componentkey="job-card-component-ref-4436033772"]')!;
      return Array.from(ui.badgeRoot(card)?.querySelectorAll(".why li") ?? []).map((li) => li.textContent);
    };
    await vi.waitFor(() => expect(reasons().some((r) => r?.includes("Duplicate"))).toBe(true));
  });

  it("never reads the API key or the whole storage", () => {
    const keys = requested.flatMap((k) => [k].flat());
    expect(keys).not.toContain(LF_LLM_KEY);
    expect(keys).not.toContain(null);
    expect(keys).not.toContain(undefined);
  });
});
