/**
 * Years of experience a job listing asks for, in English and Hebrew.
 * "4+ years of software development" is overall; "2+ years with React" is scoped to React.
 * min = the highest overall requirement, or the highest scoped one when there is no overall number.
 */

import type { JobDetails } from "../../utils/linkedinFilter";
import { matchStack } from "./stack";

type Yoe = JobDetails["yoe"];

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
const N = String.raw`(\d{1,2}(?:\.\d)?|one|two|three|four|five|six|seven|eight|nine|ten)`;
const HE = String.raw`֐-׿`;
const YEARS = String.raw`(?:years?|yrs?)(?![a-z])|(?:שנות|שנים|שנה|שנת)(?![${HE}])`;
const YOE = new RegExp(
  [
    // 1–2: range, "2-4 years", "3 to 5 years", "3-5 שנות ניסיון", "בין 3 ל-5 שנים"
    String.raw`(?<![\w.])${N}\s*(?:-|–|—|to|and|עד|ל-?)\s*${N}\s*\+?\s*(?:${YEARS})`,
    // 3–6: "+3", "3+", "3 or more", "3 years"
    String.raw`(\+\s*)?(?<![\w.])${N}\s*(\+)?\s*(or more\s+|or above\s+|and above\s+)?(?:${YEARS})`,
    // 7: Hebrew number words, counted only next to ניסיון (experience)
    String.raw`(?<![${HE}])(שנתיים|שנת|שנה)(?![${HE}])`,
  ].join("|"),
  "gi"
);

/** Sentence ends; scope stops at commas too ("6+ years, 2+ years with TypeScript"). */
const CLAUSE_END = /[\n•;!?]|\.(?=\s|$)/;
const SCOPE_END = /[\n•;!?,]|\.(?=\s|$)/;
const WINDOW = 6;
const CONTEXT_CHARS = 120;

const words = (s: string) =>
  s
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").toLowerCase())
    .filter(Boolean);

/** Words that make "N years" a requirement. Hebrew words may carry a one-letter prefix (בפיתוח, ומעלה). */
const REQUIREMENT_WORD =
  /^(?:experience[ds]?|exp|hands-on|background|professional|proven|industry|required|requirements?|must|minimum|min|least|need|needed|building|developing|development|developer|engineering|programming|coding|[בוהלמשכ]?(?:ניסיון|נסיון|פיתוח|לפחות|מעלה|חובה|דרישות|עבודה|ותק))$/;
/** Words that make it company history or something else: "founded 10 years ago", "10 years in the market". */
const OTHER_WORD =
  /^(?:ago|founded|established|since|history|old|anniversary|market|business|around|operating|existence|vesting|contract|warranty|[בוהלמשכ]?(?:מזה|קיימת|קיים|פועלת|פועל|לפני|הוקמה|נוסדה|שוק|בשוק))$/;
const EXPERIENCE_WORD = /^[בוהלמשכ]?(?:ניסיון|נסיון)$/;

const toNumber = (s: string) => WORD_NUMBERS[s.toLowerCase()] ?? parseFloat(s);

function clauseBefore(text: string, index: number): string {
  const before = text.slice(Math.max(0, index - CONTEXT_CHARS), index);
  const parts = before.split(CLAUSE_END);
  return parts[parts.length - 1];
}

const clauseAfter = (text: string, end: number, stop: RegExp) =>
  text.slice(end, end + CONTEXT_CHARS).split(stop)[0];

interface Requirement {
  min: number;
  max: number | null;
}

export function extractYoe(text: string): Yoe {
  const overall: Requirement[] = [];
  const scoped: Yoe["scoped"] = [];
  const raw: string[] = [];

  for (const m of text.matchAll(YOE)) {
    const end = m.index! + m[0].length;
    const before = words(clauseBefore(text, m.index!)).slice(-WINDOW);
    const after = words(clauseAfter(text, end, CLAUSE_END)).slice(0, WINDOW);
    if ([...before.slice(-4), ...after.slice(0, 3)].some((w) => OTHER_WORD.test(w))) continue;

    let req: Requirement;
    let quantified = true;
    if (m[1]) {
      req = { min: toNumber(m[1]), max: toNumber(m[2]) };
    } else if (m[4]) {
      req = { min: toNumber(m[4]), max: null };
      quantified = !!(m[3] || m[5] || m[6]);
    } else {
      if (![...before.slice(-3), ...after.slice(0, 3)].some((w) => EXPERIENCE_WORD.test(w))) continue;
      req = { min: m[7] === "שנתיים" ? 2 : 1, max: null };
    }

    // A couple of extra words so multi-word names fit: "of work experience with Amazon Web Services".
    const scope = clauseAfter(text, end, SCOPE_END).trim().split(/\s+/).slice(0, WINDOW + 2).join(" ");
    const techs = matchStack(scope);
    if (!quantified && techs.length === 0 && ![...before, ...after].some((w) => REQUIREMENT_WORD.test(w))) continue;

    raw.push(m[0].trim());
    if (techs.length === 0) overall.push(req);
    else for (const tech of techs) scoped.push({ tech, years: req.min });
  }

  const top = overall.reduce<Requirement | null>((best, r) => (!best || r.min > best.min ? r : best), null);
  const min = top?.min ?? (scoped.length ? Math.max(...scoped.map((s) => s.years)) : null);
  return { min, max: top?.max ?? null, raw, scoped };
}
