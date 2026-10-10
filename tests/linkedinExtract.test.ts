import { describe, expect, it } from "vitest";
import { detectLanguage, extractDetails, extractSignals, splitSections } from "../src/content/linkedin/extract";
import { matchStack } from "../src/content/linkedin/stack";
import { DEFAULT_PROFILE } from "../src/utils/linkedinFilter";

describe("splitSections", () => {
  it("splits English headers, with or without colons and bullets", () => {
    const text = [
      "About the role",
      "You'll build our web app.",
      "Requirements:",
      "• 3+ years with React",
      "- Node.js",
      "Nice to have",
      "* GraphQL",
      "Benefits",
      "· Free lunch",
    ].join("\n");
    expect(splitSections(text)).toEqual({
      mustHave: ["3+ years with React", "Node.js"],
      niceToHave: ["GraphQL"],
      other: ["You'll build our web app.", "Free lunch"],
    });
  });

  it("splits Hebrew headers", () => {
    const text = ["תיאור התפקיד:", "פיתוח מערכות ווב", "דרישות התפקיד:", "ניסיון ב-React", "יתרון:", "ניסיון ב-Go"].join("\n");
    expect(splitSections(text)).toEqual({
      mustHave: ["ניסיון ב-React"],
      niceToHave: ["ניסיון ב-Go"],
      other: ["פיתוח מערכות ווב"],
    });
  });

  it("treats LinkedIn's 'Requirements added by the job poster' as must-have", () => {
    const text = "We build things.\nRequirements added by the job poster\n• 4+ years of work experience with Amazon Web Services (AWS)";
    expect(splitSections(text).mustHave).toEqual(["4+ years of work experience with Amazon Web Services (AWS)"]);
  });

  it("moves inline advantages to nice-to-have, even inside requirements", () => {
    const text = [
      "Requirements",
      "TypeScript",
      "Experience with Kubernetes – an advantage",
      "Advantage: Go",
      "ניסיון עם Kafka - יתרון",
      "AWS is a big plus.",
      "Docker",
    ].join("\n");
    expect(splitSections(text)).toEqual({
      mustHave: ["TypeScript", "Docker"],
      niceToHave: ["Experience with Kubernetes – an advantage", "Go", "ניסיון עם Kafka - יתרון", "AWS is a big plus."],
      other: [],
    });
  });

  it("splits inline bullets and keeps long lines that start like a header as content", () => {
    expect(splitSections("Requirements: • React • Node.js").mustHave).toEqual(["React", "Node.js"]);
    expect(
      splitSections("Requirements\nRequirements gathering with product managers and designers across several teams").mustHave
    ).toEqual(["Requirements gathering with product managers and designers across several teams"]);
  });
});

describe("matchStack", () => {
  it("maps aliases to canonical names", () => {
    expect(matchStack("node, nodejs, Node.js, react.js, ReactJS, postgres, k8s, TS/JS, Tailwind, sass")).toEqual([
      "Node.js",
      "React",
      "PostgreSQL",
      "Kubernetes",
      "TypeScript",
      "JavaScript",
      "Tailwind CSS",
      "SCSS",
    ]);
  });

  it("matches whole tokens only", () => {
    expect(matchStack("Reactive streams, gits, tsconfig, its tests, scalable, rusty, Ember.js")).toEqual([]);
    expect(matchStack("Java and JavaScript")).toEqual(["Java", "JavaScript"]);
    expect(matchStack("C#, .NET Core, ASP.NET, C++")).toEqual(["C#", ".NET", "C++"]);
  });

  it("finds Latin tech names inside Hebrew text", () => {
    expect(matchStack("ניסיון ב-React ובNode.js, היכרות עם Docker")).toEqual(["React", "Node.js", "Docker"]);
  });

  it("matches word-like names (Go, Express, Swift) only as tech", () => {
    expect(matchStack("Node.js, Go and Python; Node.js/Express; experience with Swift")).toEqual([
      "Node.js",
      "Go",
      "Python",
      "Express",
      "Swift",
    ]);
    expect(matchStack("Go beyond, express yourself, a swift go-to-market")).toEqual([]);
    expect(matchStack("Golang microservices on AWS S3 and Amazon Web Services")).toEqual(["Go", "microservices", "AWS S3", "AWS"]);
  });

  it("knows every term in the profile seed", () => {
    const { stackStrong, stackSome, stackNone, blockedPrimaryLanguages } = DEFAULT_PROFILE;
    for (const term of [...stackStrong, ...stackSome, ...stackNone, ...blockedPrimaryLanguages]) {
      expect(matchStack(`We use ${term}, daily`), term).toContain(term);
    }
  });
});

describe("extractSignals", () => {
  it("finds seniority phrases in English and Hebrew", () => {
    expect(extractSignals("You will mentor juniors, lead the team and own the architecture.").seniorityBody).toEqual([
      "mentoring",
      "leading a team",
      "owning architecture",
    ]);
    expect(extractSignals("הובלה טכנולוגית וחניכת מפתחים").seniorityBody).toEqual(["mentoring", "technical leadership"]);
    expect(extractSignals("Build features with a great team").seniorityBody).toEqual([]);
  });

  it("detects required Hebrew, not Hebrew as an advantage", () => {
    expect(extractSignals("Requirements:\nFluent Hebrew and English").hebrewRequired).toBe(true);
    expect(extractSignals("עברית ברמת שפת אם - חובה").hebrewRequired).toBe(true);
    expect(extractSignals("Requirements:\nHebrew - an advantage").hebrewRequired).toBe(false);
    expect(extractSignals("Our Hebrew-speaking office in Tel Aviv").hebrewRequired).toBe(false);
  });

  it("detects clearance and elite units", () => {
    expect(extractSignals("Must hold a security clearance").clearance).toBe(true);
    expect(extractSignals("יכולת לעבור סיווג ביטחוני").clearance).toBe(true);
    expect(extractSignals("Data classification tooling").clearance).toBe(false);
    for (const text of ["8200 alumni", "יוצאי ממר\"ם", "Unit 81 graduates", "elite technology unit", "תלפיות"]) {
      expect(extractSignals(text).eliteUnit, text).toBe(true);
    }
    expect(extractSignals("We have 81 employees").eliteUnit).toBe(false);
  });

  it("reads degree requirements", () => {
    expect(extractSignals("B.Sc. in Computer Science").degreeRequired).toBe("required");
    expect(extractSignals("BSc in CS or equivalent experience").degreeRequired).toBe("or-equivalent");
    expect(extractSignals("תואר ראשון במדעי המחשב או ניסיון מקביל").degreeRequired).toBe("or-equivalent");
    expect(extractSignals("Requirements:\nReact\nB.Sc. in Computer Science - an advantage").degreeRequired).toBe("none");
    expect(extractSignals("A degree is not required").degreeRequired).toBe("none");
    expect(extractSignals("A high degree of ownership").degreeRequired).toBe("none");
  });

  it("detects agencies", () => {
    expect(extractSignals("Our client, a leading fintech, is hiring").agency).toBe(true);
    expect(extractSignals("דרושים לחברת הייטק מובילה").agency).toBe(true);
    expect(extractSignals("עבור לקוח שלנו בתל אביב").agency).toBe(true);
    expect(extractSignals("Trusted by our clients worldwide; our client base grows").agency).toBe(false);
  });

  it("reads office days", () => {
    expect(extractSignals("Hybrid: 3 days a week in the office").officeDays).toBe(3);
    expect(extractSignals("2 days per week from the office").officeDays).toBe(2);
    expect(extractSignals("עבודה היברידית, 3 ימים במשרד").officeDays).toBe(3);
    expect(extractSignals("4 ימים בשבוע מהמשרד").officeDays).toBe(4);
    expect(extractSignals("Fully remote").officeDays).toBeUndefined();
  });
});

describe("detectLanguage", () => {
  it("tells English, Hebrew and mixed apart", () => {
    expect(detectLanguage("We are looking for a Full Stack Developer")).toBe("en");
    expect(detectLanguage("אנחנו מחפשים מפתח/ת Full Stack עם ניסיון ב-React ו-Node.js לצוות שלנו בתל אביב")).toBe("he");
    expect(detectLanguage("Full Stack Developer wanted.\nדרושים מפתחים")).toBe("mixed");
  });
});

const ENGLISH = `About the job
Acme is a SaaS company building e-commerce tools. You will mentor junior developers.

What you'll do
• Build features across our Next.js frontend and NestJS services
• Work with product and design

Requirements
• 3+ years of experience in full stack development
• 2+ years with TypeScript
• Strong React and Node.js skills
• Experience with PostgreSQL
• B.Sc. in Computer Science or equivalent experience
• Fluent English
• GraphQL - an advantage

Nice to have
• Kubernetes, Kafka
• 8200 alumni

Hybrid: 3 days a week in the office (Tel Aviv).`;

const HEBREW = `דרושים לחברת הייטק מובילה מפתח/ת Full Stack!
תיאור התפקיד:
פיתוח מערכות ווב מקצה לקצה בצוות קטן.
דרישות התפקיד:
- 4+ שנות ניסיון בפיתוח Full Stack
- ניסיון של שנתיים לפחות ב-React
- ניסיון בעבודה עם Java או C# - חובה
- עברית ברמת שפת אם
יתרון:
- ניסיון עם Docker ו-AWS
- תואר ראשון במדעי המחשב
עבודה היברידית, 2 ימים במשרד.`;

describe("extractDetails", () => {
  it("reads a full English listing", () => {
    expect(extractDetails("4012345678", ENGLISH, "Over 100 applicants", 1000)).toEqual({
      jobId: "4012345678",
      language: "en",
      yoe: {
        min: 3,
        max: null,
        raw: ["3+ years", "2+ years"],
        scoped: [{ tech: "TypeScript", years: 2 }],
      },
      mustHave: ["TypeScript", "React", "Node.js", "PostgreSQL"],
      niceToHave: ["GraphQL", "Kubernetes", "Kafka"],
      primaryLanguages: ["TypeScript", "JavaScript"],
      signals: {
        seniorityBody: ["mentoring"],
        hebrewRequired: false,
        clearance: false,
        eliteUnit: true,
        degreeRequired: "or-equivalent",
        agency: false,
        officeDays: 3,
      },
      applicantsText: "Over 100 applicants",
      extractedAt: 1000,
    });
  });

  it("reads a Hebrew listing with English tech names", () => {
    expect(extractDetails("1", HEBREW, undefined, 1000)).toEqual({
      jobId: "1",
      language: "he",
      yoe: {
        min: 4,
        max: null,
        raw: ["4+ שנות", "שנתיים"],
        scoped: [{ tech: "React", years: 2 }],
      },
      mustHave: ["React", "Java", "C#"],
      niceToHave: ["Docker", "AWS"],
      primaryLanguages: ["JavaScript", "Java", "C#"],
      signals: {
        seniorityBody: [],
        hebrewRequired: true,
        clearance: false,
        eliteUnit: false,
        degreeRequired: "none",
        agency: true,
        officeDays: 2,
      },
      extractedAt: 1000,
    });
  });

  it("uses the whole text as must-have when there is no requirements header", () => {
    expect(extractDetails("1", "We need a React developer.\nAngular - a plus", undefined, 0)).toMatchObject({
      mustHave: ["React"],
      niceToHave: ["Angular"],
      primaryLanguages: ["JavaScript"],
    });
  });
});
