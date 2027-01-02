import { useAssignedVehicle } from "@/lib/driver-vehicles";
import { FormField } from "@/components/FormField";
import { todayIST } from "@/lib/contract-renewals";
import { matchesSearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Download, Edit2, Plus, Radio, Trash2 } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useResetOnOpen, useVehicleOptions, fmtDate, VehicleDetailHeaders, VehicleDetailCells, VEHICLE_DETAIL_COLUMN_COUNT } from "@/lib/vehicle-helpers";
import { useSessionState } from "@/lib/use-session-state";
import { SortHeader, sortRows, useSort } from "@/components/SortableHeader";
import { useCurrentPermissions } from "@/lib/rbac";
import { LOW_FASTAG_BALANCE, TRANSPORT } from "@/lib/transport";
import { FastagLogTab, FastagRequestsTab, useOpenRechargeCount } from "@/components/transport/fastag/FastagActivity";
import { errorText } from "@/lib/form-copy";
import { TransportCostTabs } from "@/components/transport/expenses/TransportCostTabs";


type FastagView = "tags" | "log" | "requests";
export const Route = createFileRoute("/admin/vehicles/fastags")({
  validateSearch: (s: Record<string, unknown>): { tab?: FastagView; id?: string } => ({
    tab: s.tab === "requests" || s.tab === "log" || s.tab === "tags" ? s.tab : undefined,
    id: typeof s.id === "string" ? s.id : undefined,
  }),
  head: () => ({ meta: [{ title: "FASTag | Radiant Guard Services" }] }),
  component: FastTagManagerPage,
});

type FastTag = {
  id: string;
  vehicle_id: string;
  fastag_number: string;
  bank_name: string;
  account_number: string;
  balance: number;
  issued_date: string | null;
  expiry_date: string | null;
  status: string;
  notes: string;
  enabled: boolean;
  login_type: string;
  login_id: string;
  login_password: string;
  registered_email: string;
};

const QK = ["admin", "vehicle_fastags"] as const;
const MODULE = "FASTag";
const ENTITY = "vehicle_fastags";
const STATUS = ["active", "inactive", "blocked", "expired"];
const LOGIN_TYPES = [
  { value: "individual", label: "Individual" },
  { value: "corporate", label: "Corporate" },
];
const BANKS = ["ICICI Bank", "HDFC Bank", "Axis Bank", "SBI", "Paytm Payments Bank", "IDFC FIRST Bank", "Kotak Mahindra Bank", "IndusInd Bank", "Bank of Baroda", "Federal Bank", "Other"];

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object") {
    const maybe = error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
    const parts = [maybe.message, maybe.details, maybe.hint, maybe.code]
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0);
    if (parts.length) return parts.join(" — ");
  }
  if (typeof error === "string" && error.trim()) return error;
  return fallback;
}

function rowTo(r: Record<string, unknown>): FastTag {
  return {
    id: String(r.id),
    vehicle_id: String(r.vehicle_id ?? ""),
    fastag_number: String(r.fastag_number ?? ""),
    bank_name: String(r.bank_name ?? ""),
    account_number: String(r.account_number ?? ""),
    balance: Number(r.balance ?? 0),
    issued_date: (r.issued_date as string) ?? null,
    expiry_date: (r.expiry_date as string) ?? null,
    status: String(r.status ?? "active"),
    notes: String(r.notes ?? ""),
    enabled: Boolean(r.enabled ?? true),
    login_type: String(r.login_type ?? "individual"),
    login_id: String(r.login_id ?? ""),
    login_password: String(r.login_password ?? ""),
    registered_email: String(r.registered_email ?? ""),
  };
}


function FastTagManagerPage() {
  const qc = useQueryClient();
  const search = Route.useSearch();
  const permissions = useCurrentPermissions();
  const canEdit = permissions.canSub("vehicles", "fastag_manager", "edit");
  const canDelete = permissions.canSub("vehicles", "fastag_manager", "delete");
  const [view, setView] = useSessionState<FastagView>("admin.vehicles.fastags:view", "tags");
  useEffect(() => { if (search.tab) setView(search.tab); }, [search.tab, setView]);
  const openRequests = useOpenRechargeCount(true);
  // Names come from every vehicle (history of removed ones too); pickers offer only those in use.
  const { data: allVehicles = [] } = useVehicleOptions({ includeRemoved: true });
  const vehicles = useMemo(() => allVehicles.filter((v) => v.enabled !== false), [allVehicles]);
  const vMap = useMemo(() => new Map(allVehicles.map((v) => [v.id, v])), [allVehicles]);

  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<FastTag[]> => {
      const { data, error } = await supabase
        .from("vehicle_fastags" as never)
        .select("id,vehicle_id,fastag_number,bank_name,account_number,balance,issued_date,expiry_date,status,notes,enabled,login_type,login_id,login_password,registered_email")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowTo);
    },
  });


  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  type Payload = Omit<FastTag, "id">;
  const toRow = (p: Payload) => {
    const v = vMap.get(p.vehicle_id);
    return {
      vehicle_id: p.vehicle_id,
      fastag_number: (v?.vehicle_number ?? p.fastag_number).trim(),
      bank_name: p.bank_name.trim(),
      account_number: p.account_number.trim(),
      balance: Number(p.balance) || 0,
      issued_date: p.issued_date || null,
      expiry_date: p.expiry_date || null,
      status: p.status,
      notes: p.notes.trim(),
      enabled: p.enabled,
      login_type: p.login_type,
      login_id: p.login_id.trim(),
      login_password: p.login_password,
      registered_email: p.registered_email.trim(),
    };
  };

  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      if (!p.vehicle_id) throw new Error("Vehicle is required");
      const row = toRow(p);
      const { error } = await supabase.from("vehicle_fastags" as never).insert(row as never);
      if (error) throw new Error(error.message || "Insert failed");
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: row.fastag_number || "FastTag", details: row as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });

  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      // A toll or recharge may have moved the balance since the list loaded: send it only when it was typed here.
      const { balance, ...rest } = toRow(p);
      const before = items.find((i) => i.id === id)?.balance;
      const row = balance === before ? rest : { ...rest, balance };
      const { error } = await supabase.from("vehicle_fastags" as never).update(row as never).eq("id", id);
      if (error) throw new Error(error.message || "Update failed");
      void logActivity({ module: MODULE, action: "update", entityType: ENTITY, entityId: id, entityLabel: p.fastag_number, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });
  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase.from("vehicle_fastags" as never).update({ enabled } as never).eq("id", id);
      if (error) throw new Error(error.message || "Update failed");
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, details: { enabled } });
    },
    onSuccess: invalidate,
  });
  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("vehicle_fastags" as never).delete().eq("id", id);
      if (error) throw new Error(error.message || "Delete failed");
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });

  const [query, setQuery] = useSessionState("admin.vehicles.fastags:query", "");
  const [bankFilter, setBankFilter] = useSessionState<string>("admin.vehicles.fastags:bankFilter", "all");
  const [statusFilter, setStatusFilter] = useSessionState<string>("admin.vehicles.fastags:statusFilter", "all");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<FastTag | null>(null);
  const [deleting, setDeleting] = useState<FastTag | null>(null);

  const today = todayIST();

  const stats = useMemo(() => {
    let active = 0, inactive = 0, expired = 0, low = 0;
    for (const i of items) {
      if (i.enabled && Number(i.balance) < LOW_FASTAG_BALANCE) low++;
      const isExpired = !!i.expiry_date && i.expiry_date < today;
      if (isExpired) expired++;
      if (i.enabled && i.status === "active" && !isExpired) active++;
      else inactive++;
    }
    return { total: items.length, active, inactive, expired, low };
  }, [items, today]);

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return items.filter((i) => {
      if (bankFilter !== "all" && i.bank_name !== bankFilter) return false;
      if (statusFilter !== "all" && i.status !== statusFilter) return false;
      if (!q) return true;
      const v = vMap.get(i.vehicle_id);
      return (
        matchesSearch(q, [i.fastag_number, i.bank_name, i.account_number, v?.vehicle_number])
      );
    });
  }, [items, deferredQuery, vMap, bankFilter, statusFilter]);

  const sort = useSort<"vehicle" | "fastag" | "bank" | "balance" | "expires" | "status" | "enabled">({ key: "vehicle", dir: "asc" });
  const sortedItems = useMemo(() => sortRows(filtered, sort.sort, (i, k) => {
    switch (k) {
      case "vehicle": return vMap.get(i.vehicle_id)?.vehicle_number ?? "";
      case "fastag": return i.fastag_number;
      case "bank": return i.bank_name;
      case "balance": return Number(i.balance) || 0;
      case "expires": return i.expiry_date ?? "";
      case "status": return i.status;
      case "enabled": return i.enabled ? 1 : 0;
    }
  }), [filtered, sort.sort, vMap]);


  const viewTabs = (
    <RegisterTabs
      label="FASTag view"
      value={view}
      onChange={(v) => setView(v as FastagView)}
      items={[
        { value: "tags", label: "Tags", count: items.length },
        { value: "log", label: "Tolls & recharges" },
        { value: "requests", label: "Recharge requests", count: openRequests.data ?? null },
      ]}
    />
  );

  return (
    <div>
      <PageHeader
        title={TRANSPORT.fastag}
        description="FASTag accounts per vehicle, tolls drivers send from their phone, and recharge requests."
        crumbs={[{ label: TRANSPORT.module, to: "/admin/vehicles" }, { label: TRANSPORT.fastag }]}
        actions={
          <>
            <Button
              variant="outline"
              className="rounded-full"
              disabled={filtered.length === 0}
              onClick={() => downloadCsv("vehicle-fastags", filtered.map((i) => {
                const v = vMap.get(i.vehicle_id);
                return {
                  vehicle: v?.vehicle_number ?? "",
                  fastag_number: i.fastag_number,
                  bank_name: i.bank_name,
                  account_number: i.account_number,
                  balance: i.balance,
                  issued_date: i.issued_date ?? "",
                  expiry_date: i.expiry_date ?? "",
                  status: i.status,
                  enabled: i.enabled ? "Yes" : "No",
                };
              }), [
                { key: "vehicle", header: "Vehicle" },
                { key: "fastag_number", header: "FASTag No." },
                { key: "bank_name", header: "Bank" },
                { key: "account_number", header: "Account" },
                { key: "balance", header: "Balance" },
                { key: "issued_date", header: "Issued" },
                { key: "expiry_date", header: "Expires" },
                { key: "status", header: "Status" },
                { key: "enabled", header: "Enabled" },
              ])}
            ><Download className="mr-1.5 h-4 w-4" />Export</Button>
            {canEdit && <Button onClick={() => setAddOpen(true)} className="rounded-full">
              <Plus className="mr-1.5 h-4 w-4" />Add FASTag
            </Button>}
          </>
        }
        kpis={
          <>
            <PageStat label="FASTags" value={stats.total.toLocaleString("en-IN")} icon={Radio} sub={`${stats.active} active`} onClick={() => setView("tags")} />
            <PageStat label="Low balance" value={stats.low.toLocaleString("en-IN")} sub={`Below ₹${LOW_FASTAG_BALANCE}`} tone="warning" onClick={() => setView("tags")} />
            <PageStat label="Recharge requests" value={(openRequests.data ?? 0).toLocaleString("en-IN")} sub="Open" tone={openRequests.data ? "warning" : "default"} onClick={() => setView("requests")} active={view === "requests"} />
            <PageStat label="Expired" value={stats.expired.toLocaleString("en-IN")} tone="destructive" />
          </>
        }
      />

      <TransportCostTabs active="fastag" />
      {view !== "tags" ? (view === "log"
        ? <FastagLogTab tabs={viewTabs} vehicles={allVehicles} canEdit={canEdit} />
        : <FastagRequestsTab tabs={viewTabs} vehicles={vehicles} canEdit={canEdit} highlightId={search.id} />) : (
      <RegisterCard
        title="FASTag accounts"
        subtitle={`${stats.total.toLocaleString("en-IN")} tags · ${stats.active.toLocaleString("en-IN")} active · ${stats.expired.toLocaleString("en-IN")} past expiry`}
        tabs={viewTabs}
        filters={
          <div className="flex flex-wrap gap-2">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-40" aria-label="Status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses ({items.length})</SelectItem>
              {STATUS.map((st) => <SelectItem key={st} value={st}>{st.charAt(0).toUpperCase() + st.slice(1)} ({items.filter((i) => i.status === st).length})</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={bankFilter} onValueChange={setBankFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-48"><SelectValue placeholder="All banks" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All banks</SelectItem>
              {BANKS.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}
            </SelectContent>
          </Select>
          </div>
        }
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search by vehicle, tag, account…" />}
        count={`${filtered.length.toLocaleString("en-IN")} ${filtered.length === 1 ? "record" : "records"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                <SortHeader label="Vehicle" sortKey="vehicle" sort={sort.sort} onToggle={sort.toggle} className="font-medium [&_button]:normal-case" />
                <SortHeader label="Bank" sortKey="bank" sort={sort.sort} onToggle={sort.toggle} className="font-medium [&_button]:normal-case" />
                <SortHeader label="Balance" sortKey="balance" sort={sort.sort} onToggle={sort.toggle} align="right" className="font-medium [&_button]:normal-case" />
                <SortHeader label="Expires" sortKey="expires" sort={sort.sort} onToggle={sort.toggle} className="font-medium [&_button]:normal-case" />
                <SortHeader label="Status" sortKey="status" sort={sort.sort} onToggle={sort.toggle} className="font-medium [&_button]:normal-case" />
                <th className="px-4 py-3 font-medium">Enabled</th>
                <th className="px-4 py-3" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {sortedItems.map((i) => {
                const v = vMap.get(i.vehicle_id);
                const isExpired = !!i.expiry_date && i.expiry_date < today;
                const statusTone =
                  isExpired ? "bg-destructive/15 text-destructive"
                  : i.status === "active" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                  : i.status === "blocked" ? "bg-destructive/15 text-destructive"
                  : "bg-secondary text-muted-foreground";
                return (
                  <tr key={i.id} className="border-t border-border transition-colors hover:bg-secondary/60">
                    <td data-label="Vehicle" className="px-4 py-3">
                      <RegisterNameCell keepName
                        name={v?.vehicle_number || "—"}
                        secondary={i.fastag_number || undefined}
                        avatarText={v?.vehicle_number}
                      />
                    </td>
                    <td data-label="Bank" className="px-4 py-3">
                      <span className="block max-w-[12rem] truncate">{i.bank_name || "—"}</span>
                      {i.account_number && <span className="block truncate font-mono text-[12px] text-muted-foreground">{i.account_number}</span>}
                    </td>
                    <td data-label="Balance" className="px-4 py-3 text-right whitespace-nowrap tabular-nums">₹ {i.balance.toLocaleString("en-IN")}{i.enabled && i.balance < LOW_FASTAG_BALANCE && <span className="ml-1.5 inline-flex rounded-full bg-warning/15 px-2 py-0.5 text-[11px] text-warning">Low</span>}</td>
                    <td data-label="Expires" className={`px-4 py-3 whitespace-nowrap tabular-nums ${isExpired ? "text-destructive" : ""}`}>{fmtDate(i.expiry_date)}</td>
                    <td data-label="Status" className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] capitalize ${statusTone}`}>{isExpired ? "expired" : i.status}</span>
                    </td>
                    <td data-label="Enabled" className="px-4 py-3">
                      <Switch
                        checked={i.enabled}
                        disabled={!canEdit}
                        aria-label={i.enabled ? "Disable FastTag" : "Enable FastTag"}
                        onCheckedChange={(val) =>
                          toggleMut.mutate({ id: i.id, enabled: val }, {
                            onSuccess: () => toast.success(val ? "Enabled" : "Disabled"),
                            onError: (e) => toast.error(errorText(e, "Update failed")),
                          })
                        }
                      />
                    </td>
                    <td data-label="Actions" data-col="actions" className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <RecordViewButton
                          record={{ ...i, login_password: i.login_password ? "••••••••" : "" }}
                          title="FASTag details"
                          onEdit={canEdit ? () => setEditing(i) : undefined}
                        />
                        <RowActionsMenu
                          actions={[
                            { label: "Edit", icon: Edit2, hidden: !canEdit, onClick: () => setEditing(i) },
                            { label: "Delete", icon: Trash2, destructive: true, hidden: !canDelete, onClick: () => setDeleting(i) },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">No FastTag records found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </RegisterCard>
      )}

      <FastTagFormDialog
        open={addOpen} onOpenChange={setAddOpen} vehicles={vehicles} title="Add FASTag"
        onSubmit={async (p) => { try { await addMut.mutateAsync(p); toast.success("FASTag added"); return null; } catch (e) { return errorMessage(e, "Could not add"); } }}
      />
      <FastTagFormDialog
        open={!!editing} initial={editing} vehicles={vehicles} onOpenChange={(o) => !o && setEditing(null)} title="Edit FASTag"
        onSubmit={async (p) => { if (!editing) return null; try { await updateMut.mutateAsync({ id: editing.id, p }); toast.success("FASTag updated"); setEditing(null); return null; } catch (e) { return errorMessage(e, "Could not update"); } }}
      />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete FASTag record?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && <span className="font-mono font-semibold text-foreground">{deleting.fastag_number || vMap.get(deleting.vehicle_id)?.vehicle_number}</span>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => { if (!deleting) return; try { await deleteMut.mutateAsync(deleting.id); toast.success("Deleted"); setDeleting(null); } catch (e) { toast.error(errorMessage(e, "Delete failed")); } }}
            >Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function FastTagFormDialog({ open, onOpenChange, title, initial, vehicles, onSubmit }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string;
  initial?: FastTag | null; vehicles: { id: string; vehicle_number: string; name: string }[];
  onSubmit: (p: Omit<FastTag, "id">) => Promise<string | null>;
}) {
  const [vehicleId, setVehicleId] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [balance, setBalance] = useState("0");
  const [issuedDate, setIssuedDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [status, setStatus] = useState("active");
  const [notes, setNotes] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [loginType, setLoginType] = useState("individual");
  const [loginId, setLoginId] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [registeredEmail, setRegisteredEmail] = useState("");
  const [saving, setSaving] = useState(false);

  useResetOnOpen(open, () => {
    setVehicleId(initial?.vehicle_id ?? "");
    setBankName(initial?.bank_name ?? "");
    setAccountNumber(initial?.account_number ?? "");
    setBalance(String(initial?.balance ?? 0));
    setIssuedDate(initial?.issued_date ?? "");
    setExpiryDate(initial?.expiry_date ?? "");
    setStatus(initial?.status || "active");
    setNotes(initial?.notes ?? "");
    setEnabled(initial?.enabled ?? true);
    setLoginType(initial?.login_type || "individual");
    setLoginId(initial?.login_id ?? "");
    setLoginPassword(initial?.login_password ?? "");
    setRegisteredEmail(initial?.registered_email ?? "");
  });
  useAssignedVehicle({ active: open && !initial, value: vehicleId, onChange: setVehicleId, options: vehicles });

  const selectedVehicle = vehicles.find((v) => v.id === vehicleId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle><span className="inline-flex items-center gap-2"><Radio className="h-4 w-4" />{title}</span></DialogTitle>
          <DialogDescription>FastTag account linked to a vehicle. The FastTag number is the vehicle's registration number.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2 sm:grid-cols-2">
          <FormField label="Vehicle" required className="sm:col-span-2">
            <Select value={vehicleId} onValueChange={setVehicleId}>
              <SelectTrigger><SelectValue placeholder="Select vehicle" /></SelectTrigger>
              <SelectContent>{vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{v.vehicle_number}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="FastTag No. (auto = Vehicle Number)" className="sm:col-span-2">
            <Input value={selectedVehicle?.vehicle_number ?? ""} readOnly disabled placeholder="Select a vehicle first" className="font-mono" />
          </FormField>
          <FormField label="Bank">
            <Select value={bankName} onValueChange={setBankName}>
              <SelectTrigger><SelectValue placeholder="Select bank" /></SelectTrigger>
              <SelectContent>{BANKS.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Wallet / Account Number"><Input value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} /></FormField>
          <FormField label="Balance (₹)"><Input type="number" step="0.01" value={balance} onChange={(e) => setBalance(e.target.value)} /></FormField>
          <FormField label="Issued Date"><Input type="date" value={issuedDate} onChange={(e) => setIssuedDate(e.target.value)} /></FormField>
          <FormField label="Expiry Date"><Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} /></FormField>
          <FormField label="Status">
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{STATUS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>

          <div className="sm:col-span-2 mt-2 border-t border-border pt-3 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">FastTag Portal Login</div>
          <FormField label="Login Type">
            <Select value={loginType} onValueChange={setLoginType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{LOGIN_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Registered Email"><Input type="email" value={registeredEmail} onChange={(e) => setRegisteredEmail(e.target.value)} placeholder="name@company.com" /></FormField>
          <FormField label="Login ID"><Input value={loginId} onChange={(e) => setLoginId(e.target.value)} placeholder="Username / Customer ID" /></FormField>
          <FormField label="Password"><Input type="password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} autoComplete="new-password" /></FormField>

          <FormField label="Notes" className="sm:col-span-2"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} /></FormField>
          <div className="modern-form-toggle sm:col-span-2">
            <div><div className="text-sm font-medium">Enabled</div></div>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button disabled={saving} onClick={async () => {
            setSaving(true);
            const err = await onSubmit({
              vehicle_id: vehicleId,
              fastag_number: selectedVehicle?.vehicle_number ?? "",
              bank_name: bankName,
              account_number: accountNumber,
              balance: Number(balance) || 0,
              issued_date: issuedDate || null,
              expiry_date: expiryDate || null,
              status, notes, enabled,
              login_type: loginType,
              login_id: loginId,
              login_password: loginPassword,
              registered_email: registeredEmail,
            });
            setSaving(false);
            if (err) toast.error(err); else onOpenChange(false);
          }}>{saving ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

