// Insurance policy form, used on Transport → Expenses and on the insurance page.
import { useAssignedVehicle } from "@/lib/driver-vehicles";
import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { FormField } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useResetOnOpen, type VehicleOption } from "@/lib/vehicle-helpers";
import { uploadTransportFile } from "@/lib/transport";
import { errorText } from "@/lib/form-copy";

export type Insurance = {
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

/** The saved shape of a policy. */
export const insuranceRow = (p: Omit<Insurance, "id">) => ({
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

export function InsuranceFormDialog({ open, onOpenChange, title, initial, vehicles, onSubmit }: {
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
  useAssignedVehicle({ active: open && !initial, value: vehicleId, onChange: setVehicleId, options: vehicles });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle><span className="inline-flex items-center gap-2"><ShieldCheck className="h-4 w-4" />{title}</span></DialogTitle>
          <DialogDescription>Insurance policy linked to a vehicle.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2 sm:grid-cols-2">
          <FormField label="Vehicle" required className="sm:col-span-2">
            <Select value={vehicleId} onValueChange={(v) => {
              setVehicleId(v);
              const veh = vehicles.find((x) => x.id === v);
              setEngineNumber(veh?.engine_number?.toUpperCase() ?? "");
              setChassisNumber(veh?.chassis_number?.toUpperCase() ?? "");
            }}>
              <SelectTrigger><SelectValue placeholder="Select vehicle" /></SelectTrigger>
              <SelectContent>{vehicles.map((v) => <SelectItem key={v.id} value={v.id}>{v.vehicle_number}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Engine Number"><Input value={engineNumber} onChange={(e) => setEngineNumber(e.target.value.toUpperCase())} /></FormField>
          <FormField label="Chassis Number"><Input value={chassisNumber} onChange={(e) => setChassisNumber(e.target.value.toUpperCase())} /></FormField>
          <FormField label="Insurance Company"><Input value={insuranceCompany} onChange={(e) => setInsuranceCompany(e.target.value)} placeholder="Name on the policy" /></FormField>
          <FormField label="Policy Number"><Input value={policyNumber} onChange={(e) => setPolicyNumber(e.target.value)} /></FormField>
          <FormField label="Start Date"><Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></FormField>
          <FormField label="End Date"><Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></FormField>
          <FormField label="Premium Amount (₹)" className="sm:col-span-2"><Input type="number" step="0.01" value={premiumAmount} onChange={(e) => setPremiumAmount(e.target.value)} /></FormField>
          <FormField label="Notes" className="sm:col-span-2"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} /></FormField>
          <FormField label="Policy copy (photo or PDF)" className="sm:col-span-2" hint={initial?.policy_file_path ? "A copy is saved. Choose a file only to replace it." : "Kept privately; opens with a short-lived link."}>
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
            if (Number(premiumAmount) > 0 && !startDate) { toast.error("Enter the start date. The premium counts in Expenses on that day."); return; }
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
