import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JOB_HISTORY_KEY } from "../src/utils/jobHistory";
import { normalizeName } from "../src/utils/linkedinFilter";
import {
  companyAppliedWithin,
  getTracker,
  onTrackerChanged,
  removeTrackedJob,
  TRACKER_KEY,
  trackerToCsv,
  updateTrackedJob,
  type TrackedJob,
  type Tracker,
} from "../src/utils/linkedinTracker";

const DAY = 24 * 60 * 60 * 1000;

function job(overrides: Partial<TrackedJob> = {}): TrackedJob {
  return { status: "saved", note: "", title: "Full Stack Developer", company: "Acme", url: "", at: 1, ...overrides };
}

describe("normalizeName", () => {
  it.each([
    ["GreenVibe Technologies LTD", "greenvibe technologies"],
    ["greenvibe technologies, ltd.", "greenvibe technologies"],
    ["Foo Co., Ltd.", "foo"],
    ["Acme Inc", "acme"],
    ["  Initech   LLC ", "initech"],
    ['מטריקס בע"מ', "מטריקס"],
    ["מטריקס בע״מ", "מטריקס"],
    ["Zinc", "zinc"],
    ["Coolco", "coolco"],
  ])("%j → %j", (name, expected) => {
    expect(normalizeName(name)).toBe(expected);
  });
});

describe("companyAppliedWithin", () => {
  const now = 100 * DAY;
  const tracker: Tracker = {
    1: job({ company: "Acme Ltd", status: "applied", appliedAt: now - 90 * DAY }),
    2: job({ company: "Globex", status: "rejected", appliedAt: now - 10 * DAY }),
    3: job({ company: "Initech", status: "saved" }),
    4: job({ company: "Acme", status: "interviewing", appliedAt: now - 95 * DAY }),
  };

  it("matches across suffix and case variants, using the latest application", () => {
    expect(companyAppliedWithin(tracker, "ACME", 90, now)).toBe(true);
    expect(companyAppliedWithin(tracker, "acme inc.", 90, now)).toBe(true);
  });

  it("respects the day window boundary", () => {
    expect(companyAppliedWithin(tracker, "Acme", 89, now)).toBe(false);
    expect(companyAppliedWithin(tracker, "Globex", 10, now)).toBe(true);
    expect(companyAppliedWithin(tracker, "Globex", 9, now)).toBe(false);
  });

  it("ignores saved jobs, unknown companies and empty names", () => {
    expect(companyAppliedWithin(tracker, "Initech", 90, now)).toBe(false);
    expect(companyAppliedWithin(tracker, "Umbrella", 90, now)).toBe(false);
    expect(companyAppliedWithin({ 5: job({ company: "", appliedAt: now }) }, "", 90, now)).toBe(false);
  });
});

describe("trackerToCsv", () => {
  it("starts with a BOM and the header row", () => {
    expect(trackerToCsv([])).toBe("﻿title,company,url,score,yrs,missing must-haves,status,note\r\n");
  });

  it("quotes commas, quotes and newlines, and keeps Hebrew", () => {
    const csv = trackerToCsv([
      job({
        title: 'Developer, "Web"',
        company: "מטריקס",
        url: "https://www.linkedin.com/jobs/view/1/",
        score: 82,
        yrs: 3,
        missingMustHaves: ["Kafka", "GraphQL"],
        status: "applied",
        note: "line one\nline two",
      }),
    ]);
    expect(csv.split("\r\n")[1]).toBe(
      '"Developer, ""Web""",מטריקס,https://www.linkedin.com/jobs/view/1/,82,3,Kafka; GraphQL,applied,"line one\nline two"'
    );
    expect(Array.from(new TextEncoder().encode(csv).slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("leaves empty snapshot fields blank", () => {
    expect(trackerToCsv([job({ yrs: null })]).split("\r\n")[1]).toBe("Full Stack Developer,Acme,,,,,saved,");
  });

  it("defuses cells a spreadsheet would run as a formula", () => {
    const row = trackerToCsv([job({ title: "=HYPERLINK(\"x\")", note: "+1", company: "@acme" })]).split("\r\n")[1];
    expect(row).toBe(`"'=HYPERLINK(""x"")",'@acme,,,,,saved,'+1`);
  });
});

describe("tracker storage", () => {
  let store: Record<string, unknown>;
  let listeners: ((changes: Record<string, { newValue?: unknown }>, area: string) => void)[];
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const stored = () => store[TRACKER_KEY] as Tracker | undefined;

  beforeEach(() => {
    store = {};
    listeners = [];
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: vi.fn(async (key: string) => (key in store ? { [key]: clone(store[key]) } : {})),
          set: vi.fn(async (items: Record<string, unknown>) => {
            const changes = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: clone(v) }]));
            Object.assign(store, clone(items));
            listeners.forEach((cb) => cb(changes, "local"));
          }),
        },
        onChanged: {
          addListener: (cb: (typeof listeners)[number]) => listeners.push(cb),
          removeListener: (cb: (typeof listeners)[number]) => {
            listeners = listeners.filter((l) => l !== cb);
          },
        },
      },
    });
    vi.spyOn(Date, "now").mockReturnValue(1000);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is empty when nothing is stored", async () => {
    expect(await getTracker()).toEqual({});
  });

  it("tracks a new job as saved with its snapshot", async () => {
    await updateTrackedJob("111", { title: "Web Developer", company: "Acme", url: "u", score: 70 });
    expect(stored()).toEqual({
      111: { status: "saved", note: "", title: "Web Developer", company: "Acme", url: "u", score: 70, at: 1000 },
    });
  });

  it("updates the status time only when the status changes", async () => {
    await updateTrackedJob("111", { title: "Web Developer" });
    vi.mocked(Date.now).mockReturnValue(2000);
    await updateTrackedJob("111", { note: "call Dana" });
    expect(stored()?.[111]).toMatchObject({ note: "call Dana", at: 1000, title: "Web Developer" });
    await updateTrackedJob("111", { status: "applied" });
    expect(stored()?.[111]).toMatchObject({ status: "applied", at: 2000, appliedAt: 2000, note: "call Dana" });
  });

  it("keeps the first applied time through later statuses", async () => {
    await updateTrackedJob("111", { status: "applied" });
    vi.mocked(Date.now).mockReturnValue(5000);
    await updateTrackedJob("111", { status: "rejected" });
    expect(stored()?.[111]).toMatchObject({ status: "rejected", at: 5000, appliedAt: 1000 });
  });

  it("records applied statuses in the job history, saved ones not", async () => {
    await updateTrackedJob("111", { status: "saved" });
    await updateTrackedJob("222", { status: "applied" });
    await updateTrackedJob("333", { status: "interviewing" });
    expect(store[JOB_HISTORY_KEY]).toEqual({ 222: { state: "applied", at: 1000 }, 333: { state: "applied", at: 1000 } });
  });

  it("serializes overlapping writes so none is lost", async () => {
    await Promise.all([
      updateTrackedJob("1", { status: "saved" }),
      updateTrackedJob("2", { status: "saved" }),
      updateTrackedJob("1", { note: "n" }),
    ]);
    expect(Object.keys(stored() ?? {})).toEqual(["1", "2"]);
    expect(stored()?.[1].note).toBe("n");
  });

  it("removes a job, and does nothing for an unknown one", async () => {
    await updateTrackedJob("1", {});
    await updateTrackedJob("2", {});
    await removeTrackedJob("1");
    await removeTrackedJob("9");
    expect(Object.keys(stored() ?? {})).toEqual(["2"]);
  });

  it("notifies subscribers until they unsubscribe", async () => {
    const seen: Tracker[] = [];
    const off = onTrackerChanged((tracker) => seen.push(tracker));
    await updateTrackedJob("1", { status: "saved" });
    off();
    await updateTrackedJob("2", { status: "saved" });
    expect(seen).toHaveLength(1);
    expect(Object.keys(seen[0])).toEqual(["1"]);
  });
});
