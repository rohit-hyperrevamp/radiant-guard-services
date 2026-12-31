import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { DRIVER_VEHICLES_KEY, useDriverVehicles } from "@/lib/driver-vehicles";
import { errorText } from "@/lib/form-copy";
import { useVehicleOptions, vehicleLabel } from "@/lib/vehicle-helpers";

const STATUS = { pending: "Not accepted yet", accepted: "Accepted", declined: "Rejected" } as const;

/** Drivers register: the vehicle this driver keeps, with give / change / take back. */
export function DriverOwnVehicle({ driver, canEdit, nameOf }: { driver: { id: string; full_name: string }; canEdit: boolean; nameOf: (id: string) => string | undefined }) {
  const [open, setOpen] = useState(false);
  const row = useDriverVehicles().data?.find((r) => r.driver_id === driver.id);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {row ? (
          <span>{row.vehicle_number}
            <span className={row.status === "accepted" ? "block text-[12px] text-muted-foreground" : row.status === "declined" ? "block text-[12px] text-destructive" : "block text-[12px] text-warning"}>
              {STATUS[row.status]}{row.reason ? `: ${row.reason}` : ""}
            </span>
          </span>
        ) : <span className={canEdit ? "text-muted-foreground max-md:hidden" : "text-muted-foreground"}>None</span>}{" "}
        {canEdit && <Button size="sm" variant="outline" data-no-confirm="true" className="rounded-full" onClick={() => setOpen(true)}>{row ? "Change" : "Give vehicle"}</Button>}
      </div>
      {open && <GiveVehicleDialog driver={driver} current={row && row.status !== "declined" ? row.vehicle_id : ""} nameOf={nameOf} onClose={() => setOpen(false)} />}
    </>
  );
}

function GiveVehicleDialog({ driver, current, nameOf, onClose }: { driver: { id: string; full_name: string }; current: string; nameOf: (id: string) => string | undefined; onClose: () => void }) {
  const qc = useQueryClient();
  const [vehicleId, setVehicleId] = useState(current);
  const vehicles = useVehicleOptions().data ?? [];
  const taken = new Map((useDriverVehicles().data ?? []).filter((r) => r.status !== "declined" && r.driver_id !== driver.id).map((r) => [r.vehicle_id, r.driver_id]));
  const save = useMutation({
    mutationFn: async (vehicle: string | null) => {
      const { error } = await supabase.rpc("driver_vehicle_assign" as never, { _driver: driver.id, _vehicle: vehicle } as never);
      if (error) throw error;
    },
    onSuccess: (_v, vehicle) => {
      toast.success(vehicle ? "Vehicle given. The driver is asked to accept it" : "Vehicle taken back");
      void qc.invalidateQueries({ queryKey: DRIVER_VEHICLES_KEY });
      onClose();
    },
    onError: (e) => toast.error(errorText(e, "Could not save the vehicle")),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Vehicle for {driver.full_name}</DialogTitle>
          <DialogDescription>The driver keeps this vehicle until you change it. It is already chosen in the driver's fuel, expense and trip forms.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label>Vehicle</Label>
          <Select value={vehicleId} onValueChange={setVehicleId}>
            <SelectTrigger><SelectValue placeholder="Choose vehicle" /></SelectTrigger>
            <SelectContent>
              {vehicles.map((v) => (
                <SelectItem key={v.id} value={v.id} disabled={taken.has(v.id)}>{vehicleLabel(v)}{taken.has(v.id) ? ` · With ${nameOf(taken.get(v.id)!) ?? "another driver"}` : ""}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter className="gap-2">
          {current && <Button variant="outline" data-no-confirm="true" className="rounded-full text-destructive" disabled={save.isPending} onClick={() => save.mutate(null)}>Take back</Button>}
          <Button data-no-confirm="true" className="rounded-full" disabled={save.isPending || !vehicleId || vehicleId === current} onClick={() => save.mutate(vehicleId)}>{save.isPending ? "Saving…" : "Give vehicle"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
