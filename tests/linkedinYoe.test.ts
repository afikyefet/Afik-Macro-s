import { describe, expect, it } from "vitest";
import { extractYoe } from "../src/content/linkedin/yoe";
import { extractDetails } from "../src/content/linkedin/extract";

const range = (text: string) => {
  const { min, max } = extractYoe(text);
  return { min, max };
};

describe("extractYoe: spec cases", () => {
  it.each([
    ["3+ years of experience in full stack development", 3, null],
    ["2-4 years experience", 2, 4],
    ["At least 5 years of hands-on experience", 5, null],
    ["Three or more years building web apps", 3, null],
    ["4+ שנות ניסיון בפיתוח Full Stack", 4, null],
    ["ניסיון של שנתיים לפחות ב-React", 2, null],
    ["We've been around for 10 years. 2+ years of Node.js", 2, null],
    ["Senior engineer, 6+ years, 2+ years with TypeScript", 6, null],
  ])("%s", (text, min, max) => {
    expect(range(text)).toEqual({ min, max });
  });

  it("records scoped requirements with their tech", () => {
    expect(extractYoe("ניסיון של שנתיים לפחות ב-React").scoped).toEqual([{ tech: "React", years: 2 }]);
    expect(extractYoe("We've been around for 10 years. 2+ years of Node.js").scoped).toEqual([{ tech: "Node.js", years: 2 }]);
    expect(extractYoe("Senior engineer, 6+ years, 2+ years with TypeScript")).toMatchObject({
      scoped: [{ tech: "TypeScript", years: 2 }],
      raw: ["6+ years", "2+ years"],
    });
  });

  it("treats 'years with <multi-word tech>' as scoped (new layout's poster requirements)", () => {
    expect(extractYoe("4+ years of work experience with Amazon Web Services (AWS)")).toEqual({
      min: 4,
      max: null,
      raw: ["4+ years"],
      scoped: [{ tech: "AWS", years: 4 }],
    });
  });
});

describe("extractYoe: more cases", () => {
  it.each([
    ["Minimum of 3 years of professional experience", 3, null],
    ["3 or more years of experience", 3, null],
    ["5 years experience in software development", 5, null],
    ["1.5+ years of experience", 1.5, null],
    ["3 to 5 years of experience in web development", 3, 5],
    ["3-5 שנות ניסיון בפיתוח", 3, 5],
    ["בין 2 ל-4 שנות ניסיון", 2, 4],
    ["לפחות 3 שנים ניסיון בפיתוח צד שרת", 3, null],
    ["ניסיון של 3 שנים לפחות", 3, null],
    ["+3 שנות ניסיון בפיתוח", 3, null],
    ["שנת ניסיון בפיתוח", 1, null],
    ["Two+ years of experience", 2, null],
  ])("%s", (text, min, max) => {
    expect(range(text)).toEqual({ min, max });
  });

  it("ignores company history, ages and other non-requirement numbers", () => {
    for (const text of [
      "Founded 10 years ago, we build payments software.",
      "We've been 10 years in the market.",
      "החברה קיימת מזה 15 שנים",
      "Equity vesting over 4 years",
      "Must be 18 years old",
      "Join our 4-year-old startup",
      "השנה גייסנו 20 מפתחים",
    ]) {
      expect(extractYoe(text), text).toEqual({ min: null, max: null, raw: [], scoped: [] });
    }
  });

  it("takes the highest overall requirement and keeps the max of its range", () => {
    expect(range("2+ years of frontend experience\n4-6 years of software development experience")).toEqual({
      min: 4,
      max: 6,
    });
  });

  it("uses overall over higher scoped requirements", () => {
    expect(extractYoe("3+ years of experience\n5+ years with Python")).toMatchObject({
      min: 3,
      scoped: [{ tech: "Python", years: 5 }],
    });
  });

  it("falls back to the highest scoped requirement", () => {
    expect(extractYoe("2+ years with React\n3+ years with Node.js").min).toBe(3);
  });

  it("scopes one requirement to every tech it names", () => {
    expect(extractYoe("3+ years with React and Node.js").scoped).toEqual([
      { tech: "React", years: 3 },
      { tech: "Node.js", years: 3 },
    ]);
  });

  it("returns empty for text without years", () => {
    expect(extractYoe("Great team, React and TypeScript, hybrid in Tel Aviv")).toEqual({
      min: null,
      max: null,
      raw: [],
      scoped: [],
    });
  });

  it("does not count years asked for only as an advantage (via extractDetails)", () => {
    const text = [
      "Requirements:",
      "• 2+ years of experience in web development",
      "• 5+ years of experience with Kubernetes - an advantage",
      "Nice to have:",
      "• 6+ years of backend experience",
    ].join("\n");
    expect(extractDetails("1", text).yoe).toMatchObject({ min: 2, raw: ["2+ years"] });
  });
});
