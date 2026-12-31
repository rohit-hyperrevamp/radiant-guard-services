// "Add service record" form, used on Transport → Expenses and on the service history page.
import { useAssignedVehicle } from "@/lib/driver-vehicles";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { FormField } from "@/components/FormField";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { logActivity } from "@/lib/activity-log";
import { vehicleLabel } from "@/lib/vehicle-helpers";
import { indiaToday, uploadTransportFile, type VehicleOverview } from "@/lib/transport";
import { errorMessage } from "@/lib/form-copy";

export function AddServiceDialog({ vehicles, overview, onClose, onSaved }: {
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
  useAssignedVehicle({ active: true, value: vehicleId, onChange: setVehicleId, options: vehicles });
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
          <FormField label="Vehicle" required className="sm:col-span-2">
            <Select value={vehicleId} onValueChange={(v) => {
              setVehicleId(v);
              const ov = overview.get(v);
              if (!nextKm && ov?.latest_km != null && ov.service_interval_km) setNextKm(String(ov.latest_km + ov.service_interval_km));
            }}>
              <SelectTrigger><SelectValue placeholder="Choose vehicle" /></SelectTrigger>
              <SelectContent>{vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{vehicleLabel(v)}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Service date" required><Input type="date" max={indiaToday()} value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
          <FormField label="Odometer km" required>
            <Input inputMode="numeric" value={km} onChange={(e) => {
              setKm(e.target.value.replace(/\D/g, ""));
              const ov = overview.get(vehicleId);
              if (ov?.service_interval_km && e.target.value) setNextKm(String(Number(e.target.value.replace(/\D/g, "")) + ov.service_interval_km));
            }} />
            {latest != null && <p className={lower ? "text-xs text-warning" : "text-xs text-muted-foreground"}>{lower ? `Lower than the last reading (${latest.toLocaleString("en-IN")} km) — check the number.` : `Last reading ${latest.toLocaleString("en-IN")} km`}</p>}
          </FormField>
          <FormField label="Odometer photo * (proof)" className="sm:col-span-2"><Input type="file" accept="image/*" capture="environment" onChange={(e) => setOdoPhoto(e.target.files?.[0] ?? null)} /></FormField>
          <FormField label="Workshop"><Input value={workshop} onChange={(e) => setWorkshop(e.target.value)} /></FormField>
          <FormField label="Cost (₹)"><Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></FormField>
          <FormField label="Invoice photo" optional className="sm:col-span-2"><Input type="file" accept="image/*,application/pdf" onChange={(e) => setInvoice(e.target.files?.[0] ?? null)} /></FormField>
          <FormField label="Work done" className="sm:col-span-2"><Textarea rows={2} value={workDone} onChange={(e) => setWorkDone(e.target.value)} placeholder="e.g. Oil change, brake pads" /></FormField>
          <FormField label="Next service at km"><Input inputMode="numeric" value={nextKm} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setNextKm(e.target.value.replace(/\D/g, ""))} /></FormField>
          <FormField label="Next service by date"><Input type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} /></FormField>
          <FormField label="Notes" className="sm:col-span-2"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></FormField>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save record"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
