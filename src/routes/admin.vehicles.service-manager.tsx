import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, NotebookPen, Plus, Wrench } from "lucide-react";
import { downloadCsv } from "@/lib/csv-export";
import { proofExportChoice } from "@/lib/transport-history-pdf";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSessionState } from "@/lib/use-session-state";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { matchesSearch } from "@/lib/search-match";
import { logActivity } from "@/lib/activity-log";
import { fmtDate, useVehicleOptions, vehicleLabel } from "@/lib/vehicle-helpers";
import { TRANSPORT, fetchVehicleOverview, indiaToday, rupees, serviceDue, uploadTransportFile, type VehicleOverview } from "@/lib/transport";
import { dueClass, viewFile } from "@/components/transport/VehicleFileDialog";
import { errorMessage } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/vehicles/service-manager")({
  head: () => ({ meta: [{ title: "Service History | Radiant Guard Services" }] }),
  component: ServiceHistoryPage,
});

type ServiceRecord = {
  id: string;
  vehicle_id: string;
  service_date: string;
  odometer_km: number;
  odometer_photo_path: string;
  workshop: string;
  cost: number;
  invoice_photo_path: string;
  work_done: string;
  notes: string;
  next_due_km: number | null;
  next_due_date: string | null;
};

const QK = ["transport", "vehicle-services"] as const;

function ServiceHistoryPage() {
  const session = useHasSupabaseSession();
  const qc = useQueryClient();
  const perms = useCurrentPermissions();
  const canEdit = perms.canSub("vehicles", "service_manager", "edit");
  // Names come from every vehicle (history of removed ones too); pickers offer only those in use.
  const vehiclesQ = useVehicleOptions({ includeRemoved: true });
  const vehicles = useMemo(() => (vehiclesQ.data ?? []).filter((v) => v.enabled !== false), [vehiclesQ.data]);
  const vMap = useMemo(() => new Map((vehiclesQ.data ?? []).map((v) => [v.id, v])), [vehiclesQ.data]);
  const [tab, setTab] = useSessionState<"records" | "due">("admin.vehicles.service:tab", "records");
  const [vehicleFilter, setVehicleFilter] = useSessionState("admin.vehicles.service:vehicle", "all");
  const [search, setSearch] = useSessionState("admin.vehicles.service:search", "");
  const deferred = useDeferredValue(search);
  const [adding, setAdding] = useState(false);
  const [noting, setNoting] = useState<ServiceRecord | null>(null);
  const today = indiaToday();

  const recordsQ = useQuery({
    queryKey: QK,
    enabled: session,
    queryFn: async (): Promise<ServiceRecord[]> => {
      const { data, error } = await supabase
        .from("vehicle_services" as never)
        .select("id,vehicle_id,service_date,odometer_km,odometer_photo_path,workshop,cost,invoice_photo_path,work_done,notes,next_due_km,next_due_date")
        .order("service_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return (data as unknown as ServiceRecord[]) ?? [];
    },
  });
  const overviewQ = useQuery({ queryKey: ["transport", "vehicle-overview"], enabled: session, queryFn: fetchVehicleOverview, staleTime: 60_000 });
  const overview = useMemo(() => new Map((overviewQ.data ?? []).map((o) => [o.id, o] as [string, VehicleOverview])), [overviewQ.data]);

  const records = recordsQ.data ?? [];
  const month = today.slice(0, 7);
  const dueRows = useMemo(() => vehicles
    .map((v) => { const o = overview.get(v.id); return { v, o, due: serviceDue(o?.latest_km, o?.next_due_km, o?.next_due_date, today) }; })
    .filter((r) => r.due.state === "expired" || r.due.state === "soon")
    .sort((a, b) => (a.due.state === b.due.state ? (a.due.kmLeft ?? 0) - (b.due.kmLeft ?? 0) : a.due.state === "expired" ? -1 : 1)), [vehicles, overview, today]);
  const overdue = dueRows.filter((r) => r.due.state === "expired").length;
  const thisMonth = records.filter((r) => r.service_date.startsWith(month));

  const shown = records.filter((r) => (vehicleFilter === "all" || r.vehicle_id === vehicleFilter)
    && matchesSearch(deferred, [vMap.get(r.vehicle_id)?.vehicle_number, vMap.get(r.vehicle_id)?.name, r.workshop, r.work_done, r.notes]));
  const shownDue = dueRows.filter((r) => (vehicleFilter === "all" || r.v.id === vehicleFilter) && matchesSearch(deferred, [r.v.vehicle_number, r.v.name]));

  return (
    <div className="space-y-4">
      <PageHeader
        title={TRANSPORT.service}
        description="Every service with odometer photo proof. Kept forever as proof."
        crumbs={[{ label: TRANSPORT.module, to: "/admin/vehicles" }, { label: TRANSPORT.service }]}
        primaryAction={canEdit ? { label: "Add service record", icon: Plus, onClick: () => setAdding(true) } : undefined}
        actions={perms.canExport("vehicles") ? (
          <Button variant="outline" className="rounded-full" disabled={shown.length === 0} onClick={() => downloadCsv("vehicle-services", shown.map((r) => ({
            vehicle: vMap.get(r.vehicle_id)?.vehicle_number ?? "", service_date: r.service_date, odometer_km: r.odometer_km,
            workshop: r.workshop, cost: r.cost, work_done: r.work_done, notes: r.notes,
            next_due_km: r.next_due_km ?? "", next_due_date: r.next_due_date ?? "",
          })), [
            { key: "vehicle", header: "Vehicle" }, { key: "service_date", header: "Service date" }, { key: "odometer_km", header: "Odometer km" },
            { key: "workshop", header: "Workshop" }, { key: "cost", header: "Cost" }, { key: "work_done", header: "Work done" },
            { key: "notes", header: "Notes" }, { key: "next_due_km", header: "Next due km" }, { key: "next_due_date", header: "Next due date" },
          ], proofExportChoice({
            title: TRANSPORT.service, subtitle: `${shown.length} service records`, fileBase: "vehicle-services",
            head: ["Vehicle", "Date", "Odometer", "Workshop", "Work done", "Cost"],
            rows: () => shown.map((r) => {
              const vn = vMap.get(r.vehicle_id)?.vehicle_number ?? "-";
              return {
                cells: [vn, fmtDate(r.service_date), `${r.odometer_km.toLocaleString("en-IN")} km`, r.workshop || "-", r.work_done || "-", rupees(r.cost)],
                caption: `${vn} · service ${fmtDate(r.service_date)}`,
                proofs: [
                  ...(r.odometer_photo_path ? [{ label: "Odometer photo", value: r.odometer_photo_path }] : []),
                  ...(r.invoice_photo_path ? [{ label: "Invoice", value: r.invoice_photo_path }] : []),
                ],
              };
            }),
          }))}><Download className="mr-1.5 h-4 w-4" />Export</Button>
        ) : undefined}
        kpis={
          <>
            <PageStat label="Overdue" value={overdue.toLocaleString("en-IN")} tone={overdue ? "destructive" : "default"} onClick={() => setTab("due")} />
            <PageStat label="Due soon" value={(dueRows.length - overdue).toLocaleString("en-IN")} tone="warning" onClick={() => setTab("due")} />
            <PageStat label="Serviced this month" value={thisMonth.length.toLocaleString("en-IN")} icon={Wrench} onClick={() => setTab("records")} />
            <PageStat label="Cost this month" value={rupees(thisMonth.reduce((t, r) => t + Number(r.cost || 0), 0))} />
          </>
        }
      />
      <RegisterCard
        title={tab === "records" ? "Service records" : "Vehicles due for service"}
        subtitle="Kept forever as proof — records cannot be deleted; add a note to correct."
        tabs={<RegisterTabs label="Service view" value={tab} onChange={(v) => setTab(v as "records" | "due")} items={[
          { value: "records", label: "All records", count: records.length },
          { value: "due", label: "Due soon", count: dueRows.length },
        ]} />}
        filters={
          <Select value={vehicleFilter} onValueChange={setVehicleFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-56"><SelectValue placeholder="All vehicles" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All vehicles</SelectItem>
              {vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{vehicleLabel(v)}</SelectItem>)}
            </SelectContent>
          </Select>
        }
        search={<RegisterSearch value={search} onChange={setSearch} placeholder="Search vehicle, workshop or work done" />}
        count={tab === "records" ? `${shown.length.toLocaleString("en-IN")} ${shown.length === 1 ? "record" : "records"}` : `${shownDue.length.toLocaleString("en-IN")} ${shownDue.length === 1 ? "vehicle" : "vehicles"}`}
      >
        <div className="overflow-x-auto">
          {tab === "records" ? (
            <table className="ios-table w-full text-left text-sm">
              <thead><tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Vehicle", "Service date", "Odometer", "Workshop · cost", "Work done", "Next due", ""].map((h, i) => <th key={h || i} className="px-4 py-3 font-medium">{h}</th>)}
              </tr></thead>
              <tbody>
                {shown.map((r) => {
                  const v = vMap.get(r.vehicle_id);
                  return (
                    <tr key={r.id} className="border-t border-border hover:bg-secondary/60">
                      <td data-label="Vehicle" className="px-4 py-3"><RegisterNameCell name={v?.vehicle_number ?? "Vehicle"} secondary={v?.name || undefined} /></td>
                      <td data-label="Service date" className="px-4 py-3 whitespace-nowrap tabular-nums">{fmtDate(r.service_date)}</td>
                      <td data-label="Odometer" className="px-4 py-3 whitespace-nowrap tabular-nums">{r.odometer_km.toLocaleString("en-IN")} km</td>
                      <td data-label="Workshop · cost" className="px-4 py-3">{r.workshop || "—"}<span className="block text-[12px] text-muted-foreground">{rupees(r.cost)}</span></td>
                      <td data-label="Work done" className="max-w-xs px-4 py-3 whitespace-pre-wrap">{r.work_done || "—"}{r.notes && <span className="block text-[12px] text-muted-foreground">{r.notes}</span>}</td>
                      <td data-label="Next due" className="px-4 py-3 whitespace-nowrap tabular-nums">{[r.next_due_km != null ? `${r.next_due_km.toLocaleString("en-IN")} km` : "", r.next_due_date ? fmtDate(r.next_due_date) : ""].filter(Boolean).join(" · ") || "—"}</td>
                      <td data-label="Actions" data-col="actions" className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <Button size="sm" variant="outline" className="rounded-full" onClick={() => viewFile(r.odometer_photo_path, "odometer photo")}>Odometer photo</Button>
                          <RowActionsMenu actions={[
                            { label: "View invoice", icon: FileText, hidden: !r.invoice_photo_path, onClick: () => viewFile(r.invoice_photo_path, "invoice") },
                            { label: "Add note", icon: NotebookPen, hidden: !canEdit, onClick: () => setNoting(r) },
                          ]} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {shown.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{recordsQ.isLoading ? "Loading…" : recordsQ.error ? "Service records could not be loaded." : "No service records yet."}</td></tr>}
              </tbody>
            </table>
          ) : (
            <table className="ios-table w-full text-left text-sm">
              <thead><tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Vehicle", "Odometer now", "Last service", "Next due", "Status"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}
              </tr></thead>
              <tbody>
                {shownDue.map(({ v, o, due }) => (
                  <tr key={v.id} className="border-t border-border hover:bg-secondary/60">
                    <td data-label="Vehicle" className="px-4 py-3"><RegisterNameCell name={v.vehicle_number} secondary={v.name || undefined} /></td>
                    <td data-label="Odometer now" className="px-4 py-3 tabular-nums">{o?.latest_km != null ? `${o.latest_km.toLocaleString("en-IN")} km` : "—"}</td>
                    <td data-label="Last service" className="px-4 py-3 tabular-nums">{o?.last_service_on ? `${fmtDate(o.last_service_on)} · ${o.last_service_km?.toLocaleString("en-IN")} km` : "—"}</td>
                    <td data-label="Next due" className="px-4 py-3 tabular-nums">{[o?.next_due_km != null ? `${o.next_due_km.toLocaleString("en-IN")} km` : "", o?.next_due_date ? fmtDate(o.next_due_date) : ""].filter(Boolean).join(" · ") || "—"}</td>
                    <td data-label="Status" className="px-4 py-3"><Badge variant="outline" className={dueClass(due.state)}>{due.state === "expired" ? "Overdue" : due.kmLeft != null ? `Due in ${due.kmLeft.toLocaleString("en-IN")} km` : `Due in ${due.daysLeft} days`}</Badge></td>
                  </tr>
                ))}
                {shownDue.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">No vehicle is due for service.</td></tr>}
              </tbody>
            </table>
          )}
        </div>
      </RegisterCard>
      {adding && <AddServiceDialog vehicles={vehicles} overview={overview} onClose={() => setAdding(false)} onSaved={() => { void qc.invalidateQueries({ queryKey: QK }); void qc.invalidateQueries({ queryKey: ["transport", "vehicle-overview"] }); }} />}
      {noting && <NoteDialog record={noting} label={vMap.get(noting.vehicle_id)?.vehicle_number ?? "Vehicle"} onClose={() => setNoting(null)} onSaved={() => void qc.invalidateQueries({ queryKey: QK })} />}
    </div>
  );
}

function AddServiceDialog({ vehicles, overview, onClose, onSaved }: {
  vehicles: Array<{ id: string; vehicle_number: string; name: string }>;
  overview: Map<string, VehicleOverview>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [vehicleId, setVehicleId] = useState("");
  const [date, setDate] = useState(indiaToday());
  const [km, setKm] = useState("");
  const [odoPhoto, setOdoPhoto] = useState<File | null>(null);
  const [workshop, setWorkshop] = useState("");
  const [cost, setCost] = useState("");
  const [invoice, setInvoice] = useState<File | null>(null);
  const [workDone, setWorkDone] = useState("");
  const [notes, setNotes] = useState("");
  const [nextKm, setNextKm] = useState("");
  const [nextDate, setNextDate] = useState("");
  const o = overview.get(vehicleId);
  const latest = o?.latest_km ?? null;
  const lower = latest != null && km !== "" && Number(km) < latest;

  const save = useMutation({
    mutationFn: async () => {
      if (!vehicleId) throw new Error("Choose the vehicle");
      if (!date) throw new Error("Enter the service date");
      if (!(Number(km) > 0)) throw new Error("Enter the odometer km");
      if (!odoPhoto) throw new Error("Add the odometer photo — it is the proof");
      if (nextKm && Number(nextKm) <= Number(km)) throw new Error("Next service km must be more than the odometer reading");
      // A pre-filled figure typed over (e.g. 50100 + 55250 → 5010055250) must not be saved.
      if (nextKm && Number(nextKm) - Number(km) > 100000) throw new Error("Next service km is more than 1,00,000 km ahead — check the number");
      const scope = { kind: "vehicle" as const, vehicleId, folder: "service" };
      const odoPath = await uploadTransportFile(odoPhoto, "odometer", scope);
      const invoicePath = invoice ? await uploadTransportFile(invoice, "invoice", scope) : "";
      const { error } = await supabase.from("vehicle_services" as never).insert({
        vehicle_id: vehicleId, service_date: date, odometer_km: Math.round(Number(km)), odometer_photo_path: odoPath,
        workshop: workshop.trim(), cost: Number(cost) || 0, invoice_photo_path: invoicePath, work_done: workDone.trim(), notes: notes.trim(),
        next_due_km: nextKm ? Math.round(Number(nextKm)) : null, next_due_date: nextDate || null,
      } as never);
      if (error) throw error;
      void logActivity({ module: "Service History", action: "create", entityType: "vehicle_services", entityLabel: vehicles.find((v) => v.id === vehicleId)?.vehicle_number ?? "", details: { service_date: date, odometer_km: Number(km), cost: Number(cost) || 0 } });
    },
    onSuccess: () => { toast.success("Service record saved"); onSaved(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add service record</DialogTitle>
          <DialogDescription>Saved records are kept forever as proof and cannot be deleted.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2 sm:col-span-2">
            <Label>Vehicle *</Label>
            <Select value={vehicleId} onValueChange={(v) => {
              setVehicleId(v);
              const ov = overview.get(v);
              if (!nextKm && ov?.latest_km != null && ov.service_interval_km) setNextKm(String(ov.latest_km + ov.service_interval_km));
            }}>
              <SelectTrigger><SelectValue placeholder="Choose vehicle" /></SelectTrigger>
              <SelectContent>{vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{vehicleLabel(v)}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="grid gap-2"><Label>Service date *</Label><Input type="date" max={indiaToday()} value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="grid gap-2">
            <Label>Odometer km *</Label>
            <Input inputMode="numeric" value={km} onChange={(e) => {
              setKm(e.target.value.replace(/\D/g, ""));
              const ov = overview.get(vehicleId);
              if (ov?.service_interval_km && e.target.value) setNextKm(String(Number(e.target.value.replace(/\D/g, "")) + ov.service_interval_km));
            }} />
            {latest != null && <p className={lower ? "text-xs text-warning" : "text-xs text-muted-foreground"}>{lower ? `Lower than the last reading (${latest.toLocaleString("en-IN")} km) — check the number.` : `Last reading ${latest.toLocaleString("en-IN")} km`}</p>}
          </div>
          <div className="grid gap-2 sm:col-span-2"><Label>Odometer photo * (proof)</Label><Input type="file" accept="image/*" capture="environment" onChange={(e) => setOdoPhoto(e.target.files?.[0] ?? null)} /></div>
          <div className="grid gap-2"><Label>Workshop</Label><Input value={workshop} onChange={(e) => setWorkshop(e.target.value)} /></div>
          <div className="grid gap-2"><Label>Cost (₹)</Label><Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></div>
          <div className="grid gap-2 sm:col-span-2"><Label>Invoice photo (optional)</Label><Input type="file" accept="image/*,application/pdf" onChange={(e) => setInvoice(e.target.files?.[0] ?? null)} /></div>
          <div className="grid gap-2 sm:col-span-2"><Label>Work done</Label><Textarea rows={2} value={workDone} onChange={(e) => setWorkDone(e.target.value)} placeholder="e.g. Oil change, brake pads" /></div>
          <div className="grid gap-2"><Label>Next service at km</Label><Input inputMode="numeric" value={nextKm} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setNextKm(e.target.value.replace(/\D/g, ""))} /></div>
          <div className="grid gap-2"><Label>Next service by date</Label><Input type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} /></div>
          <div className="grid gap-2 sm:col-span-2"><Label>Notes</Label><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save record"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NoteDialog({ record, label, onClose, onSaved }: { record: ServiceRecord; label: string; onClose: () => void; onSaved: () => void }) {
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: async () => {
      if (!note.trim()) throw new Error("Write the note");
      const stamp = new Date().toLocaleDateString("en-IN");
      const next = [record.notes, `${stamp}: ${note.trim()}`].filter(Boolean).join("\n");
      const { error } = await supabase.from("vehicle_services" as never).update({ notes: next } as never).eq("id", record.id);
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Note added"); onSaved(); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add note · {label}</DialogTitle>
          <DialogDescription>Service on {fmtDate(record.service_date)}. The saved proof stays as it is.</DialogDescription>
        </DialogHeader>
        {record.notes && <p className="whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">{record.notes}</p>}
        <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Cost was ₹200 less — workshop refund" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? "Saving…" : "Add note"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
