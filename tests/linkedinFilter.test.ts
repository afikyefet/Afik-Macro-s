import { describe, expect, it } from "vitest";
import { DEFAULT_LF_SETTINGS, LF_SCHEMA_VERSION, migrateLfSettings, yearsDev } from "../src/utils/linkedinFilter";

describe("migrateLfSettings", () => {
  it("returns the defaults for nothing stored or garbage", () => {
    expect(migrateLfSettings(undefined)).toEqual(DEFAULT_LF_SETTINGS);
    expect(migrateLfSettings("x")).toEqual(DEFAULT_LF_SETTINGS);
    expect(migrateLfSettings([1])).toEqual(DEFAULT_LF_SETTINGS);
  });

  it("keeps stored values and fills rules and llm fields added later", () => {
    const migrated = migrateLfSettings({
      schemaVersion: 0,
      mode: "hide",
      titleExclude: ["Senior"],
      rules: { hidePromoted: true },
      llm: { enabled: true },
    });
    expect(migrated.mode).toBe("hide");
    expect(migrated.titleExclude).toEqual(["Senior"]);
    expect(migrated.rules).toEqual({ ...DEFAULT_LF_SETTINGS.rules, hidePromoted: true });
    expect(migrated.llm).toEqual({ ...DEFAULT_LF_SETTINGS.llm, enabled: true });
    expect(migrated.schemaVersion).toBe(LF_SCHEMA_VERSION);
  });
});

describe("yearsDev", () => {
  it("counts years since the start date", () => {
    expect(yearsDev({ devStartDate: "2025-08-01" }, Date.parse("2026-10-11"))).toBe(1.2);
    expect(yearsDev({ devStartDate: "2025-08-01" }, Date.parse("2027-08-01"))).toBe(2);
  });

  it("is 0 for a bad or future date", () => {
    expect(yearsDev({ devStartDate: "soon" })).toBe(0);
    expect(yearsDev({ devStartDate: "2999-01-01" })).toBe(0);
  });
});
