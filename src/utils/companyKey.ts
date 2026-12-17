// Copied from Job Tracker's lib/company-key.js (with types); tests/company-key.vectors.json is its test file, copied as is.
// "abra", "Abra" and "abra (R&D / Devalore group)" all give "abra". Names that differ in more than form
// ("מרטנס | Mertens – מקבוצת מלם תים" vs "Mertens (Malam Team)") need an alias: {"alias key": "main key"}.
const FILLER = new Set(['ltd', 'inc', 'llc', 'group', 'technologies', 'software', 'בעמ']);

export function companyKey(name: unknown, aliases: Record<string, string> = {}): string {
  const key = String(name ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')          // anything in parentheses
    .replace(/בע["״'׳]?מ/g, 'בעמ')       // בע"מ / בע״מ → one filler token
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')   // punctuation
    .split(/\s+/)
    .filter((w) => w && !FILLER.has(w))
    .join(' ');
  return aliases[key] ?? key;
}

// Role titles compare case-insensitively with spaces collapsed.
export const roleKey = (role: unknown) => String(role ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
