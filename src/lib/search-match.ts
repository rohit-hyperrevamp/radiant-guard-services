/**
 * Shared, forgiving text search used by list pages and pickers.
 * - case-insensitive, ignores dots/extra spaces
 * - every word must appear somewhere, any order ("singh tarun" finds "Tarun Kumar Singh")
 * - digit-only words also match phone numbers written with +91 / spaces / dashes
 * - doubled letters are forgiven both ways ("saddam" finds "Sadam", "husain" finds "Hussain"),
 *   because transliterated names are spelled with and without double letters
 */
export function searchTokens(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[.,]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

const digitsOnly = (s: string) => s.replace(/\D/g, "");
/** Collapse runs of the same letter: "saddam" → "sadam", "hussain" → "husain". */
const squeeze = (s: string) => s.replace(/([a-z])\1+/g, "$1");
const tokenIn = (t: string, hay: string, squeezedHay: string) =>
  hay.includes(t) || squeezedHay.includes(squeeze(t));

export function matchesSearch(query: string, fields: Array<string | null | undefined>): boolean {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return true;
  const hay = fields.filter(Boolean).join(" ").toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ");
  const hayDigits = fields.map((f) => digitsOnly(f ?? "")).join(" ");
  const phoneQuery = digitsOnly(query);
  if (phoneQuery.length >= 4 && /^[\d\s+()-]+$/.test(query.trim())) {
    const q = phoneQuery.length > 10 && phoneQuery.startsWith("91") ? phoneQuery.slice(-10) : phoneQuery;
    if (hayDigits.includes(q)) return true;
  }
  const squeezedHay = squeeze(hay);
  return tokens.every((t) => tokenIn(t, hay, squeezedHay));
}

/** Sort rank: active first, expired last. */
export function statusRank(status: string | null | undefined): number {
  const s = (status ?? "").toLowerCase();
  if (s === "active") return 0;
  if (s === "expired") return 3;
  if (s === "inactive" || s === "disabled") return 2;
  return 1;
}

/** Build a PostgREST `or` filter per word, so server searches match any word order. */
export function serverSearchWords(query: string): string[] {
  return searchTokens(query).map((w) => w.replace(/[%,()*]/g, "")).filter(Boolean).slice(0, 4);
}

/** Pre-built search text for one row — build once per list, reuse on every keystroke. */
export type SearchHay = { text: string; digits: string; squeezed?: string };
export function buildSearchHay(fields: Array<string | null | undefined>): SearchHay {
  const text = fields.filter(Boolean).join(" ").toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ");
  return {
    text,
    digits: fields.map((f) => digitsOnly(f ?? "")).join(" "),
    squeezed: squeeze(text),
  };
}

/** Compile a query once; the returned test is cheap enough for thousands of rows. */
export function compileSearch(query: string): ((hay: SearchHay) => boolean) | null {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return null;
  const phoneQuery = digitsOnly(query);
  const phone =
    phoneQuery.length >= 4 && /^[\d\s+()-]+$/.test(query.trim())
      ? phoneQuery.length > 10 && phoneQuery.startsWith("91") ? phoneQuery.slice(-10) : phoneQuery
      : null;
  return (hay) => {
    if (phone !== null && hay.digits.includes(phone)) return true;
    const squeezedHay = hay.squeezed ?? squeeze(hay.text);
    return tokens.every((t) => tokenIn(t, hay.text, squeezedHay));
  };
}

/**
 * How well a row matches a search — lower is better, Infinity = no match.
 * Fields are given most important first (name/code before description).
 * Tiers: 0 exact field · 1 field starts with the query · 2 every word starts a word in one field
 *        3 query inside one field · 4 words spread over fields · 5 only with doubled letters forgiven.
 * A phone-number query that hits a number counts as tier 1.
 */
export function searchScore(query: string, fields: Array<string | null | undefined>): number {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return 0;
  const norm = (s: string) => s.toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
  const q = tokens.join(" ");
  const phoneQuery = digitsOnly(query);
  if (phoneQuery.length >= 4 && /^[\d\s+()-]+$/.test(query.trim())) {
    const p = phoneQuery.length > 10 && phoneQuery.startsWith("91") ? phoneQuery.slice(-10) : phoneQuery;
    const i = fields.findIndex((f) => digitsOnly(f ?? "").includes(p));
    if (i >= 0) return 10 + Math.min(i, 9);
  }
  let best = Infinity;
  fields.forEach((raw, i) => {
    if (!raw) return;
    const f = norm(String(raw));
    if (!f) return;
    const idx = Math.min(i, 9);
    let tier = Infinity;
    if (f === q) tier = 0;
    else if (f.startsWith(q)) tier = 1;
    else {
      const words = f.split(/[\s/()\-_:]+/).filter(Boolean);
      if (tokens.every((t) => words.some((w) => w.startsWith(t)))) tier = 2;
      else if (f.includes(q)) tier = 3;
    }
    if (tier < Infinity) best = Math.min(best, tier * 10 + idx);
  });
  if (best < Infinity) return best;
  const hay = norm(fields.filter(Boolean).join(" "));
  if (tokens.every((t) => hay.includes(t))) return 40;
  const sq = squeeze(hay);
  if (tokens.every((t) => sq.includes(squeeze(t)))) return 50;
  return Infinity;
}

/**
 * Filter + rank a list for a search box: best matches on top, then (optionally) active before inactive,
 * then the list's own order. With an empty query the list comes back unchanged.
 * `groupOf` returns a small number (e.g. statusRank) — lower sorts first within the same match quality.
 */
export function rankBySearch<T>(
  rows: readonly T[],
  query: string,
  fieldsOf: (row: T) => Array<string | null | undefined>,
  groupOf?: (row: T) => number,
): T[] {
  if (searchTokens(query).length === 0) return rows as T[];
  const scored: { row: T; tier: number; idx: number; group: number; i: number }[] = [];
  rows.forEach((row, i) => {
    const s = searchScore(query, fieldsOf(row));
    if (s === Infinity) return;
    // Exact / prefix / word-start matches (tiers 0–2) beat partial ones whatever their status.
    scored.push({ row, tier: s < 30 ? 0 : Math.floor(s / 10), idx: s, group: groupOf ? groupOf(row) : 0, i });
  });
  scored.sort((a, b) => a.tier - b.tier || a.group - b.group || a.idx - b.idx || a.i - b.i);
  return scored.map((x) => x.row);
}
