import { ReadFailed } from "@/components/ReadFailed";
import { FormField } from "@/components/FormField";
import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { CalendarClock, Download, Edit2, Eye, HandCoins, Landmark, Plus, Power, Trash2, Wallet } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtDate } from "@/lib/vehicle-helpers";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useSessionState } from "@/lib/use-session-state";
import { matchesSearch } from "@/lib/search-match";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { indiaDate } from "@/lib/work-location";
import {
  daysBetween,
  endDateFromTenure,
  LOAN_STATE_LABEL,
  loanFormProblems,
  loanState,
  nextEmiDate,
  outstandingAfter,
  paymentSplit,
  repaidShare,
  rupee,
  type LoanStateKey,
} from "@/lib/asset-finance";
import { assetErrorText, DetailRow, LoanStatePill, usePropertyOptions, useAssetAccess } from "@/components/assets/asset-shared";

export const Route = createFileRoute("/admin/assets/loan-manager")({
  component: LoanManagerPage,
});

type Loan = {
  id: string;
  property_id: string;
  lender_name: string;
  loan_account_number: string;
  sanctioned_amount: number | null;
  outstanding_amount: number | null;
  emi_amount: number | null;
  interest_rate: number | null;
  tenure_months: number | null;
  start_date: string | null;
  end_date: string | null;
  status: string;
  notes: string;
  enabled: boolean;
};

type Payment = {
  id: string;
  loan_id: string;
  paid_on: string;
  amount: number;
  principal: number;
  interest: number;
  payment_mode: string | null;
  reference: string | null;
  notes: string | null;
  outstanding_after: number | null;
};

const QK = ["admin", "property_loans"] as const;
const MODULE = "Loan Manager";
const ENTITY = "property_loans";
const STATUSES = [
  { value: "active", label: "Active" },
  { value: "closed", label: "Closed" },
  { value: "default", label: "In default" },
];
const PAY_MODES = ["Auto-debit", "Bank Transfer", "Cheque", "UPI", "Cash", "Other"];
type Tab = "running" | "closing" | "overdue" | "default" | "closed" | "off" | "all";
const TAB_STATES: Record<Exclude<Tab, "all" | "running">, LoanStateKey[]> = {
  closing: ["closing"],
  overdue: ["overdue"],
  default: ["default"],
  closed: ["closed"],
  off: ["off"],
};

const empty: Omit<Loan, "id"> = {
  property_id: "",
  lender_name: "",
  loan_account_number: "",
  sanctioned_amount: null,
  outstanding_amount: null,
  emi_amount: null,
  interest_rate: null,
  tenure_months: null,
  start_date: null,
  end_date: null,
  status: "active",
  notes: "",
  enabled: true,
};

function rowToItem(r: Record<string, unknown>): Loan {
  const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
  return {
    id: String(r.id),
    property_id: String(r.property_id ?? ""),
    lender_name: String(r.lender_name ?? ""),
    loan_account_number: String(r.loan_account_number ?? ""),
    sanctioned_amount: num(r.sanctioned_amount),
    outstanding_amount: num(r.outstanding_amount),
    emi_amount: num(r.emi_amount),
    interest_rate: num(r.interest_rate),
    tenure_months: num(r.tenure_months),
    start_date: (r.start_date as string) ?? null,
    end_date: (r.end_date as string) ?? null,
    status: String(r.status ?? "active"),
    notes: String(r.notes ?? ""),
    enabled: r.enabled !== false,
  };
}

function LoanManagerPage() {
  const qc = useQueryClient();
  const ready = useHasSupabaseSession();
  const access = useAssetAccess("loan_manager");
  const today = indiaDate();
  const propsQ = usePropertyOptions();
  const properties = propsQ.data ?? [];
  const propMap = useMemo(() => new Map(properties.map((p) => [p.id, p.label] as const)), [properties]);

  const loansQ = useQuery({
    queryKey: QK,
    enabled: ready,
    queryFn: async (): Promise<Loan[]> => {
      const { data, error } = await supabase.from("property_loans" as never).select("*").order("created_at", { ascending: false }).limit(5000);
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
    },
  });
  const items = loansQ.data ?? [];

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: QK });
    void qc.invalidateQueries({ queryKey: ["dashboard", "property_loans"] });
    void qc.invalidateQueries({ queryKey: ["admin", "properties", "money"] });
  };
  type Payload = Omit<Loan, "id">;
  const saveMut = useMutation({
    mutationFn: async ({ id, p }: { id: string | null; p: Payload }) => {
      const problems = loanFormProblems(p);
      if (problems.length) throw new Error(problems.join(" "));
      const row = {
        ...p,
        lender_name: p.lender_name.trim(),
        loan_account_number: p.loan_account_number.trim(),
        end_date: p.end_date ?? endDateFromTenure(p.start_date, p.tenure_months),
        // A new loan with no outstanding typed starts at the sanctioned amount.
        outstanding_amount: p.outstanding_amount ?? (id ? null : p.sanctioned_amount),
      };
      const { error } = id
        ? await supabase.from("property_loans" as never).update(row as never).eq("id", id)
        : await supabase.from("property_loans" as never).insert(row as never);
      if (error) throw error;
      void logActivity({ module: MODULE, action: id ? "update" : "create", entityType: ENTITY, entityId: id ?? undefined, entityLabel: `${propMap.get(p.property_id) ?? ""} — ${p.lender_name}` });
    },
    onSuccess: invalidate,
  });
  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled, label }: { id: string; enabled: boolean; label: string }) => {
      const { error } = await supabase.from("property_loans" as never).update({ enabled } as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, entityLabel: label });
    },
    onSuccess: invalidate,
  });
  const delMut = useMutation({
    mutationFn: async ({ id, label }: { id: string; label: string }) => {
      const { error } = await supabase.from("property_loans" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id, entityLabel: label });
    },
    onSuccess: invalidate,
  });

  const [q, setQ] = useSessionState("admin.assets.loan-manager:q", "");
  const [tab, setTab] = useSessionState<Tab>("admin.assets.loan-manager:tab", "running");
  const [propFilter, setPropFilter] = useSessionState<string>("admin.assets.loan-manager:propFilter", "all");
  const deferredQ = useDeferredValue(q);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Loan | null>(null);
  const [viewing, setViewing] = useState<Loan | null>(null);
  const [paying, setPaying] = useState<Loan | null>(null);
  const [form, setForm] = useState<Omit<Loan, "id">>(empty);

  const stateOf = useMemo(() => new Map(items.map((l) => [l.id, loanState(l, today)] as const)), [items, today]);
  const inTab = (l: Loan, t: Tab) => {
    const s = stateOf.get(l.id)!;
    if (t === "all") return true;
    if (t === "running") return s === "active" || s === "closing" || s === "overdue";
    return TAB_STATES[t].includes(s);
  };
  const byProperty = items.filter((l) => propFilter === "all" || l.property_id === propFilter);
  const filtered = useMemo(
    () =>
      byProperty.filter(
        (l) => inTab(l, tab) && matchesSearch(deferredQ, [propMap.get(l.property_id), l.lender_name, l.loan_account_number, LOAN_STATE_LABEL[stateOf.get(l.id)!], l.notes]),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, deferredQ, tab, propFilter, propMap, stateOf],
  );
  const countTab = (t: Tab) => byProperty.filter((l) => inTab(l, t)).length;

  const running = items.filter((l) => inTab(l, "running"));
  const totalOutstanding = running.reduce((s, l) => s + Number(l.outstanding_amount ?? 0), 0);
  const totalSanctioned = running.reduce((s, l) => s + Number(l.sanctioned_amount ?? 0), 0);
  const totalEmi = running.reduce((s, l) => s + Number(l.emi_amount ?? 0), 0);
  const dueSoon = running
    .map((l) => ({ l, due: nextEmiDate(l, today) }))
    .filter((x): x is { l: Loan; due: string } => !!x.due && daysBetween(today, x.due) <= 7);
  const attention = items.filter((l) => ["overdue", "closing", "default"].includes(stateOf.get(l.id)!)).length;

  function openAdd() {
    setEditing(null);
    setForm({ ...empty, property_id: propFilter !== "all" ? propFilter : "" });
    setOpen(true);
  }
  function openEdit(it: Loan) {
    setEditing(it);
    const { id: _id, ...rest } = it;
    void _id;
    setForm(rest);
    setViewing(null);
    setOpen(true);
  }
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await saveMut.mutateAsync({ id: editing?.id ?? null, p: form });
      toast.success(editing ? "Loan updated" : "Loan added");
      setOpen(false);
    } catch (err) {
      toast.error(assetErrorText(err, "Could not save the loan"));
    }
  }
  async function onToggle(it: Loan) {
    if (it.enabled) {
      const ok = await confirmAction({
        title: "Switch this loan off?",
        description: `"${it.lender_name}" leaves totals and the dashboard. Its repayments stay recorded.`,
        confirmText: "Switch off",
      });
      if (!ok) return;
    }
    toggleMut.mutate(
      { id: it.id, enabled: !it.enabled, label: it.lender_name },
      {
        onSuccess: () => toast.success(it.enabled ? "Loan switched off" : "Loan back in use"),
        onError: (err) => toast.error(assetErrorText(err, "Could not update the loan")),
      },
    );
  }
  async function onDelete(it: Loan) {
    const ok = await confirmAction({
      title: "Delete loan?",
      description: `Remove loan "${it.lender_name}" against ${propMap.get(it.property_id) ?? "this property"}. A loan with repayments cannot be deleted — mark it closed or switch it off.`,
      destructive: true,
      confirmText: "Delete",
    });
    if (!ok) return;
    try {
      await delMut.mutateAsync({ id: it.id, label: it.lender_name });
      toast.success("Loan deleted");
    } catch (err) {
      toast.error(assetErrorText(err, "Could not delete the loan"));
    }
  }
  function exportCsv() {
    downloadCsv(
      "property-loans",
      filtered.map((it) => ({
        property: propMap.get(it.property_id) ?? "",
        lender: it.lender_name,
        account: it.loan_account_number,
        sanctioned: it.sanctioned_amount ?? "",
        outstanding: it.outstanding_amount ?? "",
        repaid: repaidShare(it) == null ? "" : `${Math.round(repaidShare(it)! * 100)}%`,
        emi: it.emi_amount ?? "",
        next_emi: nextEmiDate(it, today) ?? "",
        interest: it.interest_rate ?? "",
        tenure: it.tenure_months ?? "",
        start: it.start_date ?? "",
        end: it.end_date ?? "",
        state: LOAN_STATE_LABEL[stateOf.get(it.id)!],
      })),
      [
        { key: "property", header: "Property" },
        { key: "lender", header: "Lender" },
        { key: "account", header: "Account #" },
        { key: "sanctioned", header: "Sanctioned (₹)" },
        { key: "outstanding", header: "Outstanding (₹)" },
        { key: "repaid", header: "Repaid" },
        { key: "emi", header: "EMI (₹)" },
        { key: "next_emi", header: "Next EMI" },
        { key: "interest", header: "Interest %" },
        { key: "tenure", header: "Tenure (months)" },
        { key: "start", header: "Start" },
        { key: "end", header: "End" },
        { key: "state", header: "Status" },
      ],
    );
  }

  const pg = usePagination(filtered);
  const loading = loansQ.isLoading;
  const tabs: Array<{ value: Tab; label: string }> = [
    { value: "running", label: "Running" },
    { value: "closing", label: "Closing ≤ 90 days" },
    { value: "overdue", label: "Past end date" },
    ...(countTab("default") ? [{ value: "default" as Tab, label: "In default" }] : []),
    { value: "closed", label: "Closed" },
    { value: "off", label: "Switched off" },
    { value: "all", label: "All" },
  ];

  return (
    <div>
      <PageHeader
        title="Loan Manager"
        description="Loans against company properties — what is left, the next EMI and every repayment."
        crumbs={[{ label: "Assets", to: "/admin/assets" }, { label: "Loan Manager" }]}
        primaryAction={access.canEdit ? { label: "Add loan", icon: Plus, onClick: openAdd } : undefined}
        actions={
          access.canExport ? (
            <Button variant="outline" className="rounded-full" onClick={exportCsv} disabled={!filtered.length}>
              <Download className="h-4 w-4" /> Export
            </Button>
          ) : undefined
        }
        kpis={
          <>
            <PageStat
              label="Outstanding"
              icon={Landmark}
              value={loading ? "…" : rupee(totalOutstanding)}
              sub={totalSanctioned > 0 ? `${Math.round((100 * Math.max(0, totalSanctioned - totalOutstanding)) / totalSanctioned)}% of ${rupee(totalSanctioned)} repaid` : `${running.length} running loan${running.length === 1 ? "" : "s"}`}
              onClick={() => setTab("running")}
            />
            <PageStat label="EMI / month" icon={Wallet} value={loading ? "…" : rupee(totalEmi)} sub={`${running.length} running loan${running.length === 1 ? "" : "s"}`} />
            <PageStat
              label="EMI due ≤ 7 days"
              icon={CalendarClock}
              value={loading ? "…" : dueSoon.length.toLocaleString("en-IN")}
              sub={dueSoon.length ? rupee(dueSoon.reduce((s, x) => s + Number(x.l.emi_amount ?? 0), 0)) : "Nothing due this week"}
            />
            <PageStat
              label="Needs attention"
              icon={HandCoins}
              tone={attention ? "warning" : "default"}
              value={loading ? "…" : attention.toLocaleString("en-IN")}
              sub="Closing soon, past end date or in default"
              onClick={() => setTab(countTab("overdue") ? "overdue" : "closing")}
            />
          </>
        }
      />

      <RegisterCard
        title="Loan register"
        subtitle="Record each repayment here — the outstanding amount updates itself."
        tabs={<RegisterTabs label="Loan status" value={tab} onChange={(v) => setTab(v as Tab)} items={tabs.map((t) => ({ ...t, count: loading ? null : countTab(t.value) }))} />}
        filters={
          <Select value={propFilter} onValueChange={setPropFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-56" aria-label="Property">
              <SelectValue placeholder="All properties" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All properties</SelectItem>
              {properties.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                  {p.enabled ? "" : " (off)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search lender, account, property…" />}
        count={`${filtered.length.toLocaleString("en-IN")} loan${filtered.length === 1 ? "" : "s"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Property · lender", "Outstanding", "EMI · next due", "Interest", "Ends", "Status", ""].map((h, idx) => (
                  <th key={h || idx} className="whitespace-nowrap px-4 py-3 font-medium" data-col={h ? undefined : "actions"}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} data-label="" className="p-8 text-center text-muted-foreground">
                    {loading
                      ? "Loading loans…"
                      : loansQ.error
                        ? `Loans could not load: ${assetErrorText(loansQ.error, "try again")}`
                        : items.length
                          ? "No loan matches this filter."
                          : access.canEdit
                            ? "No loans recorded. Use “Add loan” for a home or property loan."
                            : "No loans recorded."}
                  </td>
                </tr>
              )}
              {pg.pageRows.map((it) => {
                const state = stateOf.get(it.id)!;
                const share = repaidShare(it);
                const due = nextEmiDate(it, today);
                const dueIn = due ? daysBetween(today, due) : null;
                const canPay = access.canEdit && it.enabled && it.status !== "closed";
                return (
                  <tr key={it.id} className="cursor-pointer border-t border-border transition-colors hover:bg-secondary/60" onClick={() => setViewing(it)}>
                    <td data-label="Property · lender" className="px-4 py-3">
                      <RegisterNameCell
                        name={propMap.get(it.property_id) ?? "Unknown property"}
                        secondary={[it.lender_name, it.loan_account_number].filter(Boolean).join(" · ") || undefined}
                        avatarText={it.lender_name || propMap.get(it.property_id)}
                      />
                    </td>
                    <td data-label="Outstanding" className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {rupee(it.outstanding_amount)}
                      <span className="block text-[12px] text-muted-foreground">
                        {share != null ? `${Math.round(share * 100)}% of ${rupee(it.sanctioned_amount)} repaid` : it.sanctioned_amount ? `of ${rupee(it.sanctioned_amount)}` : "Sanctioned amount not set"}
                      </span>
                    </td>
                    <td data-label="EMI · next due" className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {rupee(it.emi_amount)}
                      <span className={dueIn != null && dueIn <= 3 ? "block text-[12px] font-medium text-amber-700 dark:text-amber-300" : "block text-[12px] text-muted-foreground"}>
                        {due ? (dueIn === 0 ? "Due today" : `Next ${fmtDate(due)}`) : "—"}
                      </span>
                    </td>
                    <td data-label="Interest" className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {it.interest_rate != null ? `${it.interest_rate}%` : "—"}
                      {it.tenure_months ? <span className="block text-[12px] text-muted-foreground">{it.tenure_months} months</span> : null}
                    </td>
                    <td data-label="Ends" className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {fmtDate(it.end_date)}
                      <span className="block text-[12px] text-muted-foreground">{it.start_date ? `from ${fmtDate(it.start_date)}` : "Start not set"}</span>
                    </td>
                    <td data-label="Status" className="px-4 py-3">
                      <LoanStatePill state={state} />
                    </td>
                    <td data-label="" data-col="actions" className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1">
                        {canPay ? (
                          <Button size="sm" variant="outline" className="rounded-full" onClick={() => setPaying(it)}>
                            <HandCoins className="mr-1 h-3.5 w-3.5" /> Repayment
                          </Button>
                        ) : (
                          <Button size="sm" variant="outline" className="rounded-full" onClick={() => setViewing(it)}>
                            <Eye className="mr-1 h-3.5 w-3.5" /> View
                          </Button>
                        )}
                        <RowActionsMenu
                          actions={[
                            { label: "View & repayments", icon: Eye, onClick: () => setViewing(it), hidden: !canPay },
                            { label: "Edit", icon: Edit2, onClick: () => openEdit(it), hidden: !access.canEdit },
                            { label: it.enabled ? "Switch off" : "Put back in use", icon: Power, onClick: () => void onToggle(it), hidden: !access.canEdit },
                            { label: "Delete", icon: Trash2, destructive: true, onClick: () => void onDelete(it), hidden: !access.canDelete },
                          ]}
                        />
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

      {viewing && (
        <LoanDetailDialog
          loan={items.find((l) => l.id === viewing.id) ?? viewing}
          propertyName={propMap.get(viewing.property_id) ?? "Unknown property"}
          canEdit={access.canEdit}
          canDelete={access.canDelete}
          onClose={() => setViewing(null)}
          onEdit={() => openEdit(items.find((l) => l.id === viewing.id) ?? viewing)}
          onPay={() => setPaying(items.find((l) => l.id === viewing.id) ?? viewing)}
          onChanged={invalidate}
        />
      )}
      {paying && (
        <RecordPaymentDialog
          loan={paying}
          propertyName={propMap.get(paying.property_id) ?? "Unknown property"}
          onClose={() => setPaying(null)}
          onSaved={() => {
            invalidate();
            void qc.invalidateQueries({ queryKey: ["admin", "loan-payments", paying.id] });
          }}
        />
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit loan" : "Add loan"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Fix the loan details. To reduce what is owed, record a repayment instead of editing the outstanding amount."
                : "Leave outstanding blank for a new loan — it starts at the sanctioned amount. End date fills from start + tenure."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} className="modern-form-section grid gap-4 sm:grid-cols-2">
            <FormField label="Property" required>
              <Select value={form.property_id} onValueChange={(v) => setForm({ ...form, property_id: v })}>
                <SelectTrigger>
                  <SelectValue placeholder="Select property" />
                </SelectTrigger>
                <SelectContent>
                  {properties
                    .filter((p) => p.enabled || p.id === form.property_id)
                    .map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.label}
                        {p.city ? ` — ${p.city}` : ""}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Lender" required>
              <Input value={form.lender_name} onChange={(e) => setForm({ ...form, lender_name: e.target.value })} required placeholder="e.g. HDFC Bank" />
            </FormField>
            <FormField label="Loan account number">
              <Input value={form.loan_account_number} onChange={(e) => setForm({ ...form, loan_account_number: e.target.value })} />
            </FormField>
            <FormField label="Status">
              <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Sanctioned amount (₹)">
              <Input type="number" min={0} value={form.sanctioned_amount ?? ""} onChange={(e) => setForm({ ...form, sanctioned_amount: e.target.value ? Number(e.target.value) : null })} />
            </FormField>
            <FormField label="Outstanding amount (₹)">
              <Input type="number" min={0} value={form.outstanding_amount ?? ""} onChange={(e) => setForm({ ...form, outstanding_amount: e.target.value ? Number(e.target.value) : null })} placeholder={editing ? "" : "Same as sanctioned"} />
            </FormField>
            <FormField label="EMI (₹)">
              <Input type="number" min={0} value={form.emi_amount ?? ""} onChange={(e) => setForm({ ...form, emi_amount: e.target.value ? Number(e.target.value) : null })} />
            </FormField>
            <FormField label="Interest rate (% a year)">
              <Input type="number" min={0} step="0.01" value={form.interest_rate ?? ""} onChange={(e) => setForm({ ...form, interest_rate: e.target.value ? Number(e.target.value) : null })} />
            </FormField>
            <FormField label="Tenure (months)">
              <Input type="number" min={0} value={form.tenure_months ?? ""} onChange={(e) => setForm({ ...form, tenure_months: e.target.value ? Number(e.target.value) : null })} />
            </FormField>
            <FormField label="Start date (first EMI a month later)">
              <Input type="date" value={form.start_date ?? ""} onChange={(e) => setForm({ ...form, start_date: e.target.value || null })} />
            </FormField>
            <FormField label="End date">
              <Input
                type="date"
                value={form.end_date ?? ""}
                onChange={(e) => setForm({ ...form, end_date: e.target.value || null })}
                placeholder={endDateFromTenure(form.start_date, form.tenure_months) ?? ""}
              />
              {!form.end_date && endDateFromTenure(form.start_date, form.tenure_months) && (
                <span className="text-[12px] text-muted-foreground">Will be {fmtDate(endDateFromTenure(form.start_date, form.tenure_months))} from start + tenure.</span>
              )}
            </FormField>
            <FormField label="Notes" className="sm:col-span-2">
              <Textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </FormField>
            <div className="flex items-center gap-3 sm:col-span-2">
              <Switch id="loan-enabled" checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} />
              <Label htmlFor="loan-enabled" className="text-sm">
                In use (counted in totals and the dashboard)
              </Label>
            </div>
            {loanFormProblems(form).length > 0 && (form.property_id || form.lender_name) && (
              <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-amber-700 sm:col-span-2 dark:text-amber-300">
                {loanFormProblems(form).map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            )}
            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMut.isPending}>
                {saveMut.isPending ? "Saving…" : editing ? "Save changes" : "Add loan"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LoanDetailDialog({
  loan,
  propertyName,
  canEdit,
  canDelete,
  onClose,
  onEdit,
  onPay,
  onChanged,
}: {
  loan: Loan;
  propertyName: string;
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
  onEdit: () => void;
  onPay: () => void;
  onChanged: () => void;
}) {
  const qc = useQueryClient();
  const today = indiaDate();
  const key = ["admin", "loan-payments", loan.id];
  const paymentsQ = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("property_loan_payments" as never)
        .select("id,loan_id,paid_on,amount,principal,interest,payment_mode,reference,notes,outstanding_after")
        .eq("loan_id", loan.id)
        .order("paid_on", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(600);
      if (error) throw error;
      return (data ?? []) as unknown as Payment[];
    },
  });
  const payments = paymentsQ.data ?? [];
  const paid = payments.reduce((s, p) => s + Number(p.amount), 0);
  const interest = payments.reduce((s, p) => s + Number(p.interest), 0);
  const due = nextEmiDate(loan, today);
  const share = repaidShare(loan);

  async function removePayment(p: Payment) {
    const ok = await confirmAction({
      title: "Remove this repayment?",
      description: `${rupee(p.amount)} paid on ${fmtDate(p.paid_on)} will be removed and ${rupee(p.principal)} added back to the outstanding amount.`,
      confirmText: "Remove",
      destructive: true,
    });
    if (!ok) return;
    const { error } = await supabase.rpc("asset_delete_loan_payment" as never, { _payment_id: p.id } as never);
    if (error) return toast.error(assetErrorText(error, "Could not remove the repayment"));
    void logActivity({ module: MODULE, action: "delete", entityType: "property_loan_payment", entityId: loan.id, entityLabel: `${loan.lender_name} — ${rupee(p.amount)} on ${p.paid_on}` });
    toast.success("Repayment removed");
    void qc.invalidateQueries({ queryKey: key });
    onChanged();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {loan.lender_name} · {propertyName}
          </DialogTitle>
          <DialogDescription>
            <LoanStatePill state={loanState(loan, today)} /> {loan.loan_account_number ? `· A/c ${loan.loan_account_number}` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {[
            ["Outstanding", rupee(loan.outstanding_amount), share != null ? `${Math.round(share * 100)}% repaid` : ""],
            ["Next EMI", due ? fmtDate(due) : "—", loan.emi_amount ? rupee(loan.emi_amount) : ""],
            ["Paid so far", paymentsQ.data ? rupee(paid) : "—", !paymentsQ.data ? "" : payments.length ? `${rupee(interest)} interest` : "No repayments yet"],
          ].map(([l, v, s]) => (
            <div key={l} className="rounded-2xl bg-secondary/60 p-3">
              <div className="text-[12px] text-muted-foreground">{l}</div>
              <div className="text-lg font-medium tabular-nums">{v}</div>
              {s && <div className="text-[12px] text-muted-foreground">{s}</div>}
            </div>
          ))}
        </div>
        <dl className="grid grid-cols-[minmax(110px,1fr)_minmax(0,2fr)] gap-x-4 gap-y-2 text-sm">
          <DetailRow label="Sanctioned">{rupee(loan.sanctioned_amount)}</DetailRow>
          <DetailRow label="Interest">{loan.interest_rate != null ? `${loan.interest_rate}% a year` : "—"}</DetailRow>
          <DetailRow label="Tenure">{loan.tenure_months ? `${loan.tenure_months} months` : "—"}</DetailRow>
          <DetailRow label="Period">{`${fmtDate(loan.start_date)} → ${fmtDate(loan.end_date)}`}</DetailRow>
          {loan.notes && <DetailRow label="Notes">{loan.notes}</DetailRow>}
        </dl>
        <section className="space-y-2">
          <h3 className="text-sm font-medium text-foreground">Repayments</h3>
          {paymentsQ.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading repayments…</p>
          ) : paymentsQ.error ? (
            <ReadFailed what="The repayments" onRetry={() => void paymentsQ.refetch()} />
          ) : payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No repayments recorded yet.</p>
          ) : (
            <ul className="divide-y divide-border rounded-2xl border border-border">
              {payments.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-sm font-medium tabular-nums">
                      {rupee(p.amount)} · {fmtDate(p.paid_on)}
                    </div>
                    <div className="truncate text-[12px] text-muted-foreground">
                      Principal {rupee(p.principal)} · interest {rupee(p.interest)}
                      {p.payment_mode ? ` · ${p.payment_mode}` : ""}
                      {p.reference ? ` · ${p.reference}` : ""}
                      {p.outstanding_after != null ? ` · left ${rupee(p.outstanding_after)}` : ""}
                    </div>
                  </div>
                  {canDelete && (
                    <Button size="icon" variant="ghost" aria-label="Remove repayment" className="h-8 w-8 shrink-0 rounded-full text-muted-foreground hover:text-destructive" onClick={() => void removePayment(p)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {canEdit && (
            <Button variant="outline" onClick={onEdit}>
              <Edit2 className="mr-1.5 h-4 w-4" /> Edit
            </Button>
          )}
          {canEdit && loan.enabled && loan.status !== "closed" && (
            <Button onClick={onPay}>
              <HandCoins className="mr-1.5 h-4 w-4" /> Record repayment
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecordPaymentDialog({ loan, propertyName, onClose, onSaved }: { loan: Loan; propertyName: string; onClose: () => void; onSaved: () => void }) {
  const today = indiaDate();
  const [paidOn, setPaidOn] = useState(today);
  const [amount, setAmount] = useState(loan.emi_amount ? String(loan.emi_amount) : "");
  const [interest, setInterest] = useState("");
  const [mode, setMode] = useState("Auto-debit");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const split = paymentSplit(Number(amount) || 0, null, interest === "" ? null : Number(interest));
  const after = "error" in split ? null : outstandingAfter(loan, split.principal);
  const tooMuch = after != null && after < 0;

  async function save() {
    if ("error" in split) return toast.error(split.error);
    if (tooMuch) return toast.error("Principal is more than what is outstanding — check the amount and interest.");
    setSaving(true);
    const { data, error } = await supabase.rpc(
      "asset_record_loan_payment" as never,
      {
        _loan_id: loan.id,
        _paid_on: paidOn,
        _amount: Number(amount),
        _interest: split.interest,
        _mode: mode,
        _reference: reference,
        _notes: notes,
      } as never,
    );
    setSaving(false);
    if (error) return toast.error(assetErrorText(error, "Could not record the repayment"));
    const res = (data ?? {}) as { closed?: boolean };
    void logActivity({ module: MODULE, action: "create", entityType: "property_loan_payment", entityId: loan.id, entityLabel: `${loan.lender_name} — ${rupee(Number(amount))} on ${paidOn}` });
    toast.success(res.closed ? "Repayment recorded — loan fully repaid and closed" : "Repayment recorded");
    onSaved();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record repayment</DialogTitle>
          <DialogDescription>
            {loan.lender_name} · {propertyName} · {rupee(loan.outstanding_amount ?? loan.sanctioned_amount)} outstanding
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Paid on" required>
              <Input type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            </FormField>
            <FormField label="Amount paid (₹)" required>
              <Input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </FormField>
          </div>
          <FormField label="Of which interest (₹)">
            <Input type="number" min={0} step="0.01" value={interest} onChange={(e) => setInterest(e.target.value)} placeholder="From the bank statement; blank = all principal" />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="Paid by">
              <Select value={mode} onValueChange={setMode}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAY_MODES.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Reference">
              <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / cheque no." />
            </FormField>
          </div>
          <FormField label="Notes">
            <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </FormField>
          <div className={tooMuch || "error" in split ? "rounded-2xl bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300" : "rounded-2xl bg-secondary/60 p-3 text-sm"}>
            {"error" in split
              ? split.error
              : tooMuch
                ? "Principal is more than what is outstanding."
                : `Principal ${rupee(split.principal)} · interest ${rupee(split.interest)}${after != null ? ` → ${rupee(after)} left${after === 0 ? " (loan closes)" : ""}` : ""}`}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving || "error" in split || tooMuch || !paidOn}>
            {saving ? "Saving…" : "Record repayment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

