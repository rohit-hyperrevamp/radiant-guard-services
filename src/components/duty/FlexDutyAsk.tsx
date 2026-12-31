import { useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, LogOut, Timer } from "lucide-react";
import { toast } from "sonner";
import { RingScreen } from "@/components/RingScreen";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useDutyLanguage } from "@/lib/duty-language";
import { flexAsk, flexDutyKey, flexOvertimeMs, flexWorkedMs, type FlexDuty } from "@/lib/flex-duty";
import { errorText } from "@/lib/form-copy";
import { onRing } from "@/lib/phone-ring";
import { formatHoursMinutes, istTimeLabel } from "@/lib/workday";

/** Full screen, rings: "End duty or continue?" at the end of the regular duty, then every hour of overtime. */
export function FlexDutyAsk({ candidateId, flex, now, ending, onEnd }: { candidateId: string; flex: FlexDuty | null; now: number; ending: boolean; onEnd: () => void }) {
  const qc = useQueryClient();
  const { lang, t } = useDutyLanguage();
  useEffect(() => onRing((k) => { if (k === "end") void qc.invalidateQueries({ queryKey: flexDutyKey(candidateId) }); }), [qc, candidateId]);
  const go = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("flex_duty_continue" as never);
      if (error) throw error;
      return data as unknown as FlexDuty;
    },
    onSuccess: (f) => { qc.setQueryData(flexDutyKey(candidateId), f); toast.success(t("flexContinued")); },
    onError: (e) => { toast.error(errorText(e, "Could not save. Try again.")); void qc.invalidateQueries({ queryKey: flexDutyKey(candidateId) }); void qc.invalidateQueries({ queryKey: ["self-attendance-today"] }); },
  });
  const ask = flexAsk(flex, now);
  if (!ask || !flex || ending) return null;
  const over = ask.kind === "overtime";
  return (
    <RingScreen id={ask.id} icon={Timer} title={t(over ? "flexOtTitle" : "flexEndTitle")}
      note={t(over ? "flexOtNote" : "flexEndNote", { time: istTimeLabel(flex.ot_confirmed_at ?? flex.regular_end_at ?? now) })}
      actions={
        <>
          <Button size="lg" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={go.isPending} onClick={() => go.mutate()}>
            {go.isPending && <Loader2 className="h-5 w-5 animate-spin" />}{t(over ? "flexContinueOt" : "flexContinue")}
          </Button>
          <Button size="lg" variant="outline" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={go.isPending} onClick={onEnd}>
            <LogOut className="h-5 w-5" />{t("endDuty")}
          </Button>
          <DutyLanguageSwitch className="mx-auto" />
        </>
      }>
      <div className="grid grid-cols-2 gap-2 text-center">
        <div><p className="text-xs text-muted-foreground">{t("workingToday")}</p><p className="text-xl font-bold tabular-nums">{formatHoursMinutes(flexWorkedMs(flex, now), lang)}</p></div>
        <div><p className="text-xs text-muted-foreground">OT</p><p className="text-xl font-bold tabular-nums">{formatHoursMinutes(flexOvertimeMs(flex, now), lang)}</p></div>
      </div>
    </RingScreen>
  );
}
