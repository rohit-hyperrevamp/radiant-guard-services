import { LongText } from "@/components/LongText";
import { ScrollingText } from "@/components/ScrollingText";
import { matchesSearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useDeferredValue, useMemo, useState } from "react";
import { Calculator, Download, Edit2, Plus, Search, Trash2, Users } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { duplicateFormulaMessage, findSameFormula } from "@/lib/formula-duplicate";
import { invalidateReference } from "@/lib/reference-data";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { PageHeader } from "@/components/PageHeader";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SimpleFormulaEditor } from "@/components/formula/SimpleFormulaEditor";
import { ApplyToContractsDialog, FormulaScopeDialog, type ScopeChoice } from "@/components/formula/MasterChangeDialogs";
import { formulaInWords, useMasterUsage, type MasterFormula } from "@/components/formula/master-change";
import { expressionVariables, parseFormulaConfig, serializeFormulaConfig, type FormulaConfig, DEFAULT_PRESET } from "@/lib/formula-engine";
import { configToExpression, sameAmounts } from "@/lib/formula-recipe";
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
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/cost-component-manager")({
  head: () => ({ meta: [
    { title: "Cost Component Manager — Radiant" },
    { name: "description", content: "Manage Radiant employee and employer cost components and calculation formulas." },
    { property: "og:title", content: "Cost Component Manager — Radiant" },
    { property: "og:description", content: "Manage Radiant employee and employer cost components and calculation formulas." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: CostComponentManagerPage,
});

type Operator = "+" | "-";
type BaseRef = { label: string; operator: Operator };
type FixedCalcMethod = "flat" | "per_duty";
type FixedDutyBucket = "p_days" | "ot_days" | "ph_days" | "other_paid_days";
// Built-in divisor codes + "pdb:<uuid>" entries sourced from
// Payroll Days Manager (control center).
type FixedDutyDivisor = string;

const FIXED_DUTY_BUCKETS: { value: FixedDutyBucket; label: string; short: string }[] = [
  { value: "p_days", label: "P Days (present)", short: "P" },
  { value: "ot_days", label: "ED Days", short: "ED" },
  { value: "ph_days", label: "PH Days (public holiday)", short: "PH" },
  { value: "other_paid_days", label: "Other Paid Days", short: "OPL" },
];

const BUILTIN_DIVISORS: { value: FixedDutyDivisor; label: string; short: string }[] = [
  { value: "base_days",     label: "Base Days (contract — usually 26)",   short: "Base Days" },
  { value: "days_in_month", label: "Total Days in Month (calendar days)", short: "Days in Month" },
  { value: "payable_days",  label: "Payable Days (P + Other Paid)",       short: "Payable Days" },
  { value: "fixed_26",      label: "Fixed 26",                            short: "26" },
];

type PayrollDayBaseOpt = { id: string; name: string; methodLabel: string };
const METHOD_LABEL: Record<string, string> = {
  actual_days: "Calendar days",
  fixed_days: "Fixed days",
  fixed_annual_average: "Fixed 30.4166 days",
  actual_minus_weekly_off: "Calendar − weekly off",
  custom_weekdays: "Custom weekdays",
};

function usePayrollDayBaseOptions() {
  const { data = [] } = useQuery({
    queryKey: ["admin", "cost-components", "payroll-day-bases"],
    queryFn: async (): Promise<PayrollDayBaseOpt[]> => {
      const { data, error } = await supabase
        .from("payroll_day_bases" as never)
        .select("id,name,method,enabled,sort_order")
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true });
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          name: String(r.name ?? ""),
          methodLabel: METHOD_LABEL[String(r.method ?? "")] ?? "Payroll day base",
        }));
    },
  });
  return data;
}

function buildDivisorOptions(bases: PayrollDayBaseOpt[]): { value: string; label: string; short: string }[] {
  const dyn = bases.map((b) => ({
    value: `pdb:${b.id}`,
    label: `${b.name} — ${b.methodLabel}`,
    short: b.name,
  }));
  return [...BUILTIN_DIVISORS, ...dyn];
}

function divisorShort(value: FixedDutyDivisor | null | undefined, options: { value: string; short: string }[]): string {
  return options.find((d) => d.value === value)?.short ?? "Base Days";
}

export type PartyKind = "employee" | "employer" | "both";

const PARTY_LABEL: Record<PartyKind, string> = {
  employee: "Employee",
  employer: "Employer",
  both: "Both",
};

type CostComponent = {
  id: string;
  name: string;
  calc_type: "percentage" | "fixed";
  percentage: number;
  base_components: BaseRef[];
  cap_amount: number | null;
  cap_flat_amount: number | null;
  amount: number | null;
  state: string;
  party: PartyKind;
  description: string;
  notes: string;
  enabled: boolean;
  sort_order: number;
  deduction_calc_type: "earned_salary" | "fixed_amount";
  fixed_calc_method: FixedCalcMethod;
  fixed_duty_components: FixedDutyBucket[];
  fixed_duty_divisor: FixedDutyDivisor;
  formula_mode: string | null;
  formula_expression: string | null;
};


type AllowanceRow = { id: string; name: string; display_name: string; short_name: string };
type StateRow = { id: string; name: string };

const QK = ["admin", "cost-components"] as const;
const ALLOW_QK = ["admin", "allowance-types", "cost-component-options"] as const;
const STATES_QK = ["admin", "cost-components", "states"] as const;
const STATUTORY_ESI_BASE: BaseRef[] = [
  { label: "Gross", operator: "+" },
  { label: "Washing Allowance", operator: "-" },
  { label: "Conveyance Allowance", operator: "-" },
];

function isEsiName(name: string) {
  return /\besi(c)?\b/i.test(name);
}

function rowToItem(r: Record<string, unknown>): CostComponent {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    calc_type: (String(r.calc_type ?? "percentage") as "percentage" | "fixed"),
    percentage: Number(r.percentage ?? 0),
    base_components: Array.isArray(r.base_components) ? (r.base_components as BaseRef[]) : [],
    cap_amount: r.cap_amount == null ? null : Number(r.cap_amount),
    cap_flat_amount: r.cap_flat_amount == null ? null : Number(r.cap_flat_amount),
    amount: r.amount == null ? null : Number(r.amount),
    state: String(r.state ?? "N/A"),
    party: (["employee", "employer", "both"].includes(String(r.party))
      ? (r.party as PartyKind)
      : "both"),
    description: String(r.description ?? ""),
    notes: String(r.notes ?? ""),
    enabled: Boolean(r.enabled ?? true),
    sort_order: Number(r.sort_order ?? 0),
    deduction_calc_type:
      (String(r.deduction_calc_type ?? "earned_salary") as "earned_salary" | "fixed_amount"),
    fixed_calc_method:
      (String(r.fixed_calc_method ?? "flat") as FixedCalcMethod),
    fixed_duty_components: Array.isArray(r.fixed_duty_components)
      ? ((r.fixed_duty_components as string[]).filter((b) =>
          FIXED_DUTY_BUCKETS.some((x) => x.value === b),
        ) as FixedDutyBucket[])
      : [],
    fixed_duty_divisor: (r.fixed_duty_divisor as string) || "base_days",
    formula_mode: r.formula_mode == null ? null : String(r.formula_mode),
    formula_expression: r.formula_expression == null ? null : String(r.formula_expression),
  };
}


function buildDescription(c: Pick<CostComponent, "calc_type" | "percentage" | "base_components" | "cap_amount" | "cap_flat_amount" | "amount"> & { name?: string; fixed_calc_method?: FixedCalcMethod; fixed_duty_components?: FixedDutyBucket[]; fixed_duty_divisor?: FixedDutyDivisor }): string {
  if (c.calc_type === "fixed") {
    if (c.fixed_calc_method === "per_duty") {
      const buckets = (c.fixed_duty_components ?? [])
        .map((b) => FIXED_DUTY_BUCKETS.find((x) => x.value === b)?.short ?? b)
        .join(" + ") || "—";
      const amt = c.amount != null && c.amount > 0 ? `₹${c.amount.toLocaleString("en-IN")}` : "amount";
      const divLabel = BUILTIN_DIVISORS.find((x) => x.value === (c.fixed_duty_divisor ?? "base_days"))?.short ?? "Custom day base";
      return `${amt} ÷ ${divLabel} × (${buckets}) · per-duty`;
    }

    const isMgmt = /management\s*fee/i.test(c.name ?? "");
    if (isMgmt) {
      return c.amount != null && c.amount > 0
        ? `₹${c.amount.toLocaleString("en-IN")} · prorated by T Days in payroll`
        : "Prorated by T Days (manual entry)";
    }
    return c.amount != null && c.amount > 0 ? `Fixed ₹${c.amount.toLocaleString("en-IN")}` : "Fixed amount (manual entry)";
  }

  const name = (c.name ?? "").toLowerCase();
  void name;
  const parts = c.base_components.map((b, i) => (i === 0 ? b.label : `${b.operator === "-" ? "(-) " : "(+) "}${b.label}`));
  const base = parts.length ? parts.join(" ") : "—";
  if (c.cap_amount && c.cap_amount > 0) {
    if (c.cap_flat_amount == null) {
      const flat = Math.round(((c.percentage || 0) / 100) * c.cap_amount * 100) / 100;
      return `${c.percentage}% of (${base}) if ≤ ₹${c.cap_amount.toLocaleString("en-IN")}, else flat ₹${flat.toLocaleString("en-IN")}`;
    }
    if (c.cap_flat_amount <= 0) {
      return `${c.percentage}% of (${base}) only if ≤ ₹${c.cap_amount.toLocaleString("en-IN")}, else ₹0`;
    }
    return `${c.percentage}% of (${base}) if ≤ ₹${c.cap_amount.toLocaleString("en-IN")}, else flat ₹${c.cap_flat_amount.toLocaleString("en-IN")}`;
  }
  return `${c.percentage}% of ${base}`;
}


/** Stored description wins; otherwise describe the configured formula. */
function displayDescription(c: CostComponent): string {
  if (c.description?.trim()) return c.description.trim();
  // Formula items: describe the saved formula itself (the old percentage fields stay 0 for them).
  if (c.calc_type !== "fixed" && c.formula_expression?.trim()) return formulaInWords(c.formula_mode, c.formula_expression);
  return buildDescription(c);
}

/**
 * Percent shown in the register. Legacy rows store it in `percentage`; rows saved
 * with the formula builder store 0 there and keep the real rate inside the preset
 * formula, so derive it from the formula when available.
 */
function displayPercent(c: CostComponent): string {
  if (c.calc_type !== "percentage") return "—";
  const cfg = parseFormulaConfig(c.formula_mode, c.formula_expression);
  if (cfg?.mode === "preset" && cfg.preset.operator === "percent") {
    const p = Number(cfg.preset.percent) || 0;
    if (p) return `${p}%`;
  }
  if (cfg?.mode === "advanced" && !c.percentage) return "Formula";
  return `${c.percentage}%`;
}

/** The formula as the engine reads it (preset JSON and plain text compare equal). */
function formulaText(mode: string | null, expr: string | null, compact = true): string {
  const t = configToExpression(parseFormulaConfig(mode, expr));
  return compact ? t.replace(/\s+/g, "") : t;
}

/**
 * The formula an item opens with: its saved formula, else one rebuilt from the legacy
 * percentage + base items, else none (a new item starts on an empty "Percentage of pay").
 */
function seedFormula(initial: CostComponent | null | undefined): FormulaConfig | null {
  if (initial?.formula_expression && initial.formula_expression.trim()) {
    const cfg = parseFormulaConfig(initial.formula_mode, initial.formula_expression);
    if (cfg) return cfg;
  }
  if (initial && initial.calc_type === "percentage") {
    const components = (initial.base_components ?? []).map((b) => ({ name: b.label, operator: b.operator }));
    return {
      mode: "preset",
      preset: {
        base: components.length > 0 ? { kind: "composite", components } : { kind: "basic" },
        operator: "percent",
        percent: initial.percentage || 0,
        capAmount: initial.cap_amount ?? null,
        floorAmount: null,
        multipliers: [],
      },
    };
  }
  return initial ? { mode: "preset", preset: DEFAULT_PRESET } : null;
}

/** Did the edit change what the formula gives (not just how it is written)? */
function formulaChanged(initial: CostComponent, mode: string | null, expr: string | null): boolean {
  const was = configToExpression(seedFormula(initial));
  const now = formulaText(mode, expr, false);
  if (!was.trim() || !now.trim()) return was.trim() !== now.trim();
  const keys = [...new Set([...expressionVariables(was), ...expressionVariables(now)])];
  return !sameAmounts(was, now, keys);
}

function masterOf(c: CostComponent): MasterFormula {
  return { id: c.id, kind: "cost", name: c.name, formulaMode: c.formula_mode, formulaExpression: c.formula_expression };
}

function useCostComponents() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<CostComponent[]> => {
      const { data, error } = await supabase
        .from("cost_components" as never)
        .select("*")
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true });
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
    },
  });
  const invalidate = () => {
    invalidateReference(qc, "costComponents");
    return qc.invalidateQueries({ queryKey: QK });
  };

  type Payload = Omit<CostComponent, "id">;
  const toRow = (p: Payload) => ({
    name: p.name.trim(),
    calc_type: p.calc_type,
    percentage: p.calc_type === "percentage" ? Number(p.percentage) || 0 : 0,
    base_components: p.calc_type === "percentage" ? p.base_components : [],
    cap_amount: p.calc_type === "percentage" ? p.cap_amount : null,
    cap_flat_amount: p.calc_type === "percentage" ? p.cap_flat_amount : null,
    amount: p.calc_type === "fixed" ? p.amount : null,
    state: p.state || "N/A",
    party: p.party || "both",
    description: p.description?.trim() ? p.description.trim() : null,
    notes: p.notes,
    enabled: p.enabled,
    sort_order: p.sort_order,
    deduction_calc_type: p.deduction_calc_type,
    fixed_calc_method: p.calc_type === "fixed" ? p.fixed_calc_method : "flat",
    fixed_duty_components:
      p.calc_type === "fixed" && p.fixed_calc_method === "per_duty"
        ? p.fixed_duty_components
        : [],
    fixed_duty_divisor:
      p.calc_type === "fixed" && p.fixed_calc_method === "per_duty"
        ? p.fixed_duty_divisor
        : "base_days",
    formula_mode: p.formula_mode ?? "preset",
    formula_expression: p.formula_expression,
  });


  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      if (!p.name.trim()) throw new Error("Name is required");
      const { error } = await supabase.from("cost_components" as never).insert(toRow(p) as never);
      if (error) throw error;
      void logActivity({ module: "Cost Component Manager", action: "create", entityType: "cost_components", entityLabel: p.name, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });
  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      const { error } = await supabase.from("cost_components" as never).update(toRow(p) as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Cost Component Manager", action: "update", entityType: "cost_components", entityId: id, entityLabel: p.name, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });
  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase.from("cost_components" as never).update({ enabled } as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Cost Component Manager", action: enabled ? "enable" : "disable", entityType: "cost_components", entityId: id, details: { enabled } });
    },
    onSuccess: invalidate,
  });
  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("cost_components" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Cost Component Manager", action: "delete", entityType: "cost_components", entityId: id });
    },
    onSuccess: invalidate,
  });

  return { items, addMut, updateMut, toggleMut, deleteMut };
}

function useAllowanceOptions() {
  const { data = [] } = useQuery({
    queryKey: ALLOW_QK,
    queryFn: async (): Promise<AllowanceRow[]> => {
      const { data, error } = await supabase
        .from("allowance_types" as never)
        .select("id,name,display_name,short_name")
        .eq("enabled", true)
        .order("name", { ascending: true });
      if (error) throw error;
      return (data as unknown) as AllowanceRow[];
    },
  });
  return data;
}

function useStateOptions() {
  const { data = [] } = useQuery({
    queryKey: STATES_QK,
    queryFn: async (): Promise<StateRow[]> => {
      const { data, error } = await supabase.from("states" as never).select("id,name").order("name");
      if (error) throw error;
      return (data as unknown) as StateRow[];
    },
  });
  return data;
}

// Built-in base tokens that aren't in allowance master
const BUILTIN_BASES = ["Basic", "DA", "Gross", "CTC", "HRA"];

function CostComponentManagerPage() {
  const { items, addMut, updateMut, toggleMut, deleteMut } = useCostComponents();
  const allowances = useAllowanceOptions();
  const states = useStateOptions();
  const [query, setQuery] = useSessionState("admin.cost-component-manager:query", "");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<CostComponent | null>(null);
  const [deleting, setDeleting] = useState<CostComponent | null>(null);
  // "Where should this change apply?" — asked when a used item's formula changes.
  const [scopeAsk, setScopeAsk] = useState<{ master: MasterFormula; before: string; after: string; resolve: (c: ScopeChoice | null) => void } | null>(null);
  const scopeUsage = useMasterUsage(scopeAsk?.master ?? null, !!scopeAsk);
  const [applyFor, setApplyFor] = useState<MasterFormula | null>(null);
  const askScope = (master: MasterFormula, before: string, after: string) =>
    new Promise<ScopeChoice | null>((resolve) => setScopeAsk({ master, before, after, resolve }));

  const baseLabels = useMemo(() => {
    const set = new Set<string>(BUILTIN_BASES);
    for (const a of allowances) {
      if (a.display_name) set.add(a.display_name);
      else if (a.name) set.add(a.name);
    }
    return Array.from(set);
  }, [allowances]);

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => {
      return matchesSearch(q, [i.name, i.state, PARTY_LABEL[i.party], displayDescription(i)]);
    });
  }, [items, deferredQuery]);

  const pg = usePagination(filtered);

  return (
    <div>
      <PageHeader
        title="Cost Components"
        description="Configure CTC cost components like EPF, ESI, Bonus, Gratuity, LWF, Uniform charges, etc."
        crumbs={[{ label: "Control Center", to: "/admin/control-center" }, { label: "Cost Components" }]}
      />

      <div className="mobile-directory-toolbar mobile-glass-surface mb-3 flex flex-col gap-2 rounded-xl border border-border/60 bg-card/70 p-2 sm:mb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:rounded-2xl sm:p-2.5">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search cost component…"
            className="h-10 rounded-xl border-transparent bg-card/80 pl-9 shadow-sm focus-visible:border-accent/30"
          />
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setAddOpen(true)} className="h-10 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/90">
            <Plus className="mr-1.5 h-4 w-4" /> Add Cost Component
          </Button>
          <Button
            variant="outline"
            disabled={filtered.length === 0}
            onClick={() =>
              downloadCsv(
                "cost-components",
                filtered.map((i) => ({
                  name: i.name,
                  description: displayDescription(i),
                  calc_type: i.calc_type,
                  percentage: displayPercent(i),
                  party: PARTY_LABEL[i.party],
                  state: i.state,
                  enabled: i.enabled ? "Yes" : "No",
                })),
                [
                  { key: "name", header: "Name" },
                  { key: "description", header: "Description" },
                  { key: "calc_type", header: "Type" },
                  { key: "percentage", header: "%" },
                  { key: "party", header: "Employee/Employer" },
                  { key: "state", header: "State" },
                  { key: "enabled", header: "Active" },
                ],
              )
            }
            className="h-10 rounded-lg"
          >
            <Download className="mr-1.5 h-4 w-4" /> Export
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border bg-accent/10 px-5 py-2.5 text-xs font-medium text-foreground">
          <span className="inline-flex items-center gap-2"><span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-bold text-primary-foreground">{filtered.length}</span><span className="uppercase tracking-[0.14em] text-muted-foreground">Total {filtered.length === 1 ? "row" : "rows"}</span></span>
        </div>
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="bg-secondary/60 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <tr>
                <th className="px-5 py-3">Name</th>
                <th className="px-5 py-3">Description</th>
                <th className="px-5 py-3">%</th>
                <th className="px-5 py-3">Party</th>
                <th className="px-5 py-3">State</th>
                <th className="px-5 py-3">Active</th>
                <th className="px-5 py-3 text-right" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((i) => (
                <tr key={i.id} className="hover:bg-secondary/30">
                  <td className="px-5 py-3 font-medium text-foreground">
                    <span className="flex min-w-0 items-start gap-2">
                      <Calculator className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <ScrollingText text={i.name} className="flex-1" />
                    </span>
                  </td>
                  <td className="px-5 py-3 text-foreground/80"><LongText text={displayDescription(i)} title="Description" /></td>
                  <td className="px-5 py-3 text-foreground/90">
                    {displayPercent(i)}
                  </td>
                  <td className="px-5 py-3">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      i.party === "employee"
                        ? "bg-primary/10 text-primary"
                        : i.party === "employer"
                          ? "bg-accent/20 text-foreground"
                          : "bg-muted text-muted-foreground"
                    }`}>
                      {PARTY_LABEL[i.party]}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-foreground/90">{i.state || "N/A"}</td>
                  <td className="px-5 py-3">
                    <Switch
                      checked={i.enabled}
                      onCheckedChange={(v) =>
                        toggleMut.mutate(
                          { id: i.id, enabled: v },
                          {
                            onSuccess: () => toast.success(v ? "Enabled" : "Disabled"),
                            onError: (e) => toast.error(errorText(e, "Update failed")),
                          },
                        )
                      }
                    />
                  </td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex gap-1">
                      <RecordViewButton
                        record={i}
                        title="Cost Component details"
                        onEdit={() => setEditing(i)}
                      />
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground" onClick={() => setApplyFor(masterOf(i))} aria-label="Contracts using it" title="Contracts using it">
                        <Users className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground" onClick={() => setEditing(i)} aria-label="Edit">
                        <Edit2 className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="ghost" className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive" onClick={() => setDeleting(i)} aria-label="Delete">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    No cost components found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <DataPagination {...pg} />
        </div>
      </div>

      <CostComponentDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        title="Add Cost Component"
        baseLabels={baseLabels}
        states={states}
        onSubmit={async (p) => {
          try {
            const same = p.calc_type === "percentage" ? findSameFormula(p, items) : null;
            if (same) return duplicateFormulaMessage(same);
            await addMut.mutateAsync(p);
            toast.success("Cost component added");
            return null;
          } catch (e) {
            return errorText(e, "Could not add");
          }
        }}
      />

      <CostComponentDialog
        open={!!editing}
        initial={editing}
        onOpenChange={(o) => !o && setEditing(null)}
        title="Edit Cost Component"
        baseLabels={baseLabels}
        states={states}
        onSubmit={async (p) => {
          if (!editing) return null;
          try {
            if (p.calc_type !== "percentage" || !formulaChanged(editing, p.formula_mode, p.formula_expression)) {
              await updateMut.mutateAsync({ id: editing.id, p });
              toast.success("Cost component updated");
              setEditing(null);
              return null;
            }
            const next = { ...masterOf(editing), formulaMode: p.formula_mode, formulaExpression: p.formula_expression };
            const choice = await askScope(next, formulaInWords(editing.formula_mode, editing.formula_expression, baseLabels), formulaInWords(p.formula_mode, p.formula_expression, baseLabels));
            setScopeAsk(null);
            if (!choice) return false;
            if (choice.kind === "copy") {
              const same = findSameFormula(p, items, editing.id);
              if (same) return duplicateFormulaMessage(same);
              await addMut.mutateAsync({ ...p, name: choice.name });
              toast.success(`Saved as a new item “${choice.name}”. “${editing.name}” is unchanged.`);
            } else {
              await updateMut.mutateAsync({ id: editing.id, p });
              if (choice.kind === "existing") setApplyFor(next);
              else toast.success("Saved. New contracts get the new formula; existing contracts keep their numbers.");
            }
            setEditing(null);
            return null;
          } catch (e) {
            setScopeAsk(null);
            return errorText(e, "Could not update");
          }
        }}
      />

      <FormulaScopeDialog
        open={!!scopeAsk}
        itemName={scopeAsk?.master.name ?? ""}
        before={scopeAsk?.before ?? ""}
        after={scopeAsk?.after ?? ""}
        usage={scopeUsage.data}
        onDone={(c) => scopeAsk?.resolve(c)}
      />
      <ApplyToContractsDialog open={!!applyFor} master={applyFor} payItems={baseLabels} onClose={() => setApplyFor(null)} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete cost component?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && <span className="font-semibold text-foreground">{deleting.name}</span>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleting) return;
                try {
                  await deleteMut.mutateAsync(deleting.id);
                  toast.success("Deleted");
                  setDeleting(null);
                } catch (e) {
                  toast.error(errorText(e, "Delete failed"));
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function CostComponentDialog({
  open,
  onOpenChange,
  title,
  initial,
  baseLabels,
  states,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  initial?: CostComponent | null;
  baseLabels: string[];
  states: StateRow[];
  /** null = saved (close) · text = error · false = stay open quietly (user went back to editing). */
  onSubmit: (p: Omit<CostComponent, "id">) => Promise<string | null | false>;
}) {
  const [name, setName] = useState("");
  const [calcType, setCalcType] = useState<"percentage" | "fixed">("percentage");
  const [amount, setAmount] = useState<string>("");
  const [state, setState] = useState<string>("N/A");
  const [party, setParty] = useState<PartyKind>("both");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [sortOrder, setSortOrder] = useState<string>("0");
  const [deductionCalcType, setDeductionCalcType] =
    useState<"earned_salary" | "fixed_amount">("earned_salary");
  const [fixedCalcMethod, setFixedCalcMethod] = useState<FixedCalcMethod>("flat");
  const [fixedDutyComponents, setFixedDutyComponents] = useState<FixedDutyBucket[]>([]);
  const [fixedDutyDivisor, setFixedDutyDivisor] = useState<FixedDutyDivisor>("base_days");
  const payrollDayBases = usePayrollDayBaseOptions();
  const divisorOptions = useMemo(() => buildDivisorOptions(payrollDayBases), [payrollDayBases]);
  const [saving, setSaving] = useState(false);
  const [formulaCfg, setFormulaCfg] = useState<FormulaConfig | null>(null);

  useResetOnOpen(open, () => {
    setName(initial?.name ?? "");
    setCalcType(initial?.calc_type ?? "percentage");
    setAmount(initial?.amount != null ? String(initial.amount) : "");
    setState(initial?.state ?? "N/A");
    setParty(initial?.party ?? "both");
    setDescription(initial?.description ?? "");
    setNotes(initial?.notes ?? "");
    setEnabled(initial?.enabled ?? true);
    setSortOrder(String(initial?.sort_order ?? 0));
    setDeductionCalcType(initial?.deduction_calc_type ?? "earned_salary");
    setFixedCalcMethod(initial?.fixed_calc_method ?? "flat");
    setFixedDutyComponents(initial?.fixed_duty_components ?? []);
    setFixedDutyDivisor(initial?.fixed_duty_divisor ?? "base_days");
    setFormulaCfg(seedFormula(initial));
  });


  const stateOptions = useMemo(() => ["N/A", ...states.map((s) => s.name)], [states]);

  const preview = calcType === "fixed"
    ? buildDescription({
        calc_type: calcType,
        percentage: 0,
        base_components: [],
        cap_amount: null,
        cap_flat_amount: null,
        amount: amount ? Number(amount) : null,
        name,
        fixed_calc_method: fixedCalcMethod,
        fixed_duty_components: fixedDutyComponents,
        fixed_duty_divisor: fixedDutyDivisor,
      })
    : "";


  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Define how this cost is calculated.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. EPF Employer Contribution" />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label>Calculation Type</Label>
              <Select value={calcType} onValueChange={(v) => setCalcType(v as "percentage" | "fixed")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="percentage">Worked out automatically (percentage or formula)</SelectItem>
                  <SelectItem value="fixed">Amount typed on each contract (or per duty)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>State</Label>
              <Select value={state} onValueChange={setState}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {stateOptions.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Employee / Employer</Label>
              <Select value={party} onValueChange={(v) => setParty(v as PartyKind)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="employee">Employee (EE) — shows under Deductions</SelectItem>
                  <SelectItem value="employer">Employer (ER) — shows under Employer Contribution</SelectItem>
                  <SelectItem value="both">Both</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Sort Order</Label>
              <Input type="number" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
            </div>
          </div>

          {calcType === "percentage" ? (
            <SimpleFormulaEditor key={initial?.id ?? "new"} value={formulaCfg} onChange={setFormulaCfg} payItems={baseLabels} />
          ) : (
            <div className="grid gap-3">
              <div className="grid gap-2">
                <Label>Fixed Amount (₹) — optional, can be entered later</Label>
                <Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Manual entry" />
              </div>

              <div className="rounded-lg border border-border p-3 space-y-3">
                <div className="grid gap-2">
                  <Label>Fixed Amount Formula</Label>
                  <Select value={fixedCalcMethod} onValueChange={(v) => setFixedCalcMethod(v as FixedCalcMethod)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="flat">Flat — use the amount as entered</SelectItem>
                      <SelectItem value="per_duty">Per-Duty Proration — amount ÷ divisor × selected duties</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    Per-Duty divides the amount by your chosen day basis (e.g. amount ÷ 26 or ÷ days-in-month), then multiplies by the sum of the duty buckets you pick below.
                  </p>
                </div>

                {fixedCalcMethod === "per_duty" && (
                  <div className="grid gap-2">
                    <Label>Divisor (day basis)</Label>
                    <Select value={fixedDutyDivisor} onValueChange={(v) => setFixedDutyDivisor(v as FixedDutyDivisor)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {divisorOptions.map((d) => (
                          <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {fixedCalcMethod === "per_duty" && (
                  <div className="grid gap-2">
                    <Label>Duty Buckets in &quot;Total Duties&quot;</Label>
                    <div className="flex flex-wrap gap-2">
                      {FIXED_DUTY_BUCKETS.map((b) => {
                        const active = fixedDutyComponents.includes(b.value);
                        return (
                          <button
                            key={b.value}
                            type="button"
                            onClick={() =>
                              setFixedDutyComponents((prev) =>
                                active ? prev.filter((x) => x !== b.value) : [...prev, b.value],
                              )
                            }
                            className={
                              "rounded-md border px-2.5 py-1 text-xs transition-colors " +
                              (active
                                ? "border-accent bg-accent/15 text-accent font-medium"
                                : "border-border bg-card hover:bg-accent/10")
                            }
                          >
                            {active ? "✓ " : "+ "}{b.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="rounded-md bg-secondary/40 px-3 py-2 text-[12px] text-foreground/80">
                      <span className="font-medium">Example:</span>{" "}
                      ₹{amount || "200"} ÷ {divisorShort(fixedDutyDivisor, divisorOptions)} ×{" "}
                      ({fixedDutyComponents.length > 0
                        ? fixedDutyComponents
                            .map((b) => FIXED_DUTY_BUCKETS.find((x) => x.value === b)?.short ?? b)
                            .join(" + ")
                        : "P + PH + other paid days — nothing ticked counts every regular paid duty"})
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}


          <div className="grid gap-2">
            <Label>Description (optional)</Label>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Leave blank to auto-generate from the formula"
            />
            <p className="text-xs text-muted-foreground">
              Shown in the Description column. When empty, the system describes the formula automatically.
            </p>
          </div>

          <div className="grid gap-2">
            <Label>Notes (optional)</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Internal note" />
          </div>

          <div className="grid gap-2">
            <Label>Deduction Calculation Type</Label>
            <Select
              value={deductionCalcType}
              onValueChange={(v) => setDeductionCalcType(v as "earned_salary" | "fixed_amount")}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="earned_salary">Earned Salary Based — prorates with attendance</SelectItem>
                <SelectItem value="fixed_amount">Fixed Amount — deduct full amount regardless of attendance</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-[11px] text-muted-foreground">
              Applies only when this component is used as a deduction or employee/employer contribution.
            </p>
          </div>


          {preview && (
            <div className="rounded-lg border border-dashed border-border bg-secondary/30 px-3 py-2 text-sm">
              <span className="text-xs uppercase tracking-wider text-muted-foreground">Preview · </span>
              <span className="font-medium text-foreground">{preview}</span>
            </div>
          )}

          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <div>
              <div className="text-sm font-medium">Active</div>
              <div className="text-xs text-muted-foreground">Available for selection</div>
            </div>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>

        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              const ser = calcType === "percentage" && formulaCfg ? serializeFormulaConfig(formulaCfg) : null;
              const err = await onSubmit({
                name,
                calc_type: calcType,
                percentage: 0,
                base_components: [],
                cap_amount: null,
                cap_flat_amount: null,
                amount: amount ? Number(amount) : null,
                state: state || "N/A",
                party,
                description,
                notes,
                enabled,
                sort_order: Number(sortOrder) || 0,
                deduction_calc_type: deductionCalcType,
                fixed_calc_method: fixedCalcMethod,
                fixed_duty_components: fixedDutyComponents,
                fixed_duty_divisor: fixedDutyDivisor,
                formula_mode: ser ? ser.mode : "preset",
                formula_expression: ser ? ser.expression : null,
              });

              setSaving(false);
              if (err === false) return;
              if (err) toast.error(err);
              else onOpenChange(false);
            }}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function useResetOnOpen(open: boolean, reset: () => void) {
  const [last, setLast] = useState(false);
  if (open !== last) {
    setLast(open);
    if (open) reset();
  }
}
