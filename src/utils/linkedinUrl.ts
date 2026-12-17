/**
 * LinkedIn job-search URLs: the query params LinkedIn's own filters write, and builders for presets.
 * LinkedIn caps results at about 1,000 per search, so narrow presets beat broad ones.
 * `verified: false` marks codes that sources disagree on; confirm them with the dev param probe
 * (src/content/linkedin/paramProbe.ts) and flip the flag.
 */

export const SEARCH_BASE = "https://www.linkedin.com/jobs/search/";

export interface ParamInfo {
  label: string;
  verified: boolean;
  /** Known values → label, for params with a fixed set. Several values are comma-joined (= OR). */
  values?: Record<string, string>;
}

export const URL_PARAMS: Record<string, ParamInfo> = {
  keywords: { label: "Keywords (Boolean: AND, OR, NOT, quotes, parentheses)", verified: true },
  location: { label: "Location text (geoId wins when both are set)", verified: true },
  geoId: { label: "LinkedIn geo ID", verified: true },
  f_PP: { label: "Places, geo IDs (comma = OR)", verified: true },
  distance: { label: "Radius in miles", verified: true },
  f_TPR: {
    label: "Posted within rN seconds (any N works)",
    verified: true,
    values: { r3600: "Past hour", r86400: "Past 24 hours", r604800: "Past week", r2592000: "Past month" },
  },
  f_E: {
    label: "Experience level (employer-set, unreliable)",
    verified: true,
    values: { "1": "Internship", "2": "Entry level", "3": "Associate", "4": "Mid-Senior", "5": "Director", "6": "Executive" },
  },
  f_JT: {
    label: "Job type",
    verified: true,
    values: { F: "Full-time", P: "Part-time", C: "Contract", T: "Temporary", I: "Internship", V: "Volunteer" },
  },
  f_WT: { label: "Workplace", verified: true, values: { "1": "On-site", "2": "Remote", "3": "Hybrid" } },
  f_AL: { label: "Easy Apply", verified: true, values: { true: "Easy Apply only" } },
  f_C: { label: "Company IDs (comma list)", verified: true },
  f_I: { label: "Industry IDs", verified: true },
  f_F: { label: "Job function IDs", verified: true },
  f_T: { label: "Title IDs", verified: true },
  f_EA: { label: "Under 10 applicants", verified: false },
  f_JIYN: { label: "In your network", verified: false },
  f_VJ: { label: "Verified jobs", verified: false },
  f_SB2: { label: "Salary", verified: false },
  sortBy: { label: "Sort", verified: true, values: { DD: "Most recent", R: "Most relevant" } },
  start: { label: "Pagination offset (25 per page)", verified: true },
};

/** Search URL for the given params; empty values are dropped. Encoded like LinkedIn's own URLs (%20, %2C). */
export function buildSearchUrl(params: Record<string, string>): string {
  const query = Object.entries(params)
    .map(([key, value]) => [key, value.trim()])
    .filter(([, value]) => value)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
  return query ? `${SEARCH_BASE}?${query}` : SEARCH_BASE;
}

/** Quotes phrases, hyphenated terms and operator words; LinkedIn would otherwise split or parse them. */
function term(raw: string): string {
  const text = raw.replace(/"/g, "").trim();
  return /[\s\-()]/.test(text) || /^(AND|OR|NOT)$/.test(text) ? `"${text}"` : text;
}

function group(terms: string[]): string {
  const parts = terms.map(term).filter((t) => t && t !== '""');
  return parts.length > 1 ? `(${parts.join(" OR ")})` : parts[0] ?? "";
}

/**
 * Boolean keywords: any title variant AND any include term, NOT any exclude term.
 * ("full stack" OR fullstack OR "full-stack") AND (react OR angular) NOT (senior OR lead OR java OR .net)
 */
export function buildKeywords({
  titleVariants = [],
  include = [],
  exclude = [],
}: {
  titleVariants?: string[];
  include?: string[];
  exclude?: string[];
}): string {
  const positive = [group(titleVariants), group(include)].filter(Boolean).join(" AND ");
  const negative = group(exclude);
  return [positive, negative && `NOT ${negative}`].filter(Boolean).join(" ");
}
