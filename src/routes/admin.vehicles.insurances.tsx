import { todayIST } from "@/lib/contract-renewals";
import { matchesSearch } from "@/lib/search-match";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useDeferredValue, useMemo, useState } from "react";
import { Download, Edit2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { proofExportChoice } from "@/lib/transport-history-pdf";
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
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useResetOnOpen, useVehicleOptions, fmtDate, type VehicleOption } from "@/lib/vehicle-helpers";
import { useSessionState } from "@/lib/use-session-state";
import { TRANSPORT, openTransportFile, rupees, uploadTransportFile } from "@/lib/transport";
import { FileText } from "lucide-react";
import { SortHeader, sortRows, useSort } from "@/components/SortableHeader";
import { errorText } from "@/lib/form-copy";


type StatusFilter = "all" | "expired" | "renewal" | "due" | "active";
const STATUS_VALUES: StatusFilter[] = ["all", "expired", "renewal", "due", "active"];

export const Route = createFileRoute("/admin/vehicles/insurances")({
  validateSearch: (search: Record<string, unknown>): { status: StatusFilter } => {
    const s = String(search.status ?? "all") as StatusFilter;
    return { status: STATUS_VALUES.includes(s) ? s : "all" };
  },
  component: InsuranceManagerPage,
});

type Insurance = {
  id: string;
  vehicle_id: string;
  engine_number: string;
  chassis_number: string;
  insurance_company: string;
  policy_number: string;
  start_date: string | null;
  end_date: string | null;
  premium_amount: number;
  notes: string;
  enabled: boolean;
  policy_file_path: string;
};

const QK = ["admin", "vehicle_insurances"] as const;
const MODULE = "Insurance";
const ENTITY = "vehicle_insurances";

function rowTo(r: Record<string, unknown>): Insurance {
  return {
    id: String(r.id),
    vehicle_id: String(r.vehicle_id ?? ""),
    engine_number: String(r.engine_number ?? ""),
    chassis_number: String(r.chassis_number ?? ""),
    insurance_company: String(r.insurance_company ?? ""),
    policy_number: String(r.policy_number ?? ""),
    start_date: (r.start_date as string) ?? null,
    end_date: (r.end_date as string) ?? null,
    premium_amount: Number(r.premium_amount ?? 0),
    notes: String(r.notes ?? ""),
    enabled: Boolean(r.enabled ?? true),
    policy_file_path: String(r.policy_file_path ?? ""),
  };
}

function InsuranceManagerPage() {
  const qc = useQueryClient();
  // Names come from every vehicle (history of removed ones too); pickers offer only those in use.
  const { data: allVehicles = [] } = useVehicleOptions({ includeRemoved: true });
  const vehicles = useMemo(() => allVehicles.filter((v) => v.enabled !== false), [allVehicles]);
  const vMap = useMemo(() => new Map(allVehicles.map((v) => [v.id, v])), [allVehicles]);

  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<Insurance[]> => {
      const { data, error } = await supabase
        .from("vehicle_insurances" as never)
        .select("id,vehicle_id,engine_number,chassis_number,insurance_company,policy_number,start_date,end_date,premium_amount,notes,enabled,policy_file_path")
        .order("end_date", { ascending: false });
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowTo);
    },
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  type Payload = Omit<Insurance, "id">;
  const toRow = (p: Payload) => ({
    vehicle_id: p.vehicle_id,
    engine_number: p.engine_number.trim(),
    chassis_number: p.chassis_number.trim(),
    insurance_company: p.insurance_company.trim(),
    policy_number: p.policy_number.trim(),
    start_date: p.start_date || null,
    end_date: p.end_date || null,
    premium_amount: Number(p.premium_amount) || 0,
    notes: p.notes.trim(),
    enabled: p.enabled,
    policy_file_path: p.policy_file_path || "",
  });

  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      if (!p.vehicle_id) throw new Error("Vehicle is required");
      const { error } = await supabase.from("vehicle_insurances" as never).insert(toRow(p) as never);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: p.policy_number || vMap.get(p.vehicle_id)?.vehicle_number || "Insurance", details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });
  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      const { error } = await supabase.from("vehicle_insurances" as never).update(toRow(p) as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "update", entityType: ENTITY, entityId: id, entityLabel: p.policy_number, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });
  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase.from("vehicle_insurances" as never).update({ enabled } as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, details: { enabled } });
    },
    onSuccess: invalidate,
  });
  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("vehicle_insurances" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });

  const [query, setQuery] = useSessionState("admin.vehicles.insurances:query", "");
  const [insurerFilter, setInsurerFilter] = useSessionState<string>("admin.vehicles.insurances:insurerFilter", "all");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Insurance | null>(null);
  const [deleting, setDeleting] = useState<Insurance | null>(null);

  const insurerOptions = useMemo(() => {
    const s = new Set<string>();
    for (const i of items) { const c = i.insurance_company.trim(); if (c) s.add(c); }
    return Array.from(s).sort();
  }, [items]);

  const { status } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const setStatus = (v: StatusFilter) => navigate({ search: { status: v }, replace: true });

  const today = todayIST();
  const in60Date = new Date(); in60Date.setDate(in60Date.getDate() + 60);
  const in60 = in60Date.toISOString().slice(0, 10);

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return items.filter((i) => {
      if (insurerFilter !== "all" && i.insurance_company !== insurerFilter) return false;
      if (q) {
        const v = vMap.get(i.vehicle_id);
        const hit =
          matchesSearch(q, [i.policy_number, i.insurance_company, i.engine_number, i.chassis_number, v?.vehicle_number]);
        if (!hit) return false;
      }
      if (status === "all") return true;
      const end = i.end_date;
      const isExpired = !!end && end < today;
      const isRenewal = !!end && end >= today && end <= in60;
      if (status === "expired") return isExpired;
      if (status === "renewal") return isRenewal;
      if (status === "due") return isExpired || isRenewal;
      if (status === "active") return !isExpired;
      return true;
    });
  }, [items, deferredQuery, vMap, status, today, in60, insurerFilter]);

  const sort = useSort<"vehicle" | "insurer" | "policy" | "from" | "till" | "enabled">({ key: "till", dir: "asc" });
  const sortedItems = useMemo(() => sortRows(filtered, sort.sort, (i, k) => {
    switch (k) {
      case "vehicle": return vMap.get(i.vehicle_id)?.vehicle_number ?? "";
      case "insurer": return i.insurance_company ?? "";
      case "policy": return i.policy_number ?? "";
      case "from": return i.start_date ?? "";
      case "till": return i.end_date ?? "";
      case "enabled": return (i as { enabled?: boolean }).enabled ? 1 : 0;
    }
  }), [filtered, sort.sort, vMap]);


  const stats = useMemo(() => {
    let expired = 0, renewal = 0, active = 0;
    const insurers: Record<string, number> = {};
    for (const i of items) {
      const end = i.end_date;
      const isExpired = !!end && end < today;
      const isRenewal = !!end && end >= today && end <= in60;
      if (isExpired) expired++;
      else if (isRenewal) renewal++;
      else if (end) active++;
      const co = (i.insurance_company || "").trim();
      if (co) insurers[co] = (insurers[co] ?? 0) + 1;
    }
    return { total: items.length, expired, renewal, active, insurerCount: Object.keys(insurers).length };
  }, [items, today, in60]);

  return (
    <div>
      <PageHeader
        title={TRANSPORT.insurance}
        description="Insurance policies, validity and the policy copy for every vehicle."
        crumbs={[{ label: TRANSPORT.module, to: "/admin/vehicles" }, { label: TRANSPORT.insurance }]}
        actions={
          <>
            <Button variant="outline" className="rounded-full" disabled={filtered.length === 0} onClick={() => downloadCsv("vehicle-insurances", filtered.map((i) => {
              const v = vMap.get(i.vehicle_id);
              return {
                vehicle: v?.vehicle_number ?? "",
                engine_number: i.engine_number, chassis_number: i.chassis_number,
                insurance_company: i.insurance_company, policy_number: i.policy_number,
                start_date: i.start_date ?? "", end_date: i.end_date ?? "",
                premium_amount: i.premium_amount, enabled: i.enabled ? "Yes" : "No",
              };
            }), [
              { key: "vehicle", header: "Vehicle" },
              { key: "engine_number", header: "Engine No." },
              { key: "chassis_number", header: "Chassis No." },
              { key: "insurance_company", header: "Insurer" },
              { key: "policy_number", header: "Policy No." },
              { key: "start_date", header: "Start" },
              { key: "end_date", header: "End" },
              { key: "premium_amount", header: "Premium" },
              { key: "enabled", header: "Enabled" },
            ], proofExportChoice({
              title: TRANSPORT.insurance, subtitle: `${filtered.length} policies`, fileBase: "vehicle-insurances",
              head: ["Vehicle", "Insurer", "Policy No.", "Start", "End", "Premium"],
              rows: () => filtered.map((i) => {
                const vn = vMap.get(i.vehicle_id)?.vehicle_number ?? "-";
                return {
                  cells: [vn, i.insurance_company || "-", i.policy_number || "-", i.start_date ? fmtDate(i.start_date) : "-", i.end_date ? fmtDate(i.end_date) : "-", i.premium_amount ? rupees(Number(i.premium_amount)) : "-"],
                  caption: `${vn} · Insurance ${i.policy_number || ""}`,
                  proofs: i.policy_file_path ? [{ label: "Policy copy", value: i.policy_file_path }] : [],
                };
              }),
            }))}><Download className="mr-1.5 h-4 w-4" />Export</Button>
            <Button onClick={() => setAddOpen(true)} className="rounded-full"><Plus className="mr-1.5 h-4 w-4" />Add Insurance</Button>
          </>
        }
        kpis={
          <>
            <PageStat label="Total policies" value={stats.total.toLocaleString("en-IN")} icon={ShieldCheck} onClick={() => setStatus("all")} active={status === "all"} />
            <PageStat label="Expired" value={stats.expired.toLocaleString("en-IN")} onClick={() => setStatus("expired")} active={status === "expired"} />
            <PageStat label="Renewal ≤60d" value={stats.renewal.toLocaleString("en-IN")} tone="warning" onClick={() => setStatus("renewal")} active={status === "renewal"} />
            <PageStat label="Active" value={stats.active.toLocaleString("en-IN")} tone="success" />
          </>
        }
      />

      <RegisterCard
        title="Insurance register"
        subtitle={`${stats.total.toLocaleString("en-IN")} policies · ${stats.insurerCount.toLocaleString("en-IN")} insurers · ${stats.expired.toLocaleString("en-IN")} expired · ${stats.renewal.toLocaleString("en-IN")} due in 60 days`}
        tabs={
          <RegisterTabs
            label="Policy status"
            value={status}
            onChange={(v) => setStatus(v as StatusFilter)}
            items={[
              { value: "all", label: "All", count: stats.total },
              { value: "expired", label: "Expired", count: stats.expired },
              { value: "renewal", label: "Due ≤60d", count: stats.renewal },
              { value: "due", label: "Expired + due", count: stats.expired + stats.renewal },
              { value: "active", label: "Not expired", count: stats.total - stats.expired },
            ]}
          />
        }
        filters={
          <Select value={insurerFilter} onValueChange={setInsurerFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-56"><SelectValue placeholder="All insurers" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All insurers</SelectItem>
              {insurerOptions.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        }
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search by vehicle, policy, insurer…" />}
        count={`${filtered.length.toLocaleString("en-IN")} ${filtered.length === 1 ? "record" : "records"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                <SortHeader label="Vehicle" sortKey="vehicle" sort={sort.sort} onToggle={sort.toggle} className="font-medium [&_button]:normal-case" />
                <SortHeader label="Insurer" sortKey="insurer" sort={sort.sort} onToggle={sort.toggle} className="font-medium [&_button]:normal-case" />
                <SortHeader label="Valid till" sortKey="till" sort={sort.sort} onToggle={sort.toggle} className="font-medium [&_button]:normal-case" />
                <th className="px-4 py-3 text-right font-medium">Premium</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Enabled</th>
                <th className="px-4 py-3" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {sortedItems.map((i) => {
                const v = vMap.get(i.vehicle_id);
                const isExpired = !!i.end_date && i.end_date < today;
                const isRenewal = !!i.end_date && !isExpired && i.end_date <= in60;
                const statusTone = isExpired
                  ? "bg-destructive/15 text-destructive"
                  : isRenewal
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";
                const statusLabel = isExpired ? "expired" : isRenewal ? "renewal" : "active";
                return (
                  <tr key={i.id} className="border-t border-border transition-colors hover:bg-secondary/60">
                    <td data-label="Vehicle" className="px-4 py-3">
                      <RegisterNameCell name={v?.vehicle_number || "—"} secondary={i.policy_number ? `Policy ${i.policy_number}` : undefined} avatarText={v?.vehicle_number} />
                    </td>
                    <td data-label="Insurer" className="px-4 py-3"><span className="block max-w-[14rem] truncate">{i.insurance_company || "—"}</span></td>
                    <td data-label="Valid till" className="px-4 py-3 whitespace-nowrap tabular-nums">
                      <span className={isExpired ? "text-destructive" : undefined}>{fmtDate(i.end_date)}</span>
                      <span className="block text-[12px] text-muted-foreground">from {fmtDate(i.start_date)}</span>
                    </td>
                    <td data-label="Premium" className="px-4 py-3 text-right whitespace-nowrap tabular-nums">₹ {Number(i.premium_amount || 0).toLocaleString("en-IN")}</td>
                    <td data-label="Status" className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] capitalize ${statusTone}`}>{statusLabel}</span></td>
                    <td data-label="Enabled" className="px-4 py-3">
                      <Switch
                        checked={i.enabled}
                        aria-label={i.enabled ? "Disable policy" : "Enable policy"}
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
                        <RecordViewButton record={i} title="Insurance details" onEdit={() => setEditing(i)} />
                        <RowActionsMenu
                          actions={[
                            { label: "View policy", icon: FileText, hidden: !i.policy_file_path, onClick: () => void openTransportFile(i.policy_file_path, "Policy copy").catch(() => toast.error("Could not open the policy copy")) },
                            { label: "Edit", icon: Edit2, onClick: () => setEditing(i) },
                            { label: "Delete", icon: Trash2, destructive: true, onClick: () => setDeleting(i) },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">No insurance records found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </RegisterCard>

      <InsuranceFormDialog
        open={addOpen} onOpenChange={setAddOpen} vehicles={vehicles} title="Add Insurance"
        onSubmit={async (p) => { try { await addMut.mutateAsync(p); toast.success("Insurance added"); return null; } catch (e) { return errorText(e, "Could not add"); } }}
      />
      <InsuranceFormDialog
        open={!!editing} initial={editing} vehicles={vehicles} onOpenChange={(o) => !o && setEditing(null)} title="Edit Insurance"
        onSubmit={async (p) => { if (!editing) return null; try { await updateMut.mutateAsync({ id: editing.id, p }); toast.success("Insurance updated"); setEditing(null); return null; } catch (e) { return errorText(e, "Could not update"); } }}
      />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete insurance record?</AlertDialogTitle>
            <AlertDialogDescription>{deleting && <span className="font-mono font-semibold text-foreground">{deleting.policy_number || vMap.get(deleting.vehicle_id)?.vehicle_number}</span>}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => { if (!deleting) return; try { await deleteMut.mutateAsync(deleting.id); toast.success("Deleted"); setDeleting(null); } catch (e) { toast.error(errorText(e, "Delete failed")); } }}
            >Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function InsuranceFormDialog({ open, onOpenChange, title, initial, vehicles, onSubmit }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string;
  initial?: Insurance | null; vehicles: VehicleOption[];
  onSubmit: (p: Omit<Insurance, "id">) => Promise<string | null>;
}) {
  const [vehicleId, setVehicleId] = useState("");
  const [engineNumber, setEngineNumber] = useState("");
  const [chassisNumber, setChassisNumber] = useState("");
  const [insuranceCompany, setInsuranceCompany] = useState("");
  const [policyNumber, setPolicyNumber] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [premiumAmount, setPremiumAmount] = useState("0");
  const [notes, setNotes] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  useResetOnOpen(open, () => {
    setVehicleId(initial?.vehicle_id ?? "");
    setEngineNumber(initial?.engine_number ?? "");
    setChassisNumber(initial?.chassis_number ?? "");
    setInsuranceCompany(initial?.insurance_company ?? "");
    setPolicyNumber(initial?.policy_number ?? "");
    setStartDate(initial?.start_date ?? "");
    setEndDate(initial?.end_date ?? "");
    setPremiumAmount(String(initial?.premium_amount ?? 0));
    setNotes(initial?.notes ?? "");
    setEnabled(initial?.enabled ?? true);
    setFile(null);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle><span className="inline-flex items-center gap-2"><ShieldCheck className="h-4 w-4" />{title}</span></DialogTitle>
          <DialogDescription>Insurance policy linked to a vehicle.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2 sm:grid-cols-2">
          <div className="grid gap-2 sm:col-span-2">
            <Label>Vehicle *</Label>
            <Select value={vehicleId} onValueChange={(v) => {
              setVehicleId(v);
              const veh = vehicles.find((x) => x.id === v);
              setEngineNumber(veh?.engine_number?.toUpperCase() ?? "");
              setChassisNumber(veh?.chassis_number?.toUpperCase() ?? "");
            }}>
              <SelectTrigger><SelectValue placeholder="Select vehicle" /></SelectTrigger>
              <SelectContent>{vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{v.vehicle_number}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-2"><Label>Engine Number</Label><Input value={engineNumber} onChange={(e) => setEngineNumber(e.target.value.toUpperCase())} /></div>
          <div className="grid gap-2"><Label>Chassis Number</Label><Input value={chassisNumber} onChange={(e) => setChassisNumber(e.target.value.toUpperCase())} /></div>
          <div className="grid gap-2"><Label>Insurance Company</Label><Input value={insuranceCompany} onChange={(e) => setInsuranceCompany(e.target.value)} placeholder="e.g. ICICI Lombard" /></div>
          <div className="grid gap-2"><Label>Policy Number</Label><Input value={policyNumber} onChange={(e) => setPolicyNumber(e.target.value)} /></div>
          <div className="grid gap-2"><Label>Start Date</Label><Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></div>
          <div className="grid gap-2"><Label>End Date</Label><Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></div>
          <div className="grid gap-2 sm:col-span-2"><Label>Premium Amount (₹)</Label><Input type="number" step="0.01" value={premiumAmount} onChange={(e) => setPremiumAmount(e.target.value)} /></div>
          <div className="grid gap-2 sm:col-span-2"><Label>Notes</Label><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} /></div>
          <div className="grid gap-2 sm:col-span-2">
            <Label>Policy copy (photo or PDF)</Label>
            <Input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <p className="text-xs text-muted-foreground">{initial?.policy_file_path ? "A copy is saved. Choose a file only to replace it." : "Kept privately; opens with a short-lived link."}</p>
          </div>
          <div className="modern-form-toggle sm:col-span-2">
            <div><div className="text-sm font-medium">Enabled</div></div>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button disabled={saving} onClick={async () => {
            if (!vehicleId) { toast.error("Choose the vehicle"); return; }
            setSaving(true);
            let policyPath = initial?.policy_file_path ?? "";
            if (file) {
              try { policyPath = await uploadTransportFile(file, "insurance-policy", { kind: "vehicle", vehicleId, folder: "insurance" }); }
              catch (e) { setSaving(false); toast.error(errorText(e, "Upload failed")); return; }
            }
            const err = await onSubmit({
              vehicle_id: vehicleId, engine_number: engineNumber, chassis_number: chassisNumber,
              insurance_company: insuranceCompany, policy_number: policyNumber,
              start_date: startDate || null, end_date: endDate || null,
              premium_amount: Number(premiumAmount) || 0, notes, enabled, policy_file_path: policyPath,
            });
            setSaving(false);
            if (err) toast.error(err); else onOpenChange(false);
          }}>{saving ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
