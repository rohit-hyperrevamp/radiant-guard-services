// The formula editor used in Control Center (Cost Components, Allowances).
//
// Three plain choices instead of a formula language:
//   • "Percentage of pay" — tick pay items, type the %, optional limits / "only when" / rounding
//   • "Fixed amount"      — one rupee amount
//   • "Write my own"      — the formula text, for the few that need it (checked as you type)
// A "Try it" box shows the working step by step with example amounts the user can change.
// Opening an existing formula never changes it: the editor calls onChange only after an edit,
// and a formula shows as a sentence only when that sentence gives the very same amounts.

import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Minus, Plus, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SearchSelect } from "@/components/SearchSelect";
import {
  evaluateExpression,
  expressionVariables,
  slugifyVar,
  validateExpression,
  type FormulaConfig,
} from "@/lib/formula-engine";
import {
  COMMON_RECIPES,
  configToExpression,
  EMPTY_PERCENT_RECIPE,
  describeRecipe,
  explainRecipe,
  expressionToRecipe,
  itemLabel,
  recipeToExpression,
  type PercentRecipe,
  type Rounding,
} from "@/lib/formula-recipe";

type Tab = "percent" | "amount" | "own";

/** Names every formula can use besides the pay items. */
const BUILTIN_KEYS = ["basic", "da", "hra", "gross", "earned_gross", "fixed_gross", "ctc", "total_ctc", "billing_rate", "fixed_amount",
  "ed_amount", "ph_amount", "present", "payable_days", "working_days", "days_in_month", "fixed_days", "ot", "ph", "wo", "el", "pl", "worked", "reliever_charges", "reliever"];
/** Shown first in the "add pay item" list. */
const COMMON_KEYS = ["basic", "da", "hra", "gross", "total_ctc"];

const SAMPLE: Record<string, number> = {
  basic: 12000, da: 3500, hra: 1500, gross: 19000, earned_gross: 19000, fixed_gross: 19000, ctc: 24000, total_ctc: 24000,
  billing_rate: 27000, fixed_amount: 500, present: 26, payable_days: 26, working_days: 30, days_in_month: 30, fixed_days: 26,
};
const sampleFor = (key: string) => SAMPLE[key] ?? 1000;

const inr = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v) || 0);

export function SimpleFormulaEditor({
  value,
  onChange,
  payItems,
}: {
  value: FormulaConfig | null;
  onChange: (next: FormulaConfig) => void;
  /** Pay item names (allowances etc.) people can pick. */
  payItems: string[];
}) {
  const initial = useMemo(() => {
    const expr = configToExpression(value);
    const recipe = expressionToRecipe(expr);
    if (recipe?.kind === "percent") return { tab: "percent" as Tab, recipe, amount: 0, own: expr };
    if (recipe?.kind === "amount") return { tab: "amount" as Tab, recipe: EMPTY_PERCENT_RECIPE, amount: recipe.amount, own: expr };
    if (expr.trim()) return { tab: "own" as Tab, recipe: EMPTY_PERCENT_RECIPE, amount: 0, own: expr };
    return { tab: "percent" as Tab, recipe: EMPTY_PERCENT_RECIPE, amount: 0, own: "" };
    // Only the value the editor opened with: later changes come from this editor itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [tab, setTab] = useState<Tab>(initial.tab);
  const [recipe, setRecipe] = useState<PercentRecipe>(initial.recipe as PercentRecipe);
  const [amount, setAmount] = useState<number>(initial.amount);
  const [own, setOwn] = useState<string>(initial.own);
  const [tries, setTries] = useState<Record<string, number>>({});

  const emit = (expression: string) => onChange({ mode: "advanced", expression });
  const editRecipe = (patch: Partial<PercentRecipe>) => {
    const next = { ...recipe, ...patch };
    setRecipe(next);
    emit(recipeToExpression(next));
  };
  const switchTab = (t: Tab) => {
    setTab(t);
    if (t === "percent") emit(recipeToExpression(recipe));
    else if (t === "amount") emit(recipeToExpression({ kind: "amount", amount }));
    else {
      // Start "write my own" from what the simple view shows, so nothing is lost.
      const text = own.trim() ? own : tab === "amount" ? recipeToExpression({ kind: "amount", amount }) : recipeToExpression(recipe);
      setOwn(text);
      emit(text);
    }
  };

  const itemOptions = useMemo(() => {
    const keys = new Map<string, string>();
    for (const k of COMMON_KEYS) keys.set(k, itemLabel(k, payItems));
    for (const p of payItems) {
      const k = slugifyVar(p);
      if (k && !keys.has(k)) keys.set(k, p);
    }
    return [...keys.entries()].map(([k, label]) => ({ value: k, label }));
  }, [payItems]);
  const knownKeys = useMemo(() => new Set([...BUILTIN_KEYS, ...itemOptions.map((o) => o.value)]), [itemOptions]);

  const tryValue = (k: string) => (tries[k] ?? sampleFor(k));
  const setTry = (k: string, v: number) => setTries((t) => ({ ...t, [k]: v }));

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="border-b border-border px-4 pt-4">
        <div className="text-sm font-semibold text-foreground">How is it worked out?</div>
        <div className="mt-3 grid grid-cols-3 gap-2 pb-4" role="tablist">
          {([
            ["percent", "Percentage of pay", "e.g. 12% of Basic + DA"],
            ["amount", "Fixed amount", "e.g. ₹200 every month"],
            ["own", "Write my own", "for special cases"],
          ] as const).map(([t, title, hint]) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => switchTab(t)}
              className={`rounded-xl border px-3 py-2.5 text-left transition ${tab === t ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border bg-card hover:border-primary/40"}`}
            >
              <div className={`text-sm font-semibold ${tab === t ? "text-primary" : "text-foreground"}`}>{title}</div>
              <div className="text-[11px] text-muted-foreground">{hint}</div>
            </button>
          ))}
        </div>
      </div>

      {tab === "percent" && (
        <PercentForm recipe={recipe} edit={editRecipe} options={itemOptions} payItems={payItems} />
      )}

      {tab === "amount" && (
        <div className="space-y-2 p-4">
          <Label className="text-sm">Amount every month</Label>
          <div className="relative max-w-xs">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
            <Input
              type="number"
              inputMode="decimal"
              className="h-11 pl-7 text-lg font-semibold"
              value={amount || ""}
              placeholder="0"
              onChange={(e) => {
                const a = Number(e.target.value) || 0;
                setAmount(a);
                emit(recipeToExpression({ kind: "amount", amount: a }));
              }}
            />
          </div>
          <p className="text-xs text-muted-foreground">The same amount for everyone on this designation.</p>
        </div>
      )}

      {tab === "own" && (
        <OwnForm text={own} setText={(t) => { setOwn(t); emit(t); }} options={itemOptions} knownKeys={knownKeys} payItems={payItems} />
      )}

      <TryIt
        tab={tab}
        recipe={recipe}
        amount={amount}
        own={own}
        payItems={payItems}
        tryValue={tryValue}
        setTry={setTry}
      />
    </div>
  );
}

function PercentForm({
  recipe,
  edit,
  options,
  payItems,
}: {
  recipe: PercentRecipe;
  edit: (p: Partial<PercentRecipe>) => void;
  options: { value: string; label: string }[];
  payItems: string[];
}) {
  const used = new Set(recipe.items.map((i) => i.key));
  const free = options.filter((o) => !used.has(o.value));
  const [showLimits, setShowLimits] = useState(!!(recipe.baseCap || recipe.resultMax || recipe.resultMin || recipe.onlyWhen || recipe.rounding !== "exact"));

  return (
    <div className="space-y-5 p-4">
      <div>
        <div className="mb-1.5 text-xs font-medium text-muted-foreground">Start from a common one (you can change anything after):</div>
        <div className="flex flex-wrap gap-1.5">
          {COMMON_RECIPES.map((c) => (
            <button
              key={c.label}
              type="button"
              onClick={() => { edit(structuredClone(c.recipe)); setShowLimits(!!(c.recipe.baseCap || c.recipe.onlyWhen || c.recipe.rounding !== "exact")); }}
              className="rounded-full border border-border bg-secondary/60 px-2.5 py-1 text-[11px] font-medium text-foreground hover:border-primary/50 hover:bg-primary/10"
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* 1. percentage */}
      <Step n={1} title="What percentage?">
        <div className="relative w-40">
          <Input
            type="number"
            inputMode="decimal"
            step="0.01"
            aria-label="Percentage"
            className="h-11 pr-8 text-lg font-semibold"
            value={recipe.percent || ""}
            placeholder="12"
            onChange={(e) => edit({ percent: Number(e.target.value) || 0 })}
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-base font-semibold text-muted-foreground">%</span>
        </div>
      </Step>

      {/* 2. of what */}
      <Step n={2} title="Of which pay items?" hint="Tap − to take an item away instead of adding it.">
        <div className="flex flex-wrap items-center gap-2">
          {recipe.items.map((it, idx) => (
            <span key={`${it.key}-${idx}`} className={`inline-flex items-center gap-1 rounded-full border py-1 pl-1 pr-2 text-sm ${it.sign === "-" ? "border-destructive/40 bg-destructive/10" : "border-primary/30 bg-primary/10"}`}>
              <button
                type="button"
                title={it.sign === "-" ? "Taken away — tap to add instead" : "Added — tap to take away instead"}
                aria-label={`${it.sign === "-" ? "Add" : "Take away"} ${itemLabel(it.key, payItems)}`}
                onClick={() => edit({ items: recipe.items.map((x, i) => (i === idx ? { ...x, sign: x.sign === "-" ? "+" : "-" } : x)) })}
                className={`flex h-6 w-6 items-center justify-center rounded-full ${it.sign === "-" ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground"}`}
              >
                {it.sign === "-" ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              </button>
              <span className="font-medium text-foreground">{itemLabel(it.key, payItems)}</span>
              <button type="button" aria-label={`Remove ${itemLabel(it.key, payItems)}`} onClick={() => edit({ items: recipe.items.filter((_, i) => i !== idx) })} className="text-muted-foreground hover:text-destructive">
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
          <div className="w-56">
            <SearchSelect
              value=""
              onChange={(k) => k && edit({ items: [...recipe.items, { key: k, sign: "+" }] })}
              options={free}
              placeholder="＋ Add pay item"
              searchPlaceholder="Search pay items…"
              ariaLabel="Add pay item"
            />
          </div>
        </div>
        {recipe.items.length === 0 && <p className="mt-2 text-xs text-destructive">Add at least one pay item.</p>}
      </Step>

      {/* 3. optional rules */}
      {!showLimits ? (
        <button type="button" onClick={() => setShowLimits(true)} className="text-sm font-medium text-primary hover:underline">
          ＋ Add a limit, an “only when” rule or rounding (optional)
        </button>
      ) : (
        <Step n={3} title="Extra rules (optional)" hint="Leave a box empty if it doesn't apply.">
          <div className="grid gap-3">
            <RuleRow
              on={recipe.baseCap != null}
              label="Count the pay items only up to"
              example="EPF counts at most ₹15,000"
              value={recipe.baseCap}
              placeholder="15000"
              onToggle={(v) => edit({ baseCap: v ? recipe.baseCap ?? 15000 : null })}
              onValue={(v) => edit({ baseCap: v })}
            />
            <RuleRow
              on={recipe.resultMax != null}
              label="Never charge more than"
              value={recipe.resultMax}
              placeholder="1800"
              onToggle={(v) => edit({ resultMax: v ? recipe.resultMax ?? 0 : null })}
              onValue={(v) => edit({ resultMax: v })}
            />
            <RuleRow
              on={recipe.resultMin != null}
              label="Always charge at least"
              value={recipe.resultMin}
              placeholder="0"
              onToggle={(v) => edit({ resultMin: v ? recipe.resultMin ?? 0 : null })}
              onValue={(v) => edit({ resultMin: v })}
            />
            <div className={`rounded-xl border p-3 ${recipe.onlyWhen ? "border-primary/40 bg-primary/5" : "border-border"}`}>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[hsl(var(--primary))]"
                  checked={!!recipe.onlyWhen}
                  onChange={(e) => edit({ onlyWhen: e.target.checked ? { key: "gross", limit: 21000 } : null })}
                />
                Only when a pay item is at or below a limit (otherwise ₹0)
              </label>
              <p className="ml-6 text-[11px] text-muted-foreground">Example: ESI only when Gross is ₹21,000 or less.</p>
              {recipe.onlyWhen && (
                <div className="ml-6 mt-2 flex flex-wrap items-center gap-2 text-sm">
                  <span>Only when</span>
                  <div className="w-52">
                    <SearchSelect
                      value={recipe.onlyWhen.key}
                      onChange={(k) => k && edit({ onlyWhen: { ...recipe.onlyWhen!, key: k } })}
                      options={options}
                      ariaLabel="Pay item to check"
                    />
                  </div>
                  <span>is ₹</span>
                  <Input
                    type="number"
                    className="h-9 w-32"
                    aria-label="Limit"
                    value={recipe.onlyWhen.limit || ""}
                    onChange={(e) => edit({ onlyWhen: { ...recipe.onlyWhen!, limit: Number(e.target.value) || 0 } })}
                  />
                  <span>or less</span>
                </div>
              )}
            </div>
            <div>
              <div className="mb-1.5 text-sm font-medium">Rounding</div>
              <div className="inline-flex flex-wrap gap-1 rounded-xl bg-secondary p-1">
                {([
                  ["exact", "Exact (paise)"],
                  ["rupee", "Nearest ₹"],
                  ["up", "Always round up"],
                ] as [Rounding, string][]).map(([v, l]) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => edit({ rounding: v })}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium ${recipe.rounding === v || (v === "exact" && recipe.rounding === "paise") ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </Step>
      )}

      <div className="rounded-xl bg-secondary/50 px-3 py-2 text-sm">
        <span className="text-muted-foreground">In words: </span>
        <span className="font-medium text-foreground">{describeRecipe(recipe, payItems)}</span>
      </div>
    </div>
  );
}

function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{n}</span>
        <span className="text-sm font-semibold text-foreground">{title}</span>
      </div>
      {hint && <p className="-mt-1 mb-2 ml-8 text-[11px] text-muted-foreground">{hint}</p>}
      <div className="ml-8">{children}</div>
    </section>
  );
}

function RuleRow({ on, label, example, value, placeholder, onToggle, onValue }: {
  on: boolean; label: string; example?: string; value: number | null; placeholder: string;
  onToggle: (v: boolean) => void; onValue: (v: number | null) => void;
}) {
  return (
    <div className={`rounded-xl border p-3 ${on ? "border-primary/40 bg-primary/5" : "border-border"}`}>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={on} onChange={(e) => onToggle(e.target.checked)} />
        {label}
        {on && (
          <span className="relative ml-1">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">₹</span>
            <Input type="number" className="h-8 w-32 pl-6" aria-label={label} value={value ?? ""} placeholder={placeholder} onChange={(e) => onValue(numOrNull(e.target.value))} />
          </span>
        )}
      </label>
      {example && <p className="ml-6 text-[11px] text-muted-foreground">{example}</p>}
    </div>
  );
}

function OwnForm({ text, setText, options, knownKeys, payItems }: {
  text: string; setText: (t: string) => void; options: { value: string; label: string }[]; knownKeys: Set<string>; payItems: string[];
}) {
  const check = text.trim() ? validateExpression(text) : null;
  const unknown = check?.ok ? expressionVariables(text).filter((v) => !knownKeys.has(v)) : [];
  return (
    <div className="space-y-3 p-4">
      <Label className="text-sm">Formula</Label>
      <Textarea
        rows={3}
        className="font-mono text-sm"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="(basic + da) * 0.12"
        aria-label="Formula"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-muted-foreground">Insert:</span>
        {options.slice(0, 40).map((o) => (
          <button key={o.value} type="button" onClick={() => setText(`${text}${text && !text.endsWith(" ") ? " " : ""}${o.value}`)} className="rounded-md border border-border bg-secondary/60 px-2 py-0.5 text-[11px] hover:border-primary/40">
            {o.label}
          </button>
        ))}
      </div>
      {check && !check.ok && (
        <p className="flex items-start gap-1.5 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{check.error}</p>
      )}
      {unknown.length > 0 && (
        <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          Not a pay item we know: {unknown.map((u) => `"${u}"`).join(", ")}. A name that a contract designation doesn't have counts as ₹0 — check the spelling.
        </p>
      )}
      {check?.ok && unknown.length === 0 && (
        <p className="flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="h-4 w-4" />Formula looks good.</p>
      )}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">How to write a formula</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Use pay item names (tap them above), numbers and <code>+ − * /</code> with brackets: <code>(basic + da) * 0.12</code> is 12% of Basic + DA.</li>
          <li><code>min(a, b)</code> takes the smaller one: <code>min(basic + da, 15000) * 0.12</code> counts at most ₹15,000.</li>
          <li><code>max(a, b)</code> takes the bigger one.</li>
          <li><code>round(x)</code> nearest rupee · <code>round(x, 2)</code> to paise · <code>ceil(x)</code> always up · <code>floor(x)</code> always down.</li>
          <li><code>if(gross &lt;= 21000, gross * 0.0075, 0)</code> charges only when Gross is ₹21,000 or less.</li>
          <li>{itemLabel("total_ctc", payItems)}: <code>total_ctc</code> · days: <code>present</code>, <code>payable_days</code>, <code>days_in_month</code>.</li>
        </ul>
      </details>
    </div>
  );
}

function TryIt({ tab, recipe, amount, own, payItems, tryValue, setTry }: {
  tab: Tab; recipe: PercentRecipe; amount: number; own: string; payItems: string[];
  tryValue: (k: string) => number; setTry: (k: string, v: number) => void;
}) {
  const keys = tab === "percent"
    ? [...new Set([...recipe.items.map((i) => i.key), ...(recipe.onlyWhen ? [recipe.onlyWhen.key] : [])])]
    : tab === "own" ? expressionVariables(own) : [];
  const values = Object.fromEntries(keys.map((k) => [k, tryValue(k)]));
  let steps: string[] = [];
  let result = 0;
  let error = "";
  if (tab === "percent") ({ steps, result } = explainRecipe(recipe, values, payItems));
  else if (tab === "amount") result = amount;
  else if (own.trim()) {
    const ok = validateExpression(own);
    if (!ok.ok) error = ok.error;
    else { try { result = Math.round(evaluateExpression(own, { ...values }) * 100) / 100; } catch (e) { error = String((e as Error).message); } }
  }
  return (
    <div className="border-t border-border bg-secondary/30 p-4">
      <div className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">Try it with an example</div>
      {keys.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2">
          {keys.map((k) => (
            <label key={k} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-2 py-1 text-xs">
              <span className="text-muted-foreground">{itemLabel(k, payItems)}</span>
              <Input type="number" className="h-7 w-24 border-0 bg-transparent p-0 text-right text-sm font-semibold shadow-none focus-visible:ring-0" value={tryValue(k)} onChange={(e) => setTry(k, Number(e.target.value) || 0)} aria-label={`Example ${itemLabel(k, payItems)}`} />
            </label>
          ))}
        </div>
      )}
      {steps.length > 0 && (
        <ol className="mb-2 space-y-0.5 text-sm text-foreground/80">
          {steps.map((s, i) => <li key={i}>→ {s}</li>)}
        </ol>
      )}
      {error ? (
        <div className="text-sm font-semibold text-destructive">{error}</div>
      ) : (
        <div className="text-lg font-bold text-foreground">Result: <span className="tabular-nums text-primary">{inr(result)}</span></div>
      )}
      <p className="mt-1 text-[11px] text-muted-foreground">Example only — payroll uses each guard's real pay and days.</p>
    </div>
  );
}
