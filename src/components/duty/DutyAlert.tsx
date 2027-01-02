import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { DutyScreen, dutyScreens, useMyDuties } from "@/components/duty/my-duties";
import { useDutyLanguage } from "@/lib/duty-language";
import { onRing, useRing } from "@/lib/phone-ring";
import { MY_PENDING_QK } from "@/lib/my-pending";
import { MY_DUTIES_KEY, respondDuty, type DutyRow } from "@/lib/duty-assignments";

/**
 * New-duty notice (owner 16-Dec): when a field officer sends this person a duty, a full-screen celebration
 * opens — "You are assigned to a new unit" with date(s), site, address (Maps), shift, start time, hours,
 * role and who sent it — with Accept / Decline (reason list + note). Polled every 60 s and on focus.
 * Every duty stays in "My duties" (`MyDutiesCard`) to open again later.
 */
export function DutyAlert() {
  dutyScreens.useReady();
  const { t } = useDutyLanguage();
  const qc = useQueryClient();
  const q = useMyDuties();
  const [later, setLater] = useState<string[]>([]);
  const [accepted, setAccepted] = useState<DutyRow | null>(null);
  const duty = (q.data ?? []).find((d) => d.status === "pending" && !later.includes(d.id)) ?? null;
  useRing(!!duty && !accepted, duty?.id);
  useEffect(() => onRing((k) => { if (k === "duty") { setLater([]); void qc.invalidateQueries({ queryKey: MY_DUTIES_KEY }); } }), [qc]);

  const answer = useMutation({
    networkMode: "always", // offline: say so, never spin
    mutationFn: (a: { accept: boolean; reason?: string; note?: string }) => respondDuty(duty!.id, a.accept, a.reason, a.note),
    onSuccess: (_v, a) => {
      if (a.accept && duty) setAccepted({ ...duty, status: "accepted" });
      else toast.success(t("sentBack"));
      void qc.invalidateQueries({ queryKey: MY_DUTIES_KEY });
      void qc.invalidateQueries({ queryKey: MY_PENDING_QK });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (accepted) return <DutyScreen duty={accepted} mode="accepted" onClose={() => setAccepted(null)} />;
  if (!duty) return null;
  return (
    <DutyScreen
      key={duty.id}
      duty={duty}
      mode="new"
      busy={answer.isPending}
      onAccept={() => answer.mutate({ accept: true })}
      onDecline={(reason, note) => answer.mutate({ accept: false, reason, note })}
      onLater={() => setLater((l) => [...l, duty.id])}
    />
  );
}
