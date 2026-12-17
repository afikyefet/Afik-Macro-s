import { describe, expect, it } from "vitest";
import { buildKeywords, buildSearchUrl, SEARCH_BASE, URL_PARAMS } from "../src/utils/linkedinUrl";
import { diffParams } from "../src/content/linkedin/paramProbe";
import { DEFAULT_LF_SETTINGS } from "../src/utils/linkedinFilter";

const paramsOf = (url: string) => Object.fromEntries(new URL(url).searchParams);

describe("buildSearchUrl", () => {
  it("builds a jobs search URL encoded like LinkedIn's own", () => {
    expect(buildSearchUrl({ keywords: '"full stack" OR react', f_WT: "2,3", sortBy: "DD" })).toBe(
      `${SEARCH_BASE}?keywords=%22full%20stack%22%20OR%20react&f_WT=2%2C3&sortBy=DD`
    );
  });

  it("drops empty params and trims values", () => {
    expect(buildSearchUrl({ keywords: "  ", location: " Tel Aviv ", f_AL: "" })).toBe(
      `${SEARCH_BASE}?location=Tel%20Aviv`
    );
    expect(buildSearchUrl({})).toBe(SEARCH_BASE);
  });

  it("round-trips Boolean keywords and comma lists", () => {
    const keywords = '("full stack" OR fullstack) AND (react OR angular) NOT (senior OR .net)';
    expect(paramsOf(buildSearchUrl({ keywords, f_E: "2,3" }))).toEqual({ keywords, f_E: "2,3" });
  });
});

describe("buildKeywords", () => {
  it("builds the spec example", () => {
    expect(
      buildKeywords({
        titleVariants: ["full stack", "fullstack", "full-stack"],
        include: ["react", "angular"],
        exclude: ["senior", "lead", "staff", "principal", "java", ".net"],
      })
    ).toBe(
      '("full stack" OR fullstack OR "full-stack") AND (react OR angular) NOT (senior OR lead OR staff OR principal OR java OR .net)'
    );
  });

  it("skips empty groups and leaves single terms unwrapped", () => {
    expect(buildKeywords({ titleVariants: ["frontend"] })).toBe("frontend");
    expect(buildKeywords({ include: ["react"], exclude: ["senior"] })).toBe("react NOT senior");
    expect(buildKeywords({ titleVariants: ["  ", '""'], exclude: [] })).toBe("");
  });

  it("quotes operator words and strips stray quotes", () => {
    expect(buildKeywords({ include: ["OR", 'node"js'] })).toBe('("OR" OR nodejs)');
    expect(buildKeywords({ include: ["c++ (modern)"] })).toBe('"c++ (modern)"');
  });
});

describe("default presets", () => {
  const url = (id: string) => buildSearchUrl(DEFAULT_LF_SETTINGS.presets.find((p) => p.id === id)!.params);

  it("TLV last 24h, newest", () => {
    expect(paramsOf(url("tlv-24h"))).toMatchObject({ f_TPR: "r86400", sortBy: "DD" });
  });

  it("TLV last hour", () => {
    expect(paramsOf(url("tlv-1h"))).toMatchObject({ f_TPR: "r3600", sortBy: "DD" });
  });

  it("hybrid/remote, no senior: Boolean NOT and f_WT=2,3", () => {
    const params = paramsOf(url("hybrid-remote-no-senior"));
    expect(params.f_WT).toBe("2,3");
    expect(params.keywords).toBe(
      buildKeywords({
        titleVariants: ["full stack", "fullstack", "full-stack", "frontend"],
        exclude: ["senior", "lead", "staff", "principal"],
      })
    );
  });
});

describe("URL_PARAMS", () => {
  it("marks the codes sources disagree on as unverified", () => {
    for (const param of ["f_EA", "f_JIYN", "f_VJ", "f_SB2"]) expect(URL_PARAMS[param].verified, param).toBe(false);
    expect(URL_PARAMS.f_TPR.verified).toBe(true);
  });
});

describe("param probe diffParams", () => {
  const q = (s: string) => new URLSearchParams(s);

  it("reports added, removed and changed params with their meaning", () => {
    expect(diffParams(q("keywords=react&f_WT=2"), q("keywords=react&f_WT=2,3&f_AL=true&f_XYZ=1"))).toEqual([
      { param: "f_WT", before: "2", after: "2,3", meaning: URL_PARAMS.f_WT.label, verified: true },
      { param: "f_AL", before: null, after: "true", meaning: URL_PARAMS.f_AL.label, verified: true },
      { param: "f_XYZ", before: null, after: "1", meaning: "unknown: add it to URL_PARAMS", verified: null },
    ]);
    expect(diffParams(q("f_TPR=r86400"), q(""))).toEqual([
      { param: "f_TPR", before: "r86400", after: null, meaning: URL_PARAMS.f_TPR.label, verified: true },
    ]);
  });

  it("ignores job selection and tracking params", () => {
    expect(diffParams(q("currentJobId=1&refId=a"), q("currentJobId=2&refId=b&trackingId=c"))).toEqual([]);
  });
});
