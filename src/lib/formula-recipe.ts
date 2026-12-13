// Plain-language "recipe" view of a formula, for the simple formula editor.
//
// Most pay formulas have one shape: "X% of these pay items, counted up to ₹cap, never more
// than ₹max, only when <item> is ₹limit or less, rounded …". A recipe holds exactly that and
// turns into the same formula text the engine already evaluates (no new storage format), and
// an existing formula opens as a recipe only when the round trip gives the SAME amounts — so
// opening and saving an untouched formula can never change a number.

import { evaluateExpression, parseExpressionTree, presetToExpression, slugifyVar, type FormulaConfig, type FormulaNode } from "@/lib/formula-engine";

/** The formula text the engine evaluates for a saved config (preset JSON or plain text). */
export function configToExpression(cfg: FormulaConfig | null | undefined): string {
  if (!cfg) return "";
  return cfg.mode === "preset" ? presetToExpression(cfg.preset) : cfg.expression;
}

export type RecipeItem = { key: string; sign: "+" | "-" };
export type Rounding = "exact" | "paise" | "rupee" | "up";

export type PercentRecipe = {
  kind: "percent";
  items: RecipeItem[];
  percent: number;
  /** Count the pay items only up to this amount (EPF ₹15,000 wage ceiling). */
  baseCap: number | null;
  /** The result is never more than this. */
  resultMax: number | null;
  /** The result is never less than this. */
  resultMin: number | null;
  /** Charge only while this pay item is at most `limit` (ESI ₹21,000); otherwise ₹0. */
  onlyWhen: { key: string; limit: number } | null;
  rounding: Rounding;
};
export type AmountRecipe = { kind: "amount"; amount: number };
export type Recipe = PercentRecipe | AmountRecipe;

export const EMPTY_PERCENT_RECIPE: PercentRecipe = {
  kind: "percent",
  items: [{ key: "basic", sign: "+" }, { key: "da", sign: "+" }],
  percent: 0,
  baseCap: null,
  resultMax: null,
  resultMin: null,
  onlyWhen: null,
  rounding: "exact",
};

const num = (n: number) => String(Number(n.toPrecision(12)));
/** 12 → "0.12", 3.25 → "0.0325", 16.67 → "0.1667" (the style saved formulas already use). */
const fraction = (percent: number) => num(percent / 100);

function itemsExpr(items: RecipeItem[]): string {
  const parts = items.filter((i) => i.key).map((i, idx) => (idx === 0 ? (i.sign === "-" ? `-${i.key}` : i.key) : `${i.sign} ${i.key}`));
  return parts.length ? parts.join(" ") : "0";
}

export function recipeToExpression(r: Recipe): string {
  if (r.kind === "amount") return num(Number(r.amount) || 0);
  const sum = itemsExpr(r.items);
  const many = r.items.length > 1;
  const base = r.baseCap != null && r.baseCap > 0 ? `min(${sum}, ${num(r.baseCap)})` : many ? `(${sum})` : sum;
  let v = `${base} * ${fraction(Number(r.percent) || 0)}`;
  if (r.resultMax != null && r.resultMax > 0) v = `min(${v}, ${num(r.resultMax)})`;
  if (r.resultMin != null && r.resultMin > 0) v = `max(${v}, ${num(r.resultMin)})`;
  if (r.rounding === "rupee") v = `round(${v})`;
  else if (r.rounding === "paise") v = `round(${v}, 2)`;
  else if (r.rounding === "up") v = `ceil(${v})`;
  if (r.onlyWhen && r.onlyWhen.key) v = `if(${r.onlyWhen.key} <= ${num(r.onlyWhen.limit)}, ${v}, 0)`;
  return v;
}

// ---------------- reading an existing formula back ----------------

const isNum = (n: FormulaNode | undefined): n is Extract<FormulaNode, { type: "num" }> => n?.type === "num";
const call = (n: FormulaNode, name: string) => (n.type === "call" && n.name === name ? n : null);

/** basic + da - hra → items (only plain names joined by + / -). */
function sumItems(n: FormulaNode, sign: "+" | "-" = "+"): RecipeItem[] | null {
  if (n.type === "id") return [{ key: n.name, sign }];
  if (n.type === "unary") return sumItems(n.arg, n.op === "-" ? (sign === "+" ? "-" : "+") : sign);
  if (n.type === "bin" && (n.op === "+" || n.op === "-")) {
    const l = sumItems(n.left, sign);
    const r = sumItems(n.right, n.op === "-" ? (sign === "+" ? "-" : "+") : sign);
    return l && r ? [...l, ...r] : null;
  }
  return null;
}

/** min(sum, cap) / min(cap, sum) / sum */
function cappedBase(n: FormulaNode): { items: RecipeItem[]; cap: number | null } | null {
  const m = call(n, "min");
  if (m && m.args.length === 2) {
    const [a, b] = m.args;
    if (isNum(b)) { const items = sumItems(a); if (items) return { items, cap: b.v }; }
    if (isNum(a)) { const items = sumItems(b); if (items) return { items, cap: a.v }; }
    return null;
  }
  const items = sumItems(n);
  return items ? { items, cap: null } : null;
}

/** base * p, p * base, base * p / 100 */
function percentOf(n: FormulaNode): { items: RecipeItem[]; cap: number | null; percent: number } | null {
  if (n.type !== "bin") return null;
  if (n.op === "/" && isNum(n.right) && n.right.v === 100 && n.left.type === "bin" && n.left.op === "*") {
    const inner = percentOf(n.left);
    return inner ? { ...inner, percent: inner.percent / 100 } : null;
  }
  if (n.op !== "*") return null;
  if (isNum(n.right)) { const b = cappedBase(n.left); if (b) return { ...b, percent: n.right.v * 100 }; }
  if (isNum(n.left)) { const b = cappedBase(n.right); if (b) return { ...b, percent: n.left.v * 100 }; }
  return null;
}

function readPercent(n: FormulaNode): PercentRecipe | null {
  const r: PercentRecipe = { ...EMPTY_PERCENT_RECIPE, items: [] };
  let cur = n;
  const iff = call(cur, "if");
  if (iff) {
    const [cond, then, other] = iff.args;
    if (!cond || !then || (other && !(isNum(other) && other.v === 0))) return null;
    if (cond.type !== "bin" || cond.op !== "<=" || cond.left.type !== "id" || !isNum(cond.right)) return null;
    r.onlyWhen = { key: cond.left.name, limit: cond.right.v };
    cur = then;
  }
  const rnd = call(cur, "round");
  const up = call(cur, "ceil");
  if (rnd && rnd.args.length === 1) { r.rounding = "rupee"; cur = rnd.args[0]; }
  else if (rnd && rnd.args.length === 2 && isNum(rnd.args[1]) && rnd.args[1].v === 2) { r.rounding = "paise"; cur = rnd.args[0]; }
  else if (up && up.args.length === 1) { r.rounding = "up"; cur = up.args[0]; }
  const mx = call(cur, "max");
  if (mx && mx.args.length === 2 && isNum(mx.args[1])) { r.resultMin = mx.args[1].v; cur = mx.args[0]; }
  else if (mx && mx.args.length === 2 && isNum(mx.args[0])) { r.resultMin = mx.args[0].v; cur = mx.args[1]; }
  const p = percentOf(cur);
  if (p) {
    r.items = p.items; r.baseCap = p.cap; r.percent = Number(p.percent.toPrecision(10));
    return r;
  }
  const mn = call(cur, "min");
  if (mn && mn.args.length === 2) {
    const [a, b] = mn.args;
    const inner = isNum(b) ? percentOf(a) : isNum(a) ? percentOf(b) : null;
    if (inner) {
      r.items = inner.items; r.baseCap = inner.cap; r.percent = Number(inner.percent.toPrecision(10));
      r.resultMax = isNum(b) ? b.v : (a as { v: number }).v;
      return r;
    }
  }
  return null;
}

/** Same amounts on several made-up pay sheets (so a re-written formula can never differ). */
export function sameAmounts(a: string, b: string, keys: string[]): boolean {
  const samples = [1, 2, 3, 4, 5, 6].map((seed) => {
    const ctx: Record<string, number> = {};
    keys.forEach((k, i) => { ctx[k] = ((seed * 7919 + i * 104729) % 40000) + seed * 13.37; });
    return ctx;
  });
  // Edge sample: everything 0, and everything large (crosses caps / limits).
  samples.push(Object.fromEntries(keys.map((k) => [k, 0])), Object.fromEntries(keys.map((k) => [k, 99999])));
  try {
    return samples.every((ctx) => Math.abs(evaluateExpression(a, { ...ctx }) - evaluateExpression(b, { ...ctx })) < 0.0001);
  } catch {
    return false;
  }
}

function idsOf(n: FormulaNode, out = new Set<string>()): Set<string> {
  if (n.type === "id") out.add(n.name);
  else if (n.type === "call") n.args.forEach((x) => idsOf(x, out));
  else if (n.type === "bin") { idsOf(n.left, out); idsOf(n.right, out); }
  else if (n.type === "unary") idsOf(n.arg, out);
  return out;
}

/** The recipe for a saved formula, or null when it needs the "write my own" editor. */
export function expressionToRecipe(expr: string | null | undefined): Recipe | null {
  const text = String(expr ?? "").trim();
  if (!text) return null;
  const tree = parseExpressionTree(text);
  if (!tree) return null;
  if (isNum(tree)) return { kind: "amount", amount: tree.v };
  const r = readPercent(tree);
  if (!r || !r.items.length) return null;
  // Never trust the pattern match alone: the recipe must give the same amounts.
  return sameAmounts(text, recipeToExpression(r), [...idsOf(tree)]) ? r : null;
}

// ---------------- names shown to people ----------------

const KNOWN_LABELS: Record<string, string> = {
  basic: "Basic",
  da: "DA",
  hra: "HRA",
  gross: "Gross pay (all wage items)",
  earned_gross: "Gross pay (all wage items)",
  fixed_gross: "Full-month gross",
  ctc: "Total CTC",
  total_ctc: "Total CTC",
  billing_rate: "Total CTC + reliever",
  fixed_amount: "Amount typed on the contract",
  ed_amount: "Extra duty pay",
  ph_amount: "Paid holiday pay",
  present: "Present days",
  payable_days: "Payable days",
  working_days: "Working days",
  days_in_month: "Days in month",
  fixed_days: "Contract days",
  ot: "Extra duty days",
  ph: "Holiday duties",
  wo: "Weekly offs",
};

/** "washing_allowance" → "Washing Allowance" (or the real pay item name when known). */
export function itemLabel(key: string, payItems: string[] = []): string {
  if (KNOWN_LABELS[key]) return KNOWN_LABELS[key];
  const hit = payItems.find((p) => slugifyVar(p) === key);
  if (hit) return hit;
  return key.split("_").filter(Boolean).map((w) => (w.length <= 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(" ");
}

const inr = (n: number) => `₹${Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/** One sentence anyone can read: "12% of (Basic + DA), counting at most ₹15,000". */
export function describeRecipe(r: Recipe, payItems: string[] = []): string {
  if (r.kind === "amount") return `Always ${inr(r.amount)}`;
  const names = r.items.map((i, idx) => `${idx === 0 ? (i.sign === "-" ? "minus " : "") : i.sign === "-" ? " − " : " + "}${itemLabel(i.key, payItems)}`).join("");
  let s = `${num(r.percent)}% of ${r.items.length > 1 ? `(${names})` : names || "—"}`;
  if (r.baseCap) s += `, counting at most ${inr(r.baseCap)}`;
  if (r.resultMax) s += `, never more than ${inr(r.resultMax)}`;
  if (r.resultMin) s += `, at least ${inr(r.resultMin)}`;
  if (r.onlyWhen) s += ` — only when ${itemLabel(r.onlyWhen.key, payItems)} is ${inr(r.onlyWhen.limit)} or less, else ₹0`;
  if (r.rounding === "rupee") s += " (rounded to the nearest rupee)";
  else if (r.rounding === "up") s += " (rounded up to the next rupee)";
  return s;
}

/** Step-by-step working for the "Try it" box. */
export function explainRecipe(r: PercentRecipe, values: Record<string, number>, payItems: string[] = []): { steps: string[]; result: number } {
  const steps: string[] = [];
  const v = (k: string) => Number(values[k]) || 0;
  if (r.onlyWhen && v(r.onlyWhen.key) > r.onlyWhen.limit) {
    steps.push(`${itemLabel(r.onlyWhen.key, payItems)} ${inr(v(r.onlyWhen.key))} is more than ${inr(r.onlyWhen.limit)}, so nothing is charged`);
    return { steps, result: 0 };
  }
  const total = r.items.reduce((s, i) => s + (i.sign === "-" ? -v(i.key) : v(i.key)), 0);
  if (r.items.length) {
    steps.push(`${r.items.map((i, idx) => `${idx === 0 ? (i.sign === "-" ? "− " : "") : i.sign === "-" ? "− " : "+ "}${itemLabel(i.key, payItems)} ${inr(v(i.key))}`).join(" ")} = ${inr(total)}`);
  }
  let base = total;
  if (r.baseCap && total > r.baseCap) { base = r.baseCap; steps.push(`Counted only up to ${inr(r.baseCap)}`); }
  let out = (base * (Number(r.percent) || 0)) / 100;
  steps.push(`${num(r.percent)}% of ${inr(base)} = ${inr(Math.round(out * 100) / 100)}`);
  if (r.resultMax && out > r.resultMax) { out = r.resultMax; steps.push(`Limited to ${inr(r.resultMax)}`); }
  if (r.resultMin && out < r.resultMin) { out = r.resultMin; steps.push(`Raised to the minimum ${inr(r.resultMin)}`); }
  if (r.rounding === "rupee") { out = Math.round(out); steps.push(`Rounded to ${inr(out)}`); }
  else if (r.rounding === "up") { out = Math.ceil(out); steps.push(`Rounded up to ${inr(out)}`); }
  else if (r.rounding === "paise") out = Math.round(out * 100) / 100;
  // Same number the engine gives for this formula.
  const engine = evaluateExpression(recipeToExpression(r), { ...values });
  return { steps, result: Math.round(engine * 100) / 100 };
}

/** One-tap starting points in the simple editor (everything stays editable). */
export const COMMON_RECIPES: { label: string; recipe: PercentRecipe }[] = [
  { label: "EPF 12% (Basic + DA, up to ₹15,000)", recipe: { ...EMPTY_PERCENT_RECIPE, percent: 12, baseCap: 15000 } },
  { label: "Employer EPF 13% (Basic + DA, up to ₹15,000)", recipe: { ...EMPTY_PERCENT_RECIPE, percent: 13, baseCap: 15000 } },
  { label: "ESI employee 0.75% (Gross, only up to ₹21,000)", recipe: { ...EMPTY_PERCENT_RECIPE, items: [{ key: "gross", sign: "+" }], percent: 0.75, onlyWhen: { key: "gross", limit: 21000 }, rounding: "up" } },
  { label: "ESI employer 3.25% (Gross, only up to ₹21,000)", recipe: { ...EMPTY_PERCENT_RECIPE, items: [{ key: "gross", sign: "+" }], percent: 3.25, onlyWhen: { key: "gross", limit: 21000 }, rounding: "up" } },
  { label: "Bonus 8.33% (Basic + DA)", recipe: { ...EMPTY_PERCENT_RECIPE, percent: 8.33 } },
  { label: "Gratuity 4.81% (Basic + DA)", recipe: { ...EMPTY_PERCENT_RECIPE, percent: 4.81 } },
  { label: "HRA 5% (Basic + DA)", recipe: { ...EMPTY_PERCENT_RECIPE, percent: 5 } },
  { label: "Leave with wages 4% (Basic + DA)", recipe: { ...EMPTY_PERCENT_RECIPE, percent: 4 } },
];
