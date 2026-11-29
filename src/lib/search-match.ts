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
