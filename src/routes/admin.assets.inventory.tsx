import { ReadFailed } from "@/components/ReadFailed";
import { FormField } from "@/components/FormField";
import { matchesSearch } from "@/lib/search-match";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Building2, Download, Edit2, Eye, FileText, Home, Landmark, Plus, Power, Receipt, Trash2, Upload } from "lucide-react";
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
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { indiaDate } from "@/lib/work-location";
import { financialYearLabel, financialYearStart, loanState, propertyLabel, rupee } from "@/lib/asset-finance";
import { openAssetFile, removeAssetFile, uploadAssetFile } from "@/lib/asset-files";
import { documentNames } from "@/lib/named-documents";
import {
  assetErrorText,
  DetailRow,
  LoanStatePill,
  OnOffPill,
  PROPERTY_OPTIONS_KEY,
  useAssetAccess,
} from "@/components/assets/asset-shared";

export const Route = createFileRoute("/admin/assets/inventory")({
  component: AssetInventoryPage,
});

type Property = {
  id: string;
  house_number: string;
  name: string;
  owner: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  pincode: string;
  configuration: string;
  carpet_area_sqft: number | null;
  purchase_date: string | null;
  purchase_value: number | null;
  current_value: number | null;
  property_tax_id: string;
  notes: string;
  enabled: boolean;
};

type LoanLite = {
  id: string;
  property_id: string;
  lender_name: string;
  loan_account_number: string | null;
  sanctioned_amount: number | null;
  outstanding_amount: number | null;
  emi_amount: number | null;
  start_date: string | null;
  end_date: string | null;
  status: string;
  enabled: boolean;
};
type ExpenseLite = { id: string; property_id: string; amount: number; expense_date: string; category: string; enabled: boolean };

const QK = ["admin", "properties"] as const;
const MODULE = "Asset Inventory";
const ENTITY = "properties";
const CONFIGS = ["1BHK", "2BHK", "3BHK", "4BHK", "Studio", "Office", "Shop", "Land", "Other"];

const empty: Omit<Property, "id"> = {
  house_number: "",
  name: "",
  owner: "",
  address1: "",
  address2: "",
  city: "",
  state: "",
  pincode: "",
  configuration: "2BHK",
  carpet_area_sqft: null,
  purchase_date: null,
  purchase_value: null,
  current_value: null,
  property_tax_id: "",
  notes: "",
  enabled: true,
};

function rowToItem(r: Record<string, unknown>): Property {
  const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
  return {
    id: String(r.id),
    house_number: String(r.house_number ?? ""),
    name: String(r.name ?? ""),
    owner: String(r.owner ?? ""),
    address1: String(r.address1 ?? ""),
    address2: String(r.address2 ?? ""),
    city: String(r.city ?? ""),
    state: String(r.state ?? ""),
    pincode: String(r.pincode ?? ""),
    configuration: String(r.configuration ?? ""),
    carpet_area_sqft: num(r.carpet_area_sqft),
    purchase_date: (r.purchase_date as string) ?? null,
    purchase_value: num(r.purchase_value),
    current_value: num(r.current_value),
    property_tax_id: String(r.property_tax_id ?? ""),
    notes: String(r.notes ?? ""),
    enabled: r.enabled !== false,
  };
}

function useProperties() {
  const qc = useQueryClient();
  const ready = useHasSupabaseSession();
  const q = useQuery({
    queryKey: QK,
    enabled: ready,
    queryFn: async (): Promise<Property[]> => {
      const { data, error } = await supabase
        .from("properties" as never)
        .select("*")
        .order("house_number", { ascending: true })
        .limit(2000);
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
    },
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: QK });
    void qc.invalidateQueries({ queryKey: PROPERTY_OPTIONS_KEY });
    void qc.invalidateQueries({ queryKey: ["dashboard", "assets"] });
  };
  type Payload = Omit<Property, "id">;
  const toRow = (p: Payload) => ({
    ...p,
    house_number: p.house_number.trim(),
    name: p.name.trim(),
    owner: p.owner.trim(),
    city: p.city.trim(),
    state: p.state.trim(),
    pincode: p.pincode.trim(),
    property_tax_id: p.property_tax_id.trim(),
  });

  const saveMut = useMutation({
    mutationFn: async ({ id, p }: { id: string | null; p: Payload }) => {
      if (!p.house_number.trim()) throw new Error("House number is required");
      for (const [label, v] of [["Area", p.carpet_area_sqft], ["Purchase value", p.purchase_value], ["Current value", p.current_value]] as const)
        if (v != null && v < 0) throw new Error(`${label} cannot be negative`);
      if (p.pincode.trim() && !/^\d{6}$/.test(p.pincode.trim())) throw new Error("Pincode must be 6 digits");
      if (id) {
        const { error } = await supabase.from("properties" as never).update(toRow(p) as never).eq("id", id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("properties" as never).insert(toRow(p) as never);
        if (error) throw error;
      }
      void logActivity({ module: MODULE, action: id ? "update" : "create", entityType: ENTITY, entityId: id ?? undefined, entityLabel: p.house_number });
    },
    onSuccess: invalidate,
  });

  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled, label }: { id: string; enabled: boolean; label: string }) => {
      const { error } = await supabase.from("properties" as never).update({ enabled } as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, entityLabel: label });
    },
    onSuccess: invalidate,
  });

  const delMut = useMutation({
    mutationFn: async ({ id, label }: { id: string; label: string }) => {
      const { error } = await supabase.from("properties" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id, entityLabel: label });
    },
    onSuccess: invalidate,
  });

  return { items: q.data ?? [], isLoading: q.isLoading, error: q.error, saveMut, toggleMut, delMut };
}

/** Loans and this FY's expenses for every property in one read each (no per-row queries). */
function usePropertyMoney(enabled: boolean) {
  const ready = useHasSupabaseSession();
  const today = indiaDate();
  return useQuery({
    queryKey: ["admin", "properties", "money", today],
    enabled: ready && enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const [loans, expenses] = await Promise.all([
        supabase
          .from("property_loans" as never)
          .select("id,property_id,lender_name,loan_account_number,sanctioned_amount,outstanding_amount,emi_amount,start_date,end_date,status,enabled")
          .limit(5000),
        supabase
          .from("property_expenses" as never)
          .select("id,property_id,amount,expense_date,category,enabled")
          .gte("expense_date", financialYearStart(today))
          .limit(20000),
      ]);
      if (loans.error) throw loans.error;
      if (expenses.error) throw expenses.error;
      return {
        loans: (loans.data ?? []) as unknown as LoanLite[],
        expenses: (expenses.data ?? []) as unknown as ExpenseLite[],
      };
    },
  });
}

function AssetInventoryPage() {
  const access = useAssetAccess("asset_inventory");
  const loanAccess = useAssetAccess("loan_manager");
  const expenseAccess = useAssetAccess("expense_manager");
  const { items, isLoading, error, saveMut, toggleMut, delMut } = useProperties();
  const moneyQ = usePropertyMoney(loanAccess.canView || expenseAccess.canView);
  const today = indiaDate();
  const fyLabel = financialYearLabel(financialYearStart(today));

  const [q, setQ] = useSessionState("admin.assets.inventory:q", "");
  const [tab, setTab] = useSessionState<"active" | "off" | "all">("admin.assets.inventory:tab", "active");
  const [city, setCity] = useSessionState("admin.assets.inventory:city", "all");
  const deferredQ = useDeferredValue(q);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Property | null>(null);
  const [viewing, setViewing] = useState<Property | null>(null);
  const [form, setForm] = useState<Omit<Property, "id">>(empty);

  const loansBy = useMemo(() => {
    const m = new Map<string, LoanLite[]>();
    for (const l of moneyQ.data?.loans ?? []) m.set(l.property_id, [...(m.get(l.property_id) ?? []), l]);
    return m;
  }, [moneyQ.data]);
  const spendBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of moneyQ.data?.expenses ?? []) if (e.enabled !== false) m.set(e.property_id, (m.get(e.property_id) ?? 0) + Number(e.amount || 0));
    return m;
  }, [moneyQ.data]);
  const outstandingOf = (id: string) =>
    (loansBy.get(id) ?? []).filter((l) => l.enabled !== false && l.status !== "closed").reduce((s, l) => s + Number(l.outstanding_amount ?? 0), 0);

  const active = items.filter((it) => it.enabled);
  const cities = useMemo(() => [...new Set(items.map((it) => it.city.trim()).filter(Boolean))].sort(), [items]);
  const inTab = (it: Property) => (tab === "all" ? true : tab === "active" ? it.enabled : !it.enabled);
  const filtered = useMemo(
    () =>
      items.filter(
        (it) =>
          inTab(it) &&
          (city === "all" || it.city.trim() === city) &&
          matchesSearch(deferredQ, [it.house_number, it.name, it.owner, it.city, it.state, it.pincode, it.address1, it.configuration, it.property_tax_id]),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, deferredQ, tab, city],
  );

  const currentValue = active.reduce((t, it) => t + Number(it.current_value ?? it.purchase_value ?? 0), 0);
  const purchaseValue = active.reduce((t, it) => t + Number(it.purchase_value ?? 0), 0);
  const totalOutstanding = active.reduce((t, it) => t + outstandingOf(it.id), 0);
  const totalSpend = active.reduce((t, it) => t + (spendBy.get(it.id) ?? 0), 0);

  function openAdd() {
    setEditing(null);
    setForm(empty);
    setOpen(true);
  }
  function openEdit(it: Property) {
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
      toast.success(editing ? "Property updated" : "Property added");
      setOpen(false);
    } catch (err) {
      toast.error(assetErrorText(err, "Could not save the property"));
    }
  }
  async function onToggle(it: Property) {
    if (it.enabled) {
      const ok = await confirmAction({
        title: "Switch this property off?",
        description: `"${propertyLabel(it)}" leaves the active list and pickers. Its loans, expenses and documents stay.`,
        confirmText: "Switch off",
      });
      if (!ok) return;
    }
    toggleMut.mutate(
      { id: it.id, enabled: !it.enabled, label: it.house_number },
      {
        onSuccess: () => toast.success(it.enabled ? "Property switched off" : "Property back in use"),
        onError: (err) => toast.error(assetErrorText(err, "Could not update the property")),
      },
    );
  }
  async function onDelete(it: Property) {
    const ok = await confirmAction({
      title: "Delete property?",
      description: `This permanently removes "${propertyLabel(it)}". A property with loans, expenses or documents cannot be deleted — switch it off instead.`,
      confirmText: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await delMut.mutateAsync({ id: it.id, label: it.house_number });
      toast.success("Property deleted");
    } catch (err) {
      toast.error(assetErrorText(err, "Could not delete the property"));
    }
  }

  function exportCsv() {
    downloadCsv(
      "properties",
      filtered.map((it) => ({
        house: it.house_number,
        name: it.name,
        owner: it.owner,
        configuration: it.configuration,
        area: it.carpet_area_sqft ?? "",
        address: [it.address1, it.address2].filter(Boolean).join(", "),
        city: it.city,
        state: it.state,
        pincode: it.pincode,
        tax_id: it.property_tax_id,
        purchase_date: it.purchase_date ?? "",
        purchase_value: it.purchase_value ?? "",
        current_value: it.current_value ?? "",
        loan_outstanding: moneyQ.data ? outstandingOf(it.id) : "not loaded",
        spend_fy: moneyQ.data ? spendBy.get(it.id) ?? 0 : "not loaded",
        status: it.enabled ? "In use" : "Switched off",
      })),
      [
        { key: "house", header: "House #" },
        { key: "name", header: "Name" },
        { key: "owner", header: "Owner" },
        { key: "configuration", header: "Configuration" },
        { key: "area", header: "Area (sqft)" },
        { key: "address", header: "Address" },
        { key: "city", header: "City" },
        { key: "state", header: "State" },
        { key: "pincode", header: "Pincode" },
        { key: "tax_id", header: "Property tax ID" },
        { key: "purchase_date", header: "Purchase date" },
        { key: "purchase_value", header: "Purchase value (₹)" },
        { key: "current_value", header: "Current value (₹)" },
        { key: "loan_outstanding", header: "Loan outstanding (₹)" },
        { key: "spend_fy", header: `Spend ${fyLabel} (₹)` },
        { key: "status", header: "Status" },
      ],
    );
  }

  const pg = usePagination(filtered);
  const n = (v: number) => (isLoading ? "…" : v.toLocaleString("en-IN"));

  return (
    <div>
      <PageHeader
        title="Asset Inventory"
        description="Houses, offices and land the company owns — value, loans, spend and papers in one place."
        crumbs={[{ label: "Assets", to: "/admin/assets" }, { label: "Asset Inventory" }]}
        primaryAction={access.canEdit ? { label: "Add property", icon: Plus, onClick: openAdd } : undefined}
        actions={
          access.canExport ? (
            <Button variant="outline" className="rounded-full" onClick={exportCsv} disabled={!filtered.length}>
              <Download className="h-4 w-4" /> Export
            </Button>
          ) : undefined
        }
        kpis={
          <>
            <PageStat label="Properties" icon={Home} value={n(active.length)} sub={`${n(items.length - active.length)} switched off`} onClick={() => setTab("active")} />
            <PageStat
              label="Current value"
              icon={Building2}
              value={isLoading ? "…" : rupee(currentValue)}
              sub={purchaseValue > 0 ? `${rupee(purchaseValue)} purchase value` : "Add values to track the portfolio"}
            />
            {loanAccess.canView && <PageStat label="Loan outstanding" icon={Landmark} value={moneyQ.isLoading ? "…" : moneyQ.data ? rupee(totalOutstanding) : "—"} sub="On properties in use" />}
            {expenseAccess.canView && <PageStat label={`Spend · ${fyLabel}`} icon={Receipt} value={moneyQ.isLoading ? "…" : moneyQ.data ? rupee(totalSpend) : "—"} sub="Maintenance, tax, repairs…" />}
          </>
        }
      />

      <RegisterCard
        title="Property register"
        subtitle="Tap a property to see its loans, spend and documents."
        tabs={
          <RegisterTabs
            label="Property status"
            value={tab}
            onChange={(v) => setTab(v as typeof tab)}
            items={[
              { value: "active", label: "In use", count: isLoading ? null : active.length },
              { value: "off", label: "Switched off", count: isLoading ? null : items.length - active.length },
              { value: "all", label: "All", count: isLoading ? null : items.length },
            ]}
          />
        }
        filters={
          cities.length > 1 ? (
            <Select value={city} onValueChange={setCity}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-48" aria-label="City">
                <SelectValue placeholder="All cities" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All cities</SelectItem>
                {cities.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : undefined
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search house #, owner, city, tax ID…" />}
        count={`${filtered.length.toLocaleString("en-IN")} propert${filtered.length === 1 ? "y" : "ies"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Property", "Type · area", "City", "Value", ...(loanAccess.canView ? ["Loan"] : []), ...(expenseAccess.canView ? [`Spend · ${fyLabel}`] : []), "Status", ""].map((h, idx) => (
                  <th key={h || idx} className="whitespace-nowrap px-4 py-3 font-medium" data-col={h ? undefined : "actions"}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={8} data-label="" className="p-8 text-center text-muted-foreground">
                    {isLoading
                      ? "Loading properties…"
                      : error
                        ? `Properties could not load: ${assetErrorText(error, "try again")}`
                        : items.length
                          ? "No property matches this filter."
                          : access.canEdit
                            ? "No properties yet. Use “Add property” to record the first one."
                            : "No properties recorded yet."}
                  </td>
                </tr>
              )}
              {pg.pageRows.map((it) => {
                const out = outstandingOf(it.id);
                const loans = (loansBy.get(it.id) ?? []).filter((l) => l.enabled !== false && l.status !== "closed");
                return (
                  <tr key={it.id} className="cursor-pointer border-t border-border transition-colors hover:bg-secondary/60" onClick={() => setViewing(it)}>
                    <td data-label="Property" className="px-4 py-3">
                      <RegisterNameCell name={it.house_number} secondary={[it.name, it.owner].filter(Boolean).join(" · ") || undefined} avatarText={it.name || it.house_number} />
                    </td>
                    <td data-label="Type · area" className="whitespace-nowrap px-4 py-3">
                      {it.configuration || "—"}
                      <span className="block text-[12px] tabular-nums text-muted-foreground">{it.carpet_area_sqft ? `${it.carpet_area_sqft.toLocaleString("en-IN")} sqft` : "Area not set"}</span>
                    </td>
                    <td data-label="City" className="px-4 py-3">
                      {it.city || "—"}
                      {(it.state || it.pincode) && <span className="block text-[12px] text-muted-foreground">{[it.state, it.pincode].filter(Boolean).join(" · ")}</span>}
                    </td>
                    <td data-label="Value" className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {rupee(it.current_value ?? it.purchase_value)}
                      <span className="block text-[12px] text-muted-foreground">
                        {it.purchase_date ? `Bought ${fmtDate(it.purchase_date)}` : it.purchase_value ? `Bought for ${rupee(it.purchase_value)}` : "Purchase not recorded"}
                      </span>
                    </td>
                    {loanAccess.canView && (
                      <td data-label="Loan" className="whitespace-nowrap px-4 py-3 tabular-nums">
                        {loans.length ? rupee(out) : <span className="text-muted-foreground">{moneyQ.data ? "No loan" : "—"}</span>}
                        {loans.length > 0 && <span className="block text-[12px] text-muted-foreground">{loans.length} running</span>}
                      </td>
                    )}
                    {expenseAccess.canView && (
                      <td data-label={`Spend · ${fyLabel}`} className="whitespace-nowrap px-4 py-3 tabular-nums">
                        {spendBy.get(it.id) ? rupee(spendBy.get(it.id)) : <span className="text-muted-foreground">—</span>}
                      </td>
                    )}
                    <td data-label="Status" className="px-4 py-3">
                      <OnOffPill on={it.enabled} />
                    </td>
                    <td data-label="" data-col="actions" className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1">
                        <Button size="sm" variant="outline" className="rounded-full" onClick={() => setViewing(it)}>
                          <Eye className="mr-1 h-3.5 w-3.5" /> View
                        </Button>
                        <RowActionsMenu
                          actions={[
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
        <PropertyDetailDialog
          property={viewing}
          loans={loansBy.get(viewing.id) ?? []}
          fySpend={spendBy.get(viewing.id) ?? 0}
          fyLabel={fyLabel}
          showLoans={loanAccess.canView}
          showSpend={expenseAccess.canView}
          canEdit={access.canEdit}
          canDelete={access.canDelete}
          onClose={() => setViewing(null)}
          onEdit={() => openEdit(viewing)}
        />
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit property" : "Add property"}</DialogTitle>
            <DialogDescription>Only the house number is required; add the rest when you have it.</DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmit} className="modern-form-section grid gap-4 sm:grid-cols-2">
            <FormField label="House number" required>
              <Input value={form.house_number} onChange={(e) => setForm({ ...form, house_number: e.target.value })} required placeholder="e.g. A-101, Plot 12" />
            </FormField>
            <FormField label="Name / nickname">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Riverside Villa" />
            </FormField>
            <FormField label="Owner">
              <Input value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} placeholder="Owning company or person" />
            </FormField>
            <FormField label="Type">
              <Select value={form.configuration || "Other"} onValueChange={(v) => setForm({ ...form, configuration: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set([...CONFIGS, form.configuration].filter(Boolean))].map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Carpet area (sqft)">
              <Input type="number" min={0} value={form.carpet_area_sqft ?? ""} onChange={(e) => setForm({ ...form, carpet_area_sqft: e.target.value ? Number(e.target.value) : null })} />
            </FormField>
            <FormField label="Property tax ID">
              <Input value={form.property_tax_id} onChange={(e) => setForm({ ...form, property_tax_id: e.target.value })} />
            </FormField>
            <FormField label="Address line 1" className="sm:col-span-2">
              <Input value={form.address1} onChange={(e) => setForm({ ...form, address1: e.target.value })} />
            </FormField>
            <FormField label="Address line 2" className="sm:col-span-2">
              <Input value={form.address2} onChange={(e) => setForm({ ...form, address2: e.target.value })} />
            </FormField>
            <FormField label="City">
              <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} list="asset-city-list" />
              <datalist id="asset-city-list">
                {cities.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </FormField>
            <FormField label="State">
              <Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
            </FormField>
            <FormField label="Pincode">
              <Input inputMode="numeric" maxLength={6} value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, "") })} />
            </FormField>
            <FormField label="Purchase date">
              <Input type="date" max={today} value={form.purchase_date ?? ""} onChange={(e) => setForm({ ...form, purchase_date: e.target.value || null })} />
            </FormField>
            <FormField label="Purchase value (₹)">
              <Input type="number" min={0} value={form.purchase_value ?? ""} onChange={(e) => setForm({ ...form, purchase_value: e.target.value ? Number(e.target.value) : null })} />
            </FormField>
            <FormField label="Current value (₹)">
              <Input type="number" min={0} value={form.current_value ?? ""} onChange={(e) => setForm({ ...form, current_value: e.target.value ? Number(e.target.value) : null })} />
            </FormField>
            <FormField label="Notes" className="sm:col-span-2">
              <Textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </FormField>
            <div className="flex items-center gap-3 sm:col-span-2">
              <Switch checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} id="property-enabled" />
              <Label htmlFor="property-enabled" className="text-sm">
                In use (shown in loan and expense pickers)
              </Label>
            </div>
            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saveMut.isPending}>
                {saveMut.isPending ? "Saving…" : editing ? "Save changes" : "Add property"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type PropertyDoc = { id: string; title: string; path: string; file_name: string | null; created_at: string };

function PropertyDetailDialog({
  property: p,
  loans,
  fySpend,
  fyLabel,
  showLoans,
  showSpend,
  canEdit,
  canDelete,
  onClose,
  onEdit,
}: {
  property: Property;
  loans: LoanLite[];
  fySpend: number;
  fyLabel: string;
  showLoans: boolean;
  showSpend: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
  onEdit: () => void;
}) {
  const qc = useQueryClient();
  const today = indiaDate();
  const fileRef = useRef<HTMLInputElement>(null);
  const [docTitle, setDocTitle] = useState("");
  const [uploading, setUploading] = useState(false);
  const docsKey = ["admin", "property-documents", p.id];
  const docsQ = useQuery({
    queryKey: docsKey,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("property_documents" as never)
        .select("id,title,path,file_name,created_at")
        .eq("property_id", p.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as PropertyDoc[];
    },
  });

  async function upload(file: File) {
    const title = docTitle.trim() || file.name.replace(/\.[^.]+$/, "");
    setUploading(true);
    let path: string | null = null;
    try {
      path = await uploadAssetFile("properties", p.id, title, file);
      const { error } = await supabase.from("property_documents" as never).insert({ property_id: p.id, title, path, file_name: file.name } as never);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "create", entityType: "property_document", entityId: p.id, entityLabel: `${p.house_number} — ${title}` });
      setDocTitle("");
      toast.success("Document added");
      void qc.invalidateQueries({ queryKey: docsKey });
    } catch (err) {
      if (path) await removeAssetFile(path);
      toast.error(assetErrorText(err, "Could not upload the document"));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function removeDoc(d: PropertyDoc) {
    const ok = await confirmAction({ title: "Remove document?", description: `"${d.title}" will be deleted from this property.`, confirmText: "Remove", destructive: true });
    if (!ok) return;
    const { error } = await supabase.from("property_documents" as never).delete().eq("id", d.id);
    if (error) return toast.error(assetErrorText(error, "Could not remove the document"));
    await removeAssetFile(d.path);
    void logActivity({ module: MODULE, action: "delete", entityType: "property_document", entityId: p.id, entityLabel: `${p.house_number} — ${d.title}` });
    toast.success("Document removed");
    void qc.invalidateQueries({ queryKey: docsKey });
  }

  const address = [p.address1, p.address2, p.city, p.state, p.pincode].filter(Boolean).join(", ");
  const gain = p.current_value != null && p.purchase_value ? p.current_value - p.purchase_value : null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{propertyLabel(p)}</DialogTitle>
          <DialogDescription>
            {[p.configuration, p.owner && `Owner: ${p.owner}`].filter(Boolean).join(" · ") || "Property details"} · <OnOffPill on={p.enabled} />
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-[minmax(110px,1fr)_minmax(0,2fr)] gap-x-4 gap-y-2 text-sm">
          <DetailRow label="Address">{address || "—"}</DetailRow>
          <DetailRow label="Carpet area">{p.carpet_area_sqft ? `${p.carpet_area_sqft.toLocaleString("en-IN")} sqft` : "—"}</DetailRow>
          <DetailRow label="Property tax ID">{p.property_tax_id || <span className="text-amber-700 dark:text-amber-300">Not recorded</span>}</DetailRow>
          <DetailRow label="Purchased">{p.purchase_date ? fmtDate(p.purchase_date) : "—"}{p.purchase_value ? ` · ${rupee(p.purchase_value)}` : ""}</DetailRow>
          <DetailRow label="Current value">
            {rupee(p.current_value)}
            {gain != null && gain !== 0 && <span className={gain > 0 ? "ml-2 text-emerald-700 dark:text-emerald-300" : "ml-2 text-rose-700 dark:text-rose-300"}>{gain > 0 ? "▲" : "▼"} {rupee(Math.abs(gain))}</span>}
          </DetailRow>
          {p.notes && <DetailRow label="Notes">{p.notes}</DetailRow>}
        </dl>

        {(showLoans || showSpend) && (
          <section className="space-y-2">
            <h3 className="text-sm font-medium text-foreground">Money</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {showSpend && (
                <Link to="/admin/assets/expense-manager" className="rounded-2xl bg-secondary/60 p-3 hover:bg-secondary">
                  <div className="text-[12px] text-muted-foreground">Spend · {fyLabel}</div>
                  <div className="text-lg font-medium tabular-nums">{rupee(fySpend)}</div>
                </Link>
              )}
              {showLoans && (
                <Link to="/admin/assets/loan-manager" className="rounded-2xl bg-secondary/60 p-3 hover:bg-secondary">
                  <div className="text-[12px] text-muted-foreground">Loans</div>
                  <div className="text-lg font-medium tabular-nums">{loans.length ? `${loans.length} recorded` : "No loan"}</div>
                </Link>
              )}
            </div>
            {showLoans && loans.length > 0 && (
              <ul className="divide-y divide-border rounded-2xl border border-border">
                {loans.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{l.lender_name}</div>
                      <div className="truncate text-[12px] text-muted-foreground">
                        {rupee(l.outstanding_amount)} outstanding{l.emi_amount ? ` · EMI ${rupee(l.emi_amount)}` : ""}{l.end_date ? ` · ends ${fmtDate(l.end_date)}` : ""}
                      </div>
                    </div>
                    <LoanStatePill state={loanState(l, today)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
            <FileText className="h-4 w-4" /> Documents
          </h3>
          {docsQ.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading documents…</p>
          ) : docsQ.error ? (
            <ReadFailed what="The documents" onRetry={() => void docsQ.refetch()} />
          ) : (docsQ.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">No documents yet — sale deed, tax receipts, society papers and loan letters can be kept here.</p>
          ) : (
            <ul className="divide-y divide-border rounded-2xl border border-border">
              {(docsQ.data ?? []).map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium" title={d.title}>{d.title}</div>
                    <div className="truncate text-[12px] text-muted-foreground">{d.file_name ?? documentNames(d.path).filename} · {fmtDate(d.created_at.slice(0, 10))}</div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button size="sm" variant="outline" className="rounded-full" onClick={() => openAssetFile(d.path, d.title).catch((e) => toast.error(assetErrorText(e, "Could not open the file")))}>
                      Open
                    </Button>
                    {canDelete && (
                      <Button size="icon" variant="ghost" aria-label={`Remove ${d.title}`} className="h-8 w-8 rounded-full text-muted-foreground hover:text-destructive" onClick={() => void removeDoc(d)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {canEdit && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input value={docTitle} onChange={(e) => setDocTitle(e.target.value)} placeholder="Document name (e.g. Sale deed)" className="sm:flex-1" />
              <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
              <Button variant="outline" className="rounded-full" disabled={uploading} onClick={() => fileRef.current?.click()}>
                <Upload className="mr-1.5 h-4 w-4" /> {uploading ? "Uploading…" : "Upload"}
              </Button>
            </div>
          )}
        </section>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          {canEdit && (
            <Button onClick={onEdit}>
              <Edit2 className="mr-1.5 h-4 w-4" /> Edit
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

