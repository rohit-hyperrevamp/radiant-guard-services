import { FormField } from "@/components/FormField";
import { LongText } from "@/components/LongText";
import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Download, Edit2, Eye, FileWarning, Paperclip, Plus, Power, Receipt, Tags, Trash2, Wallet } from "lucide-react";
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
import { useSessionState } from "@/lib/use-session-state";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { matchesSearch } from "@/lib/search-match";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { indiaDate } from "@/lib/work-location";
import { addMonths, expenseTotals, financialYearLabel, financialYearStart, monthStart, rupee } from "@/lib/asset-finance";
import { openAssetFile, removeAssetFile, uploadAssetFile } from "@/lib/asset-files";
import { assetErrorText, DetailRow, OnOffPill, usePropertyOptions, useAssetAccess } from "@/components/assets/asset-shared";

export const Route = createFileRoute("/admin/assets/expense-manager")({
  component: AssetExpenseManagerPage,
});

type Expense = {
  id: string;
  property_id: string;
  expense_date: string;
  category: string;
  amount: number;
  payment_mode: string;
  vendor_name: string;
  notes: string;
  receipt_url: string;
  receipt_path: string | null;
  enabled: boolean;
};

const QK = ["admin", "property_expenses"] as const;
const MODULE = "Asset Expense Manager";
const ENTITY = "property_expenses";
const CATEGORIES = ["Maintenance", "Society", "Property Tax", "Repair", "Utilities", "Insurance", "Other"];
const PAY_MODES = ["Cash", "UPI", "Bank Transfer", "Card", "Cheque", "Other"];
type Period = "month" | "last_month" | "fy" | "all";

const emptyFor = (today: string): Omit<Expense, "id"> => ({
  property_id: "",
  expense_date: today,
  category: "Maintenance",
  amount: 0,
  payment_mode: "Bank Transfer",
  vendor_name: "",
  notes: "",
  receipt_url: "",
  receipt_path: null,
  enabled: true,
});

function rowToItem(r: Record<string, unknown>): Expense {
  return {
    id: String(r.id),
    property_id: String(r.property_id ?? ""),
    expense_date: String(r.expense_date ?? ""),
    category: String(r.category ?? ""),
    amount: Number(r.amount ?? 0),
    payment_mode: String(r.payment_mode ?? ""),
    vendor_name: String(r.vendor_name ?? ""),
    notes: String(r.notes ?? ""),
    receipt_url: String(r.receipt_url ?? ""),
    receipt_path: (r.receipt_path as string) ?? null,
    enabled: r.enabled !== false,
  };
}

function periodRange(p: Period, today: string): [string | null, string | null] {
  if (p === "month") return [monthStart(today), null];
  if (p === "last_month") {
    const start = addMonths(monthStart(today), -1);
    return [start, addMonths(start, 1)];
  }
  if (p === "fy") return [financialYearStart(today), null];
  return [null, null];
}

const openReceipt = (it: Expense) => {
  if (it.receipt_path) return void openAssetFile(it.receipt_path, "Receipt").catch((e) => toast.error(assetErrorText(e, "Could not open the receipt")));
  if (/^https?:\/\//i.test(it.receipt_url)) window.open(it.receipt_url, "_blank", "noopener");
};

function AssetExpenseManagerPage() {
  const qc = useQueryClient();
  const ready = useHasSupabaseSession();
  const access = useAssetAccess("expense_manager");
  const today = indiaDate();
  const fyLabel = financialYearLabel(financialYearStart(today));
  const propsQ = usePropertyOptions();
  const properties = propsQ.data ?? [];
  const propMap = useMemo(() => new Map(properties.map((p) => [p.id, p.label] as const)), [properties]);

  const expensesQ = useQuery({
    queryKey: QK,
    enabled: ready,
    queryFn: async (): Promise<Expense[]> => {
      const { data, error } = await supabase
        .from("property_expenses" as never)
        .select("*")
        .order("expense_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(20000);
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
    },
  });
  const items = expensesQ.data ?? [];

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: QK });
    void qc.invalidateQueries({ queryKey: ["dashboard", "property_expenses-mtd"] });
    void qc.invalidateQueries({ queryKey: ["dashboard", "property_expenses-fy"] });
    void qc.invalidateQueries({ queryKey: ["admin", "properties", "money"] });
  };
  type Payload = Omit<Expense, "id">;
  const savedNewId = useRef<string | null>(null);
  const saveMut = useMutation({
    mutationFn: async ({ id, p, file }: { id: string | null; p: Payload; file: File | null }) => {
      if (!p.property_id) throw new Error("Choose the property");
      if (!p.expense_date) throw new Error("Enter the date");
      if (!(p.amount > 0)) throw new Error("Enter an amount above ₹0");
      const row = { ...p, vendor_name: p.vendor_name.trim(), notes: p.notes.trim(), receipt_url: p.receipt_url.trim() };
      // A retry after a failed receipt upload updates the expense already saved, never a second one.
      let savedId = id ?? savedNewId.current;
      if (savedId) {
        const { error } = await supabase.from("property_expenses" as never).update(row as never).eq("id", savedId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("property_expenses" as never).insert(row as never).select("id").single();
        if (error) throw error;
        savedId = String((data as { id: string }).id);
        savedNewId.current = savedId;
      }
      if (file && savedId) {
        // New receipt: upload, point the expense at it, then drop the old file.
        const path = await uploadAssetFile("expenses", savedId, "Receipt", file);
        const { error } = await supabase.from("property_expenses" as never).update({ receipt_path: path } as never).eq("id", savedId);
        if (error) {
          await removeAssetFile(path);
          throw error;
        }
        if (p.receipt_path && p.receipt_path !== path) await removeAssetFile(p.receipt_path);
      }
      void logActivity({ module: MODULE, action: id ? "update" : "create", entityType: ENTITY, entityId: savedId ?? undefined, entityLabel: `${propMap.get(p.property_id) ?? ""} — ${p.category} ${rupee(p.amount)}` });
      savedNewId.current = null;
    },
    onSettled: invalidate,
  });
  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled, label }: { id: string; enabled: boolean; label: string }) => {
      const { error } = await supabase.from("property_expenses" as never).update({ enabled } as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, entityLabel: label });
    },
    onSuccess: invalidate,
  });
  const delMut = useMutation({
    mutationFn: async ({ it, label }: { it: Expense; label: string }) => {
      const { error } = await supabase.from("property_expenses" as never).delete().eq("id", it.id);
      if (error) throw error;
      await removeAssetFile(it.receipt_path);
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: it.id, entityLabel: label });
    },
    onSuccess: invalidate,
  });

  const [q, setQ] = useSessionState("admin.assets.expense-manager:q", "");
  const [propFilter, setPropFilter] = useSessionState("admin.assets.expense-manager:propFilter", "all");
  const [catFilter, setCatFilter] = useSessionState("admin.assets.expense-manager:catFilter", "all");
  const [period, setPeriod] = useSessionState<Period>("admin.assets.expense-manager:period", "fy");
  const deferredQ = useDeferredValue(q);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [viewing, setViewing] = useState<Expense | null>(null);
  const [form, setForm] = useState<Omit<Expense, "id">>(() => emptyFor(today));
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [from, to] = periodRange(period, today);
  const scoped = useMemo(
    () => items.filter((it) => (propFilter === "all" || it.property_id === propFilter) && (!from || it.expense_date >= from) && (!to || it.expense_date < to)),
    [items, propFilter, from, to],
  );
  const filtered = useMemo(
    () =>
      scoped.filter(
        (it) =>
          (catFilter === "all" || it.category === catFilter) &&
          matchesSearch(deferredQ, [propMap.get(it.property_id), it.category, it.vendor_name, it.payment_mode, it.notes, String(Math.round(it.amount))]),
      ),
    [scoped, catFilter, deferredQ, propMap],
  );
  const totalShown = filtered.filter((it) => it.enabled).reduce((s, it) => s + it.amount, 0);
  const totals = useMemo(() => expenseTotals(items, today), [items, today]);
  const noReceipt = items.filter((it) => it.enabled && it.expense_date >= financialYearStart(today) && !it.receipt_path && !it.receipt_url).length;
  const categories = [...new Set([...CATEGORIES, ...items.map((it) => it.category).filter(Boolean)])];

  function openAdd() {
    savedNewId.current = null;
    setEditing(null);
    setForm({ ...emptyFor(today), property_id: propFilter !== "all" ? propFilter : "" });
    setFile(null);
    setOpen(true);
  }
  function openEdit(it: Expense) {
    setEditing(it);
    const { id: _id, ...rest } = it;
    void _id;
    setForm(rest);
    setFile(null);
    setViewing(null);
    setOpen(true);
  }
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await saveMut.mutateAsync({ id: editing?.id ?? null, p: form, file });
      toast.success(editing ? "Expense updated" : "Expense added");
      setOpen(false);
    } catch (err) {
      toast.error(assetErrorText(err, "Could not save the expense"));
    }
  }
  async function onToggle(it: Expense) {
    if (it.enabled) {
      const ok = await confirmAction({
        title: "Leave this expense out of totals?",
        description: `${it.category} ${rupee(it.amount)} on ${fmtDate(it.expense_date)} stays listed but is not counted.`,
        confirmText: "Switch off",
      });
      if (!ok) return;
    }
    toggleMut.mutate(
      { id: it.id, enabled: !it.enabled, label: `${it.category} ${rupee(it.amount)}` },
      { onError: (err) => toast.error(assetErrorText(err, "Could not update the expense")) },
    );
  }
  async function onDelete(it: Expense) {
    const ok = await confirmAction({
      title: "Delete expense?",
      description: `Remove ${it.category} expense of ${rupee(it.amount)} on ${fmtDate(it.expense_date)}${it.receipt_path ? " and its receipt" : ""}.`,
      destructive: true,
      confirmText: "Delete",
    });
    if (!ok) return;
    try {
      await delMut.mutateAsync({ it, label: `${it.category} ${rupee(it.amount)}` });
      toast.success("Expense deleted");
    } catch (err) {
      toast.error(assetErrorText(err, "Could not delete the expense"));
    }
  }
  function exportCsv() {
    downloadCsv(
      "property-expenses",
      filtered.map((it) => ({
        date: it.expense_date,
        property: propMap.get(it.property_id) ?? "",
        category: it.category,
        amount: it.amount,
        mode: it.payment_mode,
        vendor: it.vendor_name,
        receipt: it.receipt_path || it.receipt_url ? "Yes" : "No",
        counted: it.enabled ? "Yes" : "No",
        notes: it.notes,
      })),
      [
        { key: "date", header: "Date" },
        { key: "property", header: "Property" },
        { key: "category", header: "Category" },
        { key: "amount", header: "Amount (₹)" },
        { key: "mode", header: "Payment mode" },
        { key: "vendor", header: "Vendor" },
        { key: "receipt", header: "Receipt" },
        { key: "counted", header: "Counted" },
        { key: "notes", header: "Notes" },
      ],
    );
  }

  const pg = usePagination(filtered);
  const loading = expensesQ.isLoading;
  const top = totals.byCategory[0];

  return (
    <div>
      <PageHeader
        title="Expense Manager"
        description="Maintenance, society, tax, repair and utility bills for company properties — with the receipt."
        crumbs={[{ label: "Assets", to: "/admin/assets" }, { label: "Expense Manager" }]}
        primaryAction={access.canEdit ? { label: "Add expense", icon: Plus, onClick: openAdd } : undefined}
        actions={
          access.canExport ? (
            <Button variant="outline" className="rounded-full" onClick={exportCsv} disabled={!filtered.length}>
              <Download className="h-4 w-4" /> Export
            </Button>
          ) : undefined
        }
        kpis={
          <>
            <PageStat label="This month" icon={Wallet} value={loading ? "…" : rupee(totals.month)} sub={`${totals.monthCount} entr${totals.monthCount === 1 ? "y" : "ies"}`} onClick={() => setPeriod("month")} />
            <PageStat label={fyLabel} icon={Receipt} value={loading ? "…" : rupee(totals.year)} sub="Since 1 April" onClick={() => setPeriod("fy")} />
            <PageStat label="Top this month" icon={Tags} value={loading ? "…" : top ? top[0] : "—"} sub={top ? rupee(top[1]) : "No spend this month"} />
            <PageStat label="No receipt" icon={FileWarning} tone={noReceipt ? "warning" : "default"} value={loading ? "…" : noReceipt.toLocaleString("en-IN")} sub={`Entries in ${fyLabel}`} />
          </>
        }
      />

      <RegisterCard
        title="Expense register"
        subtitle={`${rupee(totalShown)} counted in the entries shown`}
        tabs={
          <RegisterTabs
            label="Expense category"
            value={catFilter}
            onChange={setCatFilter}
            items={[
              { value: "all", label: "All", count: loading ? null : scoped.length },
              ...categories.map((c) => ({ value: c, label: c, count: loading ? null : scoped.filter((it) => it.category === c).length })),
            ]}
          />
        }
        filters={
          <div className="flex flex-wrap gap-2">
            <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-40" aria-label="Period">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="month">This month</SelectItem>
                <SelectItem value="last_month">Last month</SelectItem>
                <SelectItem value="fy">{fyLabel}</SelectItem>
                <SelectItem value="all">All time</SelectItem>
              </SelectContent>
            </Select>
            <Select value={propFilter} onValueChange={setPropFilter}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-52" aria-label="Property">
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
          </div>
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search vendor, notes, property…" />}
        count={`${filtered.length.toLocaleString("en-IN")} expense${filtered.length === 1 ? "" : "s"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Property · date", "Category", "Amount", "Payment · vendor", "Notes", "Receipt", ""].map((h, idx) => (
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
                      ? "Loading expenses…"
                      : expensesQ.error
                        ? `Expenses could not load: ${assetErrorText(expensesQ.error, "try again")}`
                        : items.length
                          ? "No expense matches this filter — try another period."
                          : access.canEdit
                            ? "No expenses recorded. Use “Add expense” with the bill photo."
                            : "No expenses recorded."}
                  </td>
                </tr>
              )}
              {pg.pageRows.map((it) => (
                <tr key={it.id} className={`cursor-pointer border-t border-border transition-colors hover:bg-secondary/60 ${it.enabled ? "" : "opacity-60"}`} onClick={() => setViewing(it)}>
                  <td data-label="Property · date" className="px-4 py-3">
                    <RegisterNameCell name={propMap.get(it.property_id) ?? "Unknown property"} secondary={fmtDate(it.expense_date)} />
                  </td>
                  <td data-label="Category" className="px-4 py-3">
                    <span className="whitespace-nowrap rounded-full bg-secondary px-2.5 py-0.5 text-[12px]">{it.category}</span>
                  </td>
                  <td data-label="Amount" className="whitespace-nowrap px-4 py-3 tabular-nums">
                    {rupee(it.amount)}
                    {!it.enabled && <span className="block text-[12px] text-muted-foreground">Not counted</span>}
                  </td>
                  <td data-label="Payment · vendor" className="px-4 py-3">
                    {it.payment_mode || "—"}
                    {it.vendor_name && <span className="block max-w-[14rem] truncate text-[12px] text-muted-foreground">{it.vendor_name}</span>}
                  </td>
                  <td data-label="Notes" className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <LongText text={it.notes} title="Notes" />
                  </td>
                  <td data-label="Receipt" className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    {it.receipt_path || /^https?:\/\//i.test(it.receipt_url) ? (
                      <Button size="sm" variant="ghost" className="h-8 rounded-full px-2" onClick={() => openReceipt(it)}>
                        <Paperclip className="mr-1 h-3.5 w-3.5" /> Open
                      </Button>
                    ) : (
                      <span className="text-[12px] text-amber-700 dark:text-amber-300">Missing</span>
                    )}
                  </td>
                  <td data-label="" data-col="actions" className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <div className="inline-flex items-center gap-1">
                      <Button size="sm" variant="outline" className="rounded-full" onClick={() => setViewing(it)}>
                        <Eye className="mr-1 h-3.5 w-3.5" /> View
                      </Button>
                      <RowActionsMenu
                        actions={[
                          { label: "Edit", icon: Edit2, onClick: () => openEdit(it), hidden: !access.canEdit },
                          { label: it.enabled ? "Leave out of totals" : "Count again", icon: Power, onClick: () => void onToggle(it), hidden: !access.canEdit },
                          { label: "Delete", icon: Trash2, destructive: true, onClick: () => void onDelete(it), hidden: !access.canDelete },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      {viewing && (
        <Dialog open onOpenChange={(o) => !o && setViewing(null)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {viewing.category} · {rupee(viewing.amount)}
              </DialogTitle>
              <DialogDescription>
                {propMap.get(viewing.property_id) ?? "Unknown property"} · {fmtDate(viewing.expense_date)} · <OnOffPill on={viewing.enabled} onLabel="Counted" offLabel="Not counted" />
              </DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-[minmax(100px,1fr)_minmax(0,2fr)] gap-x-4 gap-y-2 text-sm">
              <DetailRow label="Paid by">{viewing.payment_mode || "—"}</DetailRow>
              <DetailRow label="Vendor">{viewing.vendor_name || "—"}</DetailRow>
              <DetailRow label="Notes">{viewing.notes || "—"}</DetailRow>
              <DetailRow label="Receipt">
                {viewing.receipt_path || /^https?:\/\//i.test(viewing.receipt_url) ? (
                  <Button size="sm" variant="outline" className="rounded-full" onClick={() => openReceipt(viewing)}>
                    <Paperclip className="mr-1 h-3.5 w-3.5" /> Open receipt
                  </Button>
                ) : (
                  <span className="text-amber-700 dark:text-amber-300">Not attached</span>
                )}
              </DetailRow>
            </dl>
            <DialogFooter>
              <Button variant="outline" onClick={() => setViewing(null)}>
                Close
              </Button>
              {access.canEdit && (
                <Button onClick={() => openEdit(viewing)}>
                  <Edit2 className="mr-1.5 h-4 w-4" /> Edit
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      <Dialog open={open} onOpenChange={(o) => !saveMut.isPending && setOpen(o)}>
        <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit expense" : "Add expense"}</DialogTitle>
            <DialogDescription>Record a bill paid for a property. Attach the bill or receipt photo so the entry can be checked later.</DialogDescription>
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
            <FormField label="Date" required>
              <Input type="date" max={today} value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} required />
            </FormField>
            <FormField label="Category">
              <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Amount (₹)" required>
              <Input type="number" min={0} step="0.01" value={form.amount || ""} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })} required />
            </FormField>
            <FormField label="Payment mode">
              <Select value={form.payment_mode || "Other"} onValueChange={(v) => setForm({ ...form, payment_mode: v })}>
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
            <FormField label="Vendor">
              <Input value={form.vendor_name} onChange={(e) => setForm({ ...form, vendor_name: e.target.value })} placeholder="Who was paid" />
            </FormField>
            <FormField label="Bill / receipt" className="sm:col-span-2">
              <div className="flex flex-wrap items-center gap-2">
                <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                <Button type="button" variant="outline" className="rounded-full" onClick={() => fileRef.current?.click()}>
                  <Paperclip className="mr-1.5 h-4 w-4" /> {file ? "Change file" : form.receipt_path ? "Replace receipt" : "Attach photo or PDF"}
                </Button>
                <span className="min-w-0 truncate text-[13px] text-muted-foreground">
                  {file ? file.name : form.receipt_path ? "Receipt attached" : form.receipt_url ? "Old link kept" : "No receipt yet"}
                </span>
              </div>
            </FormField>
            <FormField label="Notes" className="sm:col-span-2">
              <Textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </FormField>
            <div className="flex items-center gap-3 sm:col-span-2">
              <Switch id="expense-enabled" checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} />
              <Label htmlFor="expense-enabled" className="text-sm">
                Count in totals
              </Label>
            </div>
            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={saveMut.isPending}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMut.isPending}>
                {saveMut.isPending ? "Saving…" : editing ? "Save changes" : "Add expense"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

