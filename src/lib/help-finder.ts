/**
 * "?" help and My Training search: finds the training video for a problem typed in everyday English, Hindi or
 * Hindi in English letters. Everything runs on the device. Order of strength: title, problem phrases (the
 * video's own `problems` plus the common problems of its topic), summary, step text. The page the person is on,
 * the modules they can open, their department and their device settle close calls — they never beat the words.
 */
import { trainingCategory } from "@/lib/training-library";
import { HELP_IDEAS, HELP_KEEP_APART, HELP_PHRASES, HELP_STOP_WORDS, HELP_WEAK_IDEAS } from "@/lib/help-words";
import { HELP_OPEN_TO_ALL, HELP_PAGES, HELP_ROLE_MODULES, HELP_TOPICS, type HelpTopic } from "@/lib/help-topics";

export type HelpGuide = {
  id: string;
  role_key: string;
  title: string;
  description: string | null;
  title_hi?: string | null;
  description_hi?: string | null;
  search_text?: string | null;
  platform?: string | null;
  sort_order?: number | null;
  /** Everyday problems this video solves, any language (training_modules.problems). */
  problems?: string[] | null;
  /** Access Control key of the module it teaches, e.g. "payroll" (training_modules.module_key). */
  module_key?: string | null;
  /** Page it belongs to, e.g. "/admin/payroll" (training_modules.page_path). */
  page_path?: string | null;
};

export type HelpContext = {
  /** Address of the page the person is on. */
  path?: string;
  device?: "mobile" | "desktop";
  /** Training category of the person's own role. */
  department?: string | null;
  canOpen?: (moduleKey: string) => boolean;
};

export type HelpReason =
  | { kind: "problem"; text: string }
  | { kind: "title"; word: string; as: string }
  | { kind: "summary"; word: string; as: string }
  | { kind: "steps"; word: string; as: string }
  | { kind: "page" }
  | { kind: "department" }
  | { kind: "closest" }
  | { kind: "useful" };

export type HelpHit<T extends HelpGuide> = { guide: T; score: number; reason: HelpReason };
export type HelpResults<T extends HelpGuide> = {
  /** Videos that answer the words typed. */
  matches: HelpHit<T>[];
  /** Filled only when nothing answers them: the nearest three. */
  closest: HelpHit<T>[];
  /** With `closest`: the everyday topics of this person's work. */
  useful: HelpHit<T>[];
};

// ------------------------------------------------------------------ words

/** One spelling per letter: no nukta, one nasal sign, no accents, lower case. */
export function plainText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f\u093c\u200c\u200d]/g, "")
    .replace(/\u0901/g, "\u0902")
    .normalize("NFC");
}

const rawWords = (text: string) => plainText(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const PHRASES = HELP_PHRASES.map(([from, to]) => ({
  rx: new RegExp(` (?:${from.split("|").map((p) => rawWords(p).join(" ")).join("|")})(?= )`, "g"),
  to: ` ${to}`,
}));
const STOP = new Set(rawWords(HELP_STOP_WORDS));

/** The words of a text that carry meaning; word pairs that belong together are joined first. */
export function helpWords(text: string): string[] {
  let line = ` ${rawWords(text).join(" ")} `;
  for (const p of PHRASES) line = line.replace(p.rx, p.to);
  return line.split(" ").filter((w) => w && !STOP.has(w));
}

/** Very light stemming, enough to join "approvals / approved / approving" with "approve". */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("es") && !w.endsWith("ses")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

const CONSONANTS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n", च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "n", ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n",
  त: "t", थ: "th", द: "d", ध: "dh", न: "n", प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", ळ: "l", व: "v",
  श: "sh", ष: "sh", स: "s", ह: "h",
};
const VOWELS: Record<string, string> = {
  अ: "a", आ: "aa", इ: "i", ई: "ii", उ: "u", ऊ: "uu", ऋ: "ri", ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऑ: "o", ऍ: "e",
  "ा": "aa", "ि": "i", "ी": "ii", "ु": "u", "ू": "uu", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e", "ं": "n", "ः": "h",
};
/** Devanagari in English letters, the way people type it: "हाजिरी" → "haajirii". */
function inEnglishLetters(word: string): string {
  const letters = [...word];
  let out = "";
  letters.forEach((ch, i) => {
    const c = CONSONANTS[ch];
    if (!c) { out += VOWELS[ch] ?? (ch === "्" ? "" : ch); return; }
    const next = letters[i + 1];
    out += c + (next && (CONSONANTS[next] || next === "ं") ? "a" : "");
  });
  return out;
}

const isHindi = (text: string) => /[\u0900-\u097f]/.test(text);

const keyCache = new Map<string, string>();
/** One key for every spelling of a word: "haaziri", "hajiri" and "हाज़िरी" share it. */
function keyOf(word: string): string {
  let key = keyCache.get(word);
  if (key !== undefined) return key;
  const apart = HELP_KEEP_APART[word];
  key = apart
    ? `=${apart}`
    : stem(isHindi(word) ? inEnglishLetters(word) : word)
        .replace(/aa+/g, "a").replace(/ee+|ii+/g, "i").replace(/oo+|uu+/g, "u")
        .replace(/chh/g, "ch").replace(/ph/g, "f").replace(/ck/g, "k").replace(/z/g, "j").replace(/w/g, "v").replace(/q/g, "k")
        .replace(/([a-z])\1+/g, "$1").replace(/ah$/, "a");
  if (keyCache.size > 40_000) keyCache.clear();
  keyCache.set(word, key);
  return key;
}

const IDEAS_BY_KEY = new Map<string, string[]>();
for (const [idea, list] of Object.entries(HELP_IDEAS)) {
  for (const w of [idea, ...rawWords(list)]) {
    const k = keyOf(w);
    const ideas = IDEAS_BY_KEY.get(k) ?? [];
    if (!ideas.includes(idea)) IDEAS_BY_KEY.set(k, [...ideas, idea]);
  }
}
const tokensOf = (word: string): string[] => {
  const key = keyOf(word);
  return [key, ...(IDEAS_BY_KEY.get(key) ?? []).map((i) => `#${i}`)];
};

/** Edit distance with swapped neighbours counted once; gives up above `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let older: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, older[j - 2] + 1);
      row.push(d);
      best = Math.min(best, d);
    }
    if (best > max) return max + 1;
    older = prev;
    prev = row;
  }
  return prev[b.length];
}

// ------------------------------------------------------------------ videos

/** token → the word of the text it came from, so the reason can quote it. */
type Field = Map<string, string>;
type Phrase = { text: string; words: string[][]; isTitle: boolean };
type Entry<T extends HelpGuide> = {
  guide: T; title: Field; problems: Field; summary: Field; steps: Field; phrases: Phrase[];
  modules: string[]; everyday: boolean; twin: string;
};
type Index = { entries: Entry<HelpGuide>[]; keys: Set<string> };

const addTo = (field: Field, words: string[]): Field => {
  for (const w of words) for (const tk of tokensOf(w)) if (!field.has(tk)) field.set(tk, w);
  return field;
};
const fieldOf = (...texts: (string | null | undefined)[]): Field => {
  const field: Field = new Map();
  for (const text of texts) if (text) addTo(field, helpWords(text));
  return field;
};
/** Step text is long and counts least: read word by word, without joining word pairs. */
const stepsOf = (text: string | null | undefined): Field =>
  addTo(new Map(), [...new Set(rawWords(text ?? ""))].filter((w) => !STOP.has(w)));

const NUMBER_PREFIX = /^\s*[^—–:]{2,40}[—–]\s*(?:\d+\s*[.:]?\s*)?/;
/** "Payroll — 03 Reopen a month" → "Reopen a month". */
export const plainTitle = (title: string) => title.replace(NUMBER_PREFIX, "").trim() || title;

function topicFits(topic: HelpTopic, guide: HelpGuide, title: Field): boolean {
  const modules = guide.module_key ? [guide.module_key] : HELP_ROLE_MODULES[guide.role_key];
  if (modules && !modules.includes(topic.module)) return false;
  return topic.needs.split(" ").every((group) => group.split("|").some((idea) => title.has(`#${idea}`)));
}

function buildEntry<T extends HelpGuide>(guide: T): Entry<T> {
  const personal = guide.role_key === "guard" || guide.role_key === "field_officer";
  const name = plainTitle(guide.title);
  const nameHi = guide.title_hi ? plainTitle(guide.title_hi) : null;
  // "Guard — 07 …" says who it is for; "Attendance — 05 …" says what it is about.
  const topicTitle = personal ? fieldOf(name) : fieldOf(guide.title);
  const topics = HELP_TOPICS.filter((tp) => topicFits(tp, guide, topicTitle));
  const own = (guide.problems ?? []).filter((p) => p?.trim());
  const problems = [...own, ...topics.flatMap((tp) => tp.problems)];
  const phrase = (text: string, isTitle: boolean): Phrase => ({ text, isTitle, words: helpWords(text).map(tokensOf) });
  const roleModule = HELP_ROLE_MODULES[guide.role_key]?.[0];
  const modules = guide.module_key ? [guide.module_key] : [...new Set(topics.map((tp) => tp.module))];
  if (!modules.length && roleModule) modules.push(roleModule);
  return {
    guide,
    title: fieldOf(name, nameHi),
    problems: fieldOf(...problems),
    summary: fieldOf(guide.description, guide.description_hi, guide.title),
    steps: stepsOf(guide.search_text),
    phrases: [phrase(name, true), ...(nameHi ? [phrase(nameHi, true)] : []), ...problems.map((p) => phrase(p, false))].filter((p) => p.words.length),
    modules,
    everyday: topics.some((tp) => tp.everyday),
    twin: `${guide.role_key}|${plainText(name)}`,
  };
}

const indexes = new WeakMap<readonly HelpGuide[], Index>();
function indexOf<T extends HelpGuide>(guides: readonly T[]): { entries: Entry<T>[]; keys: Set<string> } {
  let index = indexes.get(guides);
  if (!index) {
    const entries = guides.map(buildEntry);
    const keys = new Set<string>(IDEAS_BY_KEY.keys());
    for (const e of entries) for (const f of [e.title, e.problems, e.summary, e.steps]) for (const k of f.keys()) if (k[0] !== "#") keys.add(k);
    index = { entries, keys };
    indexes.set(guides, index);
  }
  return index as { entries: Entry<T>[]; keys: Set<string> };
}

// ------------------------------------------------------------------ question

type Term = { word: string; tokens: Map<string, number>; weight: number };

function readWord(word: string, last: boolean, keys: Set<string>): Term {
  const key = keyOf(word);
  const tokens = new Map<string, number>([[key, 1]]);
  const put = (k: string, q: number) => { if ((tokens.get(k) ?? 0) < q) tokens.set(k, q); };
  const addKey = (k: string, q: number) => {
    put(k, q);
    for (const idea of IDEAS_BY_KEY.get(k) ?? []) put(`#${idea}`, q * 0.92);
  };
  addKey(key, 1);
  const known = keys.has(key);
  // Still typing: "atten" already finds attendance.
  if (last && key.length >= (known ? 4 : 2)) for (const k of keys) if (k !== key && k.startsWith(key)) addKey(k, known ? 0.5 : 0.75);
  if (!known && key.length >= 4) {
    const max = key.length >= 8 ? 2 : 1;
    let best = max;
    let found: string[] = [];
    for (const k of keys) {
      if (k.length < 4 || (k[0] !== key[0] && (key.length < 6 || max > 1))) continue;
      const d = editDistance(key, k, best);
      if (d < best) { best = d; found = [k]; } else if (d === best) found.push(k);
    }
    for (const k of found) addKey(k, best === 1 ? 0.8 : 0.7);
  }
  const ideas = [...tokens.keys()].filter((k) => k[0] === "#").map((k) => k.slice(1));
  const weak = ideas.length > 0 && ideas.every((i) => HELP_WEAK_IDEAS.has(i));
  return { word, tokens, weight: weak ? 0.45 : 1 };
}

const hitIn = (term: Term, field: { has(token: string): boolean }) => {
  let q = 0;
  let token = "";
  for (const [k, quality] of term.tokens) if (quality > q && field.has(k)) { q = quality; token = k; }
  return { q, token };
};

const FIELDS = [["title", 10], ["problems", 7], ["summary", 4], ["steps", 2]] as const;

function scoreWords<T extends HelpGuide>(terms: Term[], total: number, e: Entry<T>, hindi: boolean) {
  let base = 0;
  let covered = 0;
  let strong = 0;
  let best: { kind: (typeof FIELDS)[number][0]; word: string; as: string; value: number } | null = null;
  for (const term of terms) {
    let top = 0;
    let topQ = 0;
    for (const [kind, points] of FIELDS) {
      const { q, token } = hitIn(term, e[kind]);
      if (!q) continue;
      const value = q * points * term.weight;
      topQ = Math.max(topQ, q);
      if (kind !== "steps") strong = Math.max(strong, q * term.weight);
      if (value > top) top = value;
      if (!best || value > best.value) best = { kind, word: term.word, as: e[kind].get(token) ?? term.word, value };
    }
    base += top;
    covered += topQ * term.weight;
  }
  const cover = covered / total;

  let titleScore = 0;
  let problemScore = 0;
  let problem = "";
  let quoted = 0;
  for (const p of e.phrases) {
    let got = 0;
    const used = new Set<number>();
    for (const term of terms) {
      let q = 0;
      let at = -1;
      p.words.forEach((tokens, i) => { for (const tk of tokens) { const v = term.tokens.get(tk) ?? 0; if (v > q) { q = v; at = i; } } });
      if (q) { got += q * term.weight; used.add(at); }
    }
    const c = got / total;
    const s = c * c * (0.45 + (0.55 * used.size) / p.words.length) * (p.isTitle ? 10 : 9);
    if (p.isTitle) titleScore = Math.max(titleScore, s);
    else if (s) {
      problemScore = Math.max(problemScore, s);
      // Equally good problems: quote the one in the person's own writing.
      const quote = s + (isHindi(p.text) === hindi ? 0.5 : 0);
      if (quote > quoted) { quoted = quote; problem = p.text; }
    }
  }
  const score = (base / total) * (0.4 + 0.6 * cover) + Math.max(titleScore, problemScore);
  // The whole problem in plain words explains more than one matching word of the title.
  const reason: HelpReason =
    problem && (problemScore >= Math.max(4.5, titleScore * 0.55) || best?.kind === "problems")
      ? { kind: "problem", text: problem }
      : best && best.kind !== "problems"
        ? { kind: best.kind, word: best.word, as: best.as }
        : { kind: "closest" };
  return { score, cover, strong, reason };
}

/** The modules of a page: the longest address that fits. */
export function pageModules(path: string | undefined): string[] {
  if (!path) return [];
  let found: string[] = [];
  let length = 0;
  for (const [prefix, modules] of HELP_PAGES) {
    if (prefix.length > length && (path === prefix || path.startsWith(`${prefix}/`))) { found = modules; length = prefix.length; }
  }
  return found;
}

function contextOf<T extends HelpGuide>(ctx: HelpContext) {
  const here = pageModules(ctx.path);
  return (e: Entry<T>) => {
    const p = e.guide.page_path;
    const onPage = !!p && !!ctx.path && (ctx.path === p || ctx.path.startsWith(`${p}/`));
    const at = e.modules.map((m) => here.indexOf(m)).filter((i) => i >= 0);
    return {
      onPage,
      /** 1 = the page's own module, less for the ones beside it. */
      moduleHere: at.length ? 1 - Math.min(...at) * 0.2 : 0,
      open: !ctx.canOpen || !e.modules.length || e.modules.some((m) => HELP_OPEN_TO_ALL.has(m) || ctx.canOpen!(m)),
      ownDepartment: !!ctx.department && trainingCategory(e.guide.role_key) === ctx.department,
      otherDevice: !!ctx.device && (e.guide.platform === "mobile" ? "mobile" : "desktop") !== ctx.device,
    };
  };
}

const byScore = <T extends HelpGuide>(a: HelpHit<T>, b: HelpHit<T>) =>
  b.score - a.score || (a.guide.sort_order ?? 0) - (b.guide.sort_order ?? 0) || a.guide.title.localeCompare(b.guide.title);

/** The same lesson filmed for the other device steps back behind the one for this device. */
function twinsLast<T extends HelpGuide>(hits: { hit: HelpHit<T>; twin: string; other: boolean }[], keep: number): HelpHit<T>[] {
  const here = new Set(hits.filter((h) => !h.other).map((h) => h.twin));
  return hits.map(({ hit, twin, other }) => (other && here.has(twin) ? { ...hit, score: hit.score * keep } : hit)).sort(byScore);
}

/** What to offer before anything is typed: this page first, then the person's own work. */
export function usefulGuides<T extends HelpGuide>(guides: readonly T[], ctx: HelpContext, limit = 6): HelpHit<T>[] {
  const context = contextOf<T>(ctx);
  const hits = indexOf(guides).entries.map((e) => {
    const c = context(e);
    const score =
      (c.onPage ? 7 : 0) + c.moduleHere * 5 + (c.ownDepartment ? 2.5 : 0) + (e.everyday ? 1.5 : 0) + (c.open ? 0 : -5) + (c.otherDevice ? -2 : 0) + 6;
    const reason: HelpReason = c.onPage || c.moduleHere ? { kind: "page" } : c.ownDepartment ? { kind: "department" } : { kind: "useful" };
    return { hit: { guide: e.guide, score, reason }, twin: e.twin, other: c.otherDevice, modules: e.modules };
  });
  // Away from this page's own videos, two per module: a mixed list, not one module's whole shelf.
  const moduleOf = new Map(hits.map((h) => [h.hit.guide.id, h.modules[0] ?? ""]));
  const taken = new Map<string, number>();
  const first: HelpHit<T>[] = [];
  const rest: HelpHit<T>[] = [];
  for (const h of twinsLast(hits, 0.4)) {
    const m = moduleOf.get(h.guide.id) ?? "";
    const n = taken.get(m) ?? 0;
    taken.set(m, n + 1);
    (h.reason.kind === "page" || n < 2 ? first : rest).push(h);
  }
  return [...first, ...rest].slice(0, limit);
}

/** Letter pairs in common, for a question none of whose words are known. */
function likeness(a: string, b: string): number {
  const pairs = (s: string) => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2)));
  const x = pairs(a);
  const y = pairs(b);
  let same = 0;
  for (const p of x) if (y.has(p)) same++;
  return x.size + y.size ? (2 * same) / (x.size + y.size) : 0;
}

export function searchGuides<T extends HelpGuide>(query: string, guides: readonly T[], ctx: HelpContext = {}, limit = 8): HelpResults<T> {
  const none: HelpResults<T> = { matches: [], closest: [], useful: [] };
  if (!guides.length || !query.trim()) return none;
  const { entries, keys } = indexOf(guides);
  // A question of helper words only ("nahi ho raha") is still searched by those words.
  const typed = helpWords(query).length ? helpWords(query) : rawWords(query);
  const stillTyping = !/\s$/.test(query);
  const terms = [...new Set(typed)].map((w) => readWord(w, stillTyping && w === typed[typed.length - 1], keys));
  if (!terms.length) return { ...none, closest: usefulGuides(guides, ctx, 3), useful: [] };

  // A word found in few videos says more than one found in most of them.
  for (const term of terms) {
    const n = entries.filter((e) => hitIn(term, e.title).q || hitIn(term, e.problems).q).length;
    term.weight *= 1 + 0.6 * (1 - n / entries.length);
  }
  const total = terms.reduce((s, term) => s + term.weight, 0);
  const context = contextOf<T>(ctx);
  const hindi = isHindi(query);

  const scored = entries.map((e) => {
    const s = scoreWords(terms, total, e, hindi);
    const c = context(e);
    const lift = 1 + (c.onPage ? 0.15 : 0) + c.moduleHere * 0.12 + (c.ownDepartment ? 0.1 : 0) - (c.open ? 0 : 0.25) - (c.otherDevice ? 0.1 : 0);
    return { ...s, hit: { guide: e.guide, score: s.score * lift, reason: s.reason } as HelpHit<T>, twin: e.twin, other: c.otherDevice, e };
  });

  const good = scored.filter((s) => (s.strong > 0.4 && s.cover >= 0.34) || (s.cover >= 0.6 && s.score > 0));
  if (good.length) {
    const ranked = twinsLast(good, 0.8);
    return { ...none, matches: ranked.filter((h) => h.score >= ranked[0].score * 0.3).slice(0, limit) };
  }

  const q = typed.map(keyOf).join(" ");
  const closest = scored
    .map((s) => ({ ...s.hit, score: s.score * 10 + Math.max(...s.e.phrases.map((p) => likeness(q, p.words.map((w) => w[0]).join(" "))), 0), reason: { kind: "closest" } as HelpReason }))
    .sort(byScore)
    .slice(0, 3);
  const shown = new Set(closest.map((h) => h.guide.id));
  const useful = usefulGuides(guides, ctx, 7).filter((h) => !shown.has(h.guide.id)).slice(0, 4);
  return { matches: [], closest, useful };
}
