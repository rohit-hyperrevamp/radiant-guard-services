import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, ChevronRight, Download, FileDown, Pencil, Plus, Receipt, Trash2, Wallet, X, Clock3, HandCoins, Map as MapIcon, Calculator, Route as RouteIcon } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { confirmAction } from "@/components/ConfirmProvider";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useVehicleOptions, fmtDate } from "@/lib/vehicle-helpers";
import { useSessionState } from "@/lib/use-session-state";
import { useCurrentPermissions } from "@/lib/rbac";
import { matchesSearch } from "@/lib/search-match";
import { cn } from "@/lib/utils";
import {
  ALL_PAYMENT_MODE_LABEL,
  EXPENSE_CATEGORY_LABEL,
  EXPENSE_STATUS_LABEL,
  TRANSPORT,
  expenseCategory,
  indiaToday,
  isReimbursable,
  openTransportFile,
  REIMBURSABLE_MODES,
  reviewExpenses,
  rupees,
  summarizeExpenses,
  type ExpenseCategory,
  type ExpenseStatus,
} from "@/lib/transport";
import { AddExpenseDialog, expenseLabel, type EditableExpense } from "@/components/transport/expenses/AddExpenseDialog";
import { errorText } from "@/lib/form-copy";
import { FIELD_TRAVEL_EXPENSE_TYPE, fetchClaimsForExpenses, repriceTravelClaim, type TravelClaim } from "@/lib/field-travel";
import { ProofPhotosButton } from "@/components/transport/ProofPhotos";
import { TravelRatesDialog, TravelRouteDialog, travelClaimSummary } from "@/components/transport/expenses/FieldTravel";
import { PersonHistoryDialog, downloadHistoryPdf, type HistoryPerson } from "@/components/transport/expenses/PersonHistory";
import type { HistoryExpense } from "@/lib/spend-history";
import { proofExportChoice } from "@/lib/transport-history-pdf";

type Search = { status?: string; id?: string };

export const Route = createFileRoute("/admin/vehicles/expense-manager")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    status: typeof s.status === "string" ? s.status : undefined,
    id: typeof s.id === "string" ? s.id : undefined,
  }),
  head: () => ({ meta: [{ title: `${TRANSPORT.expenses} | Radiant Guard Services` }] }),
  component: ExpensesPage,
});

const ENTITY = "vehicle_fuel_entries";
const QK = ["admin", "vehicle-expense-entries"] as const;
const SS = "admin.vehicles.expense-manager";

type Row = EditableExpense & {
  status: ExpenseStatus;
  submitted_by: string | null;
  reject_reason: string;
  reimbursed_on: string | null;
  reimbursed_mode: string;
  reimbursed_ref: string;
  source: string;
  created_at: string;
  submitter: { full_name: string; employee_code: string | null } | null;
};

type Tab = "submitted" | "owed" | "reimbursed" | "rejected" | "all";
type Period = "today" | "yesterday" | "week" | "month" | "last_month" | "custom" | "range";

const num = (v: unknown) => (v == null ? 0 : Number(v) || 0);

function toRow(r: Record<string, unknown>): Row {
  return {
    id: String(r.id),
    vehicle_id: String(r.vehicle_id ?? ""),
    expense_type: String(r.expense_type ?? "fuel"),
    entry_date: String(r.entry_date ?? ""),
    entry_time: (r.entry_time as string | null) ?? null,
    fuel_type: String(r.fuel_type ?? ""),
    odometer_km: num(r.odometer_km),
    quantity: num(r.quantity),
    rate: num(r.rate),
    amount: num(r.amount),
    payment_mode: String(r.payment_mode ?? ""),
    location_text: String(r.location_text ?? ""),
    geo_lat: r.geo_lat == null ? null : Number(r.geo_lat),
    geo_lng: r.geo_lng == null ? null : Number(r.geo_lng),
    odometer_photo_url: String(r.odometer_photo_url ?? ""),
    pump_photo_url: String(r.pump_photo_url ?? ""),
    receipt_photo_url: String(r.receipt_photo_url ?? ""),
    filling_photo_url: String(r.filling_photo_url ?? ""),
    description: String(r.description ?? ""),
    tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
    notes: String(r.notes ?? ""),
    status: (String(r.status ?? "approved") as ExpenseStatus),
    submitted_by: (r.submitted_by as string | null) ?? null,
    reject_reason: String(r.reject_reason ?? ""),
    reimbursed_on: (r.reimbursed_on as string | null) ?? null,
    reimbursed_mode: String(r.reimbursed_mode ?? ""),
    reimbursed_ref: String(r.reimbursed_ref ?? ""),
    source: String(r.source ?? "office"),
    created_at: String(r.created_at ?? ""),
    submitter: (r.submitter as Row["submitter"]) ?? null,
  };
}

/** First and last day (inclusive) of the chosen period, as IST dates. */
function periodRange(period: Period, month: string, rangeFrom = "", rangeTo = ""): { from: string; to: string; label: string } {
  const today = indiaToday();
  if (period === "today") return { from: today, to: today, label: "Today" };
  if (period === "yesterday") {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    const y = d.toISOString().slice(0, 10);
    return { from: y, to: y, label: "Yesterday" };
  }
  if (period === "range") {
    const ok = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
    const f = ok(rangeFrom) ? rangeFrom : `${today.slice(0, 7)}-01`;
    const t = ok(rangeTo) ? rangeTo : today;
    const [a, b] = f <= t ? [f, t] : [t, f];
    return { from: a, to: b, label: a === b ? "Chosen day" : "Chosen dates" };
  }
  if (period === "last_month") {
    const [y, m] = today.slice(0, 7).split("-").map(Number);
    const first = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
    const last = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
    return { from: first, to: last, label: "Last month" };
  }
  if (period === "week") {
    const d = new Date(`${today}T00:00:00Z`);
    const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
    d.setUTCDate(d.getUTCDate() - dow);
    return { from: d.toISOString().slice(0, 10), to: today, label: "This week" };
  }
  const ym = period === "custom" && /^\d{4}-\d{2}$/.test(month) ? month : today.slice(0, 7);
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { from: `${ym}-01`, to: last, label: period === "custom" ? new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }) : "This month" };
}

const STATUS_TONE: Record<ExpenseStatus, string> = {
  submitted: "bg-warning/15 text-warning",
  approved: "bg-accent/15 text-accent",
  rejected: "bg-destructive/15 text-destructive",
  reimbursed: "bg-success/15 text-success",
};

function ExpensesPage() {
  const qc = useQueryClient();
  const search = Route.useSearch();
  const permissions = useCurrentPermissions();
  const canReview = permissions.canSub("vehicles", "expense_manager", "edit");
  const canDelete = permissions.canSub("vehicles", "expense_manager", "delete");
  const vehOptsQ = useVehicleOptions();
  const vehicles = useMemo(() => vehOptsQ.data ?? [], [vehOptsQ.data]);
  const vehMap = useMemo(() => new Map(vehicles.map((v) => [v.id, v.vehicle_number])), [vehicles]);

  const [tab, setTab] = useSessionState<Tab>(`${SS}:tab`, "submitted");
  const [period, setPeriod] = useSessionState<Period>(`${SS}:period`, "month");
  const [month, setMonth] = useSessionState<string>(`${SS}:month`, () => indiaToday().slice(0, 7));
  const [rangeFrom, setRangeFrom] = useSessionState<string>(`${SS}:rangeFrom`, () => `${indiaToday().slice(0, 7)}-01`);
  const [rangeTo, setRangeTo] = useSessionState<string>(`${SS}:rangeTo`, () => indiaToday());
  const [driver, setDriver] = useSessionState<string>(`${SS}:driver`, "all");
  const [vehicle, setVehicle] = useSessionState<string>(`${SS}:vehicle`, "all");
  const [category, setCategory] = useSessionState<string>(`${SS}:category`, "all");
  const [q, setQ] = useSessionState<string>(`${SS}:q`, "");
  const deferredQ = useDeferredValue(q);
  const [highlight, setHighlight] = useState<string | null>(null);

  // Deep link from a notification: open the tab and point at the expense.
  useEffect(() => {
    if (search.status === "submitted") setTab("submitted");
    else if (search.status === "approved") setTab("owed");
    if (search.id) {
      setHighlight(search.id);
      setPeriod("month");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.status, search.id]);

  const range = periodRange(period, month, rangeFrom, rangeTo);

  const entriesQ = useQuery({
    queryKey: [...QK, range.from, range.to, search.id ?? ""],
    queryFn: async (): Promise<Row[]> => {
      const cols = "*,submitter:candidates!submitted_by(full_name,employee_code)";
      const { data, error } = await supabase
        .from(ENTITY as never)
        .select(cols)
        .or(`and(entry_date.gte.${range.from},entry_date.lte.${range.to}),status.eq.submitted,and(status.eq.approved,payment_mode.in.(${REIMBURSABLE_MODES.join(",")}))`)
        .order("entry_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      const rows = (data as unknown as Record<string, unknown>[]).map(toRow);
      if (search.id && !rows.some((r) => r.id === search.id)) {
        const one = await supabase.from(ENTITY as never).select(cols).eq("id", search.id).maybeSingle();
        if (one.data) rows.unshift(toRow(one.data as unknown as Record<string, unknown>));
      }
      return rows;
    },
  });
  const all = useMemo(() => entriesQ.data ?? [], [entriesQ.data]);

  // Field officers' travel claims (one per officer per day): km, rate and route live in fo_travel_claims.
  const travelIds = useMemo(() => all.filter((r) => r.expense_type === FIELD_TRAVEL_EXPENSE_TYPE).map((r) => r.id), [all]);
  const travelQ = useQuery({
    queryKey: [...QK, "travel", travelIds.join(",")],
    enabled: travelIds.length > 0,
    queryFn: () => fetchClaimsForExpenses(travelIds),
  });
  const travelOf = (r: Row): TravelClaim | undefined => travelQ.data?.get(r.id);
  const [routeFor, setRouteFor] = useState<{ claim: TravelClaim; officer: string } | null>(null);
  const [ratesOpen, setRatesOpen] = useState(false);
  const reprice = useMutation({
    mutationFn: repriceTravelClaim,
    onSuccess: (res) => {
      toast.success(res.amount != null ? `Amount set to ${rupees(Number(res.amount))}` : "Still no rate for one of the vehicles — set it under Travel rates.");
      void qc.invalidateQueries({ queryKey: QK });
    },
    onError: (e) => toast.error(errorText(e, "Could not apply the rates")),
  });

  const inPeriod = (r: Row) => r.entry_date >= range.from && r.entry_date <= range.to;
  const owedRow = (r: Row) => r.status === "approved" && isReimbursable(r.payment_mode);
  const tabOf = (r: Row, t: Tab) =>
    t === "all" ? inPeriod(r)
      : t === "submitted" ? r.status === "submitted"
      : t === "owed" ? owedRow(r)
      : t === "reimbursed" ? r.status === "reimbursed" && inPeriod(r)
      : r.status === "rejected" && inPeriod(r);

  const drivers = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of all) if (r.submitted_by) m.set(r.submitted_by, r.submitter?.full_name ?? "Driver");
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [all]);
  const driverName = (id: string) => (id === "office" ? "Office" : drivers.find((d) => d[0] === id)?.[1] ?? "Driver");

  const matchesFilters = (r: Row) =>
    (driver === "all" || (driver === "office" ? !r.submitted_by : r.submitted_by === driver)) &&
    (vehicle === "all" || r.vehicle_id === vehicle) &&
    (category === "all" || expenseCategory(r.expense_type) === category) &&
    matchesSearch(deferredQ, [vehMap.get(r.vehicle_id), r.submitter?.full_name, r.submitter?.employee_code, expenseLabel(r.expense_type), r.description, r.location_text, r.notes]);

  const filteredBase = useMemo(() => all.filter(matchesFilters), // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, driver, vehicle, category, deferredQ, vehMap]);
  const tabCounts = useMemo(() => {
    const c: Record<Tab, number> = { submitted: 0, owed: 0, reimbursed: 0, rejected: 0, all: 0 };
    for (const r of filteredBase) for (const t of Object.keys(c) as Tab[]) if (tabOf(r, t)) c[t] += 1;
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredBase, range.from, range.to]);
  const rows = useMemo(() => filteredBase.filter((r) => tabOf(r, tab)), // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredBase, tab, range.from, range.to]);
  const pg = usePagination(rows, 50);

  useEffect(() => {
    if (!highlight || !rows.some((r) => r.id === highlight)) return;
    const idx = rows.findIndex((r) => r.id === highlight);
    pg.setPage(Math.floor(idx / pg.pageSize) + 1);
    const t = window.setTimeout(() => document.getElementById(`expense-${highlight}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight, rows.length]);

  // Tiles: whole picture for the period (filters applied), not only the tab.
  const periodRows = useMemo(() => filteredBase.filter(inPeriod), // eslint-disable-next-line react-hooks/exhaustive-deps
    [filteredBase, range.from, range.to]);
  const periodSummary = useMemo(() => summarizeExpenses(periodRows), [periodRows]);
  const periodRowsAll = periodRows;
  const waiting = useMemo(() => summarizeExpenses(filteredBase.filter((r) => r.status === "submitted" || owedRow(r))), [filteredBase]);

  // Selection for bulk review.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => setSelected(new Set()), [tab, driver, vehicle, category, period, month, rangeFrom, rangeTo]);
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selectedRows = rows.filter((r) => selected.has(r.id));

  const [rejectFor, setRejectFor] = useState<string[] | null>(null);
  const [payFor, setPayFor] = useState<string[] | null>(null);
  const review = useMutation({
    mutationFn: reviewExpenses,
    onSuccess: (n, v) => {
      const word = v.action === "approve" ? "approved" : v.action === "reject" ? "rejected" : "marked paid back";
      if (n === 0) toast.error("Nothing changed — these may already be reviewed, or one is your own claim.");
      else toast.success(`${n} ${n === 1 ? "expense" : "expenses"} ${word}. The driver is told.`);
      setSelected(new Set());
      setRejectFor(null);
      setPayFor(null);
      void qc.invalidateQueries({ queryKey: QK });
    },
    onError: (e) => toast.error(errorText(e, "Could not save the review")),
  });

  // Person history (drivers and field officers): their expenses in the period, as history items.
  const kindOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of all) if (r.submitted_by && (r.expense_type === FIELD_TRAVEL_EXPENSE_TYPE || m.get(r.submitted_by) !== "Field officer")) m.set(r.submitted_by, r.expense_type === FIELD_TRAVEL_EXPENSE_TYPE ? "Field officer" : "Driver");
    return m;
  }, [all]);
  const personOf = (id: string): HistoryPerson => {
    if (id === "office") return { id, name: "Office entries", code: null, kind: "Office" };
    const r = all.find((x) => x.submitted_by === id);
    return { id, name: r?.submitter?.full_name ?? driverName(id), code: r?.submitter?.employee_code ?? null, kind: kindOf.get(id) ?? "Driver" };
  };
  const toHistory = (r: Row): HistoryExpense => {
    const travel = travelOf(r);
    const proofs = ([["Odometer", r.odometer_photo_url], ["Receipt", r.receipt_photo_url], ["Pump", r.pump_photo_url], ["Filling", r.filling_photo_url]] as const)
      .filter(([, v]) => !!v).map(([label, value]) => ({ label, value }));
    return {
      id: r.id, entry_date: r.entry_date, entry_time: r.entry_time, expense_type: r.expense_type,
      label: expenseLabel(r.expense_type), vehicle: travel ? "Own vehicle" : vehMap.get(r.vehicle_id) ?? "—",
      amount: r.amount, amount_known: !(travel && travel.amount == null),
      payment: ALL_PAYMENT_MODE_LABEL[r.payment_mode] ?? (r.payment_mode || "—"),
      status: r.status, status_label: EXPENSE_STATUS_LABEL[r.status] ?? r.status, owed: owedRow(r),
      detail: travel ? travelClaimSummary(travel)
        : [r.expense_type === "fuel" && r.quantity ? `${r.quantity} L${r.fuel_type ? ` ${r.fuel_type}` : ""}` : "", r.odometer_km ? `Odometer ${r.odometer_km.toLocaleString("en-IN")} km` : "", r.description, r.notes].filter(Boolean).join(" · "),
      where: r.location_text, geo: r.geo_lat != null && r.geo_lng != null ? { lat: r.geo_lat, lng: r.geo_lng } : null,
      km: travel ? Number(travel.total_km) || 0 : 0, proofs, reject_reason: r.reject_reason, claim_id: travel ? travel.id : null,
    };
  };
  // Everything in the period for a person (all statuses, other filters respected).
  const periodExpensesOf = (id: string) =>
    periodRowsAll.filter((r) => (id === "office" ? !r.submitted_by : r.submitted_by === id)).map(toHistory);
  const [historyFor, setHistoryFor] = useState<HistoryPerson | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const downloadAllPdf = async () => {
    const ids = [...new Set(periodRowsAll.map((r) => r.submitted_by ?? "office"))];
    if (!ids.length) { toast.error("No expenses in this period."); return; }
    setPdfBusy(true);
    await downloadHistoryPdf({
      people: ids.map(personOf).sort((a, b) => a.name.localeCompare(b.name)),
      expensesOf: periodExpensesOf, range, vehicleName: (id) => vehMap.get(id) ?? "—",
      title: "All drivers & field officers",
      fileName: `Transport-expenses-${range.from}-to-${range.to}.pdf`,
    });
    setPdfBusy(false);
  };

  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const delMut = useMutation({
    mutationFn: async (e: Row) => {
      const { error } = await supabase.from(ENTITY as never).delete().eq("id", e.id);
      if (error) throw error;
      await logActivity({ module: TRANSPORT.expenses, action: "delete", entityType: ENTITY, entityId: e.id,
        entityLabel: `${vehMap.get(e.vehicle_id) ?? "Vehicle"} • ${expenseLabel(e.expense_type)} • ${fmtDate(e.entry_date)} • ${rupees(e.amount)}`,
        before: e as unknown as Record<string, unknown> });
    },
    onSuccess: () => { toast.success("Expense deleted"); void qc.invalidateQueries({ queryKey: QK }); },
    onError: (e) => toast.error(errorText(e, "Delete failed")),
  });

  const lastOdoByVehicle = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of all) if (e.status !== "rejected" && (m.get(e.vehicle_id) ?? 0) < e.odometer_km) m.set(e.vehicle_id, e.odometer_km);
    return m;
  }, [all]);

  const rowActions = (r: Row) => {
    const acts: { label: string; icon: typeof Check; onClick: () => void; destructive?: boolean; hidden?: boolean }[] = [
      { label: "Approve", icon: Check, hidden: !canReview || !(r.status === "submitted" || r.status === "rejected"), onClick: () => review.mutate({ ids: [r.id], action: "approve" }) },
      { label: "Reject", icon: X, destructive: true, hidden: !canReview || !(r.status === "submitted" || r.status === "approved"), onClick: () => setRejectFor([r.id]) },
      { label: "Mark paid back", icon: HandCoins, hidden: !canReview || !owedRow(r), onClick: () => setPayFor([r.id]) },
      { label: "View route", icon: MapIcon, hidden: !travelOf(r), onClick: () => { const c = travelOf(r); if (c) setRouteFor({ claim: c, officer: r.submitter?.full_name ?? "Officer" }); } },
      { label: "Apply rates", icon: Calculator, hidden: !canReview || !travelOf(r) || r.status !== "submitted", onClick: () => reprice.mutate(r.id) },
      { label: "Edit", icon: Pencil, hidden: !canReview || r.source !== "office", onClick: () => { setEditing(r); setOpen(true); } },
      { label: "Delete", icon: Trash2, destructive: true, hidden: !canDelete || r.source !== "office", onClick: () => void (async () => {
        if (await confirmAction({ title: "Delete expense?", description: `${vehMap.get(r.vehicle_id) ?? "Vehicle"} • ${expenseLabel(r.expense_type)} • ${rupees(r.amount)}`, confirmText: "Delete", destructive: true })) delMut.mutate(r);
      })() },
    ];
    return acts.filter((a) => !a.hidden);
  };

  const exportCsv = () => downloadCsv("fuel-and-expenses.csv", rows.map((e) => ({
    date: fmtDate(e.entry_date), time: e.entry_time ?? "", vehicle: vehMap.get(e.vehicle_id) ?? "",
    submitted_by: e.submitter?.full_name ?? "Office", type: expenseLabel(e.expense_type), category: EXPENSE_CATEGORY_LABEL[expenseCategory(e.expense_type)],
    fuel_type: e.fuel_type, litres: e.quantity || "", odometer_km: e.odometer_km || "", amount: e.amount,
    paid_by: ALL_PAYMENT_MODE_LABEL[e.payment_mode] ?? e.payment_mode, status: EXPENSE_STATUS_LABEL[e.status] ?? e.status,
    reject_reason: e.reject_reason, paid_back_on: e.reimbursed_on ?? "", paid_back_by: e.reimbursed_mode, reference: e.reimbursed_ref,
    description: e.description, notes: e.notes,
  })), undefined, proofExportChoice({
    title: TRANSPORT.expenses,
    subtitle: `${range.label} · ${fmtDate(range.from)} to ${fmtDate(range.to)}`,
    fileBase: `fuel-and-expenses-${range.from}-to-${range.to}`,
    head: ["Date", "Person", "Vehicle", "Type", "Details", "Amount", "Paid by", "Status"],
    rows: () => rows.map((e) => {
      const h = toHistory(e);
      const who = e.submitter?.full_name ?? "Office";
      return {
        cells: [`${fmtDate(e.entry_date)}${e.entry_time ? ` ${e.entry_time.slice(0, 5)}` : ""}`, who, h.vehicle, h.label, h.detail || "-", h.amount_known ? rupees(e.amount) : "-", h.payment, h.status_label],
        caption: `${fmtDate(e.entry_date)} · ${who} · ${h.label} ${rupees(e.amount)}`,
        proofs: h.proofs,
      };
    }),
  }));

  return (
    <div>
      <PageHeader
        title={TRANSPORT.expenses}
        description="Drivers and field officers send fuel, travel and other expenses from their phone. Check the photos, approve or reject, mark the money paid back — and open anyone's day-by-day history."
        crumbs={[{ label: TRANSPORT.module, to: "/admin/vehicles" }, { label: TRANSPORT.expenses }]}
        primaryAction={canReview ? { label: "Add expense", icon: Plus, onClick: () => setOpen(true) } : undefined}
        actions={
          <>
            {permissions.canExport("vehicles") && (
              <Button variant="outline" className="rounded-full" onClick={exportCsv}><Download className="mr-2 h-4 w-4" /> Export</Button>
            )}
            <Button variant="outline" className="rounded-full" onClick={() => setRatesOpen(true)}><RouteIcon className="mr-2 h-4 w-4" /> Travel rates</Button>
          </>
        }
        kpis={
          <>
            <PageStat label="To review" value={rupees(waiting.toReview.amount)} icon={Clock3} sub={`${waiting.toReview.count} waiting`} onClick={() => setTab("submitted")} active={tab === "submitted"} />
            <PageStat label="Owed to drivers" value={rupees(waiting.owed.amount)} icon={Wallet} sub={`${waiting.owed.count} approved, not paid back`} onClick={() => setTab("owed")} active={tab === "owed"} />
            <PageStat label={`Spend · ${range.label}`} value={rupees(periodSummary.total)} icon={Receipt} sub={`${periodSummary.count} expenses`} onClick={() => setTab("all")} active={tab === "all"} />
            <PageStat label={`Paid back · ${range.label}`} value={rupees(periodSummary.paidBack)} icon={CheckCircle2} onClick={() => setTab("reimbursed")} active={tab === "reimbursed"} />
          </>
        }
      />

      <TotalsPanel
        summary={tab === "submitted" || tab === "owed" ? waiting : periodSummary}
        title={tab === "submitted" || tab === "owed" ? "Waiting now" : range.label}
        driverName={driverName}
        kindOf={(id) => (id === "office" ? "Office" : kindOf.get(id) ?? "Driver")}
        vehicleName={(id) => vehMap.get(id) ?? "—"}
        dayRows={periodRows}
        onOpenPerson={(id) => setHistoryFor(personOf(id))}
        onOpenDay={(d) => { setPeriod("range"); setRangeFrom(d); setRangeTo(d); setTab("all"); }}
        onDownloadPdf={() => void downloadAllPdf()}
        pdfBusy={pdfBusy}
      />

      <RegisterCard
        title="Expenses"
        subtitle={`${range.label} · ${fmtDate(range.from)} – ${fmtDate(range.to)}${tab === "submitted" || tab === "owed" ? " · waiting items show from any date" : ""}`}
        tabs={
          <RegisterTabs label="Expense status" value={tab} onChange={(v) => setTab(v as Tab)} items={[
            { value: "submitted", label: "To review", count: tabCounts.submitted },
            { value: "owed", label: "To pay back", count: tabCounts.owed },
            { value: "reimbursed", label: "Paid back", count: tabCounts.reimbursed },
            { value: "rejected", label: "Rejected", count: tabCounts.rejected },
            { value: "all", label: "All", count: tabCounts.all },
          ]} />
        }
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-40" aria-label="Period"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="yesterday">Yesterday</SelectItem>
                <SelectItem value="week">This week</SelectItem>
                <SelectItem value="month">This month</SelectItem>
                <SelectItem value="last_month">Last month</SelectItem>
                <SelectItem value="custom">Choose month</SelectItem>
                <SelectItem value="range">Choose dates</SelectItem>
              </SelectContent>
            </Select>
            {period === "range" && (
              <>
                <Input type="date" aria-label="From date" value={rangeFrom} max={indiaToday()} onChange={(e) => setRangeFrom(e.target.value)} className="h-10 w-full rounded-full sm:w-40" />
                <Input type="date" aria-label="To date" value={rangeTo} max={indiaToday()} onChange={(e) => setRangeTo(e.target.value)} className="h-10 w-full rounded-full sm:w-40" />
              </>
            )}
            {period === "custom" && <Input type="month" aria-label="Month" value={month} max={indiaToday().slice(0, 7)} onChange={(e) => setMonth(e.target.value)} className="h-10 w-full rounded-full sm:w-44" />}
            <Select value={driver} onValueChange={setDriver}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-48" aria-label="Person"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All people</SelectItem>
                <SelectItem value="office">Office entries</SelectItem>
                {drivers.map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={vehicle} onValueChange={setVehicle}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-44" aria-label="Vehicle"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All vehicles</SelectItem>
                {vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{v.vehicle_number}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-44" aria-label="Type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {(Object.keys(EXPENSE_CATEGORY_LABEL) as ExpenseCategory[]).map((c) => <SelectItem key={c} value={c}>{EXPENSE_CATEGORY_LABEL[c]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search vehicle, driver or note" />}
        count={`${rows.length.toLocaleString("en-IN")} ${rows.length === 1 ? "expense" : "expenses"} · ${rupees(rows.reduce((s, r) => s + r.amount, 0))}`}
      >
        {canReview && rows.length > 0 && (tab === "submitted" || tab === "owed") && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3 text-sm">
            <label className="flex items-center gap-2">
              <Checkbox checked={selected.size > 0 && selected.size === rows.length} onCheckedChange={(v) => setSelected(v ? new Set(rows.map((r) => r.id)) : new Set())} aria-label="Select all in view" />
              Select all in view
            </label>
            <span className="text-muted-foreground">{selectedRows.length} selected · {rupees(selectedRows.reduce((s, r) => s + r.amount, 0))}</span>
            <div className="ml-auto flex flex-wrap gap-2">
              {tab === "submitted" && <Button size="sm" className="rounded-full" disabled={!selectedRows.length || review.isPending} onClick={() => review.mutate({ ids: selectedRows.map((r) => r.id), action: "approve" })}><Check className="mr-1 h-4 w-4" /> Approve</Button>}
              {tab === "submitted" && <Button size="sm" variant="outline" className="rounded-full" disabled={!selectedRows.length || review.isPending} onClick={() => setRejectFor(selectedRows.map((r) => r.id))}><X className="mr-1 h-4 w-4" /> Reject</Button>}
              {tab === "owed" && <Button size="sm" className="rounded-full" disabled={!selectedRows.length || review.isPending} onClick={() => setPayFor(selectedRows.map((r) => r.id))}><HandCoins className="mr-1 h-4 w-4" /> Mark paid back</Button>}
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                <th className="px-4 py-3 font-medium">Vehicle · type</th>
                <th className="px-4 py-3 font-medium">Submitted by</th>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 text-right font-medium">Amount</th>
                <th className="px-4 py-3 font-medium">Fuel</th>
                <th className="px-4 py-3 font-medium">Proofs</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {entriesQ.isLoading && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
              {entriesQ.error && <tr><td colSpan={8} className="p-6 text-center text-destructive">Expenses could not be loaded.</td></tr>}
              {!entriesQ.isLoading && !entriesQ.error && rows.length === 0 && (
                <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">{tab === "submitted" ? "Nothing waiting for review." : tab === "owed" ? "Nothing owed to drivers." : "No expenses in this view."}</td></tr>
              )}
              {pg.pageRows.map((r) => {
                const acts = rowActions(r);
                const travel = travelOf(r);
                const main = acts.find((a) => a.label === "Approve" || a.label === "Mark paid back");
                const selectable = canReview && (tab === "submitted" || tab === "owed");
                return (
                  <tr key={r.id} id={`expense-${r.id}`} className={cn("border-t border-border transition-colors hover:bg-secondary/60", highlight === r.id && "bg-accent/10 ring-2 ring-inset ring-accent")}>
                    <td data-label="Vehicle · type" className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        {selectable && <Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} aria-label="Select expense" />}
                        <RegisterNameCell name={travel ? "Own vehicle" : vehMap.get(r.vehicle_id) ?? "—"} secondary={travel ? `${expenseLabel(r.expense_type)} · ${travelClaimSummary(travel)}` : [expenseLabel(r.expense_type), r.description].filter(Boolean).join(" · ")} />
                      </div>
                    </td>
                    <td data-label="Submitted by" className="px-4 py-3">
                      {r.submitter ? <><div className="whitespace-nowrap font-medium">{r.submitter.full_name}</div><div className="text-[12px] text-muted-foreground">{r.submitter.employee_code ?? ""}</div></> : <span className="text-muted-foreground">Office</span>}
                    </td>
                    <td data-label="Date" className="whitespace-nowrap px-4 py-3 tabular-nums">{fmtDate(r.entry_date)}{r.entry_time ? <div className="text-[12px] text-muted-foreground">{r.entry_time.slice(0, 5)}</div> : null}</td>
                    <td data-label="Amount" className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                      <div className="font-medium">{travel && travel.amount == null ? "—" : rupees(r.amount)}</div>
                      {travel && travel.amount == null && <div className="text-[12px] text-warning">Rate not set</div>}
                      <div className="text-[12px] text-muted-foreground">{ALL_PAYMENT_MODE_LABEL[r.payment_mode] ?? (r.payment_mode || "—")}</div>
                    </td>
                    <td data-label="Fuel" className="whitespace-nowrap px-4 py-3 text-[13px] tabular-nums">
                      {travel ? <>{(Number(travel.total_km) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })} km<div className="text-[12px] text-muted-foreground">{travel.trip_count} {travel.trip_count === 1 ? "trip" : "trips"} · {travel.point_count} GPS points</div></> : r.expense_type === "fuel" ? <>{r.quantity ? `${r.quantity} L` : "—"}{r.fuel_type ? ` · ${r.fuel_type}` : ""}<div className="text-[12px] text-muted-foreground">{r.odometer_km ? `${r.odometer_km.toLocaleString("en-IN")} km` : "No km"}</div></> : r.odometer_km ? `${r.odometer_km.toLocaleString("en-IN")} km` : "—"}
                    </td>
                    <td data-label="Proofs" className="px-4 py-3">
                      <div className="flex flex-nowrap items-center gap-1.5">
                        {travel && (
                          <Button type="button" size="sm" variant="outline" className="h-8 rounded-full px-2.5 text-[12px]" onClick={() => setRouteFor({ claim: travel, officer: r.submitter?.full_name ?? "Officer" })}>
                            <MapIcon className="mr-1 h-3.5 w-3.5" /> View route
                          </Button>
                        )}
<ProofPhotosButton
                          title={`${travel ? "Own vehicle" : vehMap.get(r.vehicle_id) ?? "Expense"} · ${expenseLabel(r.expense_type)} · ${fmtDate(r.entry_date)}`}
                          empty={travel ? "" : "No photo"}
                          proofs={[{ label: "Odometer", value: r.odometer_photo_url }, { label: "Receipt", value: r.receipt_photo_url }, { label: "Pump", value: r.pump_photo_url }, { label: "Filling", value: r.filling_photo_url }]}
                        />
                      </div>
                    </td>
                    <td data-label="Status" className="px-4 py-3">
                      <Badge variant="secondary" className={cn("whitespace-nowrap font-normal", STATUS_TONE[r.status])}>{r.status === "submitted" ? "To review" : EXPENSE_STATUS_LABEL[r.status] ?? r.status}</Badge>
                      {r.status === "rejected" && r.reject_reason && <div className="mt-1 line-clamp-3 max-w-[220px] whitespace-normal break-words text-[12px] text-muted-foreground" title={r.reject_reason}>{r.reject_reason}</div>}
                      {r.status === "reimbursed" && <div className="mt-1 text-[12px] text-muted-foreground">{fmtDate(r.reimbursed_on)} · {r.reimbursed_mode}{r.reimbursed_ref ? ` · ${r.reimbursed_ref}` : ""}</div>}
                      {r.status === "approved" && !isReimbursable(r.payment_mode) && <div className="mt-1 text-[12px] text-muted-foreground">Nothing to pay back</div>}
                    </td>
                    <td data-label="Actions" data-col="actions" className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {main && <Button size="sm" variant="outline" className="rounded-full" disabled={review.isPending} onClick={main.onClick}>{main.label}</Button>}
                        <RowActionsMenu actions={acts.filter((a) => a !== main)} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      <RejectDialog ids={rejectFor} busy={review.isPending} onClose={() => setRejectFor(null)} onSubmit={(reason) => rejectFor && review.mutate({ ids: rejectFor, action: "reject", reason })} />
      <PayBackDialog ids={payFor} total={all.filter((r) => payFor?.includes(r.id)).reduce((s, r) => s + r.amount, 0)} busy={review.isPending} onClose={() => setPayFor(null)}
        onSubmit={(paidOn, mode, reference) => payFor && review.mutate({ ids: payFor, action: "reimburse", paidOn, mode, reference })} />

      <TravelRatesDialog open={ratesOpen} onOpenChange={setRatesOpen} canEdit={canReview} />
      <TravelRouteDialog claim={routeFor?.claim ?? null} officer={routeFor?.officer ?? ""} onClose={() => setRouteFor(null)} />
      <PersonHistoryDialog
        person={historyFor}
        expenses={historyFor ? periodExpensesOf(historyFor.id) : []}
        range={range}
        vehicleName={(id) => vehMap.get(id) ?? "—"}
        onViewRoute={(expenseId) => { const r = all.find((x) => x.id === expenseId); const c = r && travelOf(r); if (c) setRouteFor({ claim: c, officer: r?.submitter?.full_name ?? "Officer" }); }}
        onClose={() => setHistoryFor(null)}
      />

      <AddExpenseDialog
        open={open}
        onOpenChange={(v) => { setOpen(v); if (!v) setEditing(null); }}
        vehicles={vehicles}
        editing={editing}
        lastOdoByVehicle={lastOdoByVehicle}
        onSaved={() => void qc.invalidateQueries({ queryKey: QK })}
      />
    </div>
  );
}

function TotalsPanel({ summary, title, driverName, kindOf, vehicleName, dayRows, onOpenPerson, onOpenDay, onDownloadPdf, pdfBusy }: {
  summary: ReturnType<typeof summarizeExpenses>; title: string; driverName: (id: string) => string; kindOf: (id: string) => string;
  vehicleName: (id: string) => string; dayRows: Row[]; onOpenPerson: (id: string) => void; onOpenDay: (date: string) => void;
  onDownloadPdf: () => void; pdfBusy: boolean;
}) {
  const [view, setView] = useState<"driver" | "day" | "vehicle" | "type">("driver");
  const groups = view === "driver" ? summary.byDriver : view === "vehicle" ? summary.byVehicle : [];
  const days = useMemo(() => {
    const m = new Map<string, { date: string; total: number; count: number; people: Set<string> }>();
    for (const r of dayRows) {
      if (r.status === "rejected") continue;
      const g = m.get(r.entry_date) ?? { date: r.entry_date, total: 0, count: 0, people: new Set<string>() };
      g.total += r.amount;
      g.count += 1;
      g.people.add(r.submitted_by ?? "office");
      m.set(r.entry_date, g);
    }
    return [...m.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [dayRows]);
  return (
    <section className="mb-4 rounded-[var(--r-card)] bg-card p-4 sm:p-5" aria-label="Totals">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-medium text-foreground">Totals · {title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <RegisterTabs label="Totals by" value={view} onChange={(v) => setView(v as typeof view)} items={[
            { value: "driver", label: "By person" }, { value: "day", label: "By day" }, { value: "vehicle", label: "By vehicle" }, { value: "type", label: "By type" },
          ]} />
          <Button size="sm" variant="outline" className="rounded-full" onClick={onDownloadPdf} disabled={pdfBusy}>
            <FileDown className="mr-1.5 h-4 w-4" />{pdfBusy ? "Preparing…" : "Download PDF"}
          </Button>
        </div>
      </div>
      {summary.count === 0 && view !== "day" ? <p className="text-sm text-muted-foreground">No expenses here.</p> : view === "type" ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(Object.keys(summary.byCategory) as ExpenseCategory[]).map((k) => (
            <div key={k} className="rounded-2xl bg-muted/50 p-3">
              <div className="text-[12px] text-muted-foreground">{EXPENSE_CATEGORY_LABEL[k]}</div>
              <div className="text-lg font-medium tabular-nums">{rupees(summary.byCategory[k])}</div>
            </div>
          ))}
        </div>
      ) : view === "day" ? (
        days.length === 0 ? <p className="text-sm text-muted-foreground">No expenses here.</p> : (
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[12px] text-muted-foreground"><th className="py-1.5 font-medium">Day</th><th className="py-1.5 text-right font-medium">Expenses</th><th className="py-1.5 text-right font-medium">People</th><th className="py-1.5 text-right font-medium">Total</th><th className="py-1.5" aria-label="Open" /></tr></thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.date} className="cursor-pointer border-t border-border hover:bg-secondary/60" onClick={() => onOpenDay(d.date)}>
                    <td data-label="Day" className="py-1.5">{fmtDate(d.date)}</td>
                    <td data-label="Expenses" className="py-1.5 text-right tabular-nums">{d.count}</td>
                    <td data-label="People" className="py-1.5 text-right tabular-nums">{d.people.size}</td>
                    <td data-label="Total" className="py-1.5 text-right font-medium tabular-nums">{rupees(d.total)}</td>
                    <td data-label="Open" data-col="actions" className="py-1.5 text-right">
                      <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-[12px] text-accent" data-no-confirm="true" onClick={(e) => { e.stopPropagation(); onOpenDay(d.date); }}>View day<ChevronRight className="h-3.5 w-3.5" /></Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[12px] text-muted-foreground"><th className="py-1.5 font-medium">{view === "driver" ? "Person" : "Vehicle"}</th><th className="py-1.5 text-right font-medium">Total</th><th className="py-1.5 text-right font-medium">Owed</th><th className="py-1.5 text-right font-medium">To review</th>{view === "driver" && <th className="py-1.5" aria-label="History" />}</tr></thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.key} className={cn("border-t border-border", view === "driver" && "cursor-pointer hover:bg-secondary/60")} onClick={view === "driver" ? () => onOpenPerson(g.key) : undefined}>
                  <td data-label={view === "driver" ? "Person" : "Vehicle"} className="py-1.5">
                    {view === "driver" ? driverName(g.key) : vehicleName(g.key)} <span className="text-[12px] text-muted-foreground">· {view === "driver" ? `${kindOf(g.key)} · ` : ""}{g.count}</span>
                  </td>
                  <td data-label="Total" className="py-1.5 text-right tabular-nums">{rupees(g.total)}</td>
                  <td data-label="Owed" className="py-1.5 text-right font-medium tabular-nums">{g.owed ? rupees(g.owed) : "—"}</td>
                  <td data-label="To review" className="py-1.5 text-right tabular-nums">{g.toReview ? rupees(g.toReview) : "—"}</td>
                  {view === "driver" && (
                    // An action cell: on phones the row becomes a list item (name, total, owed) and a tap opens the history.
                    <td data-label="History" data-col="actions" className="py-1.5 pl-2 text-right">
                      <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-[12px] text-accent" data-no-confirm="true" onClick={(e) => { e.stopPropagation(); onOpenPerson(g.key); }}>View history<ChevronRight className="h-3.5 w-3.5" /></Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function RejectDialog({ ids, busy, onClose, onSubmit }: { ids: string[] | null; busy: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  useEffect(() => { if (ids) setReason(""); }, [ids]);
  return (
    <Dialog open={!!ids} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Reject {ids?.length === 1 ? "expense" : `${ids?.length ?? 0} expenses`}</DialogTitle></DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="reject-reason">Why? The driver will see this.</Label>
          <Textarea id="reject-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Bill photo not clear" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="destructive" disabled={busy || reason.trim().length < 3} onClick={() => onSubmit(reason.trim())}>{busy ? "Saving…" : "Reject"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PayBackDialog({ ids, total, busy, onClose, onSubmit }: {
  ids: string[] | null; total: number; busy: boolean; onClose: () => void; onSubmit: (paidOn: string, mode: string, reference: string) => void;
}) {
  const [paidOn, setPaidOn] = useState(indiaToday());
  const [mode, setMode] = useState("UPI");
  const [reference, setReference] = useState("");
  useEffect(() => { if (ids) { setPaidOn(indiaToday()); setMode("UPI"); setReference(""); } }, [ids]);
  return (
    <Dialog open={!!ids} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Mark paid back · {rupees(total)}</DialogTitle></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor="paid-on">Paid on</Label><Input id="paid-on" type="date" max={indiaToday()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></div>
          <div>
            <Label>Paid by</Label>
            <Select value={mode} onValueChange={setMode}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Cash">Cash</SelectItem>
                <SelectItem value="UPI">UPI</SelectItem>
                <SelectItem value="Bank transfer">Bank transfer</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="sm:col-span-2"><Label htmlFor="paid-ref">Reference (optional)</Label><Input id="paid-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UPI / bank reference" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button disabled={busy || !paidOn} onClick={() => onSubmit(paidOn, mode, reference.trim())}>{busy ? "Saving…" : "Mark paid back"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
