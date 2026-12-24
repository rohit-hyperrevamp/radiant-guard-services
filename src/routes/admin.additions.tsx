import { todayIST } from "@/lib/contract-renewals";
import { matchesSearch } from "@/lib/search-match";
import { evaluateExpression, validateExpression } from "@/lib/formula-engine";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { RecordViewButton } from "@/components/RecordViewButton";
import { TrendingUp, Download, Edit2, Plus, Search, Trash2, ChevronLeft, ChevronsUpDown, Check } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase-batch";
import { logActivity } from "@/lib/activity-log";
import { cn } from "@/lib/utils";
import { downloadCsv } from "@/lib/csv-export";
import { SearchSelect } from "@/components/SearchSelect";
import { toast } from "sonner";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { PayrollTabs } from "@/components/PayrollTabs";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { z } from "zod";
import { errorText } from "@/lib/form-copy";

const searchSchema = z.object({
  mode: z.enum(["list", "create", "edit"]).default("list"),
  id: z.string().optional(),
});

export const Route = createFileRoute("/admin/additions")({
  validateSearch: (s) => searchSchema.parse(s),
  component: AdditionsPage,
});

type CalcType = "lumpsum" | "per_duty_amount" | "total_amount";
type Status = "active" | "paused" | "completed" | "cancelled";
type EntryMode = "lumpsum" | "days_x_per_day";
type DayBucket = "present" | "worked" | "ot" | "ph";

type Addition = {
  id: string;
  candidate_id: string;
  addition_type_id: string;
  addition_date: string;
  addition_name: string;
  calculation_type: CalcType;
  amount: number;
  installments: number;
  description: string;
  status: Status;
  entry_mode?: EntryMode;
  days?: number | null;
  per_day_amount?: number | null;
  include_in_total_days?: boolean;
  affects_days_for?: DayBucket[];
};

type AType = { id: string; name: string; code: string; is_active: boolean };
type Emp = { id: string; full_name: string; employee_code: string; mobile: string };

const QK_ADD = ["admin", "additions"] as const;

function fmtINR(n: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

function AdditionsPage() {
  const search = Route.useSearch();
  if (search.mode === "create" || search.mode === "edit") return <AdditionForm />;
  return <AdditionList />;
}

function useAdditionTypes() {
  return useQuery({
    queryKey: ["admin", "addition-types", "active"],
    queryFn: async (): Promise<AType[]> => {
      const { data, error } = await supabase
        .from("addition_types" as never)
        .select("id,name,code,is_active")
        .eq("is_active", true)
        .order("sort_order");
      if (error) throw error;
      return (data as unknown) as AType[];
    },
  });
}

function useEmployees() {
  return useQuery({
    queryKey: ["admin", "employees-lite"],
    queryFn: async (): Promise<Emp[]> => {
      // Page through all rows — the API caps a single request at 1,000.
      const all: Array<Record<string, unknown>> = [];
      const PAGE = 1000;
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from("candidates")
          .select("id,full_name,employee_code,mobile")
          .not("employee_code", "is", null)
          .order("full_name")
          .order("id")
          .range(from, from + PAGE - 1);
        if (error) throw error;
        all.push(...((data ?? []) as Array<Record<string, unknown>>));
        if (!data || data.length < PAGE) break;
      }
      return all.map((c) => ({
        id: c.id as string,
        full_name: (c.full_name as string) ?? "",
        employee_code: (c.employee_code as string) ?? "",
        mobile: (c.mobile as string) ?? "",
      }));
    },
  });
}

function AdditionList() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const types = useAdditionTypes();

  // Fully paged (the list stopped at 1,000 additions before).
  const { data: items = [] } = useQuery({
    queryKey: QK_ADD,
    queryFn: async (): Promise<Addition[]> =>
      fetchAllPages<Addition>((from, to) =>
        supabase
          .from("additions" as never)
          .select("id,candidate_id,addition_type_id,addition_date,addition_name,calculation_type,amount,installments,description,status")
          .order("addition_date", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to),
      ),
  });

  // Only the people named in the list — not the whole ~29k directory, which
  // took ~29 sequential requests and made this page take 14 s to open.
  const listedIds = useMemo(
    () => Array.from(new Set(items.map((i) => i.candidate_id).filter(Boolean))).sort(),
    [items],
  );
  const emps = useQuery({
    queryKey: ["admin", "additions-list-employees", listedIds],
    enabled: listedIds.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Emp[]> => {
      const rows = await fetchInChunks<Record<string, unknown>>(listedIds, (chunk, from, to) =>
        supabase
          .from("candidates")
          .select("id,full_name,employee_code,mobile")
          .in("id", chunk)
          .order("id")
          .range(from, to),
      );
      return rows.map((c) => ({
        id: c.id as string,
        full_name: (c.full_name as string) ?? "",
        employee_code: (c.employee_code as string) ?? "",
        mobile: (c.mobile as string) ?? "",
      }));
    },
  });

  const typeMap = useMemo(() => new Map((types.data ?? []).map((t) => [t.id, t])), [types.data]);
  const empMap = useMemo(() => new Map((emps.data ?? []).map((e) => [e.id, e])), [emps.data]);

  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | Status>("active");

  const deferredQ = useDeferredValue(q);
  const filtered = useMemo(() => {
    const s = deferredQ.trim().toLowerCase();
    return items.filter((i) => {
      if (statusFilter !== "all" && i.status !== statusFilter) return false;
      if (!s) return true;
      const emp = empMap.get(i.candidate_id);
      const type = typeMap.get(i.addition_type_id);
      return (
        matchesSearch(s, [i.addition_name, emp?.full_name, emp?.employee_code, type?.name])
      );
    });
  }, [items, deferredQ, statusFilter, empMap, typeMap]);

  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("additions" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Additions", action: "delete", entityType: "additions", entityId: id });
    },
    onSuccess: () => Promise.all([
      qc.invalidateQueries({ queryKey: QK_ADD }),
      qc.invalidateQueries({ queryKey: ["payroll-register-compute"] }),
    ]),
  });

  const [deleting, setDeleting] = useState<Addition | null>(null);

  const pg = usePagination(filtered);

  return (
    <div>
      <PageHeader
        tabs={<PayrollTabs />}
        title="Additions"
        description="Record and track employee additions (bonus, incentives, allowances, reimbursements) applied to payroll."
        crumbs={[{ label: "Payroll", to: "/admin/payroll" }, { label: "Additions" }]}
        kpis={
          <>
            <PageStat
              label="All additions"
              value={items.length.toLocaleString("en-IN")}
              active={statusFilter === "all"}
              onClick={() => setStatusFilter("all")}
            />
            {(
              [
                { key: "active", label: "Active" },
                { key: "paused", label: "Paused" },
                { key: "completed", label: "Completed" },
                { key: "cancelled", label: "Cancelled" },
              ] as const
            ).map((p) => (
              <PageStat
                key={p.key}
                label={p.label}
                value={items.filter((i) => i.status === p.key).length.toLocaleString("en-IN")}
                active={statusFilter === p.key}
                onClick={() => setStatusFilter(statusFilter === p.key ? "all" : p.key)}
              />
            ))}
          </>
        }
      />

      <div className="mobile-directory-toolbar mobile-glass-surface mb-3 flex flex-col gap-2 rounded-xl border border-border/60 bg-card/70 p-2 sm:mb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:rounded-2xl sm:p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search employee, type, name…" className="h-10 rounded-xl border-transparent bg-card/80 pl-9 shadow-sm focus-visible:border-accent/30" />
          </div>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
            <SelectTrigger className="h-10 w-40 rounded-lg"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="paused">Paused</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => navigate({ to: "/admin/additions", search: { mode: "create" } })} className="h-10 rounded-lg">
            <Plus className="mr-1.5 h-4 w-4" /> Add Addition
          </Button>
          <Button variant="outline" disabled={filtered.length === 0} className="h-10 rounded-lg"
            onClick={() => downloadCsv(
              "additions",
              filtered.map((i) => ({
                employee: empMap.get(i.candidate_id)?.full_name ?? "",
                employee_code: empMap.get(i.candidate_id)?.employee_code ?? "",
                type: typeMap.get(i.addition_type_id)?.name ?? "",
                date: i.addition_date,
                name: i.addition_name,
                calc: i.calculation_type,
                amount: i.amount,
                installments: i.installments,
                status: i.status,
              })),
              [
                { key: "employee", header: "Employee" },
                { key: "employee_code", header: "Emp Code" },
                { key: "type", header: "Type" },
                { key: "date", header: "Date" },
                { key: "name", header: "Addition Name" },
                { key: "calc", header: "Calc Type" },
                { key: "amount", header: "Amount" },
                { key: "installments", header: "Installments" },
                { key: "status", header: "Status" },
              ],
            )}
          ><Download className="mr-1.5 h-4 w-4" /> Export</Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="border-b border-border bg-accent/10 px-5 py-2.5 text-xs">
          <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-bold text-primary-foreground">{filtered.length}</span>
          <span className="ml-2 uppercase tracking-[0.14em] text-muted-foreground">Total {filtered.length === 1 ? "row" : "rows"}</span>
        </div>
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="bg-secondary/60 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <tr>
                <th className="px-5 py-3">Employee</th>
                <th className="px-5 py-3">Type</th>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Addition Name</th>
                <th className="px-5 py-3 text-right">Amount</th>
                <th className="px-5 py-3 text-right">Inst.</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((i) => {
                const emp = empMap.get(i.candidate_id);
                const type = typeMap.get(i.addition_type_id);
                return (
                  <tr key={i.id} className="hover:bg-secondary/30">
                    <td className="px-5 py-3">
                      <div className="font-medium">{emp?.full_name ?? "—"}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">{emp?.employee_code}</div>
                    </td>
                    <td className="px-5 py-3"><span className="inline-flex items-center gap-1.5"><TrendingUp className="h-3.5 w-3.5 text-muted-foreground" />{type?.name ?? "—"}</span></td>
                    <td className="px-5 py-3 text-muted-foreground">{i.addition_date}</td>
                    <td className="px-5 py-3">{i.addition_name}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{fmtINR(Number(i.amount))}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{i.installments}</td>
                    <td className="px-5 py-3">
                      <span className={
                        i.status === "active" ? "rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300"
                        : i.status === "paused" ? "rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300"
                        : i.status === "completed" ? "rounded-md bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-800 dark:text-sky-300"
                        : "rounded-md bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground"
                      }>{i.status}</span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex gap-1">
                        <RecordViewButton record={i} title="Addition details" />
                        <Link to="/admin/additions" search={{ mode: "edit", id: i.id }}>
                          <Button size="sm" variant="ghost" className="h-8 w-8 p-0"><Edit2 className="h-4 w-4" /></Button>
                        </Link>
                        <Button size="sm" variant="ghost" className="h-8 w-8 p-0 hover:text-destructive" onClick={() => setDeleting(i)}><Trash2 className="h-4 w-4" /></Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={8} className="px-5 py-12 text-center text-sm text-muted-foreground">No additions found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </div>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete addition?</AlertDialogTitle>
            <AlertDialogDescription>{deleting?.addition_name}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleting) return;
                try { await deleteMut.mutateAsync(deleting.id); toast.success("Deleted"); setDeleting(null); }
                catch (e) { toast.error(errorText(e, "Failed")); }
              }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </div>
  );
}

function EmployeeMultiCombobox({
  employees, value, onChange, placeholder,
}: {
  employees: Emp[];
  value: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = useMemo(() => new Set(value), [value]);
  const display = useMemo(() => {
    if (value.length === 0) return placeholder ?? "Select employees";
    if (value.length === 1) {
      const e = employees.find((x) => x.id === value[0]);
      return e ? `${e.employee_code ? e.employee_code + " - " : ""}${e.full_name}` : (placeholder ?? "Select employees");
    }
    return `${value.length} employees selected`;
  }, [value, employees, placeholder]);
  const deferredSearch = useDeferredValue(search);
  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const sel = employees.filter((e) => value.includes(e.id));
    if (!q) return [...sel, ...employees.filter((e) => !value.includes(e.id)).slice(0, 200)];
    const exact = employees.filter((e) => e.employee_code.toLowerCase() === q);
    const rest = employees.filter((e) =>
      e.employee_code.toLowerCase() !== q && matchesSearch(q, [e.full_name, e.employee_code, e.mobile])
    );
    return [...exact, ...rest].slice(0, 200);
  }, [employees, deferredSearch, value]);
  const toggle = (id: string) => {
    const next = new Set(value);
    if (next.has(id)) next.delete(id); else next.add(id);
    onChange(Array.from(next));
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
          <span className="truncate">{display}</span>
          <div className="flex items-center gap-1">
            {value.length > 0 && (
              <span className="inline-flex h-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-bold text-primary-foreground"
                onClick={(e) => { e.stopPropagation(); onChange([]); }}>
                {value.length}
              </span>
            )}
            <ChevronsUpDown className="ml-1 h-4 w-4 shrink-0 opacity-50" />
          </div>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search employee..." value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>No employee found.</CommandEmpty>
            <CommandGroup>
              {filtered.map((e) => {
                const isSel = selected.has(e.id);
                return (
                  <CommandItem key={e.id} value={e.id} onSelect={() => toggle(e.id)} className="flex items-center gap-2">
                    <div className={cn("flex h-4 w-4 items-center justify-center rounded border",
                      isSel ? "border-primary bg-primary text-primary-foreground" : "border-border bg-transparent")}>
                      {isSel && <Check className="h-3 w-3" />}
                    </div>
                    <span className="truncate">{e.employee_code ? `${e.employee_code} - ` : ""}{e.full_name}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

const DAY_BUCKETS: { value: DayBucket; label: string }[] = [
  { value: "present", label: "Present Duties" },
  { value: "ot", label: "ED" },
  { value: "ph", label: "PH" },
];

function AdditionForm() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const qc = useQueryClient();
  const isEdit = search.mode === "edit" && !!search.id;

  const types = useAdditionTypes();
  const emps = useEmployees();

  const existing = useQuery({
    queryKey: ["admin", "addition", search.id],
    enabled: isEdit,
    queryFn: async (): Promise<Addition | null> => {
      const { data, error } = await supabase
        .from("additions" as never)
        .select("id,candidate_id,addition_type_id,addition_date,addition_name,calculation_type,amount,installments,description,status,entry_mode,days,per_day_amount,include_in_total_days,affects_days_for,unit_id,repeat_monthly,end_date,prorate_by_days,counts_for_pf,counts_for_esi,formula_expression")
        .eq("id", search.id!)
        .maybeSingle();
      if (error) throw error;
      return (data as unknown) as Addition | null;
    },
  });

  const [candidateIds, setCandidateIds] = useState<string[]>([]);
  const [typeId, setTypeId] = useState("");
  const [date, setDate] = useState(() => todayIST());
  const [calc, setCalc] = useState<CalcType>("lumpsum");
  const [entryMode, setEntryMode] = useState<EntryMode>("lumpsum");
  const [days, setDays] = useState<string>("");
  const [perDayAmount, setPerDayAmount] = useState<string>("");
  const [useFormula, setUseFormula] = useState(false);
  const [formula, setFormula] = useState("");
  const [baseAmount, setBaseAmount] = useState("");
  const [amount, setAmount] = useState<string>("");
  const [installments, setInstallments] = useState<string>("1");
  const [includeInTotalDays, setIncludeInTotalDays] = useState(false);
  const [affectsDaysFor, setAffectsDaysFor] = useState<DayBucket[]>(["present"]);
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [unitId, setUnitId] = useState("");
  const [repeatMonthly, setRepeatMonthly] = useState(false);
  const [endDate, setEndDate] = useState("");
  const [prorate, setProrate] = useState(false);
  const [countsPf, setCountsPf] = useState(false);
  const [countsEsi, setCountsEsi] = useState(true);
  const units = useQuery({
    queryKey: ["admin", "additions", "units"],
    queryFn: async () => {
      const out: { id: string; code: string | null; name: string | null }[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from("units").select("id, code, name").eq("status", "active").order("code").range(from, from + 999);
        if (error) throw error;
        out.push(...((data ?? []) as typeof out));
        if ((data ?? []).length < 1000) break;
      }
      return out;
    },
    staleTime: 300_000,
  });
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  if (isEdit && existing.data && !hydrated) {
    const d = existing.data;
    setCandidateIds([d.candidate_id]);
    setTypeId(d.addition_type_id);
    setDate(d.addition_date);
    setCalc(d.calculation_type);
    setAmount(String(d.amount));
    setInstallments(String(d.installments));
    setDescription(d.description ?? "");
    setStatus(d.status);
    setEntryMode((d.entry_mode ?? "lumpsum") as EntryMode);
    setDays(d.days != null ? String(d.days) : "");
    setPerDayAmount(d.per_day_amount != null ? String(d.per_day_amount) : "");
    setIncludeInTotalDays(Boolean(d.include_in_total_days));
    setAffectsDaysFor(Array.isArray(d.affects_days_for) && d.affects_days_for.length > 0 ? d.affects_days_for : ["present"]);
    const x = d as unknown as { unit_id?: string | null; repeat_monthly?: boolean; end_date?: string | null; prorate_by_days?: boolean; counts_for_pf?: boolean; counts_for_esi?: boolean };
    setUnitId(x.unit_id ?? "");
    setRepeatMonthly(!!x.repeat_monthly);
    setEndDate(x.end_date ?? "");
    setProrate(!!x.prorate_by_days);
    const fx = (d as unknown as { formula_expression?: string | null }).formula_expression;
    if (fx && fx.trim()) { setUseFormula(true); setFormula(fx); setBaseAmount(String(d.amount ?? "")); }
    setCountsPf(!!x.counts_for_pf);
    setCountsEsi(x.counts_for_esi !== false);
    setHydrated(true);
  }

  // Auto-compute amount in days-mode
  const computedAmount = useMemo(() => {
    if (entryMode === "days_x_per_day" && useFormula) return Number(baseAmount) || 0;
    if (entryMode === "days_x_per_day") {
      const dn = Number(days) || 0;
      const pdn = Number(perDayAmount) || 0;
      return Math.round(dn * pdn * 100) / 100;
    }
    return Number(amount) || 0;
  }, [entryMode, days, perDayAmount, amount, useFormula, baseAmount]);

  const firstEmp = useMemo(() => (emps.data ?? []).find((e) => e.id === candidateIds[0]), [emps.data, candidateIds]);
  const type = useMemo(() => (types.data ?? []).find((t) => t.id === typeId), [types.data, typeId]);

  const autoName = useMemo(() => {
    if (candidateIds.length > 1) {
      const typePart = type?.name || "Addition";
      return `Multiple employees - ${typePart} - ${date}`;
    }
    const codePart = firstEmp?.employee_code || firstEmp?.full_name || "EMP";
    const typePart = type?.name || "Addition";
    return `${codePart} - ${typePart} - ${date}`;
  }, [firstEmp, type, date, candidateIds.length]);

  const toggleBucket = (b: DayBucket) => {
    setAffectsDaysFor((prev) => prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]);
  };

  const saveMut = useMutation({
    mutationFn: async () => {
      if (candidateIds.length === 0) throw new Error("Select at least one employee");
      if (!typeId) throw new Error("Select an addition type");
      const amt = computedAmount;
      if (!Number.isFinite(amt) || amt < 0) throw new Error("Enter a valid amount");
      const inst = Math.max(1, parseInt(installments, 10) || 1);
      if (repeatMonthly && !unitId) throw new Error("Pick the site for a monthly allowance, so it is not paid at the guard's other sites");
      if (repeatMonthly && endDate && endDate < date) throw new Error("End date must be after the start date");
      const formulaOn = entryMode === "days_x_per_day" && useFormula;
      if (formulaOn) {
        if (!formula.trim()) throw new Error("Write the formula");
        const v = validateExpression(formula);
        if (!v.ok) throw new Error(`Formula: ${v.error}`);
      }
      const typePart = type?.name || "Addition";
      const basePayload = {
        formula_expression: formulaOn ? formula.trim() : null,
        addition_type_id: typeId,
        addition_date: date,
        calculation_type: calc,
        amount: amt,
        installments: inst,
        description: description.trim(),
        status,
        entry_mode: entryMode,
        days: entryMode === "days_x_per_day" ? (Number(days) || 0) : null,
        per_day_amount: entryMode === "days_x_per_day" ? (Number(perDayAmount) || 0) : null,
        include_in_total_days: entryMode === "days_x_per_day" ? includeInTotalDays : false,
        affects_days_for: entryMode === "days_x_per_day" && includeInTotalDays ? affectsDaysFor : [],
        unit_id: unitId || null,
        repeat_monthly: repeatMonthly,
        end_date: repeatMonthly && endDate ? endDate : null,
        prorate_by_days: prorate,
        counts_for_pf: countsPf,
        counts_for_esi: countsEsi,
      };
      if (isEdit && search.id) {
        const payload = { ...basePayload, candidate_id: candidateIds[0], addition_name: autoName };
        const { error } = await supabase.from("additions" as never).update(payload as never).eq("id", search.id);
        if (error) throw error;
        void logActivity({ module: "Additions", action: "update", entityType: "additions", entityId: search.id, entityLabel: autoName });
      } else {
        const rows = candidateIds.map((cid) => {
          const e = (emps.data ?? []).find((x) => x.id === cid);
          const codePart = e?.employee_code || e?.full_name || "EMP";
          return { ...basePayload, candidate_id: cid, addition_name: `${codePart} - ${typePart} - ${date}` };
        });
        const { error } = await supabase.from("additions" as never).insert(rows as never);
        if (error) throw error;
        void logActivity({ module: "Additions", action: "create", entityType: "additions", entityLabel: `${rows.length} addition(s)` });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK_ADD });
      qc.invalidateQueries({ queryKey: ["payroll-register-compute"] });
      toast.success(isEdit ? "Addition updated" : "Additions created");
      navigate({ to: "/admin/additions", search: { mode: "list" } });
    },
    onError: (e) => toast.error(errorText(e, "Failed")),
  });

  return (
    <div>
      <PageHeader
        title={isEdit ? "Edit Addition" : "Create Addition"}
        description="Use 'Days × per-day' mode to log paid holidays / extra duties that should also bump the employee's total days in payroll."
        crumbs={[{ label: "Employees", to: "/admin/employees" }, { label: "Additions", to: "/admin/additions" }, { label: isEdit ? "Edit" : "Create" }]}
      />
      <div className="mb-3">
        <Link to="/admin/additions" search={{ mode: "list" }} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="h-4 w-4" /> Back
        </Link>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5">
        <h3 className="mb-4 text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground">Addition Information</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <div className="grid gap-1.5">
            <Label>* Employee(s)</Label>
            <EmployeeMultiCombobox employees={emps.data ?? []} value={candidateIds} onChange={setCandidateIds} placeholder="Select employees" />
          </div>
          <div className="grid gap-1.5">
            <Label>* Addition Type</Label>
            <SearchSelect
              value={typeId}
              onChange={setTypeId}
              options={(types.data ?? []).map((t) => ({ value: t.id, label: t.name, hint: t.code || undefined }))}
              placeholder="Select type"
              searchPlaceholder="Search type…"
              emptyText="No type found."
              ariaLabel="Select addition type"
            />
          </div>
          <div className="grid gap-1.5">
            <Label>* Date</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label>* Addition Name</Label>
            <Input value={autoName} readOnly className="bg-muted/40" />
          </div>

          <div className="grid gap-1.5 md:col-span-2 lg:col-span-4">
            <Label>* Entry Mode</Label>
            <div className="flex gap-2">
              <button type="button" onClick={() => setEntryMode("lumpsum")}
                className={cn("rounded-lg border px-3 py-1.5 text-sm", entryMode === "lumpsum" ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}>
                Lumpsum Amount
              </button>
              <button type="button" onClick={() => setEntryMode("days_x_per_day")}
                className={cn("rounded-lg border px-3 py-1.5 text-sm", entryMode === "days_x_per_day" ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}>
                Days × Per-day Amount
              </button>
            </div>
          </div>

          {entryMode === "lumpsum" ? (
            <>
              <div className="grid gap-1.5">
                <Label>* Calculation Type</Label>
                <Select value={calc} onValueChange={(v) => setCalc(v as CalcType)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="lumpsum">Lumpsum Amount</SelectItem>
                    <SelectItem value="per_duty_amount">Based On Duty And Per Day Amount</SelectItem>
                    <SelectItem value="total_amount">Based On Duty And Total Amount</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>* Addition Amount</Label>
                <Input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label>* Installments</Label>
                <Input type="number" min="1" step="1" value={installments} onChange={(e) => setInstallments(e.target.value)} disabled={calc !== "lumpsum"} />
              </div>
            </>
          ) : (
            <>
              <div className="grid gap-1.5">
                <Label>* Number of Days</Label>
                <Input type="number" min="0" step="0.5" value={days} onChange={(e) => setDays(e.target.value)} placeholder="e.g. 2" />
              </div>
              <div className="grid gap-1.5">
                <Label>* Amount per Day (₹)</Label>
                <Input type="number" min="0" step="0.01" value={perDayAmount} onChange={(e) => setPerDayAmount(e.target.value)} placeholder="e.g. 500" />
              </div>
              <div className="grid gap-1.5">
                <Label>Computed Amount</Label>
                <Input value={fmtINR(computedAmount)} readOnly className="bg-muted/40 font-semibold" />
              </div>
            </>
          )}

          <div className="grid gap-1.5">
            <Label>Status</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as Status)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="paused">Paused</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {entryMode === "days_x_per_day" && (
            <div className="grid gap-3 md:col-span-2 lg:col-span-4 rounded-xl border border-border bg-muted/20 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <Label className="text-foreground">Use a custom formula</Label>
                  <p className="text-xs text-muted-foreground">Worked out separately for each employee in payroll, using their own days and pay.</p>
                </div>
                <Switch checked={useFormula} onCheckedChange={setUseFormula} />
              </div>
              {useFormula && (
                <AdditionFormulaBuilder
                  formula={formula}
                  setFormula={setFormula}
                  baseAmount={baseAmount}
                  setBaseAmount={setBaseAmount}
                  days={Number(days) || 0}
                  perDay={Number(perDayAmount) || 0}
                />
              )}
            </div>
          )}

          {entryMode === "days_x_per_day" && (
            <div className="grid gap-1.5 md:col-span-2 lg:col-span-4 rounded-xl border border-dashed border-border bg-muted/20 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-foreground">Include these days in employee's total days?</Label>
                  <p className="text-xs text-muted-foreground">When ON, the days here add to T-days in payroll (e.g. paid holiday counts as worked).</p>
                </div>
                <Switch checked={includeInTotalDays} onCheckedChange={setIncludeInTotalDays} />
              </div>
              {includeInTotalDays && (
                <div className="mt-2">
                  <Label className="text-xs uppercase tracking-wider text-muted-foreground">Add days to which buckets</Label>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {DAY_BUCKETS.map((b) => (
                      <button key={b.value} type="button" onClick={() => toggleBucket(b.value)}
                        className={cn("rounded-md border px-3 py-1 text-xs font-medium",
                          affectsDaysFor.includes(b.value) ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}>
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="grid gap-3 md:col-span-2 lg:col-span-4 rounded-xl border border-border bg-muted/20 p-4">
            <div>
              <Label className="text-foreground">Payroll rules</Label>
              <p className="text-xs text-muted-foreground">For an allowance paid to one guard only, e.g. ₹2,000 for CCTV duty.</p>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <div className="grid gap-1.5">
                <Label>Site (CLI)</Label>
                <SearchSelect
                  value={unitId || "__all"}
                  onChange={(v) => setUnitId(v === "__all" ? "" : v)}
                  options={[
                    { value: "__all", label: "All sites" },
                    ...(units.data ?? []).map((u) => ({ value: u.id, label: `${u.code ?? "CLI"} — ${u.name ?? ""}`.trim(), hint: u.code || undefined })),
                  ]}
                  placeholder="All sites"
                  searchPlaceholder="Search site (CLI or name)…"
                  emptyText="No site found."
                  ariaLabel="Select site for addition"
                />
              </div>
              {repeatMonthly && (
                <div className="grid gap-1.5">
                  <Label>End date (optional)</Label>
                  <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                </div>
              )}
            </div>
            {([
              ["Repeat every month", "Paid each payroll from the date above until the end date (or until stopped).", repeatMonthly, setRepeatMonthly],
              ["Pay by days worked", "Reduced for days not worked: amount × present days ÷ contract days.", prorate, setProrate],
              ["Counts for PF", "Adds this allowance to the PF wage, within the contract's PF ceiling.", countsPf, setCountsPf],
              ["Counts for ESI", "Includes this allowance in the ESI wage and the ₹21,000 limit.", countsEsi, setCountsEsi],
            ] as const).map(([label, hint, val, set]) => (
              <div key={label} className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-foreground">{label}</p>
                  <p className="text-xs text-muted-foreground">{hint}</p>
                </div>
                <Switch checked={val} onCheckedChange={set} />
              </div>
            ))}
          </div>

          <div className="grid gap-1.5 md:col-span-2 lg:col-span-4">
            <Label>Description</Label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description" rows={3} />
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => navigate({ to: "/admin/additions", search: { mode: "list" } })} disabled={saving}>Cancel</Button>
          <Button type="button" disabled={saving || candidateIds.length === 0 || !typeId || computedAmount <= 0} onClick={async () => {
            setSaving(true);
            try { await saveMut.mutateAsync(); } finally { setSaving(false); }
          }}>{saving ? "Saving…" : "Save"}</Button>
        </div>
      </div>
    </div>
  );
}



const ADDITION_FORMULA_VARS: { key: string; label: string; sample: number }[] = [
  { key: "amount", label: "Amount entered", sample: 0 },
  { key: "days", label: "Days entered", sample: 0 },
  { key: "per_day", label: "Per-day entered", sample: 0 },
  { key: "present", label: "Present days", sample: 24 },
  { key: "ot", label: "Extra Duty days", sample: 2 },
  { key: "ph", label: "Paid Holiday days", sample: 1 },
  { key: "payable_days", label: "Total paid days", sample: 27 },
  { key: "payroll_days", label: "Payroll days (contract base)", sample: 26 },
  { key: "days_in_month", label: "Days in month", sample: 30 },
  { key: "basic", label: "Basic", sample: 12000 },
  { key: "da", label: "DA", sample: 4000 },
  { key: "gross", label: "Contract gross", sample: 20000 },
  { key: "earned_gross", label: "Earned gross", sample: 18000 },
];

function AdditionFormulaBuilder({ formula, setFormula, baseAmount, setBaseAmount, days, perDay }: {
  formula: string; setFormula: (v: string) => void; baseAmount: string; setBaseAmount: (v: string) => void; days: number; perDay: number;
}) {
  const insert = (t: string) => setFormula((formula.trim() ? formula.trimEnd() + " " : "") + t);
  const sampleCtx: Record<string, number> = Object.fromEntries(ADDITION_FORMULA_VARS.map((v) => [v.key, v.sample]));
  sampleCtx.amount = Number(baseAmount) || 0; sampleCtx.days = days; sampleCtx.per_day = perDay;
  sampleCtx.worked = sampleCtx.present; sampleCtx.working_days = sampleCtx.payroll_days;
  const check = formula.trim() ? validateExpression(formula) : null;
  let preview: number | null = null;
  if (check?.ok) { try { preview = Math.max(0, Math.round(evaluateExpression(formula, sampleCtx) * 100) / 100); } catch { preview = null; } }
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5 md:max-w-xs">
        <Label>Amount (₹) — use as "amount" in the formula</Label>
        <Input type="number" min="0" step="0.01" value={baseAmount} onChange={(e) => setBaseAmount(e.target.value)} placeholder="e.g. 3000" />
      </div>
      <div className="grid gap-1.5">
        <Label>Formula</Label>
        <Input value={formula} onChange={(e) => setFormula(e.target.value)} placeholder="e.g. amount / payroll_days * present * 2" className="font-mono" />
        {check && !check.ok && <p className="text-xs text-destructive">{check.error}</p>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {ADDITION_FORMULA_VARS.map((v) => (
          <button key={v.key} type="button" title={v.label} onClick={() => insert(v.key)}
            className="rounded-md border border-border px-2 py-1 text-xs text-foreground hover:border-primary hover:text-primary">
            {v.label} <span className="font-mono text-muted-foreground">{v.key}</span>
          </button>
        ))}
        {["+", "-", "*", "/", "(", ")", "min(", "max(", "round("].map((op) => (
          <button key={op} type="button" onClick={() => insert(op)}
            className="rounded-md border border-border px-2 py-1 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary">{op}</button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Use * for a multiplier (e.g. "* 2"). Pay item names from the contract also work (e.g. special_allowance, hra).
        {preview != null && <> Example for 24 present / 26 payroll days / 30-day month: <span className="font-semibold text-foreground">₹{preview.toLocaleString("en-IN")}</span></>}
      </p>
    </div>
  );
}
