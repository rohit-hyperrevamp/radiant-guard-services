import { normalizeBaseComponents } from "@/lib/base-components";
import { roleQuantity } from "@/lib/role-quantity";
import { fmtMargin, marginOnBill } from "@/lib/margin";
import { WhyHint } from "@/components/WhyHint";
import { ESIC_RE, whyEsicLimit } from "@/lib/why";
import { DutyHoursSelectItems } from "@/components/DutyHoursSelectItems";
import { normShift } from "@/lib/shift-resources";
import { asFixedLine, asFormulaLine, normalizeSalaryOt, PAYOUT_CYCLES, PAYOUT_LABEL, payoutOf, type PayoutCycle, type SalaryOt } from "@/lib/salary-structure";
import { OtSides } from "@/components/contracts/OtSides";
import { contractMonthlyBilling } from "@/lib/contract-rate-display";
import { resolveBillingDivisor } from "@/lib/mis-billing";
import {
  applyCtcPass,
  formulaReferencesBillingBase,
  isBillingAddOn,
  isMgmtFeeLine,
  isRelieverLine,
  liveAddOnAmount as libLiveAddOnAmount,
} from "@/lib/contract-billing-addons";
import { rankBySearch } from "@/lib/search-match";
import { applyBillingAddOnRule, applyLineRule, asContractManualAmount, type LineRule, type LineRuleMode } from "@/lib/contract-line-override";
import { isHiddenAllowanceChoice, standardPayItemName } from "@/lib/pay-item-names";
import { unknownFormulaVariables, type OtEsiSetting } from "@/lib/payroll-calc";
import { Switch } from "@/components/ui/switch";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { StructureProofs } from "@/components/StructureProofs";
import { SearchSelect } from "@/components/SearchSelect";
import { useDropdownSearch } from "@/components/dropdown-search";
import { Check, ChevronsUpDown, ChevronDown, ChevronUp, Copy, Edit2, Pencil, RotateCcw, Plus, X } from "lucide-react";
import { useCurrentPermissions } from "@/lib/rbac";
import { parseFormulaConfig, presetToExpression, validateExpression, slugifyVar } from "@/lib/formula-engine";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import {
  useAllowanceTypes,
  useBillingDayBases,
  useCostComponentOptions,
  useDesignations,
  usePayrollDayBases,
  useRolesList,
  useServiceTypes,
} from "@/lib/contract-masters";
import {
  type AllowanceType,
  type BenefitItem,
  cloneBenefitItem,
  cloneSalaryLines,
  computeBenefitAmount,
  contractEditorTotals,
  type ContractResource,
  type CostComponentOption,
  CUSTOM_MANAGEMENT_FEE_ID,
  describeComponentFormula,
  ESI_CONTRACT_NOTE,
  findAllowanceForResourceComponent,
  formulaReferencesCtc,
  hasConfiguredFormula,
  isStatutoryEsi,
  LINE_SECTION_LABEL,
  lineFingerprint,
  type LineSection,
  linkIdenticalSalaryLines,
  loadResourceLinesForEditor,
  moveLineToSection,
  payKey,
  previewLineHint,
  readableFormula,
  resolveStatutoryEsiLines,
  type ResourceComponent,
  type SalaryLines,
  type SalarySection,
  salaryLinesFromBilling,
  withOtTicks,
  type SalarySettled,
  serializeContractResources,
  settleSalaryLines,
  settleStepBenefits,
  settleStepComponents,
  settleStepDeductions,
  settleStepEmployer,
  sortMasterOptions,
  toggleLineRoundOff,
} from "@/lib/contract-lines";
import { Field } from "@/components/contracts/ContractField";



function withManualAmount<T extends { amount: number; roundOff?: boolean; unroundedAmount?: number | null }>(item: T, amount: number): T {
  return item.roundOff ? { ...item, unroundedAmount: amount, amount: Math.round(amount) } : { ...item, amount };
}

/** What the ESIC limit is tested on in a salary structure (monthly earnings only, as payroll does). */
export const salaryEsicInput = (l: SalaryLines) => ({
  deductions: l.deductions as never,
  employerContributions: l.employerContributions as never,
  rateLines: l.components.filter((c) => payoutOf(c) === "monthly") as never,
});

/** Salary lines copied from billing, keyed "section|name" → fingerprint of the copy as placed in salary. */
function linkSalaryLines(lines: SalaryLines | null, keyOf: (l: { name?: string }) => string): Map<string, string> {
  const m = new Map<string, string>();
  if (!lines) return m;
  for (const sec of ["components", "benefits", "deductions", "employerContributions"] as const)
    for (const l of lines[sec] as { name?: string }[]) m.set(`${sec}|${keyOf(l)}`, lineFingerprint(l));
  return m;
}

function billingKeysOf(b: SalaryLines): string[] {
  const k = (l: { name?: string }) => standardPayItemName(String(l.name ?? "")).trim().toLowerCase().replace(/\s+/g, " ");
  return (["components", "benefits", "deductions", "employerContributions"] as const).flatMap((sec) => (b[sec] as { name?: string }[]).map((l) => `${sec}|${k(l)}`));
}
const CUSTOM_RELIEVER_ID = "__custom_reliever_charges__";

const DECIMAL_INPUT_REGEX = /^\d*\.?\d*$/;

function RoundOffToggle({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      aria-label={`Round off ${label}`}
      title={on ? "Rounded to nearest rupee — click for exact amount" : "Exact amount — click to round off"}
      className={cn(
        "inline-flex h-6 shrink-0 items-center rounded-full border px-2 text-[10px] font-semibold transition-colors",
        on ? "border-primary/40 bg-primary/15 text-primary" : "border-border bg-card text-muted-foreground hover:text-foreground",
      )}
    >
      {on ? "Rounded" : "Round off"}
    </button>
  );
}

function DecimalAmountInput({
  value,
  onValueChange,
  className,
}: {
  value: number;
  onValueChange: (amount: number) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(value === 0 ? "" : String(value));
  const editingRef = useRef(false);
  /** Something was typed since the box was entered: only then may leaving it change the line (a formula stays a formula). */
  const typedRef = useRef(false);

  useEffect(() => {
    if (!editingRef.current) {
      setDraft(value === 0 ? "" : String(value));
    }
  }, [value]);

  return (
    <Input
      type="text"
      inputMode="decimal"
      placeholder="0.00"
      className={className}
      value={draft}
      onChange={(e) => {
        const next = e.target.value.trim();
        if (!DECIMAL_INPUT_REGEX.test(next)) return;
        typedRef.current = true;
        setDraft(next);
        if (next === "" || next === ".") {
          onValueChange(0);
          return;
        }
        const parsed = Number.parseFloat(next);
        if (Number.isFinite(parsed)) {
          onValueChange(parsed);
        }
      }}
      onFocus={(e) => {
        editingRef.current = true;
        typedRef.current = false;
        e.target.select();
      }}
      onBlur={() => {
        editingRef.current = false;
        if (!typedRef.current) {
          setDraft(value === 0 ? "" : String(value));
          return;
        }
        const next = draft.trim();
        if (next === "" || next === ".") {
          setDraft("");
          onValueChange(0);
          return;
        }
        const parsed = Number.parseFloat(next);
        if (!Number.isFinite(parsed)) {
          setDraft(value === 0 ? "" : String(value));
          return;
        }
        onValueChange(parsed);
        setDraft(parsed === 0 ? "" : String(parsed));
      }}
    />
  );
}

const round2Display = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function ContractOverrideBadge() {
  return (
    <span
      className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary"
      title="Edited on this contract — the master no longer changes this line"
    >
      Edited
    </span>
  );
}

function LineRuleActions({
  editing,
  onToggle,
  showReset,
  onReset,
  label,
}: {
  editing: boolean;
  onToggle: () => void;
  showReset: boolean;
  onReset: () => void;
  label: string;
}) {
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant={editing ? "secondary" : "ghost"}
        className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
        onClick={onToggle}
        aria-label={`Edit ${label} rule`}
        title="Change amount, percentage or formula"
      >
        <Pencil className="h-3.5 w-3.5" />
      </Button>
      {showReset && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
          onClick={onReset}
          aria-label={`Reset ${label} to master`}
          title="Reset to the master rule"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </Button>
      )}
    </>
  );
}

/** Edit a deduction / employer line's own rule: fixed amount, % of components, or formula. */
function LineRuleEditor({
  item,
  componentNames,
  onApply,
  onCancel,
  billingAddOn = false,
}: {
  item: BenefitItem;
  componentNames: string[];
  onApply: (next: BenefitItem) => void;
  onCancel: () => void;
  billingAddOn?: boolean;
}) {
  const config = parseFormulaConfig(item.formulaMode ?? null, item.formulaExpression ?? null);
  const percentagePreset = billingAddOn && config?.mode === "preset" &&
    config.preset.operator === "percent" &&
    (!config.preset.divisor || config.preset.divisor === "none") &&
    !config.preset.multipliers?.length && !config.preset.floorAmount &&
    config.preset.base.kind === "composite" &&
    config.preset.base.components.every((b) => b.operator === "+")
    ? config.preset : null;
  const initialExpr = (() => {
    if (!hasConfiguredFormula(item)) return "";
    const cfg = parseFormulaConfig(item.formulaMode ?? null, item.formulaExpression ?? null);
    if (cfg?.mode === "preset") return presetToExpression(cfg.preset);
    return String(item.formulaExpression ?? "");
  })();
  const [mode, setMode] = useState<LineRuleMode>(
    percentagePreset ? "percentage" : hasConfiguredFormula(item) ? "formula" : item.calcType === "percentage" ? "percentage" : "fixed",
  );
  const [amount, setAmount] = useState(String(round2Display(Number(item.amount) || 0)));
  const [pct, setPct] = useState(String(percentagePreset?.percent ?? item.percentage ?? 0));
  const [bases, setBases] = useState<string[]>(percentagePreset?.base.kind === "composite"
    ? percentagePreset.base.components.map((b) => b.name)
    : normalizeBaseComponents(item.baseComponents).map((b) => b.label));
  const initialCap = percentagePreset?.capAmount && Number(percentagePreset.percent) > 0
    ? percentagePreset.capAmount * 100 / Number(percentagePreset.percent)
    : item.capAmount;
  const [cap, setCap] = useState(initialCap ? String(initialCap) : "");
  const [expr, setExpr] = useState(initialExpr);
  const availableNames = billingAddOn ? [...componentNames, "Total CTC", ...(isMgmtFeeLine(item) ? ["Billing Rate", "Reliever Charges"] : [])] : componentNames;
  const baseOptions = Array.from(new Set([...availableNames, "Gross", ...bases]));
  const vars = Array.from(
    new Set([...availableNames.map((n) => slugifyVar(n)).filter(Boolean), "gross", "earned_gross", "payable_days", "days_in_month", "ctc"]),
  );
  const unknown = mode === "formula" ? unknownFormulaVariables(expr, availableNames) : [];
  const validation = mode === "formula" ? validateExpression(expr) : null;
  const canApply =
    mode === "fixed"
      ? amount.trim().length > 0 && Number.isFinite(Number(amount))
      : mode === "percentage"
      ? pct.trim().length > 0 && Number.isFinite(Number(pct)) && Number(pct) >= 0 && bases.length > 0 && (!cap.trim() || (Number.isFinite(Number(cap)) && Number(cap) > 0))
      : expr.trim().length > 0 && unknown.length === 0 && validation?.ok === true;

  const apply = () => {
    if (!canApply) return;
    const rule: LineRule = mode === "fixed"
      ? { mode: "fixed", amount: Number(amount) }
      : mode === "percentage"
      ? { mode: "percentage", percentage: Number(pct), bases, cap: Number(cap) || null }
      : { mode: "formula", expression: expr };
    onApply(billingAddOn ? applyBillingAddOnRule(item, rule) : applyLineRule(item, rule));
  };

  return (
    <div className="sticky left-0 mt-1 w-full max-w-[min(100%,36rem)] space-y-3 rounded-lg border border-border bg-background p-3" onKeyDown={(e) => { if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); apply(); } if (e.key === "Escape") onCancel(); }}>
      <div className="flex flex-wrap gap-1">
        {([
          ["fixed", "Fixed amount"],
          ["percentage", "% of components"],
          ["formula", "Formula"],
        ] as const).map(([m, label]) => (
          <Button key={m} type="button" size="sm" variant={mode === m ? "default" : "outline"} className="h-7 px-3 text-xs" onClick={() => setMode(m)}>
            {label}
          </Button>
        ))}
      </div>

      {mode === "fixed" && (
        <div className="grid gap-1 sm:max-w-xs">
          <Label className="text-xs text-muted-foreground">Monthly amount (₹)</Label>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-9" />
        </div>
      )}

      {mode === "percentage" && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-3">
            <div className="grid gap-1">
              <Label className="text-xs text-muted-foreground">Percentage (%)</Label>
              <Input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} className="h-9 w-28" />
            </div>
            <div className="grid gap-1">
              <Label className="text-xs text-muted-foreground">Cap on base (₹, optional)</Label>
              <Input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} className="h-9 w-36" placeholder="No cap" />
            </div>
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">Of these components</Label>
            <div className="mt-1 flex flex-wrap gap-1">
              {baseOptions.map((n) => {
                const on = bases.includes(n);
                return (
                  <Button
                    key={n}
                    type="button"
                    size="sm"
                    variant={on ? "secondary" : "outline"}
                    onClick={() => setBases((prev) => (on ? prev.filter((x) => x !== n) : [...prev, n]))}
                    className={cn(
                      "h-auto min-h-7 border px-2 py-0.5 text-[11px]",
                      on ? "border-primary/40 bg-primary/10 text-foreground" : "border-border text-muted-foreground",
                    )}
                    aria-pressed={on}
                  >
                    {standardPayItemName(n)}
                  </Button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {mode === "formula" && (
        <div className="space-y-2">
          <Label className="text-xs text-muted-foreground">Monthly amount =</Label>
          <Textarea value={expr} onChange={(e) => setExpr(e.target.value)} rows={2} className="font-mono text-xs" placeholder="(basic + da) * 12 / 100" />
          <div className="flex flex-wrap gap-1">
            {[...vars, "+", "-", "*", "/", "(", ")", "min(", "max("].map((v) => (
              <Button
                key={v}
                type="button"
                size="sm"
                variant="outline"
                className="h-auto min-h-7 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                onClick={() => setExpr((f) => `${f.trimEnd()} ${v}`.trim())}
              >
                {v}
              </Button>
            ))}
          </div>
          {unknown.length > 0 && (
            <p className="text-[11px] text-destructive">Unknown name: {unknown.join(", ")}</p>
          )}
          {validation && !validation.ok && expr.trim() && (
            <p className="text-[11px] text-destructive">{validation.error}</p>
          )}
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex gap-2">
          <Button type="button" size="sm" className="h-8 px-4" disabled={!canApply} onClick={apply}>
            Apply
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-8" onClick={onCancel}>
            Cancel
          </Button>
        </div>
        <p className={cn("text-[11px]", canApply ? "text-muted-foreground" : "text-destructive")}>
          {canApply
            ? "Applies to this contract only — the amount updates now; payroll and invoices use it after you save the contract."
            : mode === "formula"
            ? unknown.length ? `Unknown name${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")} — use a line of this designation.` : "Formula is not complete yet."
            : mode === "percentage" ? "Enter a percentage and pick at least one component." : "Enter an amount."}
        </p>
      </div>
    </div>
  );
}

export type WagesSubject = {
  name: string;
  employeeCode?: string | null;
  designationName?: string | null;
  departmentName?: string | null;
};

/* ------------------------------------------------------------------ */
/* Rate structure grid helpers (Billing | Salary)                      */
/* ------------------------------------------------------------------ */

const fmtGrid = (n: number | null | undefined) =>
  n == null ? "—" : (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** True when two lines differ only in their salary rule (so billing figures stay as loaded). */
function sameExceptSalary(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (k === "salary") continue;
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/** Same lines as loaded, in any order, ignoring salary rules. */
function sameLinesAsLoaded(now: object[], loaded: object[]): boolean {
  if (now === loaded) return true;
  if (now.length !== loaded.length) return false;
  const left = [...now] as Record<string, unknown>[];
  for (const l of loaded as Record<string, unknown>[]) {
    const i = left.findIndex((x) => sameExceptSalary(x, l));
    if (i < 0) return false;
    left.splice(i, 1);
  }
  return true;
}

function moveLine<T>(list: T[], target: T, dir: -1 | 1, eligible: (x: T) => boolean = () => true): T[] {
  const i = list.indexOf(target);
  if (i < 0) return list;
  let j = i + dir;
  while (j >= 0 && j < list.length && !eligible(list[j])) j += dir;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

function GridMoveButtons({ onUp, onDown, label, disabled }: { onUp: () => void; onDown: () => void; label: string; disabled?: boolean }) {
  return (
    <span className="inline-flex flex-col leading-none">
      <button type="button" disabled={disabled} onClick={onUp} className="text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label={`Move ${label} up`} title="Move up">
        <ChevronUp className="h-3.5 w-3.5" />
      </button>
      <button type="button" disabled={disabled} onClick={onDown} className="text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label={`Move ${label} down`} title="Move down">
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

function AddLinePicker({ label, placeholder, items, onPick }: { label: string; placeholder: string; items: { id: string; title: string; hint?: string }[]; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const shown = q.trim() ? rankBySearch(items, q.trim().toLowerCase(), (i) => [i.title, i.hint ?? ""]) : items;
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs">
          <Plus className="mr-1 h-3.5 w-3.5" /> {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end" onOpenAutoFocus={(e) => e.preventDefault()}>
        <Command shouldFilter={false}>
          <CommandInput autoFocus placeholder={placeholder} value={q} onValueChange={setQ} />
          <CommandList className="max-h-64 overflow-y-auto overscroll-contain" onWheel={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()}>
            <CommandEmpty>Nothing more to add.</CommandEmpty>
            <CommandGroup>
              {shown.map((it) => (
                <CommandItem key={it.id} value={`${it.title} ${it.id}`} onSelect={() => { onPick(it.id); setOpen(false); setQ(""); }}>
                  <div className="flex flex-col">
                    <span className="text-sm">{it.title}</span>
                    {it.hint ? <span className="text-[11px] text-muted-foreground">{it.hint}</span> : null}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function MoveToSelect({ current, onMove, label }: { current: LineSection; onMove: (to: LineSection) => void; label: string }) {
  return (
    <label className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
      Move to
      <select
        className="h-6 rounded-full border border-border bg-background px-2 text-[11px] text-foreground"
        value={current}
        onChange={(e) => onMove(e.target.value as LineSection)}
        aria-label={`Move ${label} to another section`}
      >
        {(Object.keys(LINE_SECTION_LABEL) as LineSection[]).map((k) => <option key={k} value={k}>{LINE_SECTION_LABEL[k]}</option>)}
      </select>
    </label>
  );
}

/** Inline formula box (Enter / Apply saves, Esc closes). */
function FormulaBox({ initial, varNames, onApply, onCancel, label }: { initial: string; varNames: string[]; onApply: (f: string) => void; onCancel: () => void; label: string }) {
  const [draft, setDraft] = useState(initial);
  const check = draft.trim() ? validateExpression(draft) : null;
  const apply = () => { if (check?.ok) onApply(draft.trim()); };
  return (
    <div className="sticky left-0 flex w-full max-w-[min(100%,36rem)] flex-col gap-1.5 rounded-lg border border-border bg-muted/30 p-2">
      <Input
        autoFocus
        className="h-8 font-mono text-xs"
        value={draft}
        placeholder="e.g. (basic + da) * 30 / 100"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } if (e.key === "Escape") onCancel(); }}
        aria-label={`Formula for ${label}`}
      />
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <Button type="button" size="sm" className="h-7 px-4 text-xs" disabled={!check?.ok} onClick={apply}>Apply</Button>
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onCancel}>Cancel</Button>
        {check && !check.ok
          ? <span className="text-destructive">Formula is not valid yet.</span>
          : <span className="min-w-0 truncate text-muted-foreground" title={varNames.join(", ")}>Use: {varNames.slice(0, 8).join(", ")}{varNames.length > 8 ? "…" : ""}</span>}
      </div>
    </div>
  );
}

type AddOption<L> = { id: string; title: string; hint?: string; make: () => L };

/**
 * Salary structure (payroll only) — its own lines, amounts and formulas, no link to the
 * billing column. Empty = salary follows the billing structure; "Create salary structure"
 * copies the billing lines you tick, after which each side is edited on its own.
 */
function SalaryStructureCard({
  value,
  settled,
  billing,
  canEdit,
  header,
  earningOptions,
  deductionOptions,
  employerOptions,
  describe,
  onChange,
  onCopyAll,
  addOnMasters,
  buildAddOn,
}: {
  onCopyAll: () => void;
  /** Same reliever / management-fee formula lists as billing's dropdowns. */
  addOnMasters: { reliever: { id: string; name: string; code?: string | null }[]; mgmt: { id: string; name: string; code?: string | null }[] };
  /** A salary line for the chosen master ("__none__" = none); same builder billing uses. */
  buildAddOn: (kind: "reliever" | "mgmt", id: string, previousAmount: number) => BenefitItem | null;
  value: SalaryLines | null;
  settled: SalarySettled | null;
  billing: SalaryLines;
  canEdit: boolean;
  header: React.ReactNode;
  earningOptions: AddOption<ResourceComponent>[];
  deductionOptions: AddOption<BenefitItem>[];
  employerOptions: AddOption<BenefitItem>[];
  describe: (line: ResourceComponent | BenefitItem) => string;
  onChange: (next: SalaryLines | null) => void;
}) {
  const [formulaKey, setFormulaKey] = useState<string | null>(null);
  const pickKey = (section: SalarySection, i: number) => `${section}:${i}`;
  const lines = value;
  const shown = settled?.lines ?? lines;
  const esicWhy = shown ? whyEsicLimit(salaryEsicInput(shown)) : null;
  const varNames = Array.from(new Set([...(lines?.components ?? []), ...(lines?.benefits ?? [])].map((c) => slugifyVar(c.name)).filter(Boolean).concat("gross")));
  const edit = (section: SalarySection, idx: number, fn: (l: never) => unknown) => {
    if (!lines) return;
    const list = (lines[section] as unknown[]).map((l, i) => (i === idx ? fn(l as never) : l));
    onChange({ ...lines, [section]: list } as SalaryLines);
  };
  const remove = (section: SalarySection, idx: number) => {
    if (!lines) return;
    onChange({ ...lines, [section]: (lines[section] as unknown[]).filter((_, i) => i !== idx) } as SalaryLines);
  };
  const move = (section: SalarySection, idx: number, dir: -1 | 1) => {
    if (!lines) return;
    const list = [...(lines[section] as unknown[])];
    const j = idx + dir;
    if (j < 0 || j >= list.length) return;
    [list[idx], list[j]] = [list[j], list[idx]];
    onChange({ ...lines, [section]: list } as SalaryLines);
  };
  const add = (section: SalarySection, line: unknown) => {
    if (!lines) return;
    onChange({ ...lines, [section]: [...(lines[section] as unknown[]), line] } as SalaryLines);
  };

  // Same table, columns and row heights as the billing structure (rows line up side by side);
  // salary is green, billing is blue.
  const sectionHead = (title: string, note: string | null, picker: React.ReactNode) => (
    <tr className="bg-muted/40" data-section-row>
      <td colSpan={4} className="px-3 py-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            {title}{note ? <span className="font-normal normal-case tracking-normal"> · {note}</span> : null}
          </span>
          {canEdit ? picker : null}
        </div>
      </td>
    </tr>
  );
  const totalRow = (label: string, v: number, strong = false, hint?: string) => (
    <tr className={cn("border-b border-emerald-500/15", strong ? "bg-emerald-500/20" : "bg-emerald-500/10")} data-total-row>
      <td />
      <td className="px-3 py-2">
        <div className={cn("truncate text-xs uppercase tracking-wider text-emerald-700 dark:text-emerald-300", strong ? "font-bold" : "font-semibold")}>
          {label}{hint ? <span className="ml-1 normal-case tracking-normal text-[10px] font-normal">{hint}</span> : null}
        </div>
      </td>
      <td className={cn("px-3 py-2 text-right tabular-nums text-foreground", strong ? "font-bold" : "font-semibold")}>{fmtGrid(v)}</td>
      <td />
    </tr>
  );
  // Reliever / management fee: same "Place in" as billing. An add-on can be placed as an ordinary salary line in
  // earnings (gross), employer contributions or deductions (billingAddOn: false); "Add-on" moves it back.
  type SalaryPlace = "addon" | "components" | "employerContributions" | "deductions";
  const addOnKind = (l: { name?: unknown }) => (isMgmtFeeLine({ name: l.name } as never) ? "mgmt" : isRelieverLine({ name: l.name } as never) ? "reliever" : null);
  const placeOf = (section: SalarySection, l: { billingAddOn?: boolean }): SalaryPlace =>
    l.billingAddOn === false ? (section === "benefits" ? "components" : (section as SalaryPlace)) : "addon";
  const placeLine = (section: SalarySection, idx: number, to: SalaryPlace) => {
    if (!lines) return;
    const line = (lines[section] as (ResourceComponent | BenefitItem)[])[idx];
    if (!line || placeOf(section, line as { billingAddOn?: boolean }) === to) return;
    const amount = Math.round((Number((shown?.[section]?.[idx] as { amount?: unknown } | undefined)?.amount ?? line.amount) || 0) * 100) / 100;
    const keepFormula = hasConfiguredFormula(line as BenefitItem) && !formulaReferencesBillingBase(String(line.formulaExpression ?? ""));
    const { billingAddOn: _f, ...rest } = line as BenefitItem & { billingAddOn?: boolean };
    const base = { ...rest, amount, ...(keepFormula ? {} : { calcType: "fixed" as const, percentage: 0, formulaMode: null, formulaExpression: null, formulaVersion: null }) };
    const next: SalaryLines = { ...lines, [section]: (lines[section] as unknown[]).filter((_, i) => i !== idx) } as SalaryLines;
    if (to === "addon") {
      next.employerContributions = [...next.employerContributions, { calcType: "fixed", percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null, ...(rest as Partial<BenefitItem>) } as BenefitItem];
    } else if (to === "components") {
      next.components = [...next.components, { ...(base as unknown as ResourceComponent), allowanceId: (line as BenefitItem).costComponentId || (line as ResourceComponent).allowanceId || `placed-${addOnKind(line) ?? "line"}`, includeInOt: false, billingAddOn: false }];
    } else {
      (next as Record<string, unknown>)[to] = [...(next[to] as BenefitItem[]), { ...(base as unknown as BenefitItem), billingAddOn: false }];
    }
    setFormulaKey(null);
    onChange(next);
  };
  const moveSalaryLine = (section: SalarySection, idx: number, to: LineSection) => {
    if (!lines) return;
    const line = (lines[section] as (ResourceComponent | BenefitItem)[])[idx];
    const from: LineSection = section === "benefits" ? "components" : (section as LineSection);
    if (!line || from === to) return;
    const amount = Number((shown?.[section]?.[idx] as { amount?: unknown } | undefined)?.amount ?? line.amount) || 0;
    const moved = moveLineToSection(line, to, amount);
    const next: SalaryLines = { ...lines, [section]: (lines[section] as unknown[]).filter((_, i) => i !== idx) } as SalaryLines;
    (next as Record<string, unknown>)[to] = [...(next[to] as unknown[]), moved];
    setFormulaKey(null);
    onChange(next);
  };
  const placeControl = (section: SalarySection, line: ResourceComponent | BenefitItem, idx: number) => {
    if (!addOnKind(line) || !(isBillingAddOn(line as BenefitItem) || (line as { billingAddOn?: boolean }).billingAddOn === false)) {
      if (!canEdit) return null;
      return <MoveToSelect current={section === "benefits" ? "components" : (section as LineSection)} label={standardPayItemName(line.name)} onMove={(to) => moveSalaryLine(section, idx, to)} />;
    }
    return (
      <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
        Place in
        <select
          className="h-6 rounded-full border border-border bg-background px-2 text-[11px] text-foreground"
          value={placeOf(section, line as { billingAddOn?: boolean })}
          disabled={!canEdit}
          onChange={(e) => placeLine(section, idx, e.target.value as SalaryPlace)}
          aria-label={`Place ${standardPayItemName(line.name)} in another salary section`}
        >
          <option value="addon">Add-on (after salary cost)</option>
          <option value="components">Earnings (in gross)</option>
          <option value="employerContributions">Employer contributions</option>
          <option value="deductions">Deductions</option>
        </select>
      </div>
    );
  };
  const addOnIdx = (kind: "reliever" | "mgmt") =>
    lines ? lines.employerContributions.findIndex((b) => isBillingAddOn(b) && addOnKind(b) === kind) : -1;
  const addOnAmount = (kind: "reliever" | "mgmt") => {
    const i = addOnIdx(kind);
    if (!lines || i < 0) return 0;
    return Number((shown?.employerContributions?.[i] as { amount?: unknown } | undefined)?.amount ?? lines.employerContributions[i].amount) || 0;
  };
  const placedSection = (kind: "reliever" | "mgmt"): string | null => {
    if (!lines) return null;
    const hit = (arr: { name?: unknown; billingAddOn?: boolean }[]) => arr.some((l) => l.billingAddOn === false && addOnKind(l) === kind);
    if (hit(lines.components) || hit(lines.benefits)) return "Earnings (in gross)";
    if (hit(lines.employerContributions)) return "Employer contributions";
    if (hit(lines.deductions)) return "Deductions";
    return null;
  };
  const pickAddOn = (kind: "reliever" | "mgmt", id: string) => {
    const base: SalaryLines = lines ?? { components: [], benefits: [], deductions: [], employerContributions: [] };
    const i = addOnIdx(kind);
    const previous = i >= 0 ? addOnAmount(kind) : 0;
    const built = buildAddOn(kind, id, previous);
    const rest = base.employerContributions.filter((b) => !(isBillingAddOn(b) && addOnKind(b) === kind));
    const list = built ? (i >= 0 ? [...rest.slice(0, i), built, ...rest.slice(i)] : [...rest, built]) : rest;
    setFormulaKey(null);
    onChange({ ...base, employerContributions: list });
  };
  const addOnPicker = (kind: "reliever" | "mgmt", selected: string) => (
    <SearchSelect
      className="mt-1 h-8 max-w-xs text-xs"
      value={selected}
      onChange={(v) => canEdit && pickAddOn(kind, v)}
      disabled={!canEdit}
      options={[
        { value: "__none__", label: "Not applicable" },
        ...addOnMasters[kind].map((c) => ({ value: c.id, label: c.name, hint: c.code ?? undefined })),
        { value: kind === "mgmt" ? CUSTOM_MANAGEMENT_FEE_ID : CUSTOM_RELIEVER_ID, label: "Custom amount" },
      ]}
      placeholder={`Select ${kind === "mgmt" ? "management fee" : "reliever charges"}`}
      searchPlaceholder={`Search ${kind === "mgmt" ? "management fee" : "reliever charges"}…`}
      emptyText="Nothing found."
    />
  );
  const addOnRow = (kind: "reliever" | "mgmt") => {
    const label = kind === "mgmt" ? "Management fee" : "Reliever charges";
    const i = addOnIdx(kind);
    if (lines && i >= 0) {
      const line = lines.employerContributions[i];
      return lineRow("employerContributions", line, i, false, addOnPicker(kind, String(line.costComponentId || "__none__")), label);
    }
    const placed = placedSection(kind);
    return (
      <tr key={`addon-${kind}`} className="border-b border-border/60" data-line-row>
        <td />
        <td className="px-3 py-1.5">
          <div className="font-medium text-foreground">{label}</div>
          {placed ? <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Placed in {placed} — change it from that line</div> : addOnPicker(kind, "__none__")}
        </td>
        <td />
        <td />
      </tr>
    );
  };
  const lineRow = (section: SalarySection, line: ResourceComponent | BenefitItem, idx: number, earning: boolean, picker?: React.ReactNode, label?: string) => {
    const name = standardPayItemName(line.name);
    const key = pickKey(section, idx);
    const amount = Number((shown?.[section]?.[idx] as { amount?: unknown } | undefined)?.amount ?? line.amount) || 0;
    const rawFormula = hasConfiguredFormula(line as BenefitItem) ? readableFormula(line) : "";
    const hasF = !!rawFormula && !/^fixed[_ ]amount$/i.test(rawFormula.trim());
    const formula = hasF ? rawFormula : "";
    const place = placeControl(section, line, idx);
    const payout = payoutOf(line);
    return (
      <Fragment key={key}>
        <tr className="group border-b border-border/60 hover:bg-muted/20" data-line-row>
          <td className="px-2 py-1.5 text-center">
            {earning || (section === "employerContributions" && !isBillingAddOn(line as BenefitItem)) ? (
              <Select value={payout} onValueChange={(v) => edit(section, idx, (l: ResourceComponent) => ({ ...l, payout: v === "monthly" ? undefined : (v as PayoutCycle) }))} disabled={!canEdit}>
                <SelectTrigger className={cn("mx-auto h-7 w-full min-w-0 justify-center gap-1 rounded-full px-2 text-[11px] font-medium shadow-none [&>svg]:h-3 [&>svg]:w-3 [&>svg]:shrink-0 [&>span]:truncate", payout !== "monthly" ? "border-emerald-500 bg-emerald-600 text-white dark:bg-emerald-500/80" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200")} aria-label={`When ${name} is paid`} title={`Paid ${PAYOUT_LABEL[payout].toLowerCase()}`}>
                  <SelectValue>{({ monthly: "Monthly", quarterly: "Quarterly", half_yearly: "Half-yr", yearly: "Yearly" } as Record<string, string>)[payout] ?? payout}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {PAYOUT_CYCLES.map((c) => <SelectItem key={c} value={c}>{PAYOUT_LABEL[c]}</SelectItem>)}
                </SelectContent>
              </Select>
            ) : null}
          </td>
          <td className="px-3 py-1.5">
            <div className="truncate font-medium text-foreground" title={name}>{label ?? name}</div>
            {picker}
            <div className={cn("truncate text-[10px] text-muted-foreground", hasF && "font-mono")} title={hasF ? formula : undefined}>{hasF ? formula : describe(line)}</div>
            {place}
          </td>
          <td className="px-3 py-1.5">
            <div className="flex items-center justify-end gap-1.5">
              {amount === 0 && ESIC_RE.test(name) ? <WhyHint why={esicWhy} /> : null}
              <RoundOffToggle on={!!line.roundOff} label={name} onToggle={() => canEdit && edit(section, idx, (l: BenefitItem) => ({ ...l, roundOff: !l.roundOff }))} />
              <fieldset disabled={!canEdit} className="contents">
                <DecimalAmountInput value={Math.round(amount * 100) / 100} className="h-8 w-28" onValueChange={(a) => edit(section, idx, (l: BenefitItem) => asFixedLine(l, a))} />
              </fieldset>
            </div>
          </td>
          <td className="px-2 py-1.5">
            {canEdit ? (
              <div className="flex items-center justify-end gap-1">
                <button type="button" onClick={() => setFormulaKey((k) => (k === key ? null : key))} className={cn("grid h-7 w-7 place-items-center rounded-full", formulaKey === key ? "bg-emerald-600 text-white" : "bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300")} title="Edit formula (salary only)" aria-label={`Edit salary formula for ${name}`}><Edit2 className="h-3.5 w-3.5" /></button>
                <GridMoveButtons label={name} onUp={() => move(section, idx, -1)} onDown={() => move(section, idx, 1)} />
                <button type="button" onClick={() => remove(section, idx)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`}><X className="h-3.5 w-3.5" /></button>
              </div>
            ) : null}
          </td>
        </tr>
        {formulaKey === key ? (
          <tr className="border-b border-border/60 bg-muted/10">
            <td colSpan={4} className="px-3 py-2">
              <FormulaBox
                label={name}
                initial={formula}
                varNames={varNames.filter((v) => v !== slugifyVar(line.name))}
                onCancel={() => setFormulaKey(null)}
                onApply={(f) => { edit(section, idx, (l: BenefitItem) => asFormulaLine(l, f)); setFormulaKey(null); }}
              />
            </td>
          </tr>
        ) : null}
      </Fragment>
    );
  };

  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-emerald-500/40 bg-card shadow-sm" data-salary-structure data-structure="salary">
      <header className="space-y-2 border-b border-emerald-500/30 border-t-4 border-t-emerald-500 bg-emerald-500/[0.06] px-4 py-3" data-structure-header>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">Salary</span>
              Salary structure
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">Payroll pays this. Invoices never read it.</div>
          </div>
          {lines && canEdit ? (
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[11px] text-muted-foreground" onClick={() => onCopyAll()} title="Replace the salary lines with a fresh copy of every billing line">
              <RotateCcw className="mr-1 h-3 w-3" /> Re-copy billing
            </Button>
          ) : null}
        </div>
        {header}
      </header>

      {!lines ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
          <div className="text-sm font-semibold text-amber-700 dark:text-amber-300">No salary structure — payroll will not pay this designation</div>
          <p className="max-w-sm text-xs text-muted-foreground">
            Payroll pays only the salary structure; it never uses the billing lines. Press <span className="font-semibold text-foreground">Copy billing to salary</span> to duplicate every billing line here
            (same formulas), then untick what salary should not have, move lines up/down, or press <Edit2 className="inline h-3 w-3" /> to give a line its own formula.
          </p>
          {canEdit ? <Button type="button" size="sm" onClick={onCopyAll}><Copy className="mr-1 h-3.5 w-3.5" /> Copy billing to salary</Button> : null}
        </div>
      ) : (
        <div className="min-w-0 flex-1">
          <table className="w-full table-fixed border-collapse text-sm" data-rate-grid>
            <colgroup>
              <col className="w-24" />
              <col />
              <col className="w-[13.5rem]" />
              <col className="w-[6.5rem]" />
            </colgroup>
            <thead>
              <tr className="border-b border-border text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                <th className="px-0 py-1.5 text-center font-semibold text-emerald-700 dark:text-emerald-300" title="When each earning is paid">Paid</th>
                <th className="px-3 py-1.5 text-left font-semibold">Component</th>
                <th className="px-3 py-1.5 text-right font-semibold">Monthly amount</th>
                <th />
              </tr>
            </thead>
            <tbody>
          {sectionHead("Earnings", null, <AddLinePicker label="Add earning" placeholder="Add an earning…" items={earningOptions} onPick={(id) => { const o = earningOptions.find((x) => x.id === id); if (o) add("components", o.make()); }} />)}
          {lines.components.length + lines.benefits.length === 0 ? <tr><td colSpan={4} className="px-4 py-3 text-xs text-muted-foreground">No earnings — add Basic, DA…</td></tr> : null}
          {lines.components.map((c, i) => lineRow("components", c, i, true))}
          {lines.benefits.map((b, i) => lineRow("benefits", b, i, true))}
          {totalRow("Gross", settled?.gross ?? 0)}
          {settled && settled.periodic > 0 ? totalRow("Paid later", settled.periodic, false, "quarterly / half-yearly / yearly — not on the monthly payslip") : null}

          {sectionHead("Deductions", "from the employee", <AddLinePicker label="Add deduction" placeholder="Add a deduction…" items={deductionOptions} onPick={(id) => { const o = deductionOptions.find((x) => x.id === id); if (o) add("deductions", o.make()); }} />)}
          {lines.deductions.map((b, i) => lineRow("deductions", b, i, false))}
          {totalRow("Total deductions", settled?.deductions ?? 0)}
          {totalRow("Net pay", settled?.net ?? 0, true)}

          {sectionHead("Employer contributions", "actually paid",  <AddLinePicker label="Add contribution" placeholder="Add a contribution…" items={employerOptions} onPick={(id) => { const o = employerOptions.find((x) => x.id === id); if (o) add("employerContributions", o.make()); }} />)}
          {lines.employerContributions.map((b, i) => (isBillingAddOn(b) ? null : lineRow("employerContributions", b, i, false)))}
          {totalRow("Employer contribution", settled?.employer ?? 0)}
          {totalRow("Salary cost", settled?.cost ?? 0, true, settled && settled.periodic > 0 ? "incl. paid later" : undefined)}
          {sectionHead("Reliever charges", "paid to relievers — a cost, after salary cost", null)}
          {addOnRow("reliever")}
          {totalRow("Salary cost + reliever", Math.round(((settled?.cost ?? 0) + addOnAmount("reliever")) * 100) / 100, true)}
          <tr><td colSpan={4} className="px-4 py-2 text-[11px] text-muted-foreground">The management fee is billed to the client only — it is margin, never a salary cost.</td></tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Day rules that already leave the weekly offs out of the month: paying WO on top gives more than one month's amount. */
export const leavesWeeklyOffsOut = (b: { method: string; fixedDays?: number | null } | null | undefined): boolean =>
  !!b && (b.method === "actual_minus_weekly_off" || b.method === "actual_minus_days" || b.method === "custom_weekdays" || (b.method === "fixed_days" && (b.fixedDays ?? 26) < 28));

/** "WO paid" for one side of the role; the other side never follows it. */
function WeeklyOffSwitch({ side, checked, onChange, whole, disabled, base }: {
  side: "billing" | "salary"; checked: boolean; onChange: (on: boolean) => void; whole: boolean; disabled: boolean;
  base: { name: string; method: string; fixedDays?: number | null } | null | undefined;
}) {
  const on = checked || whole;
  const billing = side === "billing";
  return (
    <div className="space-y-1" data-weekly-off={side}>
      <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <Switch aria-label={billing ? "Bill the weekly off to the client" : "Pay the weekly off to the guard"} checked={on} disabled={disabled || whole} onCheckedChange={onChange} />
        <span><b className="font-semibold text-foreground">Weekly off (WO) {on ? "on" : "off"}</b>{" · "}
          {whole ? "on for the whole contract (Duty count)" : billing ? (on ? "the invoice bills WO days" : "WO days are not billed") : (on ? "payroll pays WO days" : "WO days are not paid")}</span>
      </label>
      {on && leavesWeeklyOffsOut(base) ? (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">
          "{base!.name}" already leaves weekly offs out, so a full month comes to more than the monthly amount. Use the actual days of the month with WO on.
        </p>
      ) : null}
    </div>
  );
}

export function ResourceFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  /**
   * "wages" = per-employee wage sheet (non-billable onboarding). Hides the
   * contract-only deployment fields (designation, service type, agreed
   * deployment quantity, role) — those come from the employee record.
   */
  variant = "contract",
  subject,
  /**
   * inline = render the fields directly inside the parent form (no dialog,
   * no header/footer, no Save button). Every change is pushed up through
   * onChange so the parent owns persistence.
   */
  inline = false,
  onChange,
  /** readOnly = view-only mode: all fields disabled, no Save button. */
  readOnly = false,
  /** rateOnly = a revised rate: designation, service type and people stay the role's own. */
  rateOnly = false,
  /** The contract's own "Weekly off counts as a Present day" is on: it covers both sides of every role. */
  contractWoPaid = false,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial: ContractResource | null;
  onSubmit: (r: ContractResource) => void;
  /** proposal = built inside a sales proposal: nothing is saved until the proposal is saved. */
  variant?: "contract" | "wages" | "proposal";
  subject?: WagesSubject | null;
  inline?: boolean;
  onChange?: (r: ContractResource) => void;
  readOnly?: boolean;
  rateOnly?: boolean;
  contractWoPaid?: boolean;
}) {
  const isWages = variant === "wages";
  const isProposal = variant === "proposal";
  const designations = useDesignations();
  const serviceTypes = useServiceTypes();
  const allowanceTypes = useAllowanceTypes();
  const payrollDayBases = usePayrollDayBases();
  const billingDayBases = useBillingDayBases();
  const costComponents = useCostComponentOptions();
  const rolesList = useRolesList();

  const [designationId, setDesignationId] = useState("");
  const [roleKey, setRoleKey] = useState<string>("");
  const [serviceTypeId, setServiceTypeId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [shiftHours, setShiftHours] = useState("8");
  const [components, setComponents] = useState<ResourceComponent[]>([]);
  const [payrollDayBaseId, setPayrollDayBaseId] = useState<string>("");
  const [billingDayBaseId, setBillingDayBaseId] = useState<string>("");
  const [invoicePresentCap, setInvoicePresentCap] = useState(false);
  const [billingWoPaid, setBillingWoPaid] = useState(false);
  const [salaryWoPaid, setSalaryWoPaid] = useState(false);
  // Hidden where the role was opened without these settings (saving leaves them as they are).
  const showWo = !isWages && (!initial || initial.billingWoPaid !== undefined);
  const [benefits, setBenefits] = useState<BenefitItem[]>([]);
  const [deductions, setDeductions] = useState<BenefitItem[]>([]);
  const [employerContributions, setEmployerContributions] = useState<BenefitItem[]>([]);
  const [roundOffFinal, setRoundOffFinal] = useState(false);
  const [roundTotals, setRoundTotals] = useState<Record<string, boolean>>({});
  const [otMultiplier, setOtMultiplier] = useState<string>("1");
  const [otFormula, setOtFormula] = useState<string>("earned_gross / payroll_days * 2");
  const [otBasis, setOtBasis] = useState<"components" | "gross" | "earned_gross" | "formula" | "hourly">("components");
  const [otEsi, setOtEsi] = useState<OtEsiSetting | null>(null);
  const [otHourlyRate, setOtHourlyRate] = useState<string>("");
  const [otHourlyEsic, setOtHourlyEsic] = useState<string>("");
  const [invoiceEdRateFormula, setInvoiceEdRateFormula] = useState<string>("");
  const [invoiceDayRateFormula, setInvoiceDayRateFormula] = useState<string>("");
  const [invoiceEdPerHour, setInvoiceEdPerHour] = useState(false);
  const [experienceBand, setExperienceBand] = useState<"" | "regular" | "increment">("");
  const [experiencePairDesignationId, setExperiencePairDesignationId] = useState("");
  const experienceBandLoaded = initial ? initial.experienceBand !== undefined : true;
  const [invoiceEdLabel, setInvoiceEdLabel] = useState<string>("");
  /** Salary structure (payroll only); null = salary follows the billing lines. */
  const [salaryLines, setSalaryLines] = useState<SalaryLines | null>(null);
  const [designationOpen, setDesignationOpen] = useState(false);
  const [allowancePickerOpen, setAllowancePickerOpen] = useState(false);
  const [designationQuery, setDesignationQuery] = useState("");
  const [allowanceQuery, setAllowanceQuery] = useState("");
  const [benefitPickerOpen, setBenefitPickerOpen] = useState(false);
  const [benefitQuery, setBenefitQuery] = useState("");
  const [deductionPickerOpen, setDeductionPickerOpen] = useState(false);
  const [deductionQuery, setDeductionQuery] = useState("");
  const [employerPickerOpen, setEmployerPickerOpen] = useState(false);
  const [employerQuery, setEmployerQuery] = useState("");
  const [resourceBaselineSnapshot, setResourceBaselineSnapshot] = useState("");
  /**
   * The lines the role opened with. While components and benefits are still these exact
   * arrays the user has changed nothing, so no formula, master sync or ESI refill runs —
   * the editor shows the saved figures, identical to the resource list, view and invoice.
   */
  const loadedLinesRef = useRef<{ components: ResourceComponent[]; benefits: BenefitItem[]; load: number } | null>(null);
  // Billing lines already known when the editor opened ("section|name"); any billing line added after that is
  // copied into the salary structure by default (untick to remove it there).
  const seenBillingRef = useRef<Set<string> | null>(null);
  const seenBillingBaseRef = useRef<ResourceComponent[] | null>(null); // the components array the editor opened with
  // Salary lines that are still a copy of their billing line: they follow billing (amount, formula…) until the
  // salary line itself is changed — then that line is independent. A saved salary structure is never linked.
  const salaryLinkRef = useRef<Map<string, string>>(new Map());
  // Bumped on every load, so effects still holding the previous render's lines are skipped.
  const [loadNo, setLoadNo] = useState(0);
  /** Which deduction / employer line has its rule editor open. */
  const [ruleEditKey, setRuleEditKey] = useState<string | null>(null);
  const dialogContentRef = useRef<HTMLDivElement | null>(null);

  const preserveDialogScroll = (update: () => void) => {
    const scrollTop = dialogContentRef.current?.scrollTop ?? 0;
    update();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (dialogContentRef.current) {
          dialogContentRef.current.scrollTop = scrollTop;
        }
      });
    });
  };

  // The form is filled when it opens or when another saved role comes in — never because the page behind it
  // drew the same role again (a refresh while typing used to put the old amounts back).
  const initialKey = useMemo(() => JSON.stringify(initial ?? null), [initial]);
  useEffect(() => {
    if (!open) return;
    setRuleEditKey(null);
    if (initial) {
      // Open with the saved lines exactly as the resource list, the view and invoices use
      // them. Nothing is recalculated until the user changes a line (see `linesEdited`).
      const start = loadResourceLinesForEditor(initial, allowanceTypes);
      const load = (loadedLinesRef.current?.load ?? loadNo) + 1;
      loadedLinesRef.current = { components: start.components, benefits: start.benefits, load };
      setLoadNo(load);
      const nextComponents = start.components;
      const nextBenefits = start.benefits;
      const nextDeductions = start.deductions;
      const nextEmployerContributions = start.employerContributions;
      setDesignationId(initial.designationId);
      setRoleKey(initial.roleKey ?? "");
      setServiceTypeId(initial.serviceTypeId);
      setQuantity(String(initial.quantity));
      setShiftHours(String(initial.shiftHours ?? 8));
      setComponents(nextComponents);
      setPayrollDayBaseId(initial.payrollDayBaseId ?? "");
      setBillingDayBaseId(initial.billingDayBaseId ?? "");
      setInvoicePresentCap(initial.invoicePresentCap === true);
      setBillingWoPaid(initial.billingWoPaid === true);
      setSalaryWoPaid(initial.salaryWoPaid === true);
      setBenefits(nextBenefits);
      setDeductions(nextDeductions);
      setEmployerContributions(nextEmployerContributions);
      setRoundOffFinal(initial.roundOffFinal === true);
      setRoundTotals({ ...(initial.roundOffTotals ?? {}) });
      setOtMultiplier(String(initial.otMultiplier ?? 1));
      setOtBasis(initial.otBasis ?? "components");
      setOtFormula(initial.otFormula || "earned_gross / payroll_days * 2");
      setOtEsi(initial.otEsi?.enabled ? { ...initial.otEsi } : null);
      setOtHourlyRate(initial.otHourlyRate != null ? String(initial.otHourlyRate) : "");
      setOtHourlyEsic(initial.otHourlyEsic != null ? String(initial.otHourlyEsic) : "");
      setInvoiceEdRateFormula(initial.invoiceEdRateFormula ?? "");
      setInvoiceDayRateFormula(initial.invoiceDayRateFormula ?? "");
      setInvoiceEdPerHour(initial.invoiceEdPerHour === true);
      setInvoiceEdLabel(initial.invoiceEdLabel ?? "");
      setExperienceBand(initial.experienceBand ?? "");
      setExperiencePairDesignationId(initial.experiencePairDesignationId ?? "");
      // Default: no salary structure yet = an exact copy of billing (untick / edit afterwards).
      const billingNow: SalaryLines = { components: nextComponents, benefits: nextBenefits, deductions: nextDeductions, employerContributions: nextEmployerContributions };
      const openedSalary = initial.salaryStructure ? cloneSalaryLines(initial.salaryStructure) : isWages ? null : salaryLinesFromBilling(billingNow, () => true);
      setSalaryLines(openedSalary);
      salaryLinkRef.current = initial.salaryStructure ? linkIdenticalSalaryLines(openedSalary, billingNow) : linkSalaryLines(openedSalary, payKey);
      seenBillingRef.current = new Set(billingKeysOf(billingNow));
      seenBillingBaseRef.current = nextComponents;
      setResourceBaselineSnapshot(serializeContractResources([{ ...initial, otMultiplier: Number(initial.otMultiplier ?? 1) || 1, otBasis: initial.otBasis ?? "components", otFormula: initial.otFormula ?? "", otEsi: initial.otEsi?.enabled ? { ...initial.otEsi } : null, components: nextComponents, benefits: nextBenefits, deductions: nextDeductions, employerContributions: nextEmployerContributions, roundOffFinal: initial.roundOffFinal === true, roundOffTotals: { ...(initial.roundOffTotals ?? {}) } }]));
    } else {
      loadedLinesRef.current = null;
      const nextComponents = allowanceTypes
        .filter((a) => a.isDefault)
        .map((a) => ({
          allowanceId: a.id,
          name: a.shortName || a.displayName,
          amount: 0,
          includeInOt: a.includeInOt !== false,
          formulaMode: a.formulaMode ?? null,
          formulaExpression: a.formulaExpression ?? null,
          formulaVersion: a.formulaVersion ?? null,
          fixedCalcMethod: a.fixedCalcMethod ?? "flat",
          fixedDutyComponents: a.fixedDutyComponents ?? [],
          fixedDutyDivisor: a.fixedDutyDivisor ?? "base_days",
        }));
      setDesignationId("");
      setRoleKey("");
      setServiceTypeId("");
      setQuantity("1");
      setShiftHours("8");
      // Pre-load defaults from allowance types
      setComponents(nextComponents);
      setPayrollDayBaseId("");
      setBillingDayBaseId("");
      setInvoicePresentCap(false);
      setBillingWoPaid(false);
      setSalaryWoPaid(false);
      setBenefits([]);
      setDeductions([]);
      setEmployerContributions([]);
      setRoundOffFinal(false);
      setRoundTotals({});
      // New role: salary starts as a copy of billing and follows every billing line added while building it.
      const newSalary = isWages ? null : salaryLinesFromBilling({ components: nextComponents, benefits: [], deductions: [], employerContributions: [] }, () => true);
      setSalaryLines(newSalary);
      salaryLinkRef.current = linkSalaryLines(newSalary, payKey);
      seenBillingRef.current = new Set(billingKeysOf({ components: nextComponents, benefits: [], deductions: [], employerContributions: [] }));
      seenBillingBaseRef.current = nextComponents;
      setResourceBaselineSnapshot(serializeContractResources([{ designationId: "", serviceTypeId: "", quantity: 1, shiftHours: 8, components: nextComponents, payrollDayBaseId: null, billingDayBaseId: null, billingWoPaid: isWages ? undefined : false, salaryWoPaid: isWages ? undefined : false, benefits: [], deductions: [], employerContributions: [], roundOffFinal: false, roundOffTotals: {} }]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialKey, allowanceTypes.length]);

  const currentResourceSnapshot = useMemo(
    () =>
      serializeContractResources([
        {
          id: initial?.id,
          designationId,
          roleKey: roleKey || null,
          serviceTypeId,
          quantity: roleQuantity(quantity),
          shiftHours: normShift(Number.parseInt(shiftHours, 10)),
          components,
          payrollDayBaseId: payrollDayBaseId || null,
          billingDayBaseId: billingDayBaseId || null,
      invoicePresentCap,
      billingWoPaid: showWo ? billingWoPaid : undefined,
      salaryWoPaid: showWo ? salaryWoPaid : undefined,
          benefits,
          deductions,
          employerContributions,
          roundOffFinal,
          roundOffTotals: roundTotals,
          otMultiplier: Number(otMultiplier) > 0 ? Number(otMultiplier) : 1,
      otBasis,
      otFormula: otBasis === "formula" ? otFormula : "",
      otHourlyRate: otBasis === "hourly" ? Number(otHourlyRate) || 0 : null,
      otHourlyEsic: otBasis === "hourly" ? Number(otHourlyEsic) || 0 : null,
      otEsi: otEsi?.enabled ? otEsi : null,
      invoiceEdRateFormula: invoiceEdRateFormula.trim() || null,
      invoiceDayRateFormula: invoiceDayRateFormula.trim() || null,
      invoiceEdPerHour,
      invoiceEdLabel: invoiceEdLabel.trim() || null,
      salaryStructure: salaryLines,
      experienceBand: experienceBandLoaded ? experienceBand || null : undefined,
      experiencePairDesignationId: experienceBand ? experiencePairDesignationId || null : null,
        },
      ]),
    [salaryLines, benefits, billingDayBaseId, invoicePresentCap, billingWoPaid, salaryWoPaid, showWo, components, deductions, designationId, employerContributions, initial?.id, payrollDayBaseId, quantity, shiftHours, roleKey, serviceTypeId, roundOffFinal, roundTotals, otMultiplier, otBasis, otFormula, otEsi, otHourlyRate, otHourlyEsic, invoiceEdRateFormula, invoiceDayRateFormula, invoiceEdPerHour, invoiceEdLabel, experienceBand, experiencePairDesignationId, experienceBandLoaded],
  );
  const resourceHasChanges = resourceBaselineSnapshot !== "" && currentResourceSnapshot !== resourceBaselineSnapshot;

  const linesEdited = () => {
    const loaded = loadedLinesRef.current;
    if (!loaded) return true; // new role: formulas run as the user builds it
    if (loaded.load !== loadNo) return false; // this render predates the load
    // A salary rule alone never counts: billing figures stay exactly as loaded.
    return !sameLinesAsLoaded(components, loaded.components) || !sameLinesAsLoaded(benefits, loaded.benefits);
  };
  const gross = components.reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const usedIds = new Set(components.map((c) => c.allowanceId));
  const availableExtras = allowanceTypes.filter((a) => !usedIds.has(a.id) && !isHiddenAllowanceChoice(a.name));
  const designationOptions = useMemo(() => designations.map((d) => ({ ...d, value: d.code || d.id, label: d.name })), [designations]);
  const filteredDesignations = useDropdownSearch(designationOptions, designationQuery);
  const extraOptions = useMemo(() => allowanceTypes.filter((a) => !components.some((c) => c.allowanceId === a.id) && !isHiddenAllowanceChoice(a.name))
    .map((a) => ({ ...a, value: a.id, label: a.name, hint: `${a.shortName} ${a.displayName}` })), [allowanceTypes, components]);
  const filteredAvailableExtras = useDropdownSearch(extraOptions, allowanceQuery);

  // Recompute formula-based wage components (e.g. HRA = 5% of Basic + DA)
  // whenever any other component changes. Skips self-reference and no-ops
  // when the amount is unchanged so React doesn't re-render in a loop.
  useEffect(() => {
    if (!linesEdited()) return;
    setComponents((prev) => settleStepComponents(prev, allowanceTypes));
  }, [components, allowanceTypes]);

  // Recompute percentage/formula benefits whenever wage components change
  const hasFormula = (b: BenefitItem) => hasConfiguredFormula(b);
  useEffect(() => {
    if (!linesEdited()) return;
    setBenefits((prev) => settleStepBenefits(prev, components, allowanceTypes));
  }, [components, allowanceTypes]);

  // Deductions/employer contributions also depend on benefits (named benefit lines).
  useEffect(() => {
    if (!linesEdited()) return;
    setDeductions((prev) => settleStepDeductions(prev, components, benefits, allowanceTypes));
    setEmployerContributions((prev) => settleStepEmployer(prev, components, benefits, allowanceTypes));
  }, [components, benefits, allowanceTypes]);

  // Saved lines keep their own formulas: Control Center edits are not pulled in here (they
  // reach existing contracts only through "Apply to existing contracts", with a start date).

  const PT_SYNTHETIC_ID = "__pt__";
  const ptSynthetic: CostComponentOption = {
    id: PT_SYNTHETIC_ID,
    name: "Professional Tax (PT)",
    calcType: "fixed",
    percentage: 0,
    baseComponents: [],
    capAmount: null,
    capFlatAmount: null,
    amount: 0,
    state: "Per state slab (resolved at payroll from unit state, employee gender, earned gross)",
    description: "",
    party: "employee",
    deductionCalcType: "fixed_amount",
    fixedCalcMethod: "flat",
    fixedDutyComponents: [],
    fixedDutyDivisor: "base_days",
  };


  const costComponentById = new Map(costComponents.map((c) => [c.id, c]));
  // Description map handed to the breakdown preview so it can show the master
  // description instead of a raw formula string.
  const componentDescriptions = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of costComponents) {
      if (c.description) map[c.id] = String(c.description);
    }
    for (const a of allowanceTypes) {
      const d = (a as { description?: string | null }).description;
      if (d) map[a.id] = String(d);
    }
    return map;
  }, [costComponents, allowanceTypes]);
  // Human-readable description for formula-driven components: prefer the
  // description maintained on the Cost Component master, fall back to a
  // readable formula/percentage summary, and never show the raw formula JSON.
  const describeFormulaItem = (b: BenefitItem): string =>
    describeComponentFormula(b, b.contractOverride ? null : costComponentById.get(b.costComponentId)?.description ?? null) ||
    (isComputedLine(b) ? "Custom formula" : "Fixed amount");


  const usedBenefitIds = new Set(benefits.map((b) => b.costComponentId));
  const usedDeductionIds = new Set(deductions.map((b) => b.costComponentId));
  const usedEmployerIds = new Set(employerContributions.map((b) => b.costComponentId));
  const availableBenefits = sortMasterOptions(costComponents.filter((c) => !usedBenefitIds.has(c.id)));
  const availableDeductions: CostComponentOption[] = sortMasterOptions([
    ...costComponents.filter((c) => !usedDeductionIds.has(c.id) && c.party !== "employer"),
    ...(usedDeductionIds.has(PT_SYNTHETIC_ID) ? [] : [ptSynthetic]),
  ]);
  const availableEmployer = sortMasterOptions(costComponents.filter(
    (c) =>
      !usedEmployerIds.has(c.id) &&
      c.party !== "employee" &&
      !isRelieverLine(c) &&
      !isMgmtFeeLine(c),
  ));
  const filteredAvailableBenefits = useMemo(() => {
    const q = benefitQuery.trim().toLowerCase();
    if (!q) return availableBenefits;
    return rankBySearch(availableBenefits, q, (c) => [c.name, c.description, c.state, c.id]);
  }, [benefitQuery, availableBenefits]);
  const filteredAvailableDeductions = useMemo(() => {
    const q = deductionQuery.trim().toLowerCase();
    if (!q) return availableDeductions;
    return rankBySearch(availableDeductions, q, (c) => [c.name, c.description, c.state, c.id]);
  }, [deductionQuery, availableDeductions]);
  const filteredAvailableEmployer = useMemo(() => {
    const q = employerQuery.trim().toLowerCase();
    if (!q) return availableEmployer;
    return rankBySearch(availableEmployer, q, (c) => [c.name, c.description, c.state, c.id]);
  }, [employerQuery, availableEmployer]);
  const benefitOptionsKey = useMemo(
    () => availableBenefits.map((c) => c.id).join("|") || "empty",
    [availableBenefits],
  );
  const deductionOptionsKey = useMemo(
    () => availableDeductions.map((c) => c.id).join("|") || "empty",
    [availableDeductions],
  );
  const employerOptionsKey = useMemo(
    () => availableEmployer.map((c) => c.id).join("|") || "empty",
    [availableEmployer],
  );

  const updateAmount = (target: unknown, amount: number) => {
    setComponents((prev) =>
      prev.map((c) => {
        if (c !== target) return c;
        const at = findAllowanceForResourceComponent(c, allowanceTypes);
        // A master-driven (%/formula) wage line becomes this contract's own
        // fixed amount once typed into, so the master can't overwrite it.
        const computed =
          !c.contractOverride &&
          !(c.calcType === "fixed" && !hasConfiguredFormula(c)) &&
          (hasConfiguredFormula(c) || (!!at && (hasConfiguredFormula(at) || at.calcType === "percentage")));
        return computed ? asContractManualAmount(c, amount) : withManualAmount(c, amount);
      }),
    );
  };

  const resetComponentLine = (target: ResourceComponent) => {
    preserveDialogScroll(() => {
      setComponents((prev) =>
        prev.map((c) => {
          if (c !== target) return c;
          // Back to the master: its formula, not the one this contract kept.
          const at = findAllowanceForResourceComponent(c, allowanceTypes);
          return { ...c, calcType: undefined, contractOverride: false, ...(at ? { formulaMode: at.formulaMode ?? null, formulaExpression: at.formulaExpression ?? null, formulaVersion: at.formulaVersion ?? null } : {}) };
        }),
      );
    });
  };

  const isComputedLine = (b: BenefitItem) => b.calcType === "percentage" || hasConfiguredFormula(b);

  /** Recompute %/formula employer lines (CTC-based ones on the second pass). */
  const recomputeEmployerList = (list: BenefitItem[]): BenefitItem[] => {
    const refsCtc = (b: BenefitItem) =>
      formulaReferencesCtc(b.formulaExpression) ||
      normalizeBaseComponents(b.baseComponents).some((x) => /^(total\s+)?ctc$/i.test(x.label.trim()));
    const first = list.map((b) =>
      isComputedLine(b) && !refsCtc(b)
        ? { ...b, amount: computeBenefitAmount(b, components, benefits, allowanceTypes) }
        : b,
    );
    const ctcBase = first.filter((b) => !refsCtc(b) && !isBillingAddOn(b));
    return applyCtcPass(first, ctcBase, (b, base) =>
      computeBenefitAmount(b, components, benefits, allowanceTypes, base),
      (b) => isComputedLine(b) && refsCtc(b),
    );
  };

  const toggleComponentRoundOff = (target: (typeof components)[number]) => {
    preserveDialogScroll(() => {
      setComponents((prev) =>
        prev.map((c) => {
          if (c !== target) return c;
          const at = findAllowanceForResourceComponent(c, allowanceTypes);
          const computed =
            !(c.calcType === "fixed" && !hasConfiguredFormula(c)) &&
            !!at && (hasConfiguredFormula(at) || at.calcType === "percentage");
          return toggleLineRoundOff(c, computed);
        }),
      );
    });
  };

  const toggleDeductionRoundOff = (target: (typeof deductions)[number]) => {
    preserveDialogScroll(() => {
      setDeductions((prev) =>
        prev.map((b) => {
          if (b !== target) return b;
          const computed = b.calcType === "percentage" || hasConfiguredFormula(b);
          const next = toggleLineRoundOff(b, computed);
          return computed ? { ...next, amount: computeBenefitAmount(next, components, benefits, allowanceTypes) } : next;
        }),
      );
    });
  };

  const toggleEmployerRoundOff = (target: (typeof employerContributions)[number]) => {
    preserveDialogScroll(() => {
      setEmployerContributions((prev) =>
        prev.map((b) => {
          if (b !== target) return b;
          const computed = b.calcType === "percentage" || hasConfiguredFormula(b);
          const next = toggleLineRoundOff(b, computed);
          if (!computed) return next;
          const refsCtc =
            formulaReferencesCtc(b.formulaExpression) ||
            normalizeBaseComponents(b.baseComponents).some((x) => /^(total\s+)?ctc$/i.test(x.label.trim()));
          const ctcBase = refsCtc
            ? prev.filter((x) => x !== target && (!isBillingAddOn(x) || (isMgmtFeeLine(b) && isRelieverLine(x) && !isMgmtFeeLine(x))))
            : [];
          return { ...next, amount: computeBenefitAmount(next, components, benefits, allowanceTypes, ctcBase) };
        }),
      );
    });
  };

  // The same tick decides the guards' overtime: salary follows (copied lines follow through their link).
  const tickSalaryOt = (names: (string | undefined)[], on: boolean) => {
    if (isWages || !canUnlessDenied("contracts", "salary_structure", "edit")) return;
    setSalaryLines((prev) => withOtTicks(prev, names, on, (l) => salaryLinkRef.current.get(`components|${payKey(l)}`) === lineFingerprint(l)));
  };

  /** Separate the guard's OT from the client's: it starts as an exact copy, so nothing changes until one side is edited. */
  const separateOt = (on: boolean) => preserveDialogScroll(() => setSalaryLines((prev) => {
    if (!prev) return prev;
    const { ot: _own, ...rest } = prev;
    return on
      ? { ...rest, ot: normalizeSalaryOt({ basis: otBasis, multiplier: Number(otMultiplier), formula: otFormula, hourlyRate: Number(otHourlyRate) || 0 }) }
      : withOtTicks(withOtTicks(rest, components.filter((c) => c.includeInOt !== false).map((c) => c.name), true), components.filter((c) => c.includeInOt === false).map((c) => c.name), false);
  }));
  const setSalaryOt = (patch: Partial<SalaryOt>) => setSalaryLines((prev) => (prev?.ot ? { ...prev, ot: { ...prev.ot, ...patch } } : prev));
  const tickOwnSalaryOt = (index: number) => preserveDialogScroll(() => setSalaryLines((prev) => {
    if (!prev) return prev;
    const line = prev.components[index];
    const next = { ...line, includeInOt: line.includeInOt === false };
    const key = `components|${payKey(line)}`;
    // A line that follows billing keeps following its amount; only its OT tick is its own.
    if (salaryLinkRef.current.get(key) === lineFingerprint(line)) salaryLinkRef.current.set(key, lineFingerprint(next));
    return { ...prev, components: prev.components.map((c, i) => (i === index ? next : c)) };
  }));

  const toggleOtComponent = (index: number) => {
    preserveDialogScroll(() => {
      const line = components[index];
      if (line) tickSalaryOt([line.name], line.includeInOt === false);
      setComponents((prev) =>
        prev.map((c, i) =>
          i === index
            ? { ...c, includeInOt: c.includeInOt === false }
            : c,
        ),
      );
    });
  };

  const setAllOtComponents = (on: boolean) => {
    preserveDialogScroll(() => {
      tickSalaryOt(components.map((c) => c.name), on);
      setComponents((prev) => prev.map((c) => ({ ...c, includeInOt: on })));
    });
  };

  const otBaseTotal = components
    .filter((c) => otBasis !== "components" || c.includeInOt !== false)
    .reduce((s, c) => s + (Number(c.amount) || 0), 0);

  const otMonthlyBilling = contractMonthlyBilling({ components, benefits, employerContributions, roundOffFinal, roundOffTotals: roundTotals });
  const otBillingDays = (() => {
    const b = billingDayBases.find((p) => p.id === billingDayBaseId);
    if (!b) return 0;
    const now = new Date();
    const dates = Array.from({ length: new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() }, (_, i) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(i + 1).padStart(2, "0")}`);
    return resolveBillingDivisor({ billingDayBase: { method: b.method, fixedDays: b.fixedDays, weeklyOffDay: b.weeklyOffDay, includedWeekdays: b.includedWeekdays } as never }, dates);
  })();

  const otDivisorDays = useMemo(() => {
    const base = payrollDayBases.find((p) => p.id === payrollDayBaseId);
    if (!base) return 0;
    if (base.method === "fixed_days") return base.fixedDays ?? 26;
    if (base.method === "fixed_annual_average") return 30.4166;
    const now = new Date();
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    if (base.method === "actual_days") return daysInMonth;
    if (base.method === "actual_minus_days") return Math.max(1, daysInMonth - (Number(base.fixedDays) || 0));
    if (base.method === "actual_minus_weekly_off") {
      let count = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        if (new Date(now.getFullYear(), now.getMonth(), d).getDay() !== (base.weeklyOffDay ?? 0)) count++;
      }
      return count;
    }
    return 0;
  }, [payrollDayBaseId, payrollDayBases]);

  const removeComponent = (line: ResourceComponent) => {
    // Remove only this exact line — several lines can share the same item id.
    setComponents((prev) => prev.filter((c) => c !== line));
  };


  const addComponent = (a: AllowanceType) => {
    preserveDialogScroll(() => {
      setComponents((prev) => {
        const next: ResourceComponent = {
          allowanceId: a.id,
          name: a.shortName || a.displayName,
          amount: 0,
          includeInOt: a.includeInOt !== false,
          formulaMode: a.formulaMode ?? null,
          formulaExpression: a.formulaExpression ?? null,
          formulaVersion: a.formulaVersion ?? null,
          fixedCalcMethod: a.fixedCalcMethod ?? "flat",
          fixedDutyComponents: a.fixedDutyComponents ?? [],
          fixedDutyDivisor: a.fixedDutyDivisor ?? "base_days",
        };
        const hasF = hasConfiguredFormula(a);
        if (a.calcType === "percentage" || hasF) {
          next.amount = computeBenefitAmount(
            {
              calcType: a.calcType,
              percentage: a.percentage,
              baseComponents: a.baseComponents,
              capAmount: a.capAmount,
              capFlatAmount: null,
              amount: 0,
              formulaMode: a.formulaMode ?? null,
              formulaExpression: a.formulaExpression ?? null,
              name: a.shortName || a.displayName || a.name,
            },
            prev,
            [],
            allowanceTypes,
          );
        }
        return [...prev, next];
      });
      setAllowanceQuery("");
      setAllowancePickerOpen(false);
    });
  };

  const addBenefit = (c: CostComponentOption) => {
    const benefit: BenefitItem = {
      costComponentId: c.id,
      name: c.name,
      calcType: c.calcType,
      percentage: c.percentage,
      baseComponents: c.baseComponents,
      capAmount: c.capAmount,
      capFlatAmount: c.capFlatAmount,
      amount: c.calcType === "fixed" ? Number(c.amount ?? 0) : 0,
      state: c.state,
      deductionCalcType: c.deductionCalcType,
      fixedCalcMethod: c.fixedCalcMethod,
      fixedDutyComponents: c.fixedDutyComponents,
      fixedDutyDivisor: c.fixedDutyDivisor,
      formulaMode: c.formulaMode ?? null,
      formulaExpression: c.formulaExpression ?? null,
      formulaVersion: c.formulaVersion ?? null,
    };
    const hasF = hasConfiguredFormula(benefit);
    if (benefit.calcType === "percentage" || hasF) {
      benefit.amount = computeBenefitAmount(benefit, components, [], allowanceTypes);
    }
    preserveDialogScroll(() => {
      setBenefits((prev) => [...prev, benefit]);
      setBenefitQuery("");
      setBenefitPickerOpen(false);
    });
  };

  const updateBenefitAmount = (target: unknown, amount: number) => {
    setBenefits((prev) => prev.map((b) => (b === target ? (isComputedLine(b) ? asContractManualAmount(b, amount) : withManualAmount(b, amount)) : b)));
  };

  const removeBenefit = (line: unknown) => {
    setBenefits((prev) => prev.filter((b) => b !== line));
  };

  const addDeduction = (c: CostComponentOption) => {
    const item: BenefitItem = {
      costComponentId: c.id,
      name: c.name,
      calcType: c.calcType,
      percentage: c.percentage,
      baseComponents: c.baseComponents,
      capAmount: c.capAmount,
      capFlatAmount: c.capFlatAmount,
      amount: c.calcType === "fixed" ? Number(c.amount ?? 0) : 0,
      state: c.state,
      deductionCalcType: c.deductionCalcType,
      fixedCalcMethod: c.fixedCalcMethod,
      fixedDutyComponents: c.fixedDutyComponents,
      fixedDutyDivisor: c.fixedDutyDivisor,
      formulaMode: c.formulaMode ?? null,
      formulaExpression: c.formulaExpression ?? null,
      formulaVersion: c.formulaVersion ?? null,
    };
    const hasF = hasConfiguredFormula(item);
    if (item.calcType === "percentage" || hasF) {
      item.amount = computeBenefitAmount(item, components, benefits, allowanceTypes);
    }
    preserveDialogScroll(() => {
      setDeductions((prev) => [...prev, item]);
      setDeductionQuery("");
      setDeductionPickerOpen(false);
    });
  };

  const updateDeductionAmount = (target: unknown, amount: number) => {
    setDeductions((prev) =>
      prev.map((b) => (b === target ? (isComputedLine(b) ? asContractManualAmount(b, amount) : withManualAmount(b, amount)) : b)),
    );
  };

  const recomputeDeduction = (b: BenefitItem): BenefitItem =>
    isComputedLine(b) ? { ...b, amount: computeBenefitAmount(b, components, benefits, allowanceTypes) } : b;

  const applyDeductionLineRule = (target: BenefitItem, next: BenefitItem) => {
    preserveDialogScroll(() => {
      setDeductions((prev) => prev.map((b) => (b === target ? recomputeDeduction(next) : b)));
      setRuleEditKey(null);
    });
  };

  const resetDeductionLine = (target: BenefitItem) => {
    preserveDialogScroll(() => {
      setDeductions((prev) => prev.map((b) => (b === target ? recomputeDeduction(lineFromMaster(b)) : b)));
      setRuleEditKey(null);
    });
  };

  /** Rebuild a line from its master (cost component), keeping only round-off. */
  const lineFromMaster = (b: BenefitItem): BenefitItem => {
    const master =
      costComponents.find((c) => c.id === b.costComponentId) ??
      (b.costComponentId === PT_SYNTHETIC_ID ? ptSynthetic : undefined);
    if (!master) return { ...b, contractOverride: false };
    return { ...buildEmployerItem(master), roundOff: b.roundOff, unroundedAmount: null, contractOverride: false };
  };

  const removeDeduction = (line: unknown) => {
    setDeductions((prev) => prev.filter((b) => b !== line));
  };

  const buildEmployerItem = (c: CostComponentOption): BenefitItem => {
    const item: BenefitItem = {
      costComponentId: c.id,
      name: c.name,
      calcType: c.calcType,
      percentage: c.percentage,
      baseComponents: c.baseComponents,
      capAmount: c.capAmount,
      capFlatAmount: c.capFlatAmount,
      amount: c.calcType === "fixed" ? Number(c.amount ?? 0) : 0,
      state: c.state,
      deductionCalcType: c.deductionCalcType,
      fixedCalcMethod: c.fixedCalcMethod,
      fixedDutyComponents: c.fixedDutyComponents,
      fixedDutyDivisor: c.fixedDutyDivisor,
      formulaMode: c.formulaMode ?? null,
      formulaExpression: c.formulaExpression ?? null,
      formulaVersion: c.formulaVersion ?? null,
    };
    const hasF = hasConfiguredFormula(item);
    if (item.calcType === "percentage" || hasF) {
      const l = (s: string) => s.trim().toLowerCase();
      const refsCtc = normalizeBaseComponents(item.baseComponents).some(
        (x) => l(x.label) === "ctc" || l(x.label) === "total ctc",
      );
      item.amount = computeBenefitAmount(
        item,
        components,
        benefits,
        allowanceTypes,
        refsCtc ? employerContributions : [],
      );
    }
    return item;
  };

  const addEmployerContribution = (c: CostComponentOption) => {
    const item = buildEmployerItem(c);
    preserveDialogScroll(() => {
      setEmployerContributions((prev) => [...prev, item]);
      setEmployerQuery("");
      setEmployerPickerOpen(false);
    });
  };

  const updateEmployerAmount = (target: unknown, amount: number) => {
    setEmployerContributions((prev) =>
      recomputeEmployerList(
        prev.map((b) => (b === target ? (isComputedLine(b) ? asContractManualAmount(b, amount) : withManualAmount(b, amount)) : b)),
      ),
    );
  };

  const applyEmployerLineRule = (target: BenefitItem, next: BenefitItem) => {
    preserveDialogScroll(() => {
      setEmployerContributions((prev) => recomputeEmployerList(prev.map((b) => (b === target ? next : b))));
      setRuleEditKey(null);
    });
  };

  const resetEmployerLine = (target: BenefitItem) => {
    preserveDialogScroll(() => {
      setEmployerContributions((prev) =>
        recomputeEmployerList(prev.map((b) => (b === target ? lineFromMaster(b) : b))),
      );
      setRuleEditKey(null);
    });
  };

  const removeEmployerContribution = (line: unknown) => {
    setEmployerContributions((prev) => prev.filter((b) => b !== line));
  };

  // ---- Billing add-ons (Reliever charges / Management fee) -----------------
  // These are picked as a single choice each (multiple masters can exist), and
  // are stored alongside employer contributions so all downstream calculation
  // and persistence keeps working unchanged.
  const relieverMasters = useMemo(
    () => costComponents.filter((c) => isRelieverLine(c)),
    [costComponents],
  );
  const mgmtFeeMasters = useMemo(
    () => costComponents.filter((c) => isMgmtFeeLine(c)),
    [costComponents],
  );
  const selectedRelieverId =
    employerContributions.find((b) => isRelieverLine(b))?.costComponentId ?? "";
  const selectedMgmtFeeId =
    employerContributions.find((b) => isMgmtFeeLine(b))?.costComponentId ?? "";

  // The card must display exactly what the Salary Breakdown row / Billing Rate
  // uses: a custom or plain-fixed add-on keeps its entered amount, anything
  // formula-driven is recomputed live against the current Total CTC instead of
  // showing a stale saved figure.
  const liveAddOnAmount = (kind: "reliever" | "mgmt", item: BenefitItem): number => {
    // Same evaluation as billing (lib refreshBillingAddOns): a line without a formula
    // keeps its amount, a formula line is evaluated against the live Total CTC.
    const resource = { components, benefits, employerContributions };
    if (kind === "reliever") return libLiveAddOnAmount(item, resource, []);
    const relievers = employerContributions
      .filter(isRelieverLine)
      .map((r) => ({ ...r, amount: libLiveAddOnAmount(r, resource, []) }));
    return libLiveAddOnAmount(item, resource, relievers);
  };

  const toggleAddOnRoundOff = (kind: "reliever" | "mgmt") => {
    const match = kind === "reliever" ? isRelieverLine : isMgmtFeeLine;
    preserveDialogScroll(() => {
      setEmployerContributions((prev) =>
        prev.map((b) => {
          if (!match(b)) return b;
          const computed = isComputedLine(b);
          const next = toggleLineRoundOff(b, computed);
          return computed ? { ...next, amount: liveAddOnAmount(kind, next) } : next;
        }),
      );
    });
  };


  const setBillingAddOn = (kind: "reliever" | "mgmt", componentId: string) => {
    const match = kind === "reliever" ? isRelieverLine : isMgmtFeeLine;
    preserveDialogScroll(() => {
      setRuleEditKey(null);
      setBenefits((prev) => prev.filter((b) => !match(b)));
      setEmployerContributions((prev) => {
        const rest = prev.filter((b) => !match(b));
        if (componentId === "__none__") return rest;
        if (
          (componentId === CUSTOM_MANAGEMENT_FEE_ID && kind === "mgmt") ||
          (componentId === CUSTOM_RELIEVER_ID && kind === "reliever")
        ) {
          const isCustomMgmt = kind === "mgmt";
          const previousAmount =
            prev.find(isCustomMgmt ? isMgmtFeeLine : isRelieverLine)?.amount ?? 0;
          return [
            ...rest,
            {
              costComponentId: isCustomMgmt ? CUSTOM_MANAGEMENT_FEE_ID : CUSTOM_RELIEVER_ID,
              name: isCustomMgmt ? "Custom Management Fee" : "Custom Reliever Charges",
              calcType: "fixed",
              percentage: 0,
              baseComponents: [],
              capAmount: null,
              capFlatAmount: null,
              amount: Number(previousAmount) || 0,
              state: "Custom fixed amount",
              formulaMode: null,
              formulaExpression: null,
              formulaVersion: null,
            },
          ];
        }
        const master = costComponents.find((c) => c.id === componentId);
        if (!master) return rest;
        return [...rest, buildEmployerItem(master)];
      });
    });
  };

  // ---- Place a reliever / management fee anywhere (owner, 15-Dec) --------------
  // By default they are billing add-ons after Total CTC. "Place in" moves the line into
  // earnings (counts in gross), employer contributions or deductions as an ORDINARY line
  // (billingAddOn: false): payroll, invoice and finance then count it like any line there.
  // A formula built on Total CTC / billing rate cannot sit inside gross, so it becomes its
  // current amount (✎ gives it a new formula). "Move back" returns it to the add-on slot.
  type AddOnPlace = "earnings" | "employer" | "deductions";
  const addOnKindOf = (l: { name?: unknown }) =>
    isMgmtFeeLine({ name: l.name }) ? "mgmt" : isRelieverLine({ name: l.name }) ? "reliever" : null;
  const placedAddOn = (kind: "reliever" | "mgmt"): { line: ResourceComponent | BenefitItem; place: AddOnPlace } | null => {
    const hit = <T extends { name?: unknown; billingAddOn?: boolean }>(arr: T[]) => arr.find((l) => l.billingAddOn === false && addOnKindOf(l) === kind);
    const c = hit(components); if (c) return { line: c, place: "earnings" };
    const e = hit(employerContributions); if (e) return { line: e, place: "employer" };
    const d = hit(deductions); if (d) return { line: d, place: "deductions" };
    return null;
  };
  const PLACE_LABEL: Record<AddOnPlace, string> = { earnings: "Earnings (in gross)", employer: "Employer contributions", deductions: "Deductions" };
  const placeAddOn = (kind: "reliever" | "mgmt", place: AddOnPlace) => {
    const match = kind === "reliever" ? isRelieverLine : isMgmtFeeLine;
    const item = employerContributions.find((b) => match(b));
    if (!item) return;
    const amount = Math.round((isComputedLine(item) ? liveAddOnAmount(kind, item) : Number(item.amount) || 0) * 100) / 100;
    const keepFormula = hasConfiguredFormula(item) && !formulaReferencesBillingBase(item.formulaExpression);
    const placed: BenefitItem = {
      ...item,
      amount,
      billingAddOn: false,
      ...(keepFormula ? {} : { calcType: "fixed" as const, percentage: 0, formulaMode: null, formulaExpression: null, formulaVersion: null }),
    };
    preserveDialogScroll(() => {
      setRuleEditKey(null);
      setEmployerContributions((prev) => {
        const rest = prev.filter((b) => b !== item);
        return place === "employer" ? [...rest, placed] : rest;
      });
      if (place === "earnings") {
        setComponents((prev) => [...prev, {
          allowanceId: placed.costComponentId || `placed-${kind}`,
          costComponentId: placed.costComponentId,
          name: placed.name,
          amount,
          includeInOt: false,
          formulaMode: placed.formulaMode ?? null,
          formulaExpression: placed.formulaExpression ?? null,
          formulaVersion: placed.formulaVersion ?? null,
          roundOff: placed.roundOff,
          billingAddOn: false,
        }]);
      }
      if (place === "deductions") setDeductions((prev) => [...prev, placed]);
    });
  };
  /** Move any billing line to another section (earnings / employer contributions / deductions). */
  const moveBillingLine = (from: LineSection | "benefits", line: ResourceComponent | BenefitItem, to: LineSection) => {
    const fromSection: LineSection = from === "benefits" ? "components" : from;
    if (fromSection === to) return;
    const moved = moveLineToSection(line, to, Number(line.amount) || 0);
    preserveDialogScroll(() => {
      setRuleEditKey(null);
      if (from === "components") setComponents((p) => p.filter((x) => x !== line));
      if (from === "benefits") setBenefits((p) => p.filter((x) => x !== line));
      if (from === "deductions") setDeductions((p) => p.filter((x) => x !== line));
      if (from === "employerContributions") setEmployerContributions((p) => p.filter((x) => x !== line));
      if (to === "components") setComponents((p) => [...p, moved as ResourceComponent]);
      if (to === "deductions") setDeductions((p) => [...p, moved as BenefitItem]);
      if (to === "employerContributions") setEmployerContributions((p) => [...p, moved as BenefitItem]);
    });
  };

  const returnAddOn = (kind: "reliever" | "mgmt") => {
    const found = placedAddOn(kind);
    if (!found) return;
    const { line, place } = found;
    const { billingAddOn: _flag, allowanceId: _a, includeInOt: _o, ...rest } = line as BenefitItem & { allowanceId?: string; includeInOt?: boolean };
    const defaults = { calcType: "fixed", percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null };
    const back = { ...defaults, ...(rest as Partial<BenefitItem>) } as BenefitItem;
    preserveDialogScroll(() => {
      if (place === "earnings") setComponents((prev) => prev.filter((c) => c !== line));
      if (place === "deductions") setDeductions((prev) => prev.filter((d) => d !== line));
      setEmployerContributions((prev) => [...prev.filter((b) => b !== line && !(kind === "reliever" ? isRelieverLine(b) : isMgmtFeeLine(b))), back]);
    });
  };

  // Unchanged lines are saved exactly as they were loaded (no silent ESI refill).
  const savedEsiLines = resolveStatutoryEsiLines({ components, benefits, deductions, employerContributions }, linesEdited());
  /** Salary structure as payroll will pay it (formulas worked out, statutory ESI live). */
  const salarySettled = useMemo(
    () => (salaryLines && !isWages ? settleSalaryLines(salaryLines, allowanceTypes) : null),
    [salaryLines, allowanceTypes, isWages],
  );
  const salarySaved = () => ({
    components,
    benefits,
    deductions,
    employerContributions: savedEsiLines.employerContributions,
    salaryStructure: salarySettled ? salarySettled.lines : null,
  });

  const handleSubmit = () => {
    if (!isWages && !designationId) {
      toast.error("Select a designation");
      return;
    }
    if (!isWages && !rateOnly && !serviceTypeId) {
      toast.error("Select a service type");
      return;
    }
    if (!payrollDayBaseId) {
      toast.error("Please select Payroll Days");
      return;
    }
    const q = isWages ? 1 : parseInt(quantity, 10);
    if (!Number.isFinite(q) || q < 0) {
      toast.error("Enter the agreed number of people (0 = rate only)");
      return;
    }
    const ot = isWages ? null : salaryLines?.ot;
    if (ot && ((ot.basis === "formula" && !validateExpression(ot.formula ?? "").ok) || (ot.basis === "hourly" && !(Number(ot.hourlyRate) > 0)))) {
      toast.error(ot.basis === "hourly" ? "Enter the Salary OT rate per hour" : "Write a valid Salary OT formula");
      return;
    }
    // The same checks whether the bill and the salary share one OT or not: a blank rate would pay and bill ₹0.
    if (!isWages && otBasis === "hourly" && !(Number(otHourlyRate) > 0)) {
      toast.error(ot ? "Enter the Billing OT rate per hour" : "Enter the OT rate per hour");
      return;
    }
    if (!isWages && otBasis === "formula" && !validateExpression(otFormula ?? "").ok) {
      toast.error(ot ? "Write a valid Billing OT formula" : "Write a valid OT formula");
      return;
    }
    if ([invoiceEdRateFormula, invoiceDayRateFormula].some((f) => f.trim() && !validateExpression(f).ok)) {
      toast.error("An invoice rate formula is not valid. Correct it or clear it.");
      return;
    }
    const saved = salarySaved();
    onSubmit({
      id: initial?.id,
      designationId,
      roleKey: roleKey || null,
      serviceTypeId,
      quantity: q,
      shiftHours: normShift(Number.parseInt(shiftHours, 10)),
      components: saved.components,
      payrollDayBaseId: payrollDayBaseId || null,
      billingDayBaseId: billingDayBaseId || null,
      invoicePresentCap,
      billingWoPaid: showWo ? billingWoPaid : undefined,
      salaryWoPaid: showWo ? salaryWoPaid : undefined,
      benefits: saved.benefits,
      deductions: saved.deductions,
      // Store the employer statutory ESI amount the editor shows, so the saved (billed)
      // figure always equals the figure on screen.
      employerContributions: saved.employerContributions,
      roundOffFinal,
      roundOffTotals: roundTotals,
      otMultiplier: Number(otMultiplier) > 0 ? Number(otMultiplier) : 1,
      otBasis,
      otFormula: otBasis === "formula" ? otFormula : "",
      otHourlyRate: otBasis === "hourly" ? Number(otHourlyRate) || 0 : null,
      otHourlyEsic: otBasis === "hourly" ? Number(otHourlyEsic) || 0 : null,
      otEsi: otEsi?.enabled ? otEsi : null,
      invoiceEdRateFormula: invoiceEdRateFormula.trim() || null,
      invoiceDayRateFormula: invoiceDayRateFormula.trim() || null,
      invoiceEdPerHour,
      invoiceEdLabel: invoiceEdLabel.trim() || null,
      salaryStructure: saved.salaryStructure,
      experienceBand: experienceBandLoaded ? experienceBand || null : undefined,
      experiencePairDesignationId: experienceBand ? experiencePairDesignationId || null : null,
    });
  };

  // Inline mode: no Save button — every edit is pushed up immediately.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    if (!inline || !onChangeRef.current || resourceBaselineSnapshot === "") return;
    if (currentResourceSnapshot === resourceBaselineSnapshot) return;
    const saved = salarySaved();
    onChangeRef.current({
      id: initial?.id,
      designationId,
      roleKey: roleKey || null,
      serviceTypeId,
      quantity: isWages ? 1 : roleQuantity(quantity),
      shiftHours: normShift(Number.parseInt(shiftHours, 10)),
      components: saved.components,
      payrollDayBaseId: payrollDayBaseId || null,
      billingDayBaseId: billingDayBaseId || null,
      invoicePresentCap,
      billingWoPaid: showWo ? billingWoPaid : undefined,
      salaryWoPaid: showWo ? salaryWoPaid : undefined,
      benefits: saved.benefits,
      deductions: saved.deductions,
      // Store the employer statutory ESI amount the editor shows, so the saved (billed)
      // figure always equals the figure on screen.
      employerContributions: saved.employerContributions,
      roundOffFinal,
      roundOffTotals: roundTotals,
      otMultiplier: Number(otMultiplier) > 0 ? Number(otMultiplier) : 1,
      otBasis,
      otFormula: otBasis === "formula" ? otFormula : "",
      otHourlyRate: otBasis === "hourly" ? Number(otHourlyRate) || 0 : null,
      otHourlyEsic: otBasis === "hourly" ? Number(otHourlyEsic) || 0 : null,
      otEsi: otEsi?.enabled ? otEsi : null,
      invoiceEdRateFormula: invoiceEdRateFormula.trim() || null,
      invoiceDayRateFormula: invoiceDayRateFormula.trim() || null,
      invoiceEdPerHour,
      invoiceEdLabel: invoiceEdLabel.trim() || null,
      salaryStructure: saved.salaryStructure,
      experienceBand: experienceBandLoaded ? experienceBand || null : undefined,
      experiencePairDesignationId: experienceBand ? experiencePairDesignationId || null : null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inline, currentResourceSnapshot]);

  const totalBenefits = benefits.reduce((s, b) => s + (Number(b.amount) || 0), 0);

  // One calculation for every total on this screen — the same one the resource list
  // and invoices use (contractEditorTotals → contractBillingTotals), so the figure
  // inside a role can never differ from the figure outside.
  const editorTotals = contractEditorTotals({
    components,
    benefits,
    deductions,
    employerContributions,
    roundOffFinal,
    roundOffTotals: roundTotals,
  }, { liveEsi: linesEdited() });
  const esiEmployeeAmount = editorTotals.esiEmployeeAmount;
  const esiEmployerAmount = editorTotals.esiEmployerAmount;
  const totalDeductions = editorTotals.deductions;
  const totalEmployer = editorTotals.employer;

  const selectedDesignation = designations.find((d) => d.id === designationId);

  const summaryGross = editorTotals.gross;
  const summaryDeductions = editorTotals.deductions;
  const summaryNetPayable = editorTotals.net;
  const summaryEmployer = editorTotals.employer;
  const summaryTotalCtc = editorTotals.ctc;
  const summaryReliever = editorTotals.reliever;
  const summaryBillingRate = editorTotals.billing;
  const summaryMgmtFee = editorTotals.mgmtFee;
  const summaryFinalRaw = editorTotals.finalRaw;
  const summaryFinal = editorTotals.final;

  // ---- Two structures: Billing (invoice) | Salary (payroll) ----------------------
  const { canUnlessDenied } = useCurrentPermissions();
  const canEditSalary = !readOnly && !isWages && canUnlessDenied("contracts", "salary_structure", "edit");
  const gridCols = isWages ? 3 : 4;
  // No salary structure = nothing for payroll to pay (never the billing figures).
  const salaryGross = salarySettled ? salarySettled.gross : 0;
  const salaryNet = salarySettled ? salarySettled.net : 0;
  const salaryCost = salarySettled ? salarySettled.cost : 0;
  const salaryWarnings: string[] = [];
  if (salaryLines && !isWages) {
    for (const l of [...salaryLines.components, ...salaryLines.benefits, ...salaryLines.deductions, ...salaryLines.employerContributions]) {
      if (hasConfiguredFormula(l as BenefitItem) && !validateExpression(String(l.formulaExpression ?? "")).ok) {
        salaryWarnings.push(`${standardPayItemName(l.name)}: the salary formula is not valid.`);
      }
    }
    if (salaryCost > summaryFinal && summaryFinal > 0) salaryWarnings.push("Salary cost is higher than the final billing rate.");
  }
  const salaryUsed = (section: "components" | "deductions" | "employerContributions") =>
    new Set(((salaryLines?.[section] ?? []) as { allowanceId?: string; costComponentId?: string }[]).map((l) => l.allowanceId ?? l.costComponentId ?? ""));
  const salaryEarningOptions = allowanceTypes
    .filter((a) => !salaryUsed("components").has(a.id) && !isHiddenAllowanceChoice(a.name))
    .map((a) => ({
      id: a.id,
      title: standardPayItemName(a.shortName || a.displayName || a.name),
      hint: a.name,
      make: (): ResourceComponent => ({
        allowanceId: a.id,
        name: a.shortName || a.displayName,
        amount: 0,
        includeInOt: a.includeInOt !== false,
        formulaMode: a.formulaMode ?? null,
        formulaExpression: a.formulaExpression ?? null,
        formulaVersion: a.formulaVersion ?? null,
        fixedCalcMethod: a.fixedCalcMethod ?? "flat",
        fixedDutyComponents: a.fixedDutyComponents ?? [],
        fixedDutyDivisor: a.fixedDutyDivisor ?? "base_days",
      }),
    }));
  // Reliever / management fee as an earning (counts in salary gross).
  const salaryAddOnEarningOptions = costComponents
    .filter((c) => (isRelieverLine(c) || isMgmtFeeLine(c)) && !salaryUsed("components").has(c.id))
    .map((c) => ({
      id: c.id,
      title: c.name,
      hint: "reliever / fee as an earning",
      make: (): ResourceComponent => {
        const keep = !formulaReferencesBillingBase(c.formulaExpression);
        return {
          allowanceId: c.id,
          costComponentId: c.id,
          name: c.name,
          amount: c.calcType === "fixed" ? Number(c.amount ?? 0) : 0,
          includeInOt: false,
          formulaMode: keep ? c.formulaMode ?? null : null,
          formulaExpression: keep ? c.formulaExpression ?? null : null,
          formulaVersion: keep ? c.formulaVersion ?? null : null,
          billingAddOn: false,
        };
      },
    }));
  const costLine = (c: CostComponentOption): BenefitItem => ({
    costComponentId: c.id,
    name: c.name,
    calcType: c.calcType,
    percentage: c.percentage,
    baseComponents: c.baseComponents,
    capAmount: c.capAmount,
    capFlatAmount: c.capFlatAmount,
    amount: c.calcType === "fixed" ? Number(c.amount ?? 0) : 0,
    state: c.state,
    deductionCalcType: c.deductionCalcType,
    fixedCalcMethod: c.fixedCalcMethod,
    fixedDutyComponents: c.fixedDutyComponents,
    fixedDutyDivisor: c.fixedDutyDivisor,
    formulaMode: c.formulaMode ?? null,
    formulaExpression: c.formulaExpression ?? null,
    formulaVersion: c.formulaVersion ?? null,
  });
  // Reliever / management fee may sit in any salary section as an ORDINARY line
  // (billingAddOn: false); a Total CTC / billing-rate formula cannot apply there.
  const addOnMasters = costComponents.filter((c) => isRelieverLine(c) || isMgmtFeeLine(c));
  const asPlacedLine = (c: CostComponentOption): BenefitItem => {
    const line = costLine(c);
    return formulaReferencesBillingBase(line.formulaExpression)
      ? { ...line, billingAddOn: false, calcType: "fixed", percentage: 0, formulaMode: null, formulaExpression: null, formulaVersion: null }
      : { ...line, billingAddOn: false };
  };
  const salaryDeductionOptions = [
    ...costComponents.filter((c) => c.party !== "employer" && !isRelieverLine(c) && !isMgmtFeeLine(c)),
    ptSynthetic,
  ]
    .filter((c) => !salaryUsed("deductions").has(c.id))
    .map((c) => ({ id: c.id, title: standardPayItemName(c.name), hint: c.state && c.state !== "N/A" ? c.state : undefined, make: () => costLine(c) }))
    .concat(addOnMasters.filter((c) => !salaryUsed("deductions").has(c.id)).map((c) => ({ id: c.id, title: c.name, hint: "reliever / fee as a deduction", make: () => asPlacedLine(c) })));
  const salaryEmployerOptions = costComponents
    .filter((c) => c.party !== "employee" && !isRelieverLine(c) && !isMgmtFeeLine(c) && !salaryUsed("employerContributions").has(c.id))
    .map((c) => ({ id: c.id, title: standardPayItemName(c.name), hint: c.state && c.state !== "N/A" ? c.state : undefined, make: () => costLine(c) }))
    .concat(addOnMasters.filter((c) => !salaryUsed("employerContributions").has(c.id)).map((c) => ({ id: c.id, title: c.name, hint: "reliever / fee as a contribution", make: () => asPlacedLine(c) })));
  // Tick a billing line to copy it (same formula) into the salary structure; untick removes it.
  const showSalaryTick = !isWages;
  // Same line = same pay-item name (ids differ between master-filled billing and copied salary).
  const salaryKeyOf = (l: { allowanceId?: string | null; costComponentId?: string | null; name?: string }) =>
    standardPayItemName(String(l.name ?? "")).trim().toLowerCase().replace(/\s+/g, " ");
  const inSalary = (section: SalarySection, l: ResourceComponent | BenefitItem) =>
    !!salaryLines && (salaryLines[section] as (ResourceComponent | BenefitItem)[]).some((x) => salaryKeyOf(x) === salaryKeyOf(l));
  const billingOf = (section: SalarySection): (ResourceComponent | BenefitItem)[] =>
    section === "components" ? components : section === "benefits" ? benefits : section === "deductions" ? deductions : employerContributions;
  const copyLine = <L extends ResourceComponent | BenefitItem>(l: L): L =>
    ("costComponentId" in l ? cloneBenefitItem(l as BenefitItem) : { ...l, amount: Number(l.amount) || 0 }) as L;
  /** The salary copy of one billing line, normalised exactly like "Copy billing to salary". */
  const freshOf = (section: SalarySection, l: ResourceComponent | BenefitItem): ResourceComponent | BenefitItem =>
    (salaryLinesFromBilling({ components: [], benefits: [], deductions: [], employerContributions: [], [section]: [l] } as SalaryLines, () => true)[section] as (ResourceComponent | BenefitItem)[])[0] ?? copyLine(l);
  const linkLine = (section: SalarySection, l: ResourceComponent | BenefitItem) =>
    salaryLinkRef.current.set(`${section}|${salaryKeyOf(l)}`, lineFingerprint(l));
  const setInSalary = (section: SalarySection, l: ResourceComponent | BenefitItem, on: boolean) => {
    preserveDialogScroll(() =>
      setSalaryLines((prev) => {
        const base: SalaryLines = prev ?? { components: [], benefits: [], deductions: [], employerContributions: [] };
        const current = base[section] as (ResourceComponent | BenefitItem)[];
        const key = salaryKeyOf(l);
        const billingKeys = billingOf(section).map(salaryKeyOf);
        // Keep billing order: billing lines that are (or now become) in salary, then salary-only lines.
        const ordered = billingOf(section)
          .filter((b) => (salaryKeyOf(b) === key ? on : current.some((x) => salaryKeyOf(x) === salaryKeyOf(b))))
          .map((b) => {
            const have = current.find((x) => salaryKeyOf(x) === salaryKeyOf(b));
            if (have) return have;
            const copy = freshOf(section, b);
            linkLine(section, copy);
            return copy;
          });
        const extra = current.filter((x) => !billingKeys.includes(salaryKeyOf(x)));
        const next = { ...base, [section]: [...ordered, ...extra] } as SalaryLines;
        const empty = next.components.length + next.benefits.length + next.deductions.length + next.employerContributions.length === 0;
        return empty ? null : next;
      }),
    );
  };
  // A billing line added in the editor is copied into salary by default (same formula, then independent).
  useEffect(() => {
    const seen = seenBillingRef.current;
    if (!seen || isWages) return;
    // Until the opened role's own lines are in state, ignore (a previous role's lines must never be copied).
    if (seenBillingBaseRef.current) {
      if (components !== seenBillingBaseRef.current) return;
      seenBillingBaseRef.current = null;
      return;
    }
    const billingNow: SalaryLines = { components, benefits, deductions, employerContributions };
    const added: [SalarySection, ResourceComponent | BenefitItem][] = [];
    for (const section of ["components", "benefits", "deductions", "employerContributions"] as const) {
      for (const l of billingNow[section] as (ResourceComponent | BenefitItem)[]) {
        const k = `${section}|${salaryKeyOf(l)}`;
        // Management fee stays billing-only (margin, not a salary cost).
        if (!seen.has(k)) { seen.add(k); if (!isMgmtFeeLine(l)) added.push([section, l]); }
      }
    }
    if (!canEditSalary) return;
    const links = salaryLinkRef.current;
    setSalaryLines((prev) => {
      let changed = false;
      const next: SalaryLines = prev ? { ...prev } : { components: [], benefits: [], deductions: [], employerContributions: [] };
      for (const [section, l] of added) {
        const list = next[section] as (ResourceComponent | BenefitItem)[];
        if (!list.some((x) => salaryKeyOf(x) === salaryKeyOf(l))) {
          const copy = freshOf(section, l);
          links.set(`${section}|${salaryKeyOf(copy)}`, lineFingerprint(copy));
          (next as Record<string, unknown>)[section] = [...list, copy];
          changed = true;
        }
      }
      // Linked salary lines follow their billing line (amount, formula, rounding…) until changed in salary.
      for (const section of ["components", "benefits", "deductions", "employerContributions"] as const) {
        const list = next[section] as (ResourceComponent | BenefitItem)[];
        let touched = false;
        const synced = list.flatMap((x): (ResourceComponent | BenefitItem)[] => {
          const k = `${section}|${salaryKeyOf(x)}`;
          const link = links.get(k);
          if (link == null || lineFingerprint(x) !== link) return [x]; // not a copy, or edited in salary
          const b = (billingNow[section] as (ResourceComponent | BenefitItem)[]).find((y) => salaryKeyOf(y) === salaryKeyOf(x));
          if (!b) { links.delete(k); seen.delete(k); touched = true; return []; } // billing line removed → its untouched copy goes too
          const fresh = { ...freshOf(section, b) } as ResourceComponent | BenefitItem;
          // Keep the salary-only payout cycle the copy already has.
          if ((x as { payout?: unknown }).payout !== undefined) (fresh as { payout?: unknown }).payout = (x as { payout?: unknown }).payout;
          // The salary's own OT has its own ticks: a change of the bill's ticks never reaches the guard's OT.
          if (next.ot && section === "components") (fresh as ResourceComponent).includeInOt = (x as ResourceComponent).includeInOt;
          const f = lineFingerprint(fresh);
          if (f === link) return [x];
          links.set(k, f);
          touched = true;
          return [fresh];
        });
        if (touched) { (next as Record<string, unknown>)[section] = synced; changed = true; }
      }
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [components, benefits, deductions, employerContributions]);
  const salaryTick = (section: SalarySection, l: ResourceComponent | BenefitItem) =>
    showSalaryTick ? (
      <td className="px-2 py-1.5 text-center" data-label="In salary">
        <input
          type="checkbox"
          className="h-4 w-4 cursor-pointer accent-sky-600 disabled:cursor-default"
          checked={inSalary(section, l)}
          disabled={!canEditSalary || (isMgmtFeeLine(l) && !inSalary(section, l))}
          onChange={(e) => setInSalary(section, l, e.target.checked)}
          aria-label={`Use ${standardPayItemName(l.name)} in the salary structure`}
          title={isMgmtFeeLine(l) && !inSalary(section, l) ? "Management fee is margin — billed to the client only, never a salary cost"
            : inSalary(section, l) ? "In the salary structure — untick to remove it there" : "Tick to copy into the salary structure (same formula)"}
        />
      </td>
    ) : null;
  const copyAllToSalary = () =>
    preserveDialogScroll(() =>
      setSalaryLines((prev) => {
        const all = salaryLinesFromBilling({ components, benefits, deductions, employerContributions }, () => true);
        salaryLinkRef.current = linkSalaryLines(all, payKey);
        return prev?.ot ? { ...all, ot: prev.ot } : all;
      }),
    );

  const dayBaseHint = (p: { method: string; fixedDays?: number | null; weeklyOffTopUp?: boolean }) =>
    p.weeklyOffTopUp
      ? p.method === "actual_minus_days"
        ? `Days minus ${p.fixedDays ?? 4} (30 → 26, 31 → 27); a month with 5 Sundays gets 1 Sunday as P; above that = OT`
        : `Fixed ${p.fixedDays ?? 26} days; in a short month Sundays fill up to ${p.fixedDays ?? 26} (reliever's Sunday = Extra Duty)`
      : p.method === "fixed_days"
      ? `Fixed ${p.fixedDays ?? 26} days`
      : p.method === "fixed_annual_average"
        ? "Fixed 30.4166 days"
        : p.method === "actual_minus_weekly_off"
          ? "Actual − weekly off"
          : p.method === "actual_minus_days"
            ? `Actual days − ${p.fixedDays ?? 0} (31-day month = ${31 - (p.fixedDays ?? 0)}, 30-day = ${30 - (p.fixedDays ?? 0)})`
            : "Actual days in month";
  const costOptionHint = (c: CostComponentOption) =>
    (c.description
      ? c.description
      : hasConfiguredFormula(c) || c.calcType === "percentage"
        ? previewLineHint(c as unknown as BenefitItem).replace(/^@ /, "")
        : c.amount != null && c.amount > 0
          ? `Fixed ₹${c.amount.toLocaleString("en-IN")}`
          : "Fixed amount (manual)") + (!c.description && c.state && c.state !== "N/A" ? ` · ${c.state}` : "");
  const lineRuleText = (b: BenefitItem) =>
    hasConfiguredFormula(b)
      ? describeFormulaItem(b)
      : b.calcType === "percentage"
        ? isStatutoryEsi(b)
          ? `${b.percentage}% · ${ESI_CONTRACT_NOTE}`
          : `${b.percentage}% of ${normalizeBaseComponents(b.baseComponents).map((x, i) => (i === 0 ? x.label : `${x.operator} ${x.label}`)).join(" ") || "—"}${b.capAmount ? ` · cap ₹${b.capAmount.toLocaleString("en-IN")}` : ""}`
        : /management\s*fee/i.test(b.name)
          ? "Prorated by T Days"
          : "Fixed amount";
  const gridPicker = (o: {
    open: boolean; setOpen: (v: boolean) => void; query: string; setQuery: (v: string) => void;
    placeholder: string; empty: string; label: string; keyStr?: string;
    items: { id: string; title: string; hint?: string }[]; onPick: (id: string) => void;
  }) => (
    <Popover open={o.open} onOpenChange={o.setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs">
          <Plus className="mr-1 h-3.5 w-3.5" /> {o.label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="end" onOpenAutoFocus={(e) => e.preventDefault()}>
        <Command key={o.keyStr} shouldFilter={false}>
          <CommandInput autoFocus placeholder={o.placeholder} value={o.query} onValueChange={o.setQuery} />
          <CommandList className="max-h-64 overflow-y-auto overscroll-contain" onWheel={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()}>
            <CommandEmpty>{o.empty}</CommandEmpty>
            <CommandGroup>
              {o.items.map((it) => (
                <CommandItem key={it.id} value={`${it.title} ${it.id}`} onSelect={() => o.onPick(it.id)}>
                  <div className="flex flex-col">
                    <span className="text-sm">{it.title}</span>
                    {it.hint ? <span className="text-[11px] text-muted-foreground">{it.hint}</span> : null}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
  const gridTotalRow = (t: { label: string; value: number; roundKey: string; strong?: boolean }) => (
    <tr className={cn("border-b border-blue-500/20", t.strong ? "bg-blue-500/20" : "bg-blue-500/10")} data-total-row>
      {showSalaryTick ? <td /> : null}
      <td className="px-3 py-2">
        <div className={cn("flex items-center gap-2 text-xs uppercase tracking-wider text-blue-700 dark:text-blue-300", t.strong ? "font-bold" : "font-semibold")}>
          {t.label}
          {rateOnly ? null : <RoundOffToggle
            on={!!roundTotals[t.roundKey]}
            label={t.label}
            onToggle={() => preserveDialogScroll(() => setRoundTotals((p) => ({ ...p, [t.roundKey]: !p[t.roundKey] })))}
          />}
        </div>
      </td>
      <td className={cn("px-3 py-2 text-right tabular-nums text-foreground", t.strong ? "font-bold" : "font-semibold")}>{fmtGrid(t.value)}</td>
      <td />
    </tr>
  );

  const content = (
        <div className="space-y-4 py-2">
          {/* Role — who and how many */}
          <div className="grid gap-4 sm:grid-cols-3">
            {!isWages && (<>
            <Field label="Designation *">
              <Popover open={designationOpen} onOpenChange={setDesignationOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    role="combobox"
                    disabled={rateOnly}
                    className="h-10 w-full justify-between rounded-lg font-normal"
                  >
                    {selectedDesignation ? (
                      <span className="truncate">
                        {selectedDesignation.name}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Select…</span>
                    )}
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  className="w-[--radix-popover-trigger-width] p-0"
                  align="start"
                  onWheel={(e) => e.stopPropagation()}
                  onTouchMove={(e) => e.stopPropagation()}
                >
                  <Command shouldFilter={false}>
                    <CommandInput
                      autoFocus
                      placeholder="Search designation…"
                      value={designationQuery}
                      onValueChange={setDesignationQuery}
                    />
                    <CommandList className="max-h-64 overflow-y-auto overscroll-contain" onWheel={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()}>
                      <CommandEmpty>No designation found.</CommandEmpty>
                      <CommandGroup>
                        {filteredDesignations.map((d) => (
                          <CommandItem
                            key={d.id}
                            value={`${d.code} ${d.name} ${d.id}`}
                            onSelect={() => {
                              setDesignationId(d.id);
                              setDesignationQuery("");
                              setDesignationOpen(false);
                            }}
                          >
                            <Check
                              className={cn(
                                "mr-2 h-4 w-4",
                                designationId === d.id
                                  ? "opacity-100"
                                  : "opacity-0",
                              )}
                            />
                            <div className="flex flex-col">
                              <span className="text-sm">{d.name}</span>
                              {d.code && (
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  {d.code}
                                </span>
                              )}
                            </div>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </Field>

            {!rateOnly ? (<>
            <Field label="Service Type *">
              <SearchSelect
                value={serviceTypeId}
                onChange={setServiceTypeId}
                options={serviceTypes.map((s) => ({ value: s.id, label: s.name }))}
                placeholder="Select"
                searchPlaceholder="Search service type…"
                emptyText="No service type found."
              />
            </Field>

            <Field label="Agreed Deployment * (0 = rate only)">
              <Input
                type="number"
                min={0}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </Field>
            </>) : null}

            </>)}
            <Field label="Shift Hours *">
              <Select value={shiftHours} onValueChange={setShiftHours}>
                <SelectTrigger className="h-10 rounded-lg">
                  <SelectValue placeholder="Select shift" />
                </SelectTrigger>
                <SelectContent>
                  <DutyHoursSelectItems current={shiftHours} />
                </SelectContent>
              </Select>
            </Field>
          </div>

          {!isWages && !rateOnly && experienceBandLoaded ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Rate by experience">
                <Select value={experienceBand || "__none"} onValueChange={(v) => setExperienceBand(v === "__none" ? "" : (v as "regular" | "increment"))}>
                  <SelectTrigger className="h-10 rounded-lg"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none">Not by experience</SelectItem>
                    <SelectItem value="regular">Regular (up to the contract's months of service)</SelectItem>
                    <SelectItem value="increment">Increment (after that)</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {experienceBand ? (
                <Field label={experienceBand === "regular" ? "Increment designation of this post" : "Regular designation of this post"}>
                  <SearchSelect
                    value={experiencePairDesignationId}
                    onChange={setExperiencePairDesignationId}
                    options={designations.filter((d) => d.id !== designationId).map((d) => ({ value: d.id, label: d.name }))}
                    placeholder="Pick the paired designation"
                    searchPlaceholder="Search designation…"
                    emptyText="No designation found."
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Used only when the contract's "Rates by experience" switch is on: attendance moves to the paired designation by each employee's joining date.
                  </p>
                </Field>
              ) : null}
            </div>
          ) : null}


          {!isWages && !rateOnly && (
          <Field label="Access role">
            <SearchSelect
              value={roleKey || "__none"}
              onChange={(v) => setRoleKey(v === "__none" ? "" : v)}
              options={[
                { value: "__none", label: "— None —" },
                ...rolesList.map((r) => ({ value: r.key, label: r.name })),
              ]}
              placeholder="Access role in Radiant (optional)"
              searchPlaceholder="Search role…"
              emptyText="No role found."
            />
          </Field>


          )}

          {/* Key figures: billing (invoice) · salary (payroll) · margin */}
          {!isWages ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {([
                { label: "Billing gross", value: summaryGross },
                { label: "Billing CTC", value: summaryTotalCtc },
                { label: "Final billing rate", value: summaryFinal, tone: "billing" },
                { label: "Salary gross", value: salaryGross },
                { label: "Net pay", value: salaryNet },
                { label: "Salary cost", value: salaryCost, tone: "salary" },
                // Reliever charges are paid to relievers (a cost), so margin = management fee + any salary saving.
                { label: "Margin", value: Math.round((summaryFinal - salaryCost - summaryReliever) * 100) / 100, margin: true },
              ] as { label: string; value: number; tone?: "billing" | "salary"; margin?: boolean }[]).map((t) => (
                <div
                  key={t.label}
                  className={cn(
                    "min-h-[3.75rem] rounded-xl border px-3 py-2",
                    t.tone === "billing" ? "border-primary/40 bg-primary/5" : t.tone === "salary" ? "border-sky-500/40 bg-sky-500/5" : "border-border bg-card",
                    t.margin && (t.value < 0 ? "border-destructive/50 bg-destructive/10" : "border-emerald-500/40 bg-emerald-500/5"),
                  )}
                >
                  <div className="truncate text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{t.label}</div>
                  <div className="mt-0.5 text-base font-bold tabular-nums text-foreground">₹{fmtGrid(t.value)}</div>
                  {t.margin && summaryFinal > 0 ? <div className="text-[10px] text-muted-foreground">{fmtMargin(marginOnBill(summaryFinal, t.value))} of billing{summaryReliever > 0 ? " · reliever is cost" : ""}</div> : null}
                </div>
              ))}
            </div>
          ) : null}

          {salaryWarnings.length > 0 ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-100">
              <ul className="list-disc space-y-0.5 pl-4">
                {salaryWarnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            </div>
          ) : null}

          {/* Two structures side by side: Billing (invoice) and Salary (payroll) — no link between them */}
          <div className={cn("grid items-start gap-4", !isWages && "xl:grid-cols-2")}>
          <section className={cn("min-w-0 overflow-hidden rounded-2xl border bg-card shadow-sm", isWages ? "border-border" : "border-blue-500/40")} data-billing-structure data-structure="billing">
            {!isWages ? (
              <header className="space-y-2 border-b border-blue-500/30 border-t-4 border-t-blue-500 bg-blue-500/[0.06] px-4 py-3" data-structure-header>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">Billing</span>
                    Billing structure
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">The invoice bills this. Payroll never reads it.</div>
                </div>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <SearchSelect
                    className="h-8 text-xs"
                    value={billingDayBaseId}
                    onChange={(value) => { setBillingDayBaseId(value); if (!value) setInvoicePresentCap(false); }}
                    options={billingDayBases.map((p) => ({ value: p.id, label: p.name, hint: dayBaseHint(p), highlight: p.weeklyOffTopUp ? (p.method === "actual_minus_days" ? "5th Sunday as P" : "Sunday top-up") : undefined }))}
                    placeholder="Billing days: same as payroll"
                    searchPlaceholder="Search billing-days rule…"
                    emptyText="No billing-days rule found."
                  />
                  {rateOnly ? null : <label className="flex items-center gap-2 text-[11px] text-muted-foreground" title="Limit invoice Present duties to Billing Days × contract strength">
                    Present limit
                    <Switch
                      aria-label="Limit invoice Present duties by Billing Days times contract strength"
                      checked={invoicePresentCap}
                      disabled={!billingDayBaseId || readOnly}
                      onCheckedChange={setInvoicePresentCap}
                    />
                  </label>}
                </div>
                {showWo ? <WeeklyOffSwitch side="billing" checked={billingWoPaid} onChange={setBillingWoPaid} whole={contractWoPaid} disabled={readOnly} base={billingDayBases.find((b) => b.id === billingDayBaseId) ?? payrollDayBases.find((b) => b.id === payrollDayBaseId)} /> : null}
                <StructureProofs resourceId={initial?.id} kind="billing" canEdit={!readOnly} compact />
              </header>
            ) : null}
          <div className="min-w-0">
            {/* Fixed columns: the table always fits its panel (long names/formulas end in "…"), never scrolls sideways. */}
            <table className="w-full table-fixed border-collapse text-sm" data-rate-grid>
              <colgroup>
                {showSalaryTick ? <col className="w-24" /> : null}
                <col />
                <col className="w-[13.5rem]" />
                <col className="w-28" />
              </colgroup>
              <thead>
                {showSalaryTick ? (
                  <tr className="border-b border-border text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="px-0 py-1.5 text-center font-semibold text-emerald-700 dark:text-emerald-300" title="Ticked lines are copied into the salary structure">Salary</th>
                    <th className="px-3 py-1.5 text-left font-semibold">Component</th>
                    <th className="px-3 py-1.5 text-right font-semibold">Monthly amount</th>
                    <th />
                  </tr>
                ) : null}
                {isWages ? (
                  <tr className="border-b border-border">
                    <td colSpan={3} className="px-3 py-2">
                      <SearchSelect
                        className="h-8 max-w-sm text-xs"
                        value={payrollDayBaseId}
                        onChange={setPayrollDayBaseId}
                        options={payrollDayBases.map((p) => ({ value: p.id, label: p.name, hint: dayBaseHint(p), highlight: p.weeklyOffTopUp ? (p.method === "actual_minus_days" ? "5th Sunday as P" : "Sunday top-up") : undefined }))}
                        placeholder="Payroll days (required)"
                        searchPlaceholder="Search payroll-days rule…"
                        emptyText="No payroll-days rule found."
                      />
                    </td>
                  </tr>
                ) : null}
              </thead>

              {/* ── Earnings ─────────────────────────────────────────── */}
              <tbody>
                <tr className="bg-muted/40" data-section-row>
                  <td colSpan={gridCols} className="px-3 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Earnings</span>
                      {!readOnly ? gridPicker({
                        open: allowancePickerOpen, setOpen: setAllowancePickerOpen, query: allowanceQuery, setQuery: setAllowanceQuery,
                        placeholder: "Search allowance…", empty: "No more allowances.", label: "Add earning",
                        items: filteredAvailableExtras.map((a) => ({ id: a.id, title: standardPayItemName(a.shortName || a.displayName || a.name), hint: a.name })),
                        onPick: (id) => { const a = availableExtras.find((x) => x.id === id); if (a) addComponent(a); },
                      }) : null}
                    </div>
                  </td>
                </tr>
                {components.length === 0 ? (
                  <tr><td colSpan={gridCols} className="px-3 py-4 text-center text-xs text-muted-foreground">No earnings yet — add Basic, DA, HRA…</td></tr>
                ) : null}
                {components.map((c, ci) => {
                  const name = standardPayItemName(c.name);
                  const fKey = `cf-${c.allowanceId}-${ci}`;
                  return (
                    <Fragment key={`c-${c.allowanceId}-${ci}`}>
                    <tr className="border-b border-border/60 hover:bg-muted/20" data-line-row>
                      {salaryTick("components", c)}
                      <td data-label="Component" className="px-3 py-1.5">
                        <div className="truncate font-medium text-foreground" title={name}>{name}</div>
                        {hasConfiguredFormula(c) ? (
                          <div className="truncate font-mono text-[10px] text-muted-foreground" title={readableFormula(c)}>{readableFormula(c)}</div>
                        ) : (
                          <div className="truncate text-[10px] text-muted-foreground">Fixed amount</div>
                        )}
                        {!readOnly ? <MoveToSelect current="components" label={name} onMove={(to) => moveBillingLine("components", c, to)} /> : null}
                      </td>
                      <td data-label="Amount" className="px-3 py-1.5">
                        <div className="flex items-center justify-end gap-1.5">
                          <RoundOffToggle on={!!c.roundOff} label={name} onToggle={() => toggleComponentRoundOff(c)} />
                          <DecimalAmountInput value={c.amount} className="h-8 w-28" onValueChange={(amount) => updateAmount(c, amount)} />
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        {!readOnly ? (
                          <div className="flex items-center justify-end gap-1 [&>*]:shrink-0">
                            <button type="button" onClick={() => setRuleEditKey((k) => (k === fKey ? null : fKey))} className={cn("grid h-7 w-7 place-items-center rounded-full", ruleEditKey === fKey ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary hover:bg-primary/20")} title="Edit formula" aria-label={`Edit formula for ${name}`}>
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            {c.contractOverride ? (
                              <button type="button" onClick={() => resetComponentLine(c)} className="grid h-7 w-7 place-items-center rounded-full bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300" title="Edited on this contract — reset to the master formula" aria-label={`Reset ${name} to master`}>
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            ) : null}
                            <GridMoveButtons label={name} onUp={() => setComponents((p) => moveLine(p, c, -1))} onDown={() => setComponents((p) => moveLine(p, c, 1))} />
                            <button type="button" onClick={() => removeComponent(c)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`}>
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                    {ruleEditKey === fKey ? (
                      <tr className="border-b border-border/60 bg-muted/10">
                        <td colSpan={gridCols} className="px-3 py-2">
                          <FormulaBox
                            label={name}
                            initial={hasConfiguredFormula(c) ? readableFormula(c) : String(c.amount ?? "")}
                            varNames={Array.from(new Set(components.filter((x) => x !== c).map((x) => slugifyVar(x.name)).filter(Boolean)))}
                            onCancel={() => setRuleEditKey(null)}
                            onApply={(f) => preserveDialogScroll(() => { setComponents((prev) => prev.map((x) => (x === c ? { ...x, formulaMode: "advanced", formulaExpression: f, contractOverride: false } : x))); setRuleEditKey(null); })}
                          />
                        </td>
                      </tr>
                    ) : null}
                    </Fragment>
                  );
                })}
                {benefits.map((b, bi) => {
                  if (isBillingAddOn(b)) return null;
                  const name = standardPayItemName(b.name);
                  return (
                    <tr key={`b-${b.costComponentId}-${bi}`} className="border-b border-border/60 hover:bg-muted/20" data-line-row>
                      {salaryTick("benefits", b)}
                      <td data-label="Component" className="px-3 py-1.5">
                        <div className="truncate font-medium text-foreground" title={name}>{name}</div>
                        <div className="truncate text-[10px] text-muted-foreground">{describeFormulaItem(b)}</div>
                        {!readOnly ? <MoveToSelect current="components" label={name} onMove={(to) => moveBillingLine("benefits", b, to)} /> : null}
                      </td>
                      <td data-label="Amount" className="px-3 py-1.5">
                        <div className="flex items-center justify-end">
                          <DecimalAmountInput value={Number(b.amount) || 0} className="h-8 w-28" onValueChange={(amount) => updateBenefitAmount(b, amount)} />
                        </div>
                      </td>
                      <td className="px-2 py-1.5">
                        {!readOnly ? (
                          <div className="flex items-center justify-end gap-1 [&>*]:shrink-0">
                            <GridMoveButtons label={name} onUp={() => setBenefits((p) => moveLine(p, b, -1, (x) => !isBillingAddOn(x)))} onDown={() => setBenefits((p) => moveLine(p, b, 1, (x) => !isBillingAddOn(x)))} />
                            <button type="button" onClick={() => removeBenefit(b)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`}>
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
                {gridTotalRow({ label: "Gross", value: summaryGross, roundKey: "gross" })}
              </tbody>

              {/* ── Deductions (employee — paid out of salary, not billed) ── */}
              <tbody>
                <tr className="bg-muted/40" data-section-row>
                  <td colSpan={gridCols} className="px-3 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                        Deductions <span className="font-normal normal-case tracking-normal">· from the employee, not billed</span>
                      </span>
                      {!readOnly ? gridPicker({
                        open: deductionPickerOpen, setOpen: setDeductionPickerOpen, query: deductionQuery, setQuery: setDeductionQuery,
                        placeholder: "Which deduction would you like to add?", empty: "No more components.", label: "Add deduction", keyStr: deductionOptionsKey,
                        items: filteredAvailableDeductions.map((c) => ({ id: c.id, title: standardPayItemName(c.name), hint: costOptionHint(c) })),
                        onPick: (id) => { const c = availableDeductions.find((x) => x.id === id); if (c) addDeduction(c); },
                      }) : null}
                    </div>
                  </td>
                </tr>
                {deductions.length === 0 ? (
                  <tr><td colSpan={gridCols} className="px-3 py-3 text-center text-xs text-muted-foreground">No deductions — add PF, ESIC, PT, LWF…</td></tr>
                ) : null}
                {deductions.map((b, bi) => {
                  const name = standardPayItemName(b.name);
                  const key = `d-${b.costComponentId}-${bi}`;
                  const shown = round2Display(!(b.calcType === "fixed" && !hasConfiguredFormula(b)) && isStatutoryEsi(b) ? esiEmployeeAmount : Number(b.amount) || 0);
                  const amountInput = (
                    <div className="flex items-center justify-end gap-1.5">
                      <RoundOffToggle on={!!b.roundOff} label={name} onToggle={() => toggleDeductionRoundOff(b)} />
                      <DecimalAmountInput value={shown} className="h-8 w-28" onValueChange={(amount) => updateDeductionAmount(b, amount)} />
                    </div>
                  );
                  return (
                    <Fragment key={key}>
                      <tr className="border-b border-border/60 hover:bg-muted/20" data-line-row>
                        {salaryTick("deductions", b)}
                        <td data-label="Component" className="px-3 py-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="min-w-0 truncate font-medium text-foreground" title={name}>{name}</span>
                            {b.state && b.state !== "N/A" ? <span className="rounded bg-secondary px-1 text-[9px] uppercase tracking-wider text-muted-foreground">{b.state}</span> : null}
                            {b.contractOverride ? <ContractOverrideBadge /> : null}
                          </div>
                          {!readOnly ? <MoveToSelect current="deductions" label={name} onMove={(to) => moveBillingLine("deductions", b, to)} /> : null}
                          <div className="truncate text-[10px] text-muted-foreground" title={hasConfiguredFormula(b) ? String(b.formulaExpression ?? "") : undefined}>{lineRuleText(b)}</div>
                        </td>
                        <td data-label="Amount" className="px-3 py-1.5 text-right">{amountInput}</td>
                        <td className="px-2 py-1.5">
                          {!readOnly ? (
                            <div className="flex items-center justify-end gap-1 [&>*]:shrink-0">
                              <LineRuleActions
                                editing={ruleEditKey === key}
                                onToggle={() => setRuleEditKey((k) => (k === key ? null : key))}
                                showReset={!!b.contractOverride}
                                onReset={() => resetDeductionLine(b)}
                                label={name}
                              />
                              <GridMoveButtons label={name} onUp={() => setDeductions((p) => moveLine(p, b, -1))} onDown={() => setDeductions((p) => moveLine(p, b, 1))} />
                              <button type="button" onClick={() => removeDeduction(b)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`}>
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                      {ruleEditKey === key ? (
                        <tr className="border-b border-border/60 bg-muted/10">
                          <td colSpan={gridCols} className="px-3 py-2">
                            <LineRuleEditor item={b} componentNames={components.map((x) => x.name)} onApply={(next) => applyDeductionLineRule(b, next)} onCancel={() => setRuleEditKey(null)} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
                {gridTotalRow({ label: "Total deductions", value: summaryDeductions, roundKey: "deductions" })}
                {gridTotalRow({ label: "Net pay", value: summaryNetPayable, roundKey: "net", strong: true })}
              </tbody>

              {/* ── Employer contributions ─────────────────────────────── */}
              <tbody>
                <tr className="bg-muted/40" data-section-row>
                  <td colSpan={gridCols} className="px-3 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                        Employer contributions <span className="font-normal normal-case tracking-normal">· billed · salary = actually paid</span>
                      </span>
                      {!readOnly ? gridPicker({
                        open: employerPickerOpen, setOpen: setEmployerPickerOpen, query: employerQuery, setQuery: setEmployerQuery,
                        placeholder: "Which contribution would you like to add?", empty: "No more components.", label: "Add contribution", keyStr: employerOptionsKey,
                        items: filteredAvailableEmployer.map((c) => ({ id: c.id, title: standardPayItemName(c.name), hint: costOptionHint(c) })),
                        onPick: (id) => { const c = availableEmployer.find((x) => x.id === id); if (c) addEmployerContribution(c); },
                      }) : null}
                    </div>
                  </td>
                </tr>
                {employerContributions.filter((b) => !isBillingAddOn(b)).length === 0 ? (
                  <tr><td colSpan={gridCols} className="px-3 py-3 text-center text-xs text-muted-foreground">No employer contributions — add ER PF, ER ESIC, Bonus, Gratuity…</td></tr>
                ) : null}
                {employerContributions.map((b, bi) => {
                  if (isBillingAddOn(b)) return null;
                  const name = standardPayItemName(b.name);
                  const key = `e-${b.costComponentId}-${bi}`;
                  const shown = round2Display(!(b.calcType === "fixed" && !hasConfiguredFormula(b)) && isStatutoryEsi(b) ? esiEmployerAmount : Number(b.amount) || 0);
                  return (
                    <Fragment key={key}>
                      <tr className="border-b border-border/60 hover:bg-muted/20" data-line-row>
                        {salaryTick("employerContributions", b)}
                        <td data-label="Component" className="px-3 py-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="min-w-0 truncate font-medium text-foreground" title={name}>{name}</span>
                            {b.state && b.state !== "N/A" ? <span className="rounded bg-secondary px-1 text-[9px] uppercase tracking-wider text-muted-foreground">{b.state}</span> : null}
                            {b.contractOverride ? <ContractOverrideBadge /> : null}
                          </div>
                          {!readOnly ? <MoveToSelect current="employerContributions" label={name} onMove={(to) => moveBillingLine("employerContributions", b, to)} /> : null}
                          <div className="truncate text-[10px] text-muted-foreground" title={hasConfiguredFormula(b) ? String(b.formulaExpression ?? "") : undefined}>{lineRuleText(b)}</div>
                        </td>
                        <td data-label="Amount" className="px-3 py-1.5">
                          <div className="flex items-center justify-end gap-1.5">
                            <RoundOffToggle on={!!b.roundOff} label={name} onToggle={() => toggleEmployerRoundOff(b)} />
                            <DecimalAmountInput value={shown} className="h-8 w-28" onValueChange={(amount) => updateEmployerAmount(b, amount)} />
                          </div>
                        </td>
                        <td className="px-2 py-1.5">
                          {!readOnly ? (
                            <div className="flex items-center justify-end gap-1 [&>*]:shrink-0">
                              <LineRuleActions
                                editing={ruleEditKey === key}
                                onToggle={() => setRuleEditKey((k) => (k === key ? null : key))}
                                showReset={!!b.contractOverride}
                                onReset={() => resetEmployerLine(b)}
                                label={name}
                              />
                              <GridMoveButtons label={name} onUp={() => setEmployerContributions((p) => moveLine(p, b, -1, (x) => !isBillingAddOn(x)))} onDown={() => setEmployerContributions((p) => moveLine(p, b, 1, (x) => !isBillingAddOn(x)))} />
                              <button type="button" onClick={() => removeEmployerContribution(b)} className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${name}`}>
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                      {ruleEditKey === key ? (
                        <tr className="border-b border-border/60 bg-muted/10">
                          <td colSpan={gridCols} className="px-3 py-2">
                            <LineRuleEditor item={b} componentNames={components.map((x) => x.name)} onApply={(next) => applyEmployerLineRule(b, next)} onCancel={() => setRuleEditKey(null)} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
                {gridTotalRow({ label: "Employer contribution", value: summaryEmployer, roundKey: "employer" })}
                {gridTotalRow({ label: "Total CTC", value: summaryTotalCtc, roundKey: "ctc", strong: true })}
              </tbody>

              {/* ── Billing add-ons (after CTC, billing only) ─────────────── */}
              {!isWages ? (
                <tbody>
                  <tr className="bg-muted/40" data-section-row>
                    <td colSpan={gridCols} className="px-3 py-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                        Billing add-ons <span className="font-normal normal-case tracking-normal">· after Total CTC, billing only</span>
                      </span>
                    </td>
                  </tr>
                  {([
                    { kind: "reliever" as const, label: "Reliever charges", masters: relieverMasters, selected: selectedRelieverId },
                    { kind: "mgmt" as const, label: "Management fee", masters: mgmtFeeMasters, selected: selectedMgmtFeeId },
                  ]).map((cfg) => {
                    const item = employerContributions.find((b) => (cfg.kind === "reliever" ? isRelieverLine(b) : isMgmtFeeLine(b)));
                    const key = `addon-${cfg.kind}`;
                    return (
                      <Fragment key={cfg.kind}>
                        <tr className="border-b border-border/60 hover:bg-muted/20" data-line-row>
                          {showSalaryTick ? (item ? salaryTick("employerContributions", item) : <td className="w-10" />) : null}
                          <td data-label="Component" className="px-3 py-1.5">
                            <div className="font-medium text-foreground">{cfg.label}</div>
                            <SearchSelect
                              className="mt-1 h-8 max-w-xs text-xs"
                              value={cfg.selected || "__none__"}
                              onChange={(v) => setBillingAddOn(cfg.kind, v)}
                              options={[
                                { value: "__none__", label: "Not applicable" },
                                ...cfg.masters.map((c) => ({ value: c.id, label: c.name, hint: c.code ?? undefined })),
                                { value: cfg.kind === "mgmt" ? CUSTOM_MANAGEMENT_FEE_ID : CUSTOM_RELIEVER_ID, label: "Custom amount" },
                              ]}
                              placeholder={`Select ${cfg.label.toLowerCase()}`}
                              searchPlaceholder={`Search ${cfg.label.toLowerCase()}…`}
                              emptyText="Nothing found."
                            />
                            {item ? <div className="mt-0.5 truncate text-[10px] text-muted-foreground">{describeFormulaItem(item)}</div> : null}
                            {(() => {
                              const placed = placedAddOn(cfg.kind);
                              if (placed) {
                                return (
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                                    <span className="rounded-full bg-primary/10 px-2 py-0.5 font-semibold text-primary">Placed in {PLACE_LABEL[placed.place]}</span>
                                    {!readOnly ? <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={() => returnAddOn(cfg.kind)}>Move back to add-ons</button> : null}
                                    {cfg.kind === "reliever" && placed.place !== "deductions" && employerContributions.some((b) => isMgmtFeeLine(b) && /reliev/i.test(String(b.formulaExpression ?? "")))
                                      ? <div className="w-full text-[11px] font-medium text-amber-700 dark:text-amber-300">The management fee formula still adds Reliever Charges on top of Total CTC, which now already includes it — edit the fee formula (✎) if it should count once.</div>
                                      : null}
                                  </div>
                                );
                              }
                              if (!item || readOnly) return null;
                              return (
                                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                  <span>Place in</span>
                                  <select
                                    className="h-7 rounded-md border border-border bg-background px-1.5 text-[11px] text-foreground"
                                    value=""
                                    aria-label={`Place ${cfg.label} in another section`}
                                    onChange={(e) => { const v = e.target.value as AddOnPlace | ""; if (v) placeAddOn(cfg.kind, v); }}
                                  >
                                    <option value="">Billing add-on (after Total CTC)</option>
                                    <option value="earnings">Earnings — counts in gross</option>
                                    <option value="employer">Employer contributions</option>
                                    <option value="deductions">Deductions</option>
                                  </select>
                                </div>
                              );
                            })()}
                          </td>
                          <td data-label="Amount" className="px-3 py-1.5">
                            {item ? (
                              <div className="flex items-center justify-end gap-1.5">
                                <RoundOffToggle on={!!item.roundOff} label={cfg.label} onToggle={() => toggleAddOnRoundOff(cfg.kind)} />
                                {!isComputedLine(item) ? (
                                  <DecimalAmountInput
                                    value={Number(item.roundOff ? item.unroundedAmount ?? item.amount : item.amount) || 0}
                                    className="h-8 w-28"
                                    onValueChange={(amount) => updateEmployerAmount(item, Math.max(0, amount))}
                                  />
                                ) : (
                                  <span className="min-w-[5.5rem] px-2 text-right text-sm tabular-nums">{fmtGrid(liveAddOnAmount(cfg.kind, item))}</span>
                                )}
                              </div>
                            ) : (
                              <div className="text-right text-xs text-muted-foreground">—</div>
                            )}
                          </td>
                          <td className="px-2 py-1.5">
                            {item && !readOnly ? (
                              <div className="flex items-center justify-end gap-1 [&>*]:shrink-0">
                                {item.contractOverride ? <ContractOverrideBadge /> : null}
                                <LineRuleActions
                                  editing={ruleEditKey === key}
                                  onToggle={() => setRuleEditKey((k) => (k === key ? null : key))}
                                  showReset={!!item.contractOverride && cfg.masters.some((m) => m.id === item.costComponentId)}
                                  onReset={() => resetEmployerLine(item)}
                                  label={cfg.label}
                                />
                              </div>
                            ) : null}
                          </td>
                        </tr>
                        {item && ruleEditKey === key ? (
                          <tr className="border-b border-border/60 bg-muted/10">
                            <td colSpan={gridCols} className="px-3 py-2">
                              <LineRuleEditor
                                key={`${cfg.kind}-${item.costComponentId}`}
                                item={item}
                                componentNames={[...components.map((x) => x.name), ...benefits.filter((x) => !isBillingAddOn(x)).map((x) => x.name)]}
                                billingAddOn
                                onApply={(next) => applyEmployerLineRule(item, next)}
                                onCancel={() => setRuleEditKey(null)}
                              />
                            </td>
                          </tr>
                        ) : null}
                        {cfg.kind === "reliever"
                          ? gridTotalRow({ label: "Billing rate", value: summaryBillingRate, roundKey: "billing" })
                          : null}
                      </Fragment>
                    );
                  })}
                  <tr className="border-t-2 border-blue-500/50 bg-blue-500/25" data-total-row>
                    {showSalaryTick ? <td /> : null}
                    <td className="px-3 py-2 font-semibold text-foreground">
                      <div className="flex items-center gap-2">
                        Final billing rate
                        <RoundOffToggle on={roundOffFinal} label="Final billing rate" onToggle={() => preserveDialogScroll(() => setRoundOffFinal((v) => !v))} />
                      </div>
                      {roundOffFinal && summaryFinal !== summaryFinalRaw ? (
                        <div className="text-[10px] font-normal text-muted-foreground">exact ₹{fmtGrid(summaryFinalRaw)}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right text-base font-bold tabular-nums text-foreground">₹{fmtGrid(summaryFinal)}</td>
                    <td />
                  </tr>
                </tbody>
              ) : null}
            </table>
          </div>
          </section>

          {!isWages ? (
            <SalaryStructureCard
              value={salaryLines}
              settled={salarySettled}
              billing={{ components, benefits, deductions, employerContributions }}
              canEdit={canEditSalary}
              earningOptions={[...salaryEarningOptions, ...salaryAddOnEarningOptions]}
              deductionOptions={salaryDeductionOptions}
              employerOptions={salaryEmployerOptions}
              describe={(l) => ("costComponentId" in l ? lineRuleText(l as BenefitItem) : "Fixed amount")}
              onCopyAll={copyAllToSalary}
              addOnMasters={{ reliever: relieverMasters, mgmt: mgmtFeeMasters }}
              buildAddOn={(kind, id, previousAmount) => {
                if (id === "__none__") return null;
                if (id === CUSTOM_MANAGEMENT_FEE_ID || id === CUSTOM_RELIEVER_ID) {
                  const mgmt = kind === "mgmt";
                  return {
                    costComponentId: mgmt ? CUSTOM_MANAGEMENT_FEE_ID : CUSTOM_RELIEVER_ID,
                    name: mgmt ? "Custom Management Fee" : "Custom Reliever Charges",
                    calcType: "fixed", percentage: 0, baseComponents: [], capAmount: null, capFlatAmount: null,
                    amount: Number(previousAmount) || 0, state: "Custom fixed amount",
                    formulaMode: null, formulaExpression: null, formulaVersion: null,
                  } as BenefitItem;
                }
                const master = costComponents.find((c) => c.id === id);
                return master ? buildEmployerItem(master) : null;
              }}
              onChange={(next) => preserveDialogScroll(() => setSalaryLines(next))}
              header={
                <div className="space-y-2">
                  <SearchSelect
                    className="h-8 text-xs"
                    value={payrollDayBaseId}
                    onChange={setPayrollDayBaseId}
                    options={payrollDayBases.map((p) => ({ value: p.id, label: p.name, hint: dayBaseHint(p), highlight: p.weeklyOffTopUp ? (p.method === "actual_minus_days" ? "5th Sunday as P" : "Sunday top-up") : undefined }))}
                    placeholder="Payroll days (required)"
                    searchPlaceholder="Search payroll-days rule…"
                    emptyText="No payroll-days rule found."
                  />
                  {showWo ? <WeeklyOffSwitch side="salary" checked={salaryWoPaid} onChange={setSalaryWoPaid} whole={contractWoPaid} disabled={!canEditSalary} base={payrollDayBases.find((b) => b.id === payrollDayBaseId)} /> : null}
                  <StructureProofs resourceId={initial?.id} kind="salary" canEdit={canEditSalary} compact />
                </div>
              }
            />
          ) : null}
          </div>

          {/* OT (Extra Duty) rate: which pay lines OT is paid on, multiplier / fixed hourly / formula, invoice-only ED rules. Open by default so it is always found. */}
          <details open className="group rounded-xl border border-border bg-secondary/20">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5">
              <span>
                <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">OT (Extra Duty) rate &amp; invoice-only rules</span>
                <span className="ml-2 text-xs text-muted-foreground">
                  {salaryLines?.ot ? "Billing and salary separate · " : ""}ED on {otBasis === "components" ? "selected components" : otBasis === "gross" ? "Gross" : otBasis === "earned_gross" ? "Earned Gross" : otBasis === "hourly" ? "per-hour rate" : "custom formula"}
                  {otBasis !== "formula" && otBasis !== "hourly" ? ` × ${Number(otMultiplier) > 0 ? Number(otMultiplier) : 1}` : ""}
                  {invoiceDayRateFormula.trim() ? " · invoice day rate set" : ""}
                  {invoiceEdRateFormula.trim() ? " · invoice ED rate set" : ""}
                  {otEsi?.enabled ? " · ESI on ED" : ""}
                </span>
              </span>
              <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-3 px-1 pb-1">
          {!isWages && salaryLines ? (
            <OtSides
              separate={!!salaryLines.ot}
              onSeparate={separateOt}
              canEdit={canEditSalary}
              shiftHours={normShift(Number.parseInt(shiftHours, 10))}
              billing={{
                basis: otBasis, hourlyRate: otHourlyRate, hourlyEsic: otHourlyEsic, formula: invoiceEdRateFormula, dayFormula: invoiceDayRateFormula,
                monthly: otMonthlyBilling, days: otBillingDays, components,
              }}
              onBilling={(p) => {
                if (p.basis !== undefined) setOtBasis(p.basis);
                if (p.hourlyRate !== undefined) setOtHourlyRate(p.hourlyRate);
                if (p.hourlyEsic !== undefined) setOtHourlyEsic(p.hourlyEsic);
                if (p.formula !== undefined) setInvoiceEdRateFormula(p.formula);
              }}
              salary={salaryLines.ot ?? null}
              salaryComponents={salarySettled?.lines.components ?? salaryLines.components}
              salaryDays={otDivisorDays}
              onSalary={setSalaryOt}
              onSalaryTick={tickOwnSalaryOt}
            />
          ) : null}
          {/* Overtime basis — per-resource selection of wage components */}
          <div className="rounded-xl border border-border bg-secondary/30 p-3">
            {salaryLines?.ot ? <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">More invoice settings</h4> : null}
            <div className={cn("mb-2 flex flex-wrap items-center justify-between gap-2", salaryLines?.ot && "hidden")}>
              <div>
                <h4 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                  Extra Duty (ED)
                </h4>
                <p className="text-[11px] text-muted-foreground">
                  Pick which wage components form the ED base for this resource. All wage components are included by default — remove any that shouldn't be paid on extra duty.
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  disabled={components.length === 0}
                  onClick={() => setAllOtComponents(true)}
                >
                  Select all
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8"
                  disabled={components.length === 0}
                  onClick={() => setAllOtComponents(false)}
                >
                  Clear all
                </Button>
              </div>
            </div>

            {components.length === 0 ? (
              <div className="py-4 text-center text-xs text-muted-foreground">
                Add wage components first — extra duty is calculated from them.
              </div>
            ) : (
              <>
                {salaryLines?.ot ? null : otBasis !== "components" ? (
                  <div className="mb-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-[11px] text-muted-foreground">
                    ED is set to <b>{otBasis === "gross" ? "Gross (full month)" : otBasis === "earned_gross" ? "Earned Gross" : otBasis === "hourly" ? "Custom per-hour rate" : "Custom formula"}</b>, so the ticks below are not used. Choose <b>Selected components</b> in "ED on" to pay ED only on the ticked items.
                  </div>
                ) : components.every((c) => c.includeInOt === false) ? (
                  <div className="mb-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
                    No component is ticked — Extra Duty will pay ₹0 for this designation.
                  </div>
                ) : null}
                <div className={cn("grid gap-2 sm:grid-cols-3", otBasis !== "components" && "pointer-events-none opacity-40", salaryLines?.ot && "hidden")}>
                  {components.map((c, idx) => {
                    const on = c.includeInOt !== false;
                    return (
                      <button
                        key={`ot-${idx}-${c.name}`}
                        type="button"
                        onClick={() => toggleOtComponent(idx)}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors",
                          on
                            ? "border-primary/40 bg-primary/10"
                            : "border-border bg-card opacity-60",
                        )}
                        aria-pressed={on}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-foreground">
                            {standardPayItemName(c.name)}
                          </span>
                          <span className="block text-[11px] tabular-nums text-muted-foreground">
                            {Number(c.amount || 0).toFixed(2)}
                          </span>
                        </span>
                        {on ? (
                          <Check className="h-4 w-4 shrink-0 text-primary" />
                        ) : (
                          <Plus className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-end gap-x-6 gap-y-1 border-t border-border pt-3">
                  <span className={cn("text-[11px] text-muted-foreground", (otBasis === "hourly" || salaryLines?.ot) && "hidden")}>
                    {otBasis === "earned_gross" ? "ED per duty = Earned Gross (this month) ÷ payroll days × multiplier · " : ""}
                    ED per duty = {otBasis === "components" ? "ED base" : "Gross"} ÷ payroll days
                    {otDivisorDays ? ` (${otDivisorDays})` : ""}
                    {` × ${Number(otMultiplier) > 0 ? Number(otMultiplier) : 1}`}
                    {otDivisorDays ? ` = ${((otBaseTotal / otDivisorDays) * (Number(otMultiplier) > 0 ? Number(otMultiplier) : 1)).toFixed(2)}` : ""}
                  </span>
                  <label className={cn("items-center gap-2 text-xs font-semibold text-muted-foreground", salaryLines?.ot ? "hidden" : "flex")}>
                    ED on
                    <Select value={otBasis} onValueChange={(v) => preserveDialogScroll(() => setOtBasis(v as typeof otBasis))}>
                      <SelectTrigger className="h-8 w-44"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="components">Selected components</SelectItem>
                        <SelectItem value="gross">Gross (full month)</SelectItem>
                        <SelectItem value="earned_gross">Earned Gross</SelectItem>
                        <SelectItem value="formula">Custom formula</SelectItem>
                        <SelectItem value="hourly">Custom per-hour rate</SelectItem>
                      </SelectContent>
                    </Select>
                  </label>
                  {otBasis === "formula" && !salaryLines?.ot ? (
                    <div className="w-full space-y-2 rounded-lg border border-border bg-background p-2">
                      <div className="text-[11px] font-semibold text-muted-foreground">ED rate per duty =</div>
                      <Input
                        className="h-8 font-mono text-xs"
                        value={otFormula}
                        onChange={(e) => setOtFormula(e.target.value)}
                        placeholder="earned_gross / payroll_days * 2"
                      />
                      <div className="flex flex-wrap gap-1">
                        {[
                          ["Earned Gross ×2", "earned_gross / payroll_days * 2"],
                          ["Basic ×2", "basic / payroll_days * 2"],
                          ["Basic + DA ×2", "(basic + da) / payroll_days * 2"],
                          ["Full Gross ×1.5", "fixed_gross / payroll_days * 1.5"],
                        ].map(([label, f]) => (
                          <Button key={label} type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => setOtFormula(f)}>
                            {label}
                          </Button>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {[
                          ...components.map((c) => slugifyVar(c.name)).filter(Boolean),
                          "earned_gross", "fixed_gross", "payroll_days", "present",
                          "+", "-", "*", "/", "(", ")",
                        ].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
                          <button key={v} type="button" className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setOtFormula((f) => `${f.trimEnd()} ${v}`.trim())}>
                            {v}
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Tap a name to add it, or type. Component values are what the employee earned that month; fixed_gross is the full-month wages. Result is paid × ED days.
                      </p>
                    </div>
                  ) : null}
                  {otBasis === "hourly" && !salaryLines?.ot ? (
                    <div className="w-full space-y-2 rounded-lg border border-border bg-background p-2">
                      <div className="grid gap-2 sm:grid-cols-3">
                        <label className="space-y-1 text-[11px] font-semibold text-muted-foreground">
                          ED rate per hour (₹)
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            className="h-8"
                            value={otHourlyRate}
                            onChange={(e) => setOtHourlyRate(e.target.value)}
                            placeholder="134"
                          />
                        </label>
                        <label className="space-y-1 text-[11px] font-semibold text-muted-foreground">
                          ESIC per hour (₹)
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            className="h-8"
                            value={otHourlyEsic}
                            onChange={(e) => setOtHourlyEsic(e.target.value)}
                            placeholder="5"
                          />
                        </label>
                        <div className="space-y-1 text-[11px] font-semibold text-muted-foreground">
                          Billing rate per hour
                          <div className="flex h-8 items-center rounded-md border border-border bg-muted/50 px-3 text-sm font-semibold tabular-nums text-foreground">
                            ₹{((Number(otHourlyRate) || 0) + (Number(otHourlyEsic) || 0)).toFixed(2)}
                          </div>
                        </div>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Payroll pays the ED rate per hour for each Extra Duty hour (
                        {normShift(Number.parseInt(shiftHours, 10))} h duty = ₹
                        {((Number(otHourlyRate) || 0) * normShift(Number.parseInt(shiftHours, 10))).toFixed(2)}
                        ). The invoice bills ED rate + ESIC per hour.
                      </p>
                    </div>
                  ) : null}
                  {/* Not dated with a rate: changed on the role itself, so a revised rate does not offer it. */}
                  {rateOnly ? null : <div className="w-full space-y-2 rounded-lg border border-border bg-background p-2">
                    <div className="text-xs font-semibold text-foreground">Invoice day rate (agreed per-duty rate — invoice only, payroll unchanged)</div>
                    <Input
                      className="h-8 font-mono text-xs"
                      value={invoiceDayRateFormula}
                      onChange={(e) => setInvoiceDayRateFormula(e.target.value)}
                      placeholder="Blank = monthly billing ÷ billing days · e.g. the PO rate 545.24"
                    />
                    {invoiceDayRateFormula.trim() && !validateExpression(invoiceDayRateFormula).ok ? (
                      <p className="text-[11px] text-destructive">Formula is not valid.</p>
                    ) : null}
                    <p className="text-[11px] text-muted-foreground">
                      Use when the client pays a flat rate per duty (PO / work order). Every duty bills at this rate; pay lines, payroll and the billing divisor stay as they are. Same variables as the Extra Duty formula.
                    </p>
                  </div>}
                  <div className="w-full space-y-2 rounded-lg border border-border bg-background p-2">
                    <div className="text-xs font-semibold text-foreground">Invoice Extra Duty rate (invoice only — payroll unchanged)</div>
                    <Input
                      className="h-8 font-mono text-xs"
                      value={invoiceEdRateFormula}
                      onChange={(e) => setInvoiceEdRateFormula(e.target.value)}
                      placeholder="Blank = usual ED rate · e.g. round(monthly_billing / 26 * 2, 2)"
                    />
                    <div className="flex flex-wrap gap-1">
                      {[
                        ...components.map((c) => slugifyVar(c.name)).filter(Boolean),
                        "ot_wage", "monthly_billing", "billing_days", "round(", ", 2)",
                        "+", "-", "*", "/", "(", ")",
                      ].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
                        <button key={v} type="button" className="rounded border border-border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground" onClick={() => setInvoiceEdRateFormula((f) => `${f.trimEnd()} ${v}`.trim())}>
                          {v}
                        </button>
                      ))}
                    </div>
                    {invoiceEdRateFormula.trim() && !validateExpression(invoiceEdRateFormula).ok ? (
                      <p className="text-[11px] text-destructive">Formula is not valid.</p>
                    ) : null}
                    <p className="text-[11px] text-muted-foreground">
                      Per-duty Extra Duty billing rate. ot_wage = pay lines ticked for Extra Duty; monthly_billing = saved monthly billing; billing_days = this line's billing divisor; round(x, 2) rounds to paise.
                    </p>
                    {rateOnly ? null : <><label className="flex cursor-pointer items-center gap-2 text-xs">
                      <input type="checkbox" checked={invoiceEdPerHour} onChange={(e) => setInvoiceEdPerHour(e.target.checked)} className="h-4 w-4 accent-accent" />
                      Show this designation's Extra Duty per hour on the invoice
                    </label>
                    <Input
                      className="h-8 text-xs"
                      value={invoiceEdLabel}
                      onChange={(e) => setInvoiceEdLabel(e.target.value)}
                      placeholder="Optional Extra Duty line text · {monthly} = monthly rate"
                    /></>}
                  </div>
                  <label className={`${otBasis === "formula" || otBasis === "hourly" || salaryLines?.ot ? "hidden" : "flex"} items-center gap-2 text-xs font-semibold text-muted-foreground`}>
                    Multiplier ×
                    <Input
                      type="number"
                      step="0.01"
                      min="0.01"
                      max="5"
                      className="h-8 w-20"
                      value={otMultiplier}
                      onChange={(e) => setOtMultiplier(e.target.value)}
                    />
                  </label>
                  <div className="w-full space-y-2 rounded-lg border border-border bg-background p-2">
                    <label className="flex items-center justify-between gap-3 text-xs font-semibold text-foreground">
                      <span>
                        Charge ESI on Extra Duty
                        <span className="block text-[11px] font-normal text-muted-foreground">
                          Only for sites that ask for it. Formula variables (basic, da…) mean the Extra Duty share of each pay item; PF and PT stay off ED.
                        </span>
                      </span>
                      <Switch
                        checked={otEsi?.enabled === true}
                        onCheckedChange={(on) => setOtEsi(on ? { enabled: true, ...(otEsi ?? {}) } : null)}
                      />
                    </label>
                    {otEsi?.enabled ? (
                      <div className="grid gap-2 sm:grid-cols-2">
                        {([
                          ["ee", "Employee ESI formula", ["employee", "both"]],
                          ["er", "Employer ESI formula (billed on invoice)", ["employer", "both"]],
                        ] as const).map(([side, label, parties]) => {
                          const opts = costComponents.filter((c) => /\besi(c)?\b/i.test(c.name) && c.formulaMode === "advanced" && (c.formulaExpression ?? "").trim() && (parties as readonly string[]).includes(c.party));
                          const idKey = side === "ee" ? "eeId" : "erId";
                          return (
                            <label key={side} className="space-y-1 text-[11px] font-semibold text-muted-foreground">
                              {label}
                              <Select
                                value={otEsi[idKey] || "none"}
                                onValueChange={(v) => {
                                  const cc = opts.find((o) => o.id === v);
                                  setOtEsi({
                                    ...otEsi,
                                    [idKey]: cc?.id ?? null,
                                    [side === "ee" ? "eeName" : "erName"]: cc?.name ?? null,
                                    [side === "ee" ? "eeFormula" : "erFormula"]: cc?.formulaExpression ?? null,
                                  });
                                }}
                              >
                                <SelectTrigger className="h-8"><SelectValue placeholder="Not charged" /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none">Not charged</SelectItem>
                                  {opts.map((o) => (
                                    <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {otEsi[side === "ee" ? "eeFormula" : "erFormula"] ? (
                                <span className="block font-mono font-normal">{otEsi[side === "ee" ? "eeFormula" : "erFormula"]}</span>
                              ) : null}
                            </label>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    ED Base
                  </span>
                  <span className="text-base font-bold text-foreground">
                    {otBaseTotal.toFixed(2)}
                  </span>
                </div>
              </>
            )}
          </div>
            </div>
          </details>
        </div>
  );

  if (inline) {
    return (
      <div ref={dialogContentRef} className="modern-business-form">
        <div className="modern-business-form">{content}</div>
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={dialogContentRef}
        overlayClassName={isWages ? "z-[110]" : undefined}
        className={`max-h-[94dvh] overflow-y-auto sm:w-[calc(100vw-3rem)] sm:max-w-6xl xl:max-w-7xl${isWages ? " z-[110]" : ""}`}
        // The rate grid needs the room: the shared wide "document" size (76rem, full height;
        // full screen on phones) instead of the 56rem form cap.
        size="document"
        data-rate-editor=""
        data-workspace=""
      >
        <DialogHeader>
          <DialogTitle>
            {readOnly
              ? "View Resource (present rate — locked)"
              : isWages
                ? initial?.id ? "Edit Wages" : "Add Wages"
                : isProposal
                  ? "Billing & salary for this proposal"
                  : rateOnly ? "Revised rate"
                  : initial?.id ? "Edit Resource" : "Add Resource"}
          </DialogTitle>
          <DialogDescription>
            {readOnly
              ? "This is the locked present rate. To change it, use Copy as revised rate on the resource card."
              : isWages
                ? "Configure this employee's own wage sheet — shift hours, payroll days and wage components."
                : isProposal
                  ? "Build what the client pays (Billing) and what payroll pays (Salary). It goes onto the contract exactly as built once leadership approves — nothing is saved until you save the proposal."
                  : rateOnly ? "Change what is being revised: billing, salary, days and overtime."
                  : "Map a designation, service type and quantity, then configure wage components."}
          </DialogDescription>
        </DialogHeader>

        {isWages && subject && (
          <div className="rounded-xl border border-border bg-secondary/30 p-3">
            <div className="text-sm font-semibold text-foreground">
              {subject.name || "—"}
              {subject.employeeCode ? (
                <span className="ml-2 font-mono text-[11px] text-muted-foreground">{subject.employeeCode}</span>
              ) : null}
            </div>
            <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
              {subject.designationName ? (
                <span className="rounded-full bg-secondary px-2 py-0.5">{subject.designationName}</span>
              ) : null}
              {subject.departmentName ? (
                <span className="rounded-full bg-secondary px-2 py-0.5">{subject.departmentName}</span>
              ) : null}
            </div>
          </div>
        )}

        <fieldset disabled={readOnly} className="contents">
          {content}
        </fieldset>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            {readOnly ? "Close" : "Cancel"}
          </Button>
          {!readOnly && (
            <Button
              type="button"
              data-force-enabled={resourceHasChanges ? "true" : undefined}
              data-no-confirm={isProposal ? "true" : undefined}
              onClick={handleSubmit}
            >
              {isProposal ? "Use in proposal" : initial?.id ? "Save Resource" : "Add Resource"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
