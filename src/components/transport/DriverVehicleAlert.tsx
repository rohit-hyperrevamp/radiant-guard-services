import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Car, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { RingScreen } from "@/components/RingScreen";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { VisitReason } from "@/components/radar/VisitReason";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { DRIVER_VEHICLES_KEY, useDriverVehicles, VEHICLE_REJECT_REASONS } from "@/lib/driver-vehicles";
import { useDutyLanguage } from "@/lib/duty-language";
import { errorText } from "@/lib/form-copy";
import { readImpersonation } from "@/lib/impersonation";
import { useMyWorkday } from "@/lib/my-workday";
import { onRing, useSnooze } from "@/lib/phone-ring";

/** Drivers' phones: a vehicle given for good opens full screen and rings until it is accepted or rejected with a reason. */
export function DriverVehicleAlert() {
  const qc = useQueryClient();
  const { t } = useDutyLanguage();
  const wd = useMyWorkday().data;
  const me = wd?.candidate_id;
  const later = useSnooze();
  const [why, setWhy] = useState(false);
  const q = useDriverVehicles(!!me && wd?.role_key === "transport");
  const clear = later.clear;
  useEffect(() => onRing((k) => { if (k === "duty") { clear(); void qc.invalidateQueries({ queryKey: DRIVER_VEHICLES_KEY }); } }), [qc, clear]);
  const row = q.data?.find((x) => x.driver_id === me && x.status === "pending" && !later.snoozed(x.id));
  const answer = useMutation({
    networkMode: "always", // offline: say so, never spin
    mutationFn: async (reason: string | null) => {
      const { error } = await supabase.rpc("driver_vehicle_answer" as never, { _id: row!.id, _accept: reason === null, _reason: reason } as never);
      if (error) throw error;
    },
    onSuccess: (_v, reason) => {
      setWhy(false);
      toast.success(t(reason === null ? "vehicleAccepted" : "vehicleRejected"));
      void qc.invalidateQueries({ queryKey: DRIVER_VEHICLES_KEY });
      void qc.invalidateQueries({ queryKey: ["driver-vehicles"] });
    },
    onError: (e) => { toast.error(errorText(e, "Could not save. Try again.")); void qc.invalidateQueries({ queryKey: DRIVER_VEHICLES_KEY }); },
  });
  if (!row || readImpersonation()) return null;
  return (
    <RingScreen id={row.id} silent={why} icon={Car} title={t(why ? "vehicleWhy" : "vehicleNewTitle")} note={why ? undefined : t("vehicleNewNote")}
      actions={why ? (
        <VisitReason choices={VEHICLE_REJECT_REASONS} required busy={answer.isPending} submit={t("vehicleReject")} back={t("back")} onSubmit={(r) => answer.mutate(r)} onBack={() => setWhy(false)} />
      ) : (
        <>
          <Button size="lg" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={answer.isPending} onClick={() => answer.mutate(null)}>
            {answer.isPending && <Loader2 className="h-5 w-5 animate-spin" />}{t("vehicleAccept")}
          </Button>
          <Button size="lg" variant="outline" data-no-confirm="true" className="h-12 w-full rounded-full" disabled={answer.isPending} onClick={() => setWhy(true)}>{t("vehicleReject")}</Button>
          <Button variant="ghost" className="h-11 rounded-full" onClick={() => later.snooze(row.id)}>{t("notNow")}</Button>
          <DutyLanguageSwitch className="mx-auto" />
        </>
      )}>
      <p className="text-center text-2xl font-bold tracking-wide">{row.vehicle_number}</p>
      {row.vehicle_name && <p className="text-center text-sm text-muted-foreground">{row.vehicle_name}</p>}
    </RingScreen>
  );
}
