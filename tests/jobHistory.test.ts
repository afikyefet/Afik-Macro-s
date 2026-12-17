import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearJobHistory,
  getJobHistory,
  isLinkedInHost,
  isUpgrade,
  JOB_HISTORY_KEY,
  onJobHistoryChanged,
  recordJobStates,
  strongestState,
  type JobHistory,
} from "../src/utils/jobHistory";

describe("isUpgrade", () => {
  it("accepts any state over nothing", () => {
    expect(isUpgrade(undefined, "viewed")).toBe(true);
    expect(isUpgrade(null, "applied")).toBe(true);
  });

  it("accepts viewed → applied only", () => {
    expect(isUpgrade("viewed", "applied")).toBe(true);
    expect(isUpgrade("viewed", "viewed")).toBe(false);
    expect(isUpgrade("applied", "applied")).toBe(false);
    expect(isUpgrade("applied", "viewed")).toBe(false);
  });
});

describe("strongestState", () => {
  it("returns null when there's no state", () => {
    expect(strongestState()).toBeNull();
    expect(strongestState(null, undefined)).toBeNull();
  });

  it("prefers applied over viewed in any order", () => {
    expect(strongestState("viewed")).toBe("viewed");
    expect(strongestState(undefined, "viewed", null)).toBe("viewed");
    expect(strongestState("viewed", "applied")).toBe("applied");
    expect(strongestState("applied", "viewed")).toBe("applied");
    expect(strongestState(null, "applied", undefined, "viewed")).toBe("applied");
  });
});

describe("isLinkedInHost", () => {
  it.each(["linkedin.com", "www.linkedin.com", "il.linkedin.com", "WWW.LinkedIn.com"])("accepts %s", (host) => {
    expect(isLinkedInHost(host)).toBe(true);
  });

  it.each(["notlinkedin.com", "linkedin.com.evil.com", "linkedin.co", "example.com", ""])("rejects %j", (host) => {
    expect(isLinkedInHost(host)).toBe(false);
  });
});

describe("job history storage", () => {
  let store: Record<string, unknown>;
  let local: {
    get: ReturnType<typeof vi.fn>;
    set: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  let listeners: ((changes: Record<string, { newValue?: unknown }>, area: string) => void)[];

  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const stored = () => store[JOB_HISTORY_KEY] as JobHistory | undefined;

  function seed(history: JobHistory): void {
    store[JOB_HISTORY_KEY] = clone(history);
  }

  beforeEach(() => {
    store = {};
    listeners = [];
    local = {
      get: vi.fn(async (key: string) => (key in store ? { [key]: clone(store[key]) } : {})),
      set: vi.fn(async (items: Record<string, unknown>) => {
        Object.assign(store, clone(items));
      }),
      remove: vi.fn(async (key: string) => {
        delete store[key];
      }),
    };
    vi.stubGlobal("chrome", {
      storage: {
        local,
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

  it("reads an empty history when nothing is stored", async () => {
    expect(await getJobHistory()).toEqual({});
  });

  it("records new states with a timestamp", async () => {
    await recordJobStates({ 111: "viewed", 222: "applied" });
    expect(stored()).toEqual({ 111: { state: "viewed", at: 1000 }, 222: { state: "applied", at: 1000 } });
    expect(await getJobHistory()).toEqual(stored());
  });

  it("upgrades viewed to applied", async () => {
    seed({ 111: { state: "viewed", at: 1 } });
    await recordJobStates({ 111: "applied" });
    expect(stored()).toEqual({ 111: { state: "applied", at: 1000 } });
  });

  it("never downgrades applied to viewed", async () => {
    seed({ 111: { state: "applied", at: 1 } });
    await recordJobStates({ 111: "viewed" });
    expect(stored()).toEqual({ 111: { state: "applied", at: 1 } });
    expect(local.set).not.toHaveBeenCalled();
  });

  it("doesn't write when nothing changes", async () => {
    seed({ 111: { state: "viewed", at: 1 }, 222: { state: "applied", at: 2 } });
    await recordJobStates({ 111: "viewed", 222: "applied" });
    await recordJobStates({});
    expect(local.set).not.toHaveBeenCalled();
    expect(stored()).toEqual({ 111: { state: "viewed", at: 1 }, 222: { state: "applied", at: 2 } });
  });

  it("keeps both states when two records overlap", async () => {
    await Promise.all([recordJobStates({ 111: "viewed" }), recordJobStates({ 222: "applied" })]);
    expect(stored()).toEqual({ 111: { state: "viewed", at: 1000 }, 222: { state: "applied", at: 1000 } });
  });

  it("keeps recording after a failed write", async () => {
    local.set.mockRejectedValueOnce(new Error("quota"));
    await expect(recordJobStates({ 111: "viewed" })).rejects.toThrow("quota");
    await recordJobStates({ 222: "viewed" });
    expect(stored()).toEqual({ 222: { state: "viewed", at: 1000 } });
  });

  it("writes only the upgrades from a mixed batch", async () => {
    seed({ 111: { state: "applied", at: 1 }, 222: { state: "viewed", at: 2 } });
    await recordJobStates({ 111: "viewed", 222: "viewed", 333: "viewed" });
    expect(local.set).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual({
      111: { state: "applied", at: 1 },
      222: { state: "viewed", at: 2 },
      333: { state: "viewed", at: 1000 },
    });
  });

  it("drops the oldest viewed jobs first once over the limit", async () => {
    const history: JobHistory = { oldApplied: { state: "applied", at: 0 } };
    for (let i = 1; i < 5000; i++) history[`v${i}`] = { state: "viewed", at: i };
    seed(history);

    await recordJobStates({ fresh: "viewed" });

    const next = stored()!;
    expect(Object.keys(next)).toHaveLength(5000);
    expect(next).not.toHaveProperty("v1");
    expect(next).toHaveProperty("v2");
    expect(next.oldApplied).toEqual({ state: "applied", at: 0 });
    expect(next.fresh).toEqual({ state: "viewed", at: 1000 });
  });

  it("clears the history", async () => {
    seed({ 111: { state: "viewed", at: 1 } });
    await clearJobHistory();
    expect(local.remove).toHaveBeenCalledWith(JOB_HISTORY_KEY);
    expect(await getJobHistory()).toEqual({});
  });

  it("reports changes to the local history key only", () => {
    const cb = vi.fn();
    const unsubscribe = onJobHistoryChanged(cb);
    const next: JobHistory = { 111: { state: "viewed", at: 1 } };

    listeners.forEach((l) => l({ [JOB_HISTORY_KEY]: { newValue: next } }, "sync"));
    listeners.forEach((l) => l({ settings: { newValue: {} } }, "local"));
    expect(cb).not.toHaveBeenCalled();

    listeners.forEach((l) => l({ [JOB_HISTORY_KEY]: { newValue: next } }, "local"));
    expect(cb).toHaveBeenLastCalledWith(next);

    listeners.forEach((l) => l({ [JOB_HISTORY_KEY]: {} }, "local"));
    expect(cb).toHaveBeenLastCalledWith({});

    unsubscribe();
    expect(listeners).toHaveLength(0);
  });
});
