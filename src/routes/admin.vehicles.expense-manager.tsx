import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, ChevronRight, Download, FileDown, Pencil, Plus, Receipt, Trash2, Wallet, X, Clock3, HandCoins, Map as MapIcon, Calculator, Route as RouteIcon, ExternalLink, Fuel, NotebookPen, ShieldCheck, Wrench } from "lucide-react";
import { toast } from "sonner";
import { fetchAllPages } from "@/lib/supabase-batch";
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useVehicleOptions, fmtDate } from "@/lib/vehicle-helpers";
import { useSessionState } from "@/lib/use-session-state";
import { useCurrentPermissions } from "@/lib/rbac";
import { matchesSearch } from "@/lib/search-match";
import { cn } from "@/lib/utils";
import {
  ALL_PAYMENT_MODE_LABEL,
  EXPENSE_CATEGORY_LABEL,
  EXPENSE_STATUS_LABEL,
  OFFICE_CATEGORIES,
  TRANSPORT,
  expenseCategory,
  indiaToday,
  isReimbursable,
  fetchVehicleOverview,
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
import { COST_SOURCE_PAGE, fetchRecordCosts, isCostRecord, markSameBills, officeCosts, officeOrderTitle, type RecordCost } from "@/lib/transport-costs";
import { fetchExpenses, OFFICE_EXPENSE_QK, type OfficeExpense } from "@/lib/office-expenses";
import { ExpenseView } from "@/components/office-expenses/ExpenseView";
import { TransportCostTabs } from "@/components/transport/expenses/TransportCostTabs";
import { AddServiceDialog } from "@/components/transport/expenses/AddServiceDialog";
import { InsuranceFormDialog, insuranceRow } from "@/components/transport/expenses/InsuranceFormDialog";
import { proofExportChoice } from "@/lib/transport-history-pdf";

type Search = { status?: string; id?: string; category?: string };

export const Route = createFileRoute("/admin/vehicles/expense-manager")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    status: typeof s.status === "string" ? s.status : undefined,
    id: typeof s.id === "string" ? s.id : undefined,
    category: typeof s.category === "string" ? s.category : undefined,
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
  /** Service bill, premium or toll read from its own record book: shown here, changed there. */
  record?: RecordCost;
};
const costRow = (c: RecordCost): Row => ({
  ...toRow({ ...c, status: "approved" }), id: c.id, record: c,
});
const statusLabel = (r: Row) => (r.record?.office ? (r.record.not_counted ? "Bill pending" : "Done") : r.record ? (r.record.not_counted ? "Not added again" : "Recorded") : EXPENSE_STATUS_LABEL[r.status] ?? r.status);
const proofsOf = (r: Row) => r.record?.proofs ?? [{ label: "Odometer", value: r.odometer_photo_url }, { label: "Receipt", value: r.receipt_photo_url }, { label: "Pump", value: r.pump_photo_url }, { label: "Filling", value: r.filling_photo_url }];
/** What the money went on: the car, or the items ordered for the office. */
const thingOf = (r: Row, cars: Map<string, string>) => (r.record?.office ? officeOrderTitle(r.record.office) : cars.get(r.vehicle_id) ?? "—");
/** What counts as money spent (a toll paid from the tag balance, or a bill saved twice, is listed but not added). */
const counted = (rows: Row[]) => rows.filter((r) => !r.record?.not_counted);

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
  // Names of removed vehicles too: their old bills keep the number.
  const vehNamesQ = useVehicleOptions({ includeRemoved: true });
  const vehMap = useMemo(() => new Map([...(vehNamesQ.data ?? []), ...vehicles].map((v) => [v.id, v.vehicle_number])), [vehNamesQ.data, vehicles]);
  const navigate = useNavigate();

  const [tab, setTab] = useState<Tab>("all");
  const [period, setPeriod] = useSessionState<Period>(`${SS}:period`, "month");
  const [month, setMonth] = useSessionState<string>(`${SS}:month`, () => indiaToday().slice(0, 7));
  const [rangeFrom, setRangeFrom] = useSessionState<string>(`${SS}:rangeFrom`, () => `${indiaToday().slice(0, 7)}-01`);
  const [rangeTo, setRangeTo] = useSessionState<string>(`${SS}:rangeTo`, () => indiaToday());
  // Not remembered: a filter from an earlier visit made "All expenses" look empty. The page always opens with everything.
  const [driver, setDriver] = useState("all");
  const [vehicle, setVehicle] = useState("all");
  const [category, setCategory] = useState(search.category ?? "all");
  const [q, setQ] = useState("");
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

  // The tabs on top (All, Fuel) and the "Type" filter are the same choice.
  useEffect(() => { if (search.category) setCategory(search.category); }, // eslint-disable-next-line react-hooks/exhaustive-deps
    [search.category]);
  const chooseCategory = (k: string) => { setCategory(k); if (search.category) void navigate({ to: "/admin/vehicles/expense-manager", search: { category: k } as never, replace: true }); };

  const filtered = driver !== "all" || vehicle !== "all" || category !== "all" || !!q || tab !== "all";
  const clearFilters = () => { setDriver("all"); setVehicle("all"); chooseCategory("all"); setQ(""); setTab("all"); };

  const range = periodRange(period, month, rangeFrom, rangeTo);

  const entriesQ = useQuery({
    queryKey: [...QK, range.from, range.to, search.id ?? ""],
    queryFn: async (): Promise<Row[]> => {
      const cols = "*,submitter:candidates!submitted_by(full_name,employee_code)";
      const data = await fetchAllPages<Record<string, unknown>>((a, b) => supabase
        .from(ENTITY as never)
        .select(cols)
        .or(`and(entry_date.gte.${range.from},entry_date.lte.${range.to}),status.eq.submitted,and(status.eq.approved,payment_mode.in.(${REIMBURSABLE_MODES.join(",")}))`)
        .order("entry_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(a, b));
      const rows = data.map(toRow);
      if (search.id && !rows.some((r) => r.id === search.id)) {
        const one = await supabase.from(ENTITY as never).select(cols).eq("id", search.id).maybeSingle();
        if (one.data) rows.unshift(toRow(one.data as unknown as Record<string, unknown>));
      }
      return rows;
    },
  });
  // Service bills, premiums and tolls from their own record books, each only with that book's View.
  const may = {
    service: permissions.canSub("vehicles", "service_manager"),
    insurance: permissions.canSub("vehicles", "insurance_manager"),
    fastag: permissions.canSub("vehicles", "fastag_manager"),
  };
  // Stationery and pantry of the office, for people who may see them (their own rows, or everyone's).
  const mayOffice = permissions.can("office_expenses");
  const officeQ = useQuery({ queryKey: [...OFFICE_EXPENSE_QK, "list", range.from, range.to], enabled: !permissions.isLoading && mayOffice, queryFn: () => fetchExpenses(range.from, range.to) });
  const canOrder = officeQ.data?.can_add === true;
  const [order, setOrder] = useState<OfficeExpense | null>(null);
  const openOrder = (id: string) => void navigate({ to: "/admin/expenses", search: { open: id } as never });
  const costsQ = useQuery({
    queryKey: [...QK, "records", range.from, range.to, may.service, may.insurance, may.fastag],
    enabled: !permissions.isLoading,
    queryFn: () => fetchRecordCosts(range.from, range.to, may),
  });
  const all = useMemo(() => {
    const own = entriesQ.data ?? [];
    return [...own, ...markSameBills(costsQ.data ?? [], own).map(costRow), ...officeCosts(mayOffice ? officeQ.data?.rows ?? [] : []).map(costRow)]
      .sort((a, b) => b.entry_date.localeCompare(a.entry_date));
  }, [entriesQ.data, costsQ.data, officeQ.data, mayOffice]);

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
    matchesSearch(deferredQ, [vehMap.get(r.vehicle_id), r.submitter?.full_name, r.submitter?.employee_code, expenseLabel(r.expense_type), r.description, r.location_text, r.notes, r.record?.office ? officeOrderTitle(r.record.office) : "", r.record?.office?.order_no]);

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
  const periodSummary = useMemo(() => summarizeExpenses(counted(periodRows)), [periodRows]);
  const notAdded = useMemo(() => periodRows.filter((r) => r.record?.not_counted), [periodRows]);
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
      if (n > 0 && n < v.ids.length) toast.info(`${v.ids.length - n} not changed: your own claim, already reviewed, or the officer is still travelling.`);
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
    for (const r of all) if (r.submitted_by && r.record?.office) { if (!m.has(r.submitted_by)) m.set(r.submitted_by, r.record.office.by_department || "Office"); }
    else if (r.submitted_by && (r.expense_type === FIELD_TRAVEL_EXPENSE_TYPE || m.get(r.submitted_by) !== "Field officer")) m.set(r.submitted_by, r.expense_type === FIELD_TRAVEL_EXPENSE_TYPE ? "Field officer" : "Driver");
    return m;
  }, [all]);
  const personOf = (id: string): HistoryPerson => {
    if (id === "office") return { id, name: "No person (company entry)", code: null, kind: "Office" };
    const r = all.find((x) => x.submitted_by === id);
    return { id, name: r?.submitter?.full_name ?? driverName(id), code: r?.submitter?.employee_code ?? null, kind: kindOf.get(id) ?? "Driver" };
  };
  const toHistory = (r: Row): HistoryExpense => {
    const travel = travelOf(r);
    const proofs = proofsOf(r).filter((p) => !!p.value);
    return {
      id: r.id, entry_date: r.entry_date, entry_time: r.entry_time, expense_type: r.expense_type,
      label: expenseLabel(r.expense_type), vehicle: travel ? "Own vehicle" : thingOf(r, vehMap),
      amount: r.amount, amount_known: !(travel && travel.amount == null),
      payment: ALL_PAYMENT_MODE_LABEL[r.payment_mode] ?? (r.payment_mode || "—"),
      status: r.status, status_label: statusLabel(r), owed: owedRow(r),
      detail: travel ? travelClaimSummary(travel)
        : [r.expense_type === "fuel" && r.quantity ? `${r.quantity} L${r.fuel_type ? ` ${r.fuel_type}` : ""}` : "", r.odometer_km ? `Odometer ${r.odometer_km.toLocaleString("en-IN")} km` : "", r.description, r.notes].filter(Boolean).join(" · "),
      where: r.location_text, geo: r.geo_lat != null && r.geo_lng != null ? { lat: r.geo_lat, lng: r.geo_lng } : null,
      km: travel ? Number(travel.total_km) || 0 : 0, proofs, reject_reason: r.reject_reason, claim_id: travel ? travel.id : null,
    };
  };
  // Everything in the period for a person (all statuses, other filters respected).
  const periodExpensesOf = (id: string) =>
    counted(periodRowsAll).filter((r) => (id === "office" ? !r.submitted_by : r.submitted_by === id)).map(toHistory);
  const [historyFor, setHistoryFor] = useState<HistoryPerson | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const downloadAllPdf = async () => {
    const ids = [...new Set(counted(periodRowsAll).map((r) => r.submitted_by ?? "office"))];
    if (!ids.length) { toast.error("No expenses in this period."); return; }
    setPdfBusy(true);
    await downloadHistoryPdf({
      people: ids.map(personOf).sort((a, b) => a.name.localeCompare(b.name)),
      expensesOf: periodExpensesOf, range, vehicleName: (id) => vehMap.get(id) ?? "—",
      title: "Everyone's expenses",
      fileName: `Expenses-${range.from}-to-${range.to}.pdf`,
    });
    setPdfBusy(false);
  };

  // One "Add expense": the kind decides which form opens, and each is saved once, in its own book.
  const [choosing, setChoosing] = useState(false);
  const [adding, setAdding] = useState<"service" | "insurance" | null>(null);
  const canAddService = permissions.canSub("vehicles", "service_manager", "edit");
  const canAddInsurance = permissions.canSub("vehicles", "insurance_manager", "edit");
  const overviewQ = useQuery({ queryKey: ["transport", "vehicle-overview"], enabled: adding === "service", queryFn: fetchVehicleOverview, staleTime: 60_000 });
  const overview = useMemo(() => new Map((overviewQ.data ?? []).map((o) => [o.id, o] as const)), [overviewQ.data]);
  const startAdd = () => { if (canAddService || canAddInsurance || canOrder) setChoosing(true); else setOpen(true); };
  const refresh = () => { void qc.invalidateQueries({ queryKey: QK }); void qc.invalidateQueries({ queryKey: ["transport"] }); };
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const delMut = useMutation({
    mutationFn: async (e: Row) => {
      const { error } = await supabase.from(ENTITY as never).delete().eq("id", e.id);
      if (error) throw error;
      await logActivity({ module: "Fuel & Expenses", action: "delete", entityType: ENTITY, entityId: e.id,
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
    const placed = r.record?.office;
    if (placed) return [{ label: "View order", icon: ExternalLink, onClick: () => setOrder(placed), destructive: false }];
    if (isCostRecord(r.source)) {
      const page = COST_SOURCE_PAGE[r.source];
      return [{ label: page.label, icon: ExternalLink, onClick: () => void navigate({ to: page.to as never }), destructive: false }];
    }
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

  const exportCsv = () => downloadCsv("expenses.csv", rows.map((e) => ({
    date: fmtDate(e.entry_date), time: e.entry_time ?? "", vehicle: vehMap.get(e.vehicle_id) ?? "", items: e.record?.office ? officeOrderTitle(e.record.office) : "",
    submitted_by: e.submitter?.full_name ?? "Office", type: expenseLabel(e.expense_type), category: EXPENSE_CATEGORY_LABEL[expenseCategory(e.expense_type)],
    fuel_type: e.fuel_type, litres: e.quantity || "", odometer_km: e.odometer_km || "", amount: e.amount,
    paid_by: ALL_PAYMENT_MODE_LABEL[e.payment_mode] ?? e.payment_mode, status: statusLabel(e), counted_in_total: e.record?.not_counted ? "No" : "Yes",
    reject_reason: e.reject_reason, paid_back_on: e.reimbursed_on ?? "", paid_back_by: e.reimbursed_mode, reference: e.reimbursed_ref,
    description: e.description, notes: e.notes,
  })), undefined, proofExportChoice({
    title: TRANSPORT.expenses,
    subtitle: `${range.label} · ${fmtDate(range.from)} to ${fmtDate(range.to)}`,
    fileBase: `expenses-${range.from}-to-${range.to}`,
    head: ["Date", "Person", "Vehicle / items", "Type", "Details", "Amount", "Paid by", "Status"],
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
        description={`Every expense in one place: ${mayOffice ? "stationery, pantry, " : ""}fuel, service, insurance, FASTag and all others. Approve what people send, mark money paid back, and open anyone's day-by-day history.`}
        crumbs={mayOffice ? [{ label: TRANSPORT.expenses }] : [{ label: TRANSPORT.module, to: "/admin/vehicles" }, { label: TRANSPORT.expenses }]}
        primaryAction={canReview || canOrder ? { label: "Add expense", icon: Plus, onClick: startAdd } : undefined}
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

      <TransportCostTabs active={category === "fuel" ? "fuel" : "all"} />

      <TotalsPanel
        summary={tab === "submitted" || tab === "owed" ? waiting : periodSummary}
        title={tab === "submitted" || tab === "owed" ? "Waiting now" : range.label}
        driverName={driverName}
        kindOf={(id) => (id === "office" ? "Office" : kindOf.get(id) ?? "Driver")}
        vehicleName={(id) => vehMap.get(id) ?? (mayOffice ? "No vehicle (office, own vehicle)" : "Own vehicle")}
        types={(Object.keys(EXPENSE_CATEGORY_LABEL) as ExpenseCategory[]).filter((k) => mayOffice || !OFFICE_CATEGORIES.includes(k))}
        dayRows={counted(periodRows)}
        note={tab !== "submitted" && tab !== "owed" && notAdded.length ? `${notAdded.length} listed but not added again: ${rupees(notAdded.reduce((t, r) => t + r.amount, 0))} (tolls paid from the FASTag balance, a bill saved twice, or an order still waiting for its bill).` : undefined}
        hidden={permissions.isLoading ? "" : [!may.service && "service bills", !may.insurance && "insurance", !may.fastag && "FASTag tolls"].filter(Boolean).join(", ")}
        onOpenType={(k) => { chooseCategory(k); setTab("all"); }}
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
                <SelectItem value="office">No person (company entry)</SelectItem>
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
            <Select value={category} onValueChange={chooseCategory}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-44" aria-label="Type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {(Object.keys(EXPENSE_CATEGORY_LABEL) as ExpenseCategory[]).filter((c) => mayOffice || !OFFICE_CATEGORIES.includes(c)).map((c) => <SelectItem key={c} value={c}>{EXPENSE_CATEGORY_LABEL[c]}</SelectItem>)}
              </SelectContent>
            </Select>
            {filtered && <Button type="button" variant="ghost" data-no-confirm="true" className="h-10 rounded-full" onClick={clearFilters}>Clear filters</Button>}
          </div>
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder={mayOffice ? "Search vehicle, item, person or note" : "Search vehicle, driver or note"} />}
        count={`${rows.length.toLocaleString("en-IN")} ${rows.length === 1 ? "expense" : "expenses"} · ${rupees(counted(rows).reduce((s, r) => s + r.amount, 0))}`}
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
                <th className="px-4 py-3 font-medium">{mayOffice ? "Vehicle or items" : "Vehicle · type"}</th>
                <th className="px-4 py-3 font-medium">By</th>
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
              {costsQ.error && !entriesQ.error && <tr><td colSpan={8} className="p-3 text-center text-destructive">Service, insurance and FASTag costs could not be loaded. The totals here are not complete.</td></tr>}
              {officeQ.error && !entriesQ.error && <tr><td colSpan={8} className="p-3 text-center text-destructive">Stationery and pantry could not be loaded. The totals here are not complete.</td></tr>}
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
                        <RegisterNameCell keepName={!r.record?.office} name={travel ? "Own vehicle" : thingOf(r, vehMap)} secondary={travel ? `${expenseLabel(r.expense_type)} · ${travelClaimSummary(travel)}` : [expenseLabel(r.expense_type), r.description].filter(Boolean).join(" · ")} />
                      </div>
                    </td>
                    <td data-label="By" className="px-4 py-3">
                      {r.submitter ? <><div className="whitespace-nowrap font-medium">{r.submitter.full_name}</div><div className="text-[12px] text-muted-foreground">{r.submitter.employee_code ?? ""}</div></> : <span className="text-muted-foreground">Office</span>}
                    </td>
                    <td data-label="Date" className="whitespace-nowrap px-4 py-3 tabular-nums">{fmtDate(r.entry_date)}{r.entry_time ? <div className="text-[12px] text-muted-foreground">{r.entry_time.slice(0, 5)}</div> : null}</td>
                    <td data-label="Amount" className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                      <div className="font-medium">{(travel && travel.amount == null) || (r.record?.office && r.record.not_counted) ? "—" : rupees(r.amount)}</div>
                      {travel && travel.amount == null && <div className="text-[12px] text-warning">Rate not set</div>}
                      <div className="text-[12px] text-muted-foreground">{r.record?.office?.bill_no ? `Bill ${r.record.office.bill_no}` : ALL_PAYMENT_MODE_LABEL[r.payment_mode] ?? (r.payment_mode || "—")}</div>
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
                          title={`${travel ? "Own vehicle" : thingOf(r, vehMap)} · ${expenseLabel(r.expense_type)} · ${fmtDate(r.entry_date)}`}
                          empty={travel ? "" : r.record?.office ? "No bill yet" : "No photo"}
                          proofs={proofsOf(r)}
                        />
                      </div>
                    </td>
                    <td data-label="Status" className="px-4 py-3">
                      <Badge variant="secondary" className={cn("whitespace-nowrap font-normal", r.record?.office ? (r.record.not_counted ? STATUS_TONE.submitted : STATUS_TONE.reimbursed) : r.record ? "bg-muted text-muted-foreground" : STATUS_TONE[r.status])} title={r.record?.not_counted || undefined}>{r.status === "submitted" ? "To review" : statusLabel(r)}</Badge>
                      {r.status === "rejected" && r.reject_reason && <div className="mt-1 line-clamp-3 max-w-[220px] whitespace-normal break-words text-[12px] text-muted-foreground" title={r.reject_reason}>{r.reject_reason}</div>}
                      {r.status === "reimbursed" && <div className="mt-1 text-[12px] text-muted-foreground">{fmtDate(r.reimbursed_on)} · {r.reimbursed_mode}{r.reimbursed_ref ? ` · ${r.reimbursed_ref}` : ""}</div>}
                      {r.status === "approved" && !r.record && !isReimbursable(r.payment_mode) && <div className="mt-1 text-[12px] text-muted-foreground">Nothing to pay back</div>}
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
      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>What was the expense?</DialogTitle>
            <DialogDescription>Each kind opens its own short form. All of them show on this page.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            {([
              { key: "expense", label: "Fuel, FASTag recharge or other", sub: "Parking, washing, repair, toll, challan", icon: Fuel, show: canReview },
              { key: "service", label: "Vehicle service", sub: "Bill, odometer photo and next service", icon: Wrench, show: canAddService },
              { key: "insurance", label: "Insurance", sub: "Policy, premium and dates", icon: ShieldCheck, show: canAddInsurance },
              { key: "office", label: "Stationery or pantry", sub: "Order from a vendor, then attach the bill", icon: NotebookPen, show: canOrder },
            ] as const).filter((k) => k.show).map((k) => (
              <Button key={k.key} type="button" variant="outline" data-no-confirm="true" className="h-auto min-h-16 justify-start gap-3 rounded-2xl px-4 py-3 text-left"
                onClick={() => { setChoosing(false); if (k.key === "expense") setOpen(true); else if (k.key === "office") void navigate({ to: "/admin/expenses", search: { add: 1 } as never }); else setAdding(k.key); }}>
                <k.icon className="h-5 w-5 shrink-0 text-accent" />
                <span className="min-w-0"><span className="block font-medium">{k.label}</span><span className="block text-[12px] font-normal text-muted-foreground">{k.sub}</span></span>
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      {order && <ExpenseView x={order} onClose={() => setOrder(null)} onSend={() => openOrder(order.id)} onBill={() => openOrder(order.id)} onEdit={() => openOrder(order.id)} onChanged={() => void qc.invalidateQueries({ queryKey: OFFICE_EXPENSE_QK })} />}
      {adding === "service" && <AddServiceDialog vehicles={vehicles} overview={overview} onClose={() => setAdding(null)} onSaved={refresh} />}
      <InsuranceFormDialog
        open={adding === "insurance"} onOpenChange={(v) => { if (!v) setAdding(null); }} vehicles={vehicles} title="Add Insurance"
        onSubmit={async (p) => {
          const { error } = await supabase.from("vehicle_insurances" as never).insert(insuranceRow(p) as never);
          if (error) return errorText(error, "Could not add");
          void logActivity({ module: "Insurance", action: "create", entityType: "vehicle_insurances", entityLabel: p.policy_number || vehMap.get(p.vehicle_id) || "Insurance", details: p as Record<string, unknown> });
          toast.success("Insurance added");
          refresh();
          void qc.invalidateQueries({ queryKey: ["admin", "vehicle_insurances"] });
          return null;
        }}
      />
    </div>
  );
}

function TotalsPanel({ summary, title, driverName, kindOf, vehicleName, types, dayRows, note, hidden, onOpenType, onOpenPerson, onOpenDay, onDownloadPdf, pdfBusy }: {
  summary: ReturnType<typeof summarizeExpenses>; title: string; driverName: (id: string) => string; kindOf: (id: string) => string;
  vehicleName: (id: string) => string; types: ExpenseCategory[]; dayRows: Row[]; onOpenPerson: (id: string) => void; onOpenDay: (date: string) => void;
  onDownloadPdf: () => void; pdfBusy: boolean; note?: string; hidden: string; onOpenType: (k: ExpenseCategory) => void;
}) {
  const [view, setView] = useState<"driver" | "day" | "vehicle" | "type">("type");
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
            { value: "type", label: "By type" }, { value: "vehicle", label: "By vehicle" }, { value: "driver", label: "By person" }, { value: "day", label: "By day" },
          ]} />
          <Button size="sm" variant="outline" className="rounded-full" onClick={onDownloadPdf} disabled={pdfBusy}>
            <FileDown className="mr-1.5 h-4 w-4" />{pdfBusy ? "Preparing…" : "Download PDF"}
          </Button>
        </div>
      </div>
      {summary.count === 0 && view !== "day" ? <p className="text-sm text-muted-foreground">No expenses here.</p> : view === "type" ? (
        <div className={cn("grid grid-cols-2 gap-2", types.length > 5 ? "sm:grid-cols-4 xl:grid-cols-7" : "sm:grid-cols-5")}>
          {types.map((k) => (
            <button key={k} type="button" data-no-confirm="true" onClick={() => onOpenType(k)} className="rounded-2xl bg-muted/50 p-3 text-left transition-colors last:col-span-2 hover:bg-muted sm:last:col-span-1 sm:max-xl:last:[&:nth-child(7)]:col-span-2">
              <span className="block text-[12px] text-muted-foreground">{EXPENSE_CATEGORY_LABEL[k]}</span>
              <span className="block text-lg font-medium tabular-nums">{rupees(summary.byCategory[k])}</span>
            </button>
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
      {hidden && <p className="mt-3 text-[13px] text-warning">Not in these totals, because your access does not include them: {hidden}.</p>}
      {note && <p className="mt-3 text-[13px] text-muted-foreground">{note}</p>}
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
