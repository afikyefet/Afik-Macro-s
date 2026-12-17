/**
 * Job description → JobDetails (spec Phase 4): requirement sections, tech stack, years and signals.
 * Input is plain text, one line per paragraph or bullet. Pure: no DOM, no storage.
 */

import type { JobDetails } from "../../utils/linkedinFilter";
import { IMPLIED_LANGUAGE, matchStack, PROGRAMMING_LANGUAGES } from "./stack";
import { extractYoe } from "./yoe";

export interface Sections {
  /** Lines under a requirements header. */
  mustHave: string[];
  /** Lines under an advantage header, or ending in "– an advantage" / "- יתרון" anywhere. */
  niceToHave: string[];
  /** Everything else: intro, responsibilities, benefits. */
  other: string[];
}

type SectionKind = keyof Sections;

const BULLET = /^[\s•·*▪●◦‣\-–—]+/;
const Q = "(?:'|’)?";
const NICE_HEADER = new RegExp(
  String.raw`^(?:nice[\s-]to[\s-]haves?|bonus(?:\s+points)?|advantages?|(?:an?\s+)?(?:big\s+|huge\s+)?plus(?:es)?|` +
    String.raw`preferred(?:\s+(?:qualifications|skills|requirements|experience))?|it${Q}s\s+a\s+plus(?:\s+if(?:\s+you)?)?|` +
    String.raw`יתרון(?:\s+משמעותי)?|יתרונות|נחמד\s+שיהיה)$`,
  "i"
);
const MUST_HEADER = new RegExp(
  String.raw`^(?:(?:minimum|basic|required|key|main|technical|job)\s+)?(?:requirements?(?:\s+added\s+by\s+the\s+job\s+poster)?|` +
    String.raw`qualifications|requirements?\s+(?:and|&)\s+qualifications|what\s+you${Q}ll\s+need|what\s+you\s+need|` +
    String.raw`what\s+you(?:${Q}ll)?\s+bring|what\s+we${Q}re\s+looking\s+for|who\s+you\s+are|about\s+you|you\s+have|you${Q}ll\s+have|` +
    String.raw`must[\s-]haves?|skills(?:\s+(?:and|&)\s+(?:experience|qualifications))?|` +
    String.raw`דרישות(?:\s+(?:התפקיד|חובה|המשרה|תפקיד))?|כישורים(?:\s+נדרשים)?|מה\s+אנחנו\s+מחפשים|מה\s+צריך)$`,
  "i"
);
const OTHER_HEADER = new RegExp(
  String.raw`^(?:(?:key\s+)?responsibilities|what\s+you${Q}ll\s+do|what\s+you\s+will\s+do|` +
    String.raw`about(?:\s+(?:us|the\s+(?:role|job|team|company|position)))?|the\s+role|role\s+description|job\s+description|` +
    String.raw`the\s+opportunity|benefits|perks|what\s+we\s+offer|why\s+join\s+us|who\s+we\s+are|` +
    String.raw`תיאור\s+(?:ה)?תפקיד|תחומי\s+אחריות|מה\s+(?:תעשו|תעשה|בתפקיד)|על\s+החברה|אודות(?:\s+החברה)?|מה\s+אנחנו\s+מציעים)$`,
  "i"
);
/** "Experience with Go – an advantage", "Kubernetes is a big plus", "ניסיון עם Go - יתרון". */
const INLINE_NICE =
  /(?:\b(?:is\s+)?(?:an?\s+)?(?:big\s+|huge\s+|significant\s+|great\s+)?(?:advantage|plus|bonus)|\bpreferred|\bnice\s+to\s+have|יתרון(?:\s+משמעותי)?)\s*[.!)\]]*\s*$/i;

/** A header line, alone ("Requirements:") or with content ("Advantage: Go"). Long lines are never headers. */
function readHeader(line: string): { kind: SectionKind; rest: string } | null {
  const colon = line.match(/^([^:：]{1,60})[:：]\s*(.*)$/);
  const head = (colon ? colon[1] : line).replace(/[.!?]+$/, "").trim();
  if (head.split(/\s+/).length > 7) return null;
  const kind = NICE_HEADER.test(head)
    ? "niceToHave"
    : MUST_HEADER.test(head)
      ? "mustHave"
      : OTHER_HEADER.test(head)
        ? "other"
        : null;
  return kind && { kind, rest: colon ? colon[2].trim() : "" };
}

export function splitSections(text: string): Sections {
  const sections: Sections = { mustHave: [], niceToHave: [], other: [] };
  let current: SectionKind = "other";
  for (const raw of text.split(/\n|\s[•·▪●]\s/)) {
    let line = raw.replace(BULLET, "").trim();
    if (!line) continue;
    let kind = current;
    const header = readHeader(line);
    if (header && !header.rest) {
      current = header.kind;
      continue;
    }
    // An inline header ("Advantage: Go") classifies its own line only; the list around it keeps its section.
    if (header) [kind, line] = [header.kind, header.rest];
    sections[INLINE_NICE.test(line) ? "niceToHave" : kind].push(line);
  }
  return sections;
}

const SENIORITY: [RegExp, string][] = [
  [/\bmentor(?:ing|ship|s)?\b|חניכ[הת]|להנחות|הנחיית/i, "mentoring"],
  [
    /\blead(?:ing)?\s+(?:a\s+|the\s+|our\s+)?(?:\w+\s+)?(?:team|teams|engineers|developers|group)\b|\b(?:team|tech)\s+lead(?:er)?\b|\bmanag(?:e|ing)\s+(?:a\s+|the\s+)?team\b|הובלת\s+צוות|להוביל\s+צוות|ניהול\s+צוות|לנהל\s+צוות/i,
    "leading a team",
  ],
  [
    /\bown(?:ing)?\s+(?:the\s+)?(?:\w+\s+)?architecture\b|\barchitectural\s+(?:ownership|decisions)\b|אחריות\s+על\s+(?:ה)?ארכיטקטורה|הובלת\s+(?:ה)?ארכיטקטורה/i,
    "owning architecture",
  ],
  [
    /\b(?:technical|tech)\s+leadership\b|\bset(?:ting)?\s+(?:the\s+)?technical\s+(?:direction|vision|strategy)\b|הובלה\s+(?:טכנולוגית|טכנית)/i,
    "technical leadership",
  ],
];

const HEBREW = /\bhebrew\b|עברית/i;
const LANGUAGE_REQUIRED = /required|must|native|fluen|mother\s+tongue|excellent|proficien|חובה|שפת\s+אם|רהוט|שליטה|ברמה\s+גבוהה/i;
const CLEARANCE = /\bsecurity\s+clearance\b|\bclearance\b|סיווג\s+(?:ביטחוני|בטחוני|גבוה|סודי)|יכולת\s+סיווג/i;
const ELITE_UNIT =
  /\b8200\b|(?:\bunit|יחיד(?:ה|ת))\s*81\b|\b81\s*unit\b|\bmamram\b|ממר["״׳']?ם|\btalpiot\b|תלפיות|\belite\s+(?:\w+\s+){0,2}units?\b|יחיד(?:ה|ות)\s+טכנולוגי(?:ת|ות)\s+מובחר/i;
const DEGREE =
  /\b(?:b\.?\s?sc|m\.?\s?sc|bsc|msc|bachelor(?:'?s)?|ph\.?d)\b|\bmasters?\s+in\b|\bdegree\s+(?:in|from)\b|\b(?:academic|university|college|cs|computer\s+science|engineering|relevant|technical|bachelor'?s|master'?s)\s+degree\b|תואר/i;
const OR_EQUIVALENT =
  /\bor\s+(?:equivalent|similar|related|relevant)\b|\bequivalent\s+(?:practical\s+|work\s+)?experience\b|או\s+(?:ניסיון|שווה\s+ערך|הכשרה)|לחלופין/i;
const NO_DEGREE = /\b(?:no|not)\s+(?:a\s+)?degree\s+(?:is\s+)?(?:required|needed)|\bdegree\s+(?:is\s+)?not\s+(?:required|needed|necessary)|תואר\s+(?:אינו|לא)\s+חובה|לא\s+חובה\s+תואר/i;
const AGENCY =
  /\bour\s+client(?=\s*[,(–—]|\s+-\s|\s+(?:is|a|an|which|that|seeks)\b)|\bfor\s+(?:a|our)\s+client\b(?!-)|\bon\s+behalf\s+of\s+(?:our|a|an)\b|\b(?:recruitment|recruiting|staffing)\s+(?:agency|firm|company)\b|לקוח(?:ה)?\s+שלנו|עבור\s+לקוח|חברת\s+השמה|לחברת\s+(?:הייטק|סטארט-?אפ|תוכנה)|לחברה\s+(?:מובילה|גלובלית|בינלאומית)/i;
const DAYS = "([1-5]|one|two|three|four|five)";
const OFFICE_DAYS = new RegExp(
  String.raw`\b${DAYS}\s*days?\s*(?:a|per|\/|each)?\s*(?:week\s*)?(?:in|at|from)\s+(?:the\s+|our\s+)?office|` +
    String.raw`\b(?:in|at)\s+(?:the\s+)?office\s+${DAYS}\s*days?|\bhybrid\s*\(\s*([1-5])|` +
    String.raw`([1-5])\s*ימי(?:ם)?(?:\s+עבודה)?\s*(?:בשבוע\s*)?(?:ב|מה)משרד`,
  "i"
);
const DAY_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

/** Signals read from the whole description; Hebrew and degree count only outside the nice-to-have lines. */
export function extractSignals(text: string, sections = splitSections(text)): JobDetails["signals"] {
  const required = [...sections.mustHave, ...sections.other];
  const hebrewRequired =
    sections.mustHave.some((line) => HEBREW.test(line)) ||
    sections.other.some((line) => HEBREW.test(line) && LANGUAGE_REQUIRED.test(line));

  let degreeRequired: JobDetails["signals"]["degreeRequired"] = "none";
  for (const line of required) {
    if (!DEGREE.test(line) || NO_DEGREE.test(line)) continue;
    if (!OR_EQUIVALENT.test(line)) {
      degreeRequired = "required";
      break;
    }
    degreeRequired = "or-equivalent";
  }

  const office = text.match(OFFICE_DAYS);
  const days = office?.slice(1).find(Boolean);
  return {
    seniorityBody: SENIORITY.filter(([re]) => re.test(text)).map(([, label]) => label),
    hebrewRequired,
    clearance: CLEARANCE.test(text),
    eliteUnit: ELITE_UNIT.test(text),
    degreeRequired,
    agency: AGENCY.test(text),
    ...(days && { officeDays: DAY_WORDS[days.toLowerCase()] ?? Number(days) }),
  };
}

export function detectLanguage(text: string): JobDetails["language"] {
  const he = text.match(/[א-ת]/g)?.length ?? 0;
  const en = text.match(/[A-Za-z]/g)?.length ?? 0;
  const share = he / (he + en || 1);
  return share >= 0.5 ? "he" : share > 0.05 ? "mixed" : "en";
}

export function extractDetails(
  jobId: string,
  descriptionText: string,
  applicantsText?: string,
  now = Date.now()
): JobDetails {
  const sections = splitSections(descriptionText);
  // Listings without a requirements header: the whole non-advantage text is what they ask for.
  const required = sections.mustHave.length ? sections.mustHave : sections.other;
  const mustHave = matchStack(required.join("\n"));
  const niceToHave = matchStack(sections.niceToHave.join("\n")).filter((tech) => !mustHave.includes(tech));
  const primaryLanguages = [
    ...new Set(mustHave.flatMap((tech) => (PROGRAMMING_LANGUAGES.has(tech) ? [tech] : IMPLIED_LANGUAGE[tech] ?? []))),
  ];
  return {
    jobId,
    language: detectLanguage(descriptionText),
    yoe: extractYoe([...sections.mustHave, ...sections.other].join("\n")),
    mustHave,
    niceToHave,
    primaryLanguages,
    signals: extractSignals(descriptionText, sections),
    ...(applicantsText && { applicantsText }),
    extractedAt: now,
  };
}
