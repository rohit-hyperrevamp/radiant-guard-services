import { formatDate } from "@/lib/format";
import { useCanProcessPayroll } from "@/lib/bank-file-api";
import { FormField } from "@/components/FormField";
import { dateRangeLabel } from "@/lib/date-range-label";
import { todayIST } from "@/lib/contract-renewals";
import { matchesSearch } from "@/lib/search-match";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useDeferredValue, useMemo, useState } from "react";
import { RecordViewButton } from "@/components/RecordViewButton";
import { Coins, Download, Edit2, Plus, Trash2, ChevronLeft } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { cn } from "@/lib/utils";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { PayrollTabs } from "@/components/PayrollTabs";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { SearchSelect } from "@/components/SearchSelect";
import { DeductionAttendanceWarning } from "@/components/DeductionAttendanceWarning";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { EmployeeMultiPicker } from "@/components/EmployeeMultiPicker";
import { fetchEmployeesByIds, useEmployeesByIds } from "@/lib/employee-search";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { z } from "zod";
import { CHARTER_UNITS_QK, fetchCharterUnits } from "@/lib/charter-units";
import { fetchLiveContractDeductions } from "@/lib/contract-deductions-live";
import { fetchInChunks } from "@/lib/supabase-batch";
import { errorText } from "@/lib/form-copy";

const searchSchema = z.object({
  mode: z.enum(["list", "create", "edit"]).default("list"),
  id: z.string().optional(),
});

export const Route = createFileRoute("/admin/deductions")({
  validateSearch: (s) => searchSchema.parse(s),
  component: DeductionsPage,
});

type CalcType = "lumpsum" | "emi";
type Status = "active" | "paused" | "completed" | "cancelled";
type EntryMode = "lumpsum" | "days_x_per_day";
type DayBucket = "present" | "worked" | "ot" | "ph";

type Deduction = {
  id: string;
  candidate_id: string;
  deduction_type_id: string;
  deduction_date: string;
  deduction_name: string;
  calculation_type: CalcType;
  amount: number;
  installments: number;
  min_duty?: number;
  max_duty?: number;
  description: string;
  status: Status;
  source_kind?: string | null;
  entry_mode?: EntryMode;
  days?: number | null;
  per_day_amount?: number | null;
  include_in_total_days?: boolean;
  affects_days_for?: DayBucket[];
  emi_group_id?: string | null;
  emi_index?: number | null;
  emi_total?: number | null;
};

/** Split a total into n monthly instalments; the last one absorbs rounding. */
function splitEmi(total: number, n: number): number[] {
  const per = Math.round((total / n) * 100) / 100;
  const parts = Array.from({ length: n }, () => per);
  parts[n - 1] = Math.round((total - per * (n - 1)) * 100) / 100;
  return parts;
}

/** Add whole months to a yyyy-mm-dd date, clamping to the end of shorter months. */
function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

const DAY_BUCKETS: { value: DayBucket; label: string }[] = [
  { value: "present", label: "Present Duties" },
  { value: "ot", label: "ED" },
  { value: "ph", label: "PH" },
];

type DType = { id: string; name: string; code: string; is_active: boolean };
type Emp = { id: string; full_name: string; employee_code: string; mobile: string };

const QK_DED = ["admin", "deductions"] as const;

function fmtINR(n: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

function amendmentHead(name: string): string {
  return name
    .replace(/\s+—\s+amendment\s+v\d+\s*\([^)]*\)\s*$/i, "")
    .replace(/\s+recovery\s*\(v\d+\)\s+—\s+\d{4}-\d{2}\s*$/i, "");
}

function DeductionsPage() {
  const search = Route.useSearch();
  if (search.mode === "create" || search.mode === "edit") return <DeductionForm />;
  return <DeductionList />;
}

function useDeductionTypes() {
  return useQuery({
    // All types: old deductions keep showing a switched-off type; the picker offers active ones only.
    queryKey: ["admin", "deduction-types", "all"],
    queryFn: async (): Promise<DType[]> => {
      const { data, error } = await supabase
        .from("deduction_types" as never)
        .select("id,name,code,is_active")
        .order("sort_order");
      if (error) throw error;
      return (data as unknown) as DType[];
    },
  });
}

function toEmp(c: Record<string, unknown>): Emp {
  return {
    id: c.id as string,
    full_name: (c.full_name as string) ?? "",
    employee_code: (c.employee_code as string) ?? "",
    mobile: (c.mobile as string) ?? "",
  };
}

/**
 * Only the people named in the register — not the whole ~29k directory (the
 * approach the Additions list uses).
 */
function useListedEmployees(ids: string[]) {
  return useQuery({
    queryKey: ["admin", "deductions-list-employees", ids],
    enabled: ids.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<Emp[]> => {
      const rows = await fetchInChunks<Record<string, unknown>>(ids, (chunk, from, to) =>
        supabase
          .from("candidates")
          .select("id,full_name,employee_code,mobile")
          .in("id", chunk)
          .order("id")
          .range(from, to),
      );
      return rows.map(toEmp);
    },
  });
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

type LineRow = {
  key: string;
  candidateId: string;
  employee: string;
  employeeCode: string;
  unitName: string;
  designation: string;
  head: string;
  source: "recorded" | "contract";
  sourceLabel: string;
  date: string;
  amount: number;
  status: string;
  record?: Deduction;
};

/**
 * One single deductions register. Every deduction — manually recorded, auto
 * generated (uniform / GPAIP / unit fee) and the live contract + statutory
 * heads (EE EPF, EE ESI, Professional Tax, LWF…) — is listed as its OWN line
 * item so each head can be processed and reconciled separately.
 */
function DeductionList() {
  const navigate = useNavigate();
  // Only people the database lets save see Add / Edit / Delete.
  const canWrite = useCanProcessPayroll().data === true;
  const qc = useQueryClient();
  const types = useDeductionTypes();

  const now = new Date();
  const [monthIdx, setMonthIdx] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());
  const [unitId, setUnitId] = useState<string>("");
  const [q, setQ] = useState("");
  const [headFilter, setHeadFilter] = useState<string>("all");

  const unitsQ = useQuery({ queryKey: CHARTER_UNITS_QK, queryFn: fetchCharterUnits });
  const units = unitsQ.data?.units ?? [];
  const effectiveUnitId = unitId || units[0]?.id || "";
  const unitName = units.find((u) => u.id === effectiveUnitId)?.name ?? "";

  const pad = (n: number) => String(n).padStart(2, "0");
  const start = `${year}-${pad(monthIdx + 1)}-01`;
  const lastDay = new Date(year, monthIdx + 1, 0).getDate();
  const todayIso = todayIST();
  const monthEnd = `${year}-${pad(monthIdx + 1)}-${pad(lastDay)}`;
  const end = monthEnd > todayIso && start <= todayIso ? todayIso : monthEnd;

  // Recorded / auto-generated deduction rows for this period.
  const recordedQ = useQuery({
    queryKey: [...QK_DED, start, monthEnd, effectiveUnitId],
    enabled: !!effectiveUnitId,
    queryFn: async (): Promise<Deduction[]> => {
      // A month holds thousands of rows across all sites; scope to the unit
      // (or unit-less rows) and page past the 1,000-row API cap.
      const out: Deduction[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from("deductions" as never)
          .select("id,candidate_id,deduction_type_id,deduction_date,deduction_name,calculation_type,amount,installments,description,status,min_duty,max_duty,source_kind,created_at")
          .gte("deduction_date", start)
          .lte("deduction_date", monthEnd)
          .or(`unit_id.eq.${effectiveUnitId},unit_id.is.null`)
          .order("deduction_date", { ascending: false })
          .order("id")
          .range(from, from + 999);
        if (error) throw error;
        const page = (data as unknown) as Deduction[];
        out.push(...page);
        if (page.length < 1000) break;
      }
      return out;
    },
  });

  // Which employees belong to the selected unit (primary posting or mapped).
  const rosterQ = useQuery({
    queryKey: ["deductions", "unit-roster", effectiveUnitId],
    enabled: !!effectiveUnitId,
    queryFn: async (): Promise<Set<string>> => {
      const [{ data: primary }, { data: links }] = await Promise.all([
        supabase.from("candidates").select("id").eq("unit_id", effectiveUnitId),
        supabase.from("candidate_units").select("candidate_id").eq("unit_id", effectiveUnitId),
      ]);
      return new Set([
        ...((primary ?? []).map((c) => c.id as string)),
        ...((links ?? []).map((l) => l.candidate_id as string)),
      ]);
    },
  });

  // Live contract + statutory lines for the same unit & period.
  const liveQ = useQuery({
    queryKey: ["contract-deductions-live", effectiveUnitId, start, end],
    enabled: !!effectiveUnitId,
    queryFn: () => fetchLiveContractDeductions({ unitId: effectiveUnitId, unitName, start, end }),
  });

  const listedIds = useMemo(
    () => Array.from(new Set((recordedQ.data ?? []).map((d) => d.candidate_id).filter(Boolean))).sort(),
    [recordedQ.data],
  );
  const emps = useListedEmployees(listedIds);
  const typeMap = useMemo(() => new Map((types.data ?? []).map((t) => [t.id, t])), [types.data]);
  const empMap = useMemo(() => new Map((emps.data ?? []).map((e) => [e.id, e])), [emps.data]);

  const rows: LineRow[] = useMemo(() => {
    const out: LineRow[] = [];
    const roster = rosterQ.data;

    // Once payroll is processed the run posts the real deduction rows into the
    // ledger. From that moment the live contract/statutory projection is a
    // duplicate (and can differ, because it recomputes on today's attendance),
    // so it is suppressed for every employee that already has posted lines.
    const postedCandidates = new Set(
      (recordedQ.data ?? [])
        .filter((d) => d.source_kind === "payroll_run" || d.source_kind === "payroll_amendment")
        .map((d) => d.candidate_id),
    );

    for (const r of liveQ.data?.rows ?? []) {
      if (postedCandidates.has(r.candidateId)) continue;
      for (const l of r.lines) {
        out.push({
          key: `live:${r.candidateId}:${l.name}`,
          candidateId: r.candidateId,
          employee: r.name,
          employeeCode: r.employeeCode,
          unitName: r.unitName,
          designation: r.designation,
          head: l.name,
          source: "contract",
          sourceLabel: "Contract / statutory (projected)",
          date: `${start} → ${end}`,
          amount: l.amount,
          status: "active",
        });
      }
    }


    for (const d of recordedQ.data ?? []) {
      if (roster && roster.size > 0 && !roster.has(d.candidate_id)) continue;
      const emp = empMap.get(d.candidate_id);
      out.push({
        key: `rec:${d.id}`,
        candidateId: d.candidate_id,
        employee: emp?.full_name ?? "—",
        employeeCode: emp?.employee_code ?? "",
        unitName,
        designation: "—",
        head: d.source_kind === "payroll_amendment"
          ? amendmentHead(d.deduction_name)
          : typeMap.get(d.deduction_type_id)?.name || d.deduction_name,
        source: "recorded",
        sourceLabel:
          d.source_kind === "issuance" ? "Auto · Uniform issued"
          : d.source_kind === "unit_fee" ? "Auto · Unit fee"
          : d.source_kind === "payroll_run" ? "Payroll processed"
          : d.source_kind === "payroll_amendment" ? "Payroll amendment"
          : "Recorded",

        date: d.deduction_date,
        amount: Number(d.amount) || 0,
        status: d.status,
        record: d,
      });
    }

    return out.sort((a, b) => a.employee.localeCompare(b.employee) || a.head.localeCompare(b.head));
  }, [liveQ.data, recordedQ.data, rosterQ.data, empMap, typeMap, unitName, start, end]);

  const heads = useMemo(
    () => Array.from(new Set(rows.map((r) => r.head))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );

  const deferredQ = useDeferredValue(q);
  const filtered = useMemo(() => {
    const s = deferredQ.trim().toLowerCase();
    return rows.filter((r) => {
      if (headFilter !== "all" && r.head !== headFilter) return false;
      if (!s) return true;
      return (
        matchesSearch(s, [r.employee, r.employeeCode, r.head, r.designation])
      );
    });
  }, [rows, deferredQ, headFilter]);

  const byHead = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of filtered) m.set(r.head, (m.get(r.head) ?? 0) + r.amount);
    return Array.from(m, ([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
  }, [filtered]);

  const total = useMemo(() => filtered.reduce((s, r) => s + r.amount, 0), [filtered]);

  const pg = usePagination(filtered);

  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("deductions" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Deductions", action: "delete", entityType: "deductions", entityId: id });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: QK_DED }),
  });

  const [deleting, setDeleting] = useState<Deduction | null>(null);

  return (
    <div>
      <PageHeader
        tabs={<PayrollTabs />}
        title="Deductions"
        description="Every deduction head — recorded, auto-generated and contract/statutory — as its own line item, per employee."
        crumbs={[{ label: "Payroll", to: "/admin/payroll" }, { label: "Deductions" }]}
        actions={
          <>
            <Button variant="outline" disabled={filtered.length === 0} className="rounded-full"
              onClick={() => downloadCsv(
                `deductions-${start}-to-${end}`,
                filtered.map((r) => ({
                  employee_code: r.employeeCode,
                  employee: r.employee,
                  unit: r.unitName,
                  designation: r.designation,
                  head: r.head,
                  source: r.sourceLabel,
                  date: r.date,
                  amount: r.amount,
                  status: r.status,
                })),
                [
                  { key: "employee_code", header: "Emp Code" },
                  { key: "employee", header: "Employee" },
                  { key: "unit", header: "Client" },
                  { key: "designation", header: "Designation" },
                  { key: "head", header: "Deduction Head" },
                  { key: "source", header: "Source" },
                  { key: "date", header: "Date / Period" },
                  { key: "amount", header: "Amount" },
                  { key: "status", header: "Status" },
                ],
              )}
            ><Download className="mr-1.5 h-4 w-4" /> Export</Button>
            {canWrite && <Button onClick={() => navigate({ to: "/admin/deductions", search: { mode: "create" } })} className="rounded-full">
              <Plus className="mr-1.5 h-4 w-4" /> Add Deduction
            </Button>}
          </>
        }
        kpis={
          <>
            <PageStat
              label="Total deductions"
              value={fmtINR(total)}
              sub={`${filtered.length} lines · ${new Set(filtered.map((r) => r.candidateId)).size} employees`}
              active={headFilter === "all"}
              onClick={() => setHeadFilter("all")}
            />
            {/* Four tiles at most; every head and its amount is a tab below. */}
            {(byHead.length > 3
              ? [...byHead.slice(0, 2), { name: "Other heads", amount: byHead.slice(2).reduce((t, h) => t + h.amount, 0) }]
              : byHead
            ).map((h) => (
              <PageStat
                key={h.name}
                label={h.name}
                value={fmtINR(h.amount)}
                active={headFilter === h.name}
                onClick={h.name === "Other heads" && !heads.includes(h.name) ? undefined : () => setHeadFilter(headFilter === h.name ? "all" : h.name)}
              />
            ))}
            {byHead.length === 0 && <PageStat label="Deduction heads" value="0" />}
          </>
        }
      />

      <RegisterCard
        title="Deductions register"
        subtitle={`Total ${fmtINR(total)} · ${dateRangeLabel(start, end)}`}
        tabs={
          heads.length > 0 && (
            <RegisterTabs
              label="Deduction head"
              value={headFilter}
              onChange={(v) => setHeadFilter(headFilter === v ? "all" : v)}
              items={[
                { value: "all", label: "All heads" },
                ...byHead.map((h) => ({ value: h.name, label: `${h.name} · ${fmtINR(h.amount)}` })),
              ]}
            />
          )
        }
        filters={
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,20rem)_10rem_8rem]">
            <SearchSelect
              value={effectiveUnitId}
              onChange={setUnitId}
              options={units.map((u) => ({ value: u.id, label: u.name || u.code, hint: u.customer_name || undefined }))}
              placeholder="Select client…"
              searchPlaceholder="Search client…"
              emptyText="No client found."
              ariaLabel="Select client"
              className="h-10 rounded-full"
            />
            <Select value={String(monthIdx)} onValueChange={(v) => setMonthIdx(Number(v))}>
              <SelectTrigger aria-label="Month" className="h-10 w-full rounded-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MONTHS.map((m, i) => <SelectItem key={m} value={String(i)}>{m}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
              <SelectTrigger aria-label="Year" className="h-10 w-full rounded-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {[year - 2, year - 1, year, year + 1].map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search employee, head or designation…" />}
        count={`${filtered.length.toLocaleString("en-IN")} line ${filtered.length === 1 ? "item" : "items"} · ${dateRangeLabel(start, end)}`}
      >
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3.5 font-medium">Employee</th>
                <th className="px-5 py-3.5 font-medium">Designation</th>
                <th className="px-5 py-3.5 font-medium">Deduction Head</th>
                <th className="px-5 py-3.5 font-medium">Source</th>
                <th className="px-5 py-3.5 font-medium">Date / Period</th>
                <th className="px-5 py-3.5 text-right font-medium">Amount</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
                <th className="px-5 py-3.5 text-right font-medium" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((r) => (
                <tr key={r.key} className="hover:bg-secondary/70">
                  <td data-label="Employee" className="px-5 py-3">
                    <RegisterNameCell name={r.employee} secondary={r.employeeCode} />
                  </td>
                  <td data-label="Designation" className="px-5 py-3 text-muted-foreground">{r.designation}</td>
                  <td data-label="Deduction head" className="px-5 py-3">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Coins className="h-3.5 w-3.5 text-muted-foreground" />
                      {r.head}
                    </span>
                  </td>
                  <td data-label="Source" className="px-5 py-3">
                    <span className={cn(
                      "rounded-md px-2 py-0.5 text-[11px] font-semibold",
                      r.source === "contract"
                        ? "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300"
                        : "bg-secondary text-muted-foreground",
                    )}>{r.sourceLabel}</span>
                  </td>
                  <td data-label="Date / period" className="px-5 py-3 text-muted-foreground">{r.date}</td>
                  <td data-label="Amount" className={cn("px-5 py-3 text-right tabular-nums", r.amount < 0 && "font-semibold text-destructive")}>
                    {fmtINR(r.amount)}
                  </td>
                  <td data-label="Status" className="px-5 py-3">
                    <span className={
                      r.status === "active" ? "rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300"
                      : r.status === "paused" ? "rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300"
                      : r.status === "completed" ? "rounded-md bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-800 dark:text-sky-300"
                      : "rounded-md bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground"
                    }>{r.status}</span>
                  </td>
                  <td data-label="Actions" className="px-5 py-3 text-right" data-col="actions">
                    {r.record ? (
                      <div className="inline-flex items-center gap-1">
                        <RecordViewButton record={r.record} title="Deduction details" />
                        <RowActionsMenu
                          actions={[
                            { label: "Edit", icon: Edit2, hidden: !canWrite, onClick: () => navigate({ to: "/admin/deductions", search: { mode: "edit", id: r.record!.id } }) },
                            { label: "Delete", icon: Trash2, hidden: !canWrite, destructive: true, onClick: () => setDeleting(r.record!) },
                          ]}
                        />
                      </div>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">Auto</span>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    {liveQ.isLoading || recordedQ.isLoading ? "Computing deductions…" : "No deductions for this unit and period."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete deduction?</AlertDialogTitle>
            <AlertDialogDescription>{deleting?.deduction_name}</AlertDialogDescription>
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


function DeductionForm() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const qc = useQueryClient();
  const isEdit = search.mode === "edit" && !!search.id;

  const types = useDeductionTypes();

  const existing = useQuery({
    queryKey: ["admin", "deduction", search.id],
    enabled: isEdit,
    queryFn: async (): Promise<Deduction | null> => {
      const { data, error } = await supabase
        .from("deductions" as never)
        .select("id,candidate_id,unit_id,deduction_type_id,deduction_date,deduction_name,calculation_type,amount,installments,description,status,min_duty,max_duty,entry_mode,days,per_day_amount,include_in_total_days,affects_days_for,emi_group_id,emi_index,emi_total")
        .eq("id", search.id!)
        .maybeSingle();
      if (error) throw error;
      return (data as unknown) as Deduction | null;
    },
  });
  // All parts of an instalment plan: the form shows the plan (first date, real total), not one part times the count.
  const groupId = existing.data?.emi_group_id ?? null;
  const plan = useQuery({
    queryKey: ["admin", "deduction-plan", groupId],
    enabled: !!groupId,
    queryFn: async () => {
      const { data, error } = await supabase.from("deductions" as never).select("id,amount,deduction_date").eq("emi_group_id", groupId!).order("deduction_date").order("emi_index");
      if (error) throw error;
      const parts = (data ?? []) as unknown as { id: string; amount: number; deduction_date: string }[];
      return { ids: parts.map((x) => x.id), count: parts.length, start: parts[0]?.deduction_date ?? "", total: Math.round(parts.reduce((t, x) => t + Number(x.amount || 0), 0) * 100) / 100 };
    },
  });

  const [candidateIds, setCandidateIds] = useState<string[]>([]);
  const [typeId, setTypeId] = useState("");
  const [dedUnitId, setDedUnitId] = useState<string>("");
  const formUnitsQ = useQuery({ queryKey: CHARTER_UNITS_QK, queryFn: fetchCharterUnits });
  const [date, setDate] = useState(() => todayIST());
  const [calc, setCalc] = useState<CalcType>("lumpsum");
  const [entryMode, setEntryMode] = useState<EntryMode>("lumpsum");
  const [days, setDays] = useState<string>("");
  const [perDayAmount, setPerDayAmount] = useState<string>("");
  const [includeInTotalDays, setIncludeInTotalDays] = useState(false);
  const [affectsDaysFor, setAffectsDaysFor] = useState<DayBucket[]>(["present"]);
  const [amount, setAmount] = useState<string>("");
  const [installments, setInstallments] = useState<string>("1");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  if (isEdit && existing.data && !hydrated && (!groupId || plan.data)) {
    const d = existing.data;
    setCandidateIds([d.candidate_id]);
    setTypeId(d.deduction_type_id);
    setDedUnitId(((d as unknown as { unit_id?: string | null }).unit_id) ?? "");
    setDate(plan.data?.start || d.deduction_date);
    setCalc(d.calculation_type === "emi" ? "emi" : "lumpsum");
    setAmount(String(plan.data?.total ?? d.amount));
    setInstallments(String(plan.data?.count ?? d.installments));
    setDescription(d.description ?? "");
    setStatus(d.status);
    setEntryMode((d.entry_mode ?? "lumpsum") as EntryMode);
    setDays(d.days != null ? String(d.days) : "");
    setPerDayAmount(d.per_day_amount != null ? String(d.per_day_amount) : "");
    setIncludeInTotalDays(Boolean(d.include_in_total_days));
    setAffectsDaysFor(Array.isArray(d.affects_days_for) && d.affects_days_for.length > 0 ? d.affects_days_for : ["present"]);
    setHydrated(true);
  }

  const emps = useEmployeesByIds(candidateIds);
  const firstEmp = candidateIds[0] ? emps.data?.get(candidateIds[0]) : undefined;
  const type = useMemo(() => (types.data ?? []).find((t) => t.id === typeId), [types.data, typeId]);

  const computedAmount = useMemo(() => {
    if (entryMode === "days_x_per_day") {
      return Math.round((Number(days) || 0) * (Number(perDayAmount) || 0) * 100) / 100;
    }
    return Number(amount) || 0;
  }, [entryMode, days, perDayAmount, amount]);

  const toggleBucket = (b: DayBucket) =>
    setAffectsDaysFor((prev) => prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b]);

  // Auto-generated deduction name: "{emp_code} - {type} - {date}"
  const autoName = useMemo(() => {
    if (candidateIds.length > 1) {
      const typePart = type?.name || "Deduction";
      return `Multiple employees - ${typePart} - ${date}`;
    }
    const codePart = firstEmp?.employee_code || firstEmp?.full_name || "EMP";
    const typePart = type?.name || "Deduction";
    return `${codePart} - ${typePart} - ${date}`;
  }, [firstEmp, type, date, candidateIds.length]);

  const saveMut = useMutation({
    mutationFn: async () => {
      if (candidateIds.length === 0) throw new Error("Select at least one employee");
      if (!typeId) throw new Error("Select a deduction type");
      const amt = computedAmount;
      if (!Number.isFinite(amt) || amt < 0) throw new Error("Enter a valid amount");
      const isEmi = entryMode === "lumpsum" && calc === "emi";
      const inst = Math.max(1, parseInt(installments, 10) || 1);
      const typePart = type?.name || "Deduction";
      const extras = {
        entry_mode: entryMode,
        days: entryMode === "days_x_per_day" ? (Number(days) || 0) : null,
        per_day_amount: entryMode === "days_x_per_day" ? (Number(perDayAmount) || 0) : null,
        include_in_total_days: entryMode === "days_x_per_day" ? includeInTotalDays : false,
        affects_days_for: entryMode === "days_x_per_day" && includeInTotalDays ? affectsDaysFor : [],
      };
      const base = {
        deduction_type_id: typeId,
        description: description.trim(),
        status,
        unit_id: dedUnitId || null,
        ...extras,
      };

      // The names saved on the records come from the database now, never from a half-loaded list.
      const people = await fetchEmployeesByIds(candidateIds);
      const first = people.get(candidateIds[0]);
      const firstCode = first?.employee_code || first?.full_name || "EMP";
      const oneName = candidateIds.length > 1 ? autoName : `${firstCode} - ${typePart} - ${date}`;
      if (isEdit && search.id) {
        const old = existing.data;
        const samePlan = isEmi && !!plan.data && inst === plan.data.count && amt === plan.data.total && date === plan.data.start && candidateIds[0] === old?.candidate_id;
        if (groupId && !samePlan) {
          // The parts are made again from the start, so none may have been taken from a payslip already.
          const { data: taken, error } = await supabase.rpc("deduction_recovery_history" as never, { _ids: plan.data?.ids ?? [search.id] } as never);
          if (error) throw error;
          if (((taken ?? []) as unknown[]).length) throw new Error("A part of this plan was already taken from a payslip, so its amount, months and start date cannot change. You can still change the status of each remaining part.");
        }
        if (samePlan) {
          const { error } = await supabase.from("deductions" as never).update(base as never).eq("id", search.id);
          if (error) throw error;
          void logActivity({ module: "Deductions", action: "update", entityType: "deductions", entityId: search.id, entityLabel: oneName });
        } else if (isEmi && inst > 1) {
          const groupId = old?.emi_group_id ?? crypto.randomUUID();
          const parts = splitEmi(amt, inst);
          const codePart = firstCode;
          const rest = parts.slice(1).map((p, i) => {
            const d = addMonths(date, i + 1);
            return {
              ...base,
              candidate_id: candidateIds[0],
              deduction_date: d,
              deduction_name: `${codePart} - ${typePart} - ${d} (EMI ${i + 2}/${inst})`,
              calculation_type: "emi",
              amount: p,
              computed_amount: p,
              installments: 1,
              emi_group_id: groupId,
              emi_index: i + 2,
              emi_total: inst,
            };
          });
          // New parts first: if anything fails, no instalment of the old plan is lost.
          let newIds: string[] = [];
          if (rest.length) {
            const { data: made, error: insErr } = await supabase.from("deductions" as never).insert(rest as never).select("id");
            if (insErr) throw insErr;
            newIds = ((made ?? []) as unknown as { id: string }[]).map((r) => r.id);
          }
          // Now the earlier instalments (keep the row being edited and the new ones).
          const { error: delErr } = await supabase
            .from("deductions" as never)
            .delete()
            .eq("emi_group_id", groupId)
            .neq("id", search.id)
            .not("id", "in", `(${[search.id, ...newIds].join(",")})`);
          if (delErr) {
            if (newIds.length) await supabase.from("deductions" as never).delete().in("id", newIds);
            throw delErr;
          }
          const { error } = await supabase
            .from("deductions" as never)
            .update({
              ...base,
              candidate_id: candidateIds[0],
              deduction_date: date,
              deduction_name: `${codePart} - ${typePart} - ${date} (EMI 1/${inst})`,
              calculation_type: "emi",
              amount: parts[0],
              computed_amount: parts[0],
              installments: 1,
              emi_group_id: groupId,
              emi_index: 1,
              emi_total: inst,
            } as never)
            .eq("id", search.id);
          if (error) throw error;
          void logActivity({ module: "Deductions", action: "update", entityType: "deductions", entityId: search.id, entityLabel: `${oneName} — EMI ×${inst}` });
        } else {
          const payload = {
            ...base,
            candidate_id: candidateIds[0],
            deduction_date: date,
            deduction_name: oneName,
            calculation_type: "lumpsum",
            amount: amt,
            computed_amount: amt,
            // An older debt split over some months keeps its split.
            installments: old && old.calculation_type !== "emi" ? Math.max(1, Number(old.installments) || 1) : 1,
            emi_group_id: null,
            emi_index: null,
            emi_total: null,
          };
          const { error } = await supabase.from("deductions" as never).update(payload as never).eq("id", search.id);
          if (error) throw error;
          if (groupId) {
            const { error: restErr } = await supabase.from("deductions" as never).delete().eq("emi_group_id", groupId).neq("id", search.id);
            if (restErr) throw restErr;
          }
          void logActivity({ module: "Deductions", action: "update", entityType: "deductions", entityId: search.id, entityLabel: oneName });
        }
      } else {
        const rows: Record<string, unknown>[] = [];
        for (const cid of candidateIds) {
          const e = people.get(cid);
          const codePart = e?.employee_code || e?.full_name || "EMP";
          if (isEmi && inst > 1) {
            const groupId = crypto.randomUUID();
            splitEmi(amt, inst).forEach((p, i) => {
              const d = addMonths(date, i);
              rows.push({
                ...base,
                candidate_id: cid,
                deduction_date: d,
                deduction_name: `${codePart} - ${typePart} - ${d} (EMI ${i + 1}/${inst})`,
                calculation_type: "emi",
                amount: p,
                computed_amount: p,
                installments: 1,
                emi_group_id: groupId,
                emi_index: i + 1,
                emi_total: inst,
              });
            });
          } else {
            rows.push({
              ...base,
              candidate_id: cid,
              deduction_date: date,
              deduction_name: `${codePart} - ${typePart} - ${date}`,
              calculation_type: "lumpsum",
              amount: amt,
              computed_amount: amt,
              installments: 1,
            });
          }
        }
        const { error } = await supabase.from("deductions" as never).insert(rows as never);
        if (error) throw error;
        void logActivity({ module: "Deductions", action: "create", entityType: "deductions", entityLabel: `${rows.length} deduction(s)` });
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QK_DED });
      toast.success(isEdit ? "Deduction updated" : "Deductions created");
      navigate({ to: "/admin/deductions", search: { mode: "list" } });
    },
    onError: (e) => toast.error(errorText(e, "Failed")),
  });

  return (
    <div>
      <PageHeader
        title={isEdit ? "Edit Deduction" : "Create Deduction"}
        description="Auto-generated deduction name follows: {Employee Code} - {Type} - {Date}."
        crumbs={[{ label: "Employees", to: "/admin/employees" }, { label: "Deductions", to: "/admin/deductions" }, { label: isEdit ? "Edit" : "Create" }]}
      />
      <div className="mb-3">
        <Link to="/admin/deductions" search={{ mode: "list" }} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ChevronLeft className="h-4 w-4" /> Back
        </Link>
      </div>

      {/* Tabs */}
      <div className="rounded-2xl border border-border bg-card p-5">
        <h3 className="mb-4 text-sm font-semibold uppercase tracking-[0.12em] text-muted-foreground">Deduction Information</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          <FormField label="Employee" required>
            <EmployeeMultiPicker
              rule="working"
              value={candidateIds}
              onChange={setCandidateIds}
              placeholder="Select employees"
            />
          </FormField>
          <FormField label="Unit (optional)">
            <SearchSelect
              value={dedUnitId || "__all__"}
              onChange={(v) => setDedUnitId(v === "__all__" ? "" : v)}
              options={[
                { value: "__all__", label: "Any unit (all payrolls)" },
                ...(formUnitsQ.data?.units ?? []).map((u) => ({ value: u.id, label: u.code ? `${u.code} · ${u.name || u.code}` : u.name, hint: u.customer_name || undefined })),
              ]}
              placeholder="Any unit"
              searchPlaceholder="Search unit…"
              emptyText="No unit found."
              ariaLabel="Select unit for deduction"
            />
          </FormField>
          <div className="md:col-span-2 lg:col-span-4 empty:hidden">
            <DeductionAttendanceWarning
              candidateIds={candidateIds}
              date={date}
              unitId={dedUnitId}
              unitName={(formUnitsQ.data?.units ?? []).find((u) => u.id === dedUnitId)?.name}
              units={(formUnitsQ.data?.units ?? []).map((u) => ({ id: u.id, label: u.code ? `${u.code} · ${u.name || u.code}` : u.name }))}
              onUseUnit={setDedUnitId}
              onReplace={(fromId, toId) =>
                setCandidateIds((prev) => Array.from(new Set(prev.map((id) => (id === fromId ? toId : id)))))
              }
            />
          </div>
          <FormField label="Deduction Type" required>
            <SearchSelect
              value={typeId}
              onChange={setTypeId}
              options={(types.data ?? []).filter((t) => t.is_active !== false || t.id === typeId).map((t) => ({ value: t.id, label: t.name, hint: t.code || undefined }))}
              placeholder="Select type"
              searchPlaceholder="Search deduction type…"
              emptyText="No type found."
              ariaLabel="Select deduction type"
            />
          </FormField>
          <FormField label="Date" required>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </FormField>
          <FormField label="Deduction Name" required>
            <Input value={autoName} readOnly className="bg-muted/40" />
          </FormField>

          <FormField label="Entry Mode" required className="md:col-span-2 lg:col-span-4">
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
          </FormField>

          {entryMode === "lumpsum" ? (
            <>
              <FormField label="Deduction Calculation Type" required>
                <Select value={calc} onValueChange={(v) => setCalc(v as CalcType)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="lumpsum">Lumpsum Amount</SelectItem>
                    <SelectItem value="emi">EMI (split into monthly instalments)</SelectItem>
                  </SelectContent>
                </Select>
              </FormField>
              <div className="grid gap-1.5">
                <Label>{calc === "emi" ? "Total amount" : "Deduction amount"} <span className="text-destructive">*</span></Label>
                <Input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div className="grid gap-1.5">
                <Label>{calc === "emi" ? "Number of EMIs (months)" : "Installments"} <span className="text-destructive">*</span></Label>
                <Input type="number" min="1" step="1" value={installments} onChange={(e) => setInstallments(e.target.value)} disabled={calc !== "emi"} />
                {calc === "emi" && (
                  <p className="text-xs text-muted-foreground">
                    {fmtINR(Number(amount) || 0)} → {Math.max(1, parseInt(installments, 10) || 1)} monthly entries of{" "}
                    <span className="font-semibold">{fmtINR(Math.round(((Number(amount) || 0) / Math.max(1, parseInt(installments, 10) || 1)) * 100) / 100)}</span>, starting {formatDate(date)}.
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <FormField label="Number of Days" required>
                <Input type="number" min="0" step="0.5" value={days} onChange={(e) => setDays(e.target.value)} placeholder="e.g. 2" />
              </FormField>
              <FormField label="Amount per Day (₹)" required>
                <Input type="number" min="0" step="0.01" value={perDayAmount} onChange={(e) => setPerDayAmount(e.target.value)} placeholder="e.g. 500" />
              </FormField>
              <FormField label="Computed Amount">
                <Input value={fmtINR(computedAmount)} readOnly className="bg-muted/40 font-semibold" />
              </FormField>
            </>
          )}

          <FormField label="Status">
            <Select value={status} onValueChange={(v) => setStatus(v as Status)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="paused">Paused</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </FormField>

          {entryMode === "days_x_per_day" && (
            <div className="grid gap-1.5 md:col-span-2 lg:col-span-4 rounded-xl border border-dashed border-border bg-muted/20 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <Label className="text-foreground">Deduct these days from employee's total days?</Label>
                  <p className="text-xs text-muted-foreground">When ON, the days here are subtracted from T-days in payroll (e.g. unpaid leave reduces worked days).</p>
                </div>
                <Switch checked={includeInTotalDays} onCheckedChange={setIncludeInTotalDays} />
              </div>
              {includeInTotalDays && (
                <div className="mt-2">
                  <Label className="text-xs uppercase tracking-wider text-muted-foreground">Subtract days from which buckets</Label>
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

          <FormField label="Description" className="md:col-span-2 lg:col-span-4">
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description" rows={3} />
          </FormField>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => navigate({ to: "/admin/deductions", search: { mode: "list" } })} disabled={saving}>Cancel</Button>
          <Button type="button" disabled={saving || candidateIds.length === 0 || !typeId || computedAmount <= 0} onClick={async () => {
            setSaving(true);
            try { await saveMut.mutateAsync(); } catch { /* the message is shown by the mutation */ } finally { setSaving(false); }
          }}>{saving ? "Saving…" : "Save"}</Button>
        </div>

      </div>
    </div>
  );
}
