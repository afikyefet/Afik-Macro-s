// @vitest-environment-options {"url": "https://www.linkedin.com/jobs/search-results/?keywords=full%20stack"}
import { readFileSync } from "fs";
import path from "path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { initializeLinkedInJobs } from "../src/content/linkedinJobs";
import { __testing as ui } from "../src/content/linkedin/filterUi";
import { DETAILS_PREFIX } from "../src/utils/linkedinCache";
import { DEFAULT_LF_SETTINGS, LF_LLM_KEY, LF_MESSAGES, LF_SETTINGS_KEY, type LlmResult } from "../src/utils/linkedinFilter";

// The whole content-side flow on the captured new-layout page: scan → parse cards → read the open job's
// description → details → rules → badges, then LLM scoring on click through a mocked background.

const JOB = "4473487960";
const store: Record<string, unknown> = {
  [LF_SETTINGS_KEY]: { ...DEFAULT_LF_SETTINGS, llm: { ...DEFAULT_LF_SETTINGS.llm, enabled: true } },
  // The content script must never read this.
  [LF_LLM_KEY]: "sk-ant-secret",
};
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const requested: unknown[] = [];
const sendMessage = vi.fn();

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
const chips = () => Array.from(badge()?.querySelectorAll(".chip") ?? []).map((c) => c.textContent);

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
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    runtime: { sendMessage },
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

  it("never reads the API key or the whole storage", () => {
    const keys = requested.flatMap((k) => [k].flat());
    expect(keys).not.toContain(LF_LLM_KEY);
    expect(keys).not.toContain(null);
    expect(keys).not.toContain(undefined);
  });
});
