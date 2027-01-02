import { useAssignedVehicle } from "@/lib/driver-vehicles";
import { FormField } from "@/components/FormField";
import { todayIST } from "@/lib/contract-renewals";
import { matchesSearch } from "@/lib/search-match";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useDeferredValue, useMemo, useState } from "react";
import { Download, Edit2, Plus, Trash2, Wind } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { proofExportChoice } from "@/lib/transport-history-pdf";
import { toast } from "sonner";
import { istAddDays } from "@/lib/dashboard-base";
import { EditButton, EditSwitch, useCanHere } from "@/components/EditControls";
import { ReadFailed } from "@/components/ReadFailed";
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
import { useResetOnOpen, useVehicleOptions, fmtDate } from "@/lib/vehicle-helpers";
import { useSessionState } from "@/lib/use-session-state";
import { TRANSPORT, openTransportFile, uploadTransportFile } from "@/lib/transport";
import { FileText } from "lucide-react";
import { errorText } from "@/lib/form-copy";
import { TransportCostTabs } from "@/components/transport/expenses/TransportCostTabs";

type StatusFilter = "all" | "expired" | "renewal" | "due" | "active";
const STATUS_VALUES: StatusFilter[] = ["all", "expired", "renewal", "due", "active"];

export const Route = createFileRoute("/admin/vehicles/pucs")({
  validateSearch: (search: Record<string, unknown>): { status: StatusFilter } => {
    const s = String(search.status ?? "all") as StatusFilter;
    return { status: STATUS_VALUES.includes(s) ? s : "all" };
  },
  component: PucManagerPage,
});

type Puc = {
  id: string;
  vehicle_id: string;
  puc_number: string;
  issuing_authority: string;
  issued_date: string | null;
  expiry_date: string | null;
  notes: string;
  enabled: boolean;
  certificate_file_path: string;
};

const QK = ["admin", "vehicle_pucs"] as const;
const NONE: Puc[] = [];
/** A refused change touches no row and gives no error: say so instead of "saved". */
function oneRow(data: unknown) {
  if (!(data as unknown[] | null)?.length) throw new Error("Nothing was changed. You may not have the right to do this, or the record was removed.");
}
const MODULE = "PUC";
const ENTITY = "vehicle_pucs";

function rowTo(r: Record<string, unknown>): Puc {
  return {
    id: String(r.id),
    vehicle_id: String(r.vehicle_id ?? ""),
    puc_number: String(r.puc_number ?? ""),
    issuing_authority: String(r.issuing_authority ?? ""),
    issued_date: (r.issued_date as string) ?? null,
    expiry_date: (r.expiry_date as string) ?? null,
    notes: String(r.notes ?? ""),
    enabled: Boolean(r.enabled ?? true),
    certificate_file_path: String(r.certificate_file_path ?? ""),
  };
}

function PucManagerPage() {
  const qc = useQueryClient();
  // Names come from every vehicle (history of removed ones too); pickers offer only those in use.
  const { data: allVehicles = [] } = useVehicleOptions({ includeRemoved: true });
  const vehicles = useMemo(() => allVehicles.filter((v) => v.enabled !== false), [allVehicles]);
  const vMap = useMemo(() => new Map(allVehicles.map((v) => [v.id, v])), [allVehicles]);

  const itemsQ = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<Puc[]> => {
      const { data, error } = await supabase
        .from("vehicle_pucs" as never)
        .select("id,vehicle_id,puc_number,issuing_authority,issued_date,expiry_date,notes,enabled,certificate_file_path")
        .order("expiry_date", { ascending: false });
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowTo);
    },
  });

  const items = itemsQ.data ?? NONE;
  const ready = !!itemsQ.data;
  const canEdit = useCanHere("edit");
  const canDelete = useCanHere("delete");

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  type Payload = Omit<Puc, "id">;
  const toRow = (p: Payload) => ({
    vehicle_id: p.vehicle_id,
    puc_number: p.puc_number.trim(),
    issuing_authority: p.issuing_authority.trim(),
    issued_date: p.issued_date || null,
    expiry_date: p.expiry_date || null,
    notes: p.notes.trim(),
    enabled: p.enabled,
    certificate_file_path: p.certificate_file_path || "",
  });

  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      if (!p.vehicle_id) throw new Error("Vehicle is required");
      const { error } = await supabase.from("vehicle_pucs" as never).insert(toRow(p) as never);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: p.puc_number || vMap.get(p.vehicle_id)?.vehicle_number || "PUC", details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });
  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      const { data, error } = await supabase.from("vehicle_pucs" as never).update(toRow(p) as never).eq("id", id).select("id");
      if (error) throw error;
      oneRow(data);
      void logActivity({ module: MODULE, action: "update", entityType: ENTITY, entityId: id, entityLabel: p.puc_number, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });
  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { data, error } = await supabase.from("vehicle_pucs" as never).update({ enabled } as never).eq("id", id).select("id");
      if (error) throw error;
      oneRow(data);
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, details: { enabled } });
    },
    onSuccess: invalidate,
  });
  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from("vehicle_pucs" as never).delete().eq("id", id).select("id");
      if (error) throw error;
      oneRow(data);
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });

  const [query, setQuery] = useSessionState("admin.vehicles.pucs:query", "");
  const [authorityFilter, setAuthorityFilter] = useSessionState<string>("admin.vehicles.pucs:authorityFilter", "all");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Puc | null>(null);
  const [deleting, setDeleting] = useState<Puc | null>(null);

  const authorityOptions = useMemo(() => {
    const s = new Set<string>();
    for (const i of items) { const c = i.issuing_authority.trim(); if (c) s.add(c); }
    return Array.from(s).sort();
  }, [items]);

  const { status } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const setStatus = (v: StatusFilter) => navigate({ search: { status: v }, replace: true });

  const today = todayIST();
  const in60 = istAddDays(today, 60);

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return items.filter((i) => {
      if (authorityFilter !== "all" && i.issuing_authority !== authorityFilter) return false;
      if (q) {
        const v = vMap.get(i.vehicle_id);
        const hit =
          matchesSearch(q, [i.puc_number, i.issuing_authority, v?.vehicle_number]);
        if (!hit) return false;
      }
      if (status === "all") return true;
      const end = i.expiry_date;
      const isExpired = !!end && end < today;
      const isRenewal = !!end && end >= today && end <= in60;
      if (status === "expired") return isExpired;
      if (status === "renewal") return isRenewal;
      if (status === "due") return isExpired || isRenewal;
      if (status === "active") return !isExpired;
      return true;
    });
  }, [items, deferredQuery, vMap, status, today, in60, authorityFilter]);

  const stats = useMemo(() => {
    let expired = 0, renewal = 0, active = 0;
    for (const i of items) {
      const end = i.expiry_date;
      const isExpired = !!end && end < today;
      const isRenewal = !!end && end >= today && end <= in60;
      if (isExpired) expired++;
      else if (isRenewal) renewal++;
      else if (end) active++;
    }
    return { total: items.length, expired, renewal, active };
  }, [items, today, in60]);

  return (
    <div>
      <PageHeader
        title={TRANSPORT.puc}
        description="Pollution Under Control certificates and their copies."
        crumbs={[{ label: TRANSPORT.module, to: "/admin/vehicles" }, { label: TRANSPORT.puc }]}
        actions={
          <>
            <Button variant="outline" className="rounded-full" disabled={filtered.length === 0} onClick={() => downloadCsv("vehicle-pucs", filtered.map((i) => {
              const v = vMap.get(i.vehicle_id);
              return {
                vehicle: v?.vehicle_number ?? "",
                expiry_date: i.expiry_date ?? "",
                enabled: i.enabled ? "Yes" : "No",
              };
            }), [
              { key: "vehicle", header: "Vehicle" },
              { key: "expiry_date", header: "Expires" },
              { key: "enabled", header: "Enabled" },
            ], proofExportChoice({
              title: TRANSPORT.puc, subtitle: `${filtered.length} certificates`, fileBase: "vehicle-pucs",
              head: ["Vehicle", "PUC No.", "Issued by", "Issued", "Expires"],
              rows: () => filtered.map((i) => {
                const vn = vMap.get(i.vehicle_id)?.vehicle_number ?? "-";
                return {
                  cells: [vn, i.puc_number || "-", i.issuing_authority || "-", i.issued_date ? fmtDate(i.issued_date) : "-", i.expiry_date ? fmtDate(i.expiry_date) : "-"],
                  caption: `${vn} · PUC ${i.puc_number || ""}`,
                  proofs: i.certificate_file_path ? [{ label: "Certificate", value: i.certificate_file_path }] : [],
                };
              }),
            }))}><Download className="mr-1.5 h-4 w-4" />Export</Button>
            <EditButton onClick={() => setAddOpen(true)} className="rounded-full"><Plus className="mr-1.5 h-4 w-4" />Add PUC</EditButton>
          </>
        }
        kpis={
          <>
            <PageStat label="Total PUCs" value={ready ? stats.total.toLocaleString("en-IN") : "—"} icon={Wind} onClick={() => setStatus("all")} active={status === "all"} />
            <PageStat label="Expired" value={ready ? stats.expired.toLocaleString("en-IN") : "—"} onClick={() => setStatus("expired")} active={status === "expired"} />
            <PageStat label="Renewal ≤60d" value={ready ? stats.renewal.toLocaleString("en-IN") : "—"} tone="warning" onClick={() => setStatus("renewal")} active={status === "renewal"} />
            <PageStat label="Active" value={ready ? stats.active.toLocaleString("en-IN") : "—"} tone="success" />
          </>
        }
      />

      <TransportCostTabs active="puc" />
      <RegisterCard
        title="PUC register"
        subtitle={`${stats.total.toLocaleString("en-IN")} certificates · ${stats.expired.toLocaleString("en-IN")} expired · ${stats.renewal.toLocaleString("en-IN")} due in 60 days`}
        tabs={
          <RegisterTabs
            label="PUC status"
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
          <Select value={authorityFilter} onValueChange={setAuthorityFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-56"><SelectValue placeholder="All authorities" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All authorities</SelectItem>
              {authorityOptions.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
            </SelectContent>
          </Select>
        }
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search by vehicle…" />}
        count={`${filtered.length.toLocaleString("en-IN")} ${filtered.length === 1 ? "record" : "records"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Vehicle", "Authority", "Expires", "Status", "Enabled", ""].map((h, idx) => (
                  <th key={h || idx} className="px-4 py-3 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((i) => {
                const v = vMap.get(i.vehicle_id);
                const isExpired = !!i.expiry_date && i.expiry_date < today;
                const isRenewal = !!i.expiry_date && !isExpired && i.expiry_date <= in60;
                const statusTone = isExpired
                  ? "bg-destructive/15 text-destructive"
                  : isRenewal
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";
                const statusLabel = isExpired ? "expired" : isRenewal ? "renewal" : "active";
                return (
                  <tr key={i.id} className="border-t border-border transition-colors hover:bg-secondary/60">
                    <td data-label="Vehicle" className="px-4 py-3">
                      <RegisterNameCell keepName name={v?.vehicle_number || "—"} secondary={i.puc_number ? `PUC ${i.puc_number}` : undefined} avatarText={v?.vehicle_number} />
                    </td>
                    <td data-label="Authority" className="px-4 py-3"><span className="block max-w-[14rem] truncate">{i.issuing_authority || "—"}</span></td>
                    <td data-label="Expires" className="px-4 py-3 whitespace-nowrap tabular-nums">
                      <span className={isExpired ? "text-destructive" : undefined}>{fmtDate(i.expiry_date)}</span>
                      <span className="block text-[12px] text-muted-foreground">issued {fmtDate(i.issued_date)}</span>
                    </td>
                    <td data-label="Status" className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] capitalize ${statusTone}`}>{statusLabel}</span></td>
                    <td data-label="Enabled" className="px-4 py-3">
                      <EditSwitch
                        checked={i.enabled}
                        aria-label={i.enabled ? "Disable PUC" : "Enable PUC"}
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
                        <RecordViewButton record={i} title="Puc details" onEdit={() => setEditing(i)} />
                        <RowActionsMenu
                          actions={[
                            { label: "View certificate", icon: FileText, hidden: !i.certificate_file_path, onClick: () => void openTransportFile(i.certificate_file_path, "PUC certificate").catch(() => toast.error("Could not open the certificate")) },
                            { label: "Edit", icon: Edit2, hidden: !canEdit, onClick: () => setEditing(i) },
                            { label: "Delete", icon: Trash2, hidden: !canDelete, destructive: true, onClick: () => setDeleting(i) },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{itemsQ.error ? <ReadFailed what="The PUC certificates" onRetry={() => void itemsQ.refetch()} /> : itemsQ.isLoading ? "Loading…" : "No PUC records found."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </RegisterCard>

      <PucFormDialog
        open={addOpen} onOpenChange={setAddOpen} vehicles={vehicles} title="Add PUC"
        onSubmit={async (p) => { try { await addMut.mutateAsync(p); toast.success("PUC added"); return null; } catch (e) { return errorText(e, "Could not add"); } }}
      />
      <PucFormDialog
        open={!!editing} initial={editing} vehicles={vehicles} onOpenChange={(o) => !o && setEditing(null)} title="Edit PUC"
        onSubmit={async (p) => { if (!editing) return null; try { await updateMut.mutateAsync({ id: editing.id, p }); toast.success("PUC updated"); setEditing(null); return null; } catch (e) { return errorText(e, "Could not update"); } }}
      />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete PUC record?</AlertDialogTitle>
            <AlertDialogDescription>{deleting && <span className="font-mono font-semibold text-foreground">{deleting.puc_number || vMap.get(deleting.vehicle_id)?.vehicle_number}</span>}</AlertDialogDescription>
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

function PucFormDialog({ open, onOpenChange, title, initial, vehicles, onSubmit }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string;
  initial?: Puc | null; vehicles: { id: string; vehicle_number: string; name: string }[];
  onSubmit: (p: Omit<Puc, "id">) => Promise<string | null>;
}) {
  const [vehicleId, setVehicleId] = useState("");
  const [pucNumber, setPucNumber] = useState("");
  const [issuingAuthority, setIssuingAuthority] = useState("");
  const [issuedDate, setIssuedDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [notes, setNotes] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState<File | null>(null);

  useResetOnOpen(open, () => {
    setVehicleId(initial?.vehicle_id ?? "");
    setPucNumber(initial?.puc_number ?? "");
    setIssuingAuthority(initial?.issuing_authority ?? "");
    setIssuedDate(initial?.issued_date ?? "");
    setExpiryDate(initial?.expiry_date ?? "");
    setNotes(initial?.notes ?? "");
    setEnabled(initial?.enabled ?? true);
    setFile(null);
  });
  useAssignedVehicle({ active: open && !initial, value: vehicleId, onChange: setVehicleId, options: vehicles });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle><span className="inline-flex items-center gap-2"><Wind className="h-4 w-4" />{title}</span></DialogTitle>
          <DialogDescription>Pollution Under Control certificate.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2 sm:grid-cols-2">
          <FormField label="Vehicle" required className="sm:col-span-2">
            <Select value={vehicleId} onValueChange={setVehicleId}>
              <SelectTrigger><SelectValue placeholder="Select vehicle" /></SelectTrigger>
              <SelectContent>{vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{v.vehicle_number}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Expiry Date"><Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} /></FormField>
          <FormField label="Notes" className="sm:col-span-2"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} /></FormField>
          <FormField label="Certificate copy (photo or PDF)" className="sm:col-span-2" hint={initial?.certificate_file_path ? "A copy is saved. Choose a file only to replace it." : "Kept privately; opens with a short-lived link."}>
            <Input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </FormField>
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
            let certPath = initial?.certificate_file_path ?? "";
            if (file) {
              try { certPath = await uploadTransportFile(file, "puc-certificate", { kind: "vehicle", vehicleId, folder: "puc" }); }
              catch (e) { setSaving(false); toast.error(errorText(e, "Upload failed")); return; }
            }
            const err = await onSubmit({
              vehicle_id: vehicleId, puc_number: pucNumber, issuing_authority: issuingAuthority,
              issued_date: issuedDate || null, expiry_date: expiryDate || null, notes, enabled, certificate_file_path: certPath,
            });
            setSaving(false);
            if (err) toast.error(err); else onOpenChange(false);
          }}>{saving ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
