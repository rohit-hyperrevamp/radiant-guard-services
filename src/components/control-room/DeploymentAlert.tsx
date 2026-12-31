import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Siren } from "lucide-react";
import { toast } from "sonner";
import { RingScreen } from "@/components/RingScreen";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { VisitReason } from "@/components/radar/VisitReason";
import { Button } from "@/components/ui/button";
import { answerDeployment, deploymentWhen, fetchMyDeployments, guardsWord, MY_DEPLOYMENTS, type Deployment } from "@/lib/deployments";
import { useDutyLanguage } from "@/lib/duty-language";
import { errorText } from "@/lib/form-copy";
import { readImpersonation } from "@/lib/impersonation";
import { useMyWorkday } from "@/lib/my-workday";
import { onRing, useSnooze } from "@/lib/phone-ring";

export function useMyDeployments() {
  const me = useMyWorkday().data?.candidate_id;
  return useQuery({ queryKey: [MY_DEPLOYMENTS, me], enabled: !!me, queryFn: fetchMyDeployments, refetchInterval: 30_000, refetchOnWindowFocus: true, retry: false });
}

/** What is asked: client, how many guards, when, and the control room's own words. */
export function DeploymentFacts({ d }: { d: Deployment }) {
  const { t } = useDutyLanguage();
  return (
    <>
      <p className="break-words text-lg font-semibold">{d.site}</p>
      <p className="text-sm text-muted-foreground">{[d.unit_code, d.district, d.state].filter(Boolean).join(" · ")}</p>
      {d.address && <p className="mt-1 line-clamp-3 break-words text-sm text-muted-foreground">{d.address}</p>}
      <p className="mt-2 text-base font-semibold text-accent">{t("deployNeed").replace("{n}", guardsWord(d.people_needed))} · {deploymentWhen(d)}</p>
      <p className="mt-2 whitespace-pre-line break-words text-base">“{d.message}”</p>
      <p className="mt-2 text-sm text-muted-foreground">{t("deployFrom")}: {d.sent_by}</p>
    </>
  );
}

/** Anybody the control room sends to a client: full screen, rings on phones, Accept or refuse with a reason. */
export function DeploymentAlert() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { t } = useDutyLanguage();
  const later = useSnooze();
  const [refusing, setRefusing] = useState(false);
  const q = useMyDeployments();
  const clear = later.clear;
  useEffect(() => onRing((k) => { if (k === "duty") { clear(); void qc.invalidateQueries({ queryKey: [MY_DEPLOYMENTS] }); } }), [qc, clear]);
  const d = (q.data ?? []).find((x) => x.status === "sent" && !later.snoozed(x.id));
  const answer = useMutation({
    mutationFn: (a: { id: string; accept: boolean; reason?: string }) => answerDeployment(a.id, a.accept, a.reason),
    onSuccess: (_, a) => {
      setRefusing(false);
      void qc.invalidateQueries({ queryKey: [MY_DEPLOYMENTS] });
      if (a.accept) void navigate({ to: "/admin/deployment" });
      else toast.success(t("deployRefused"));
    },
    onError: (e) => { toast.error(errorText(e, "Could not save. Try again.")); void qc.invalidateQueries({ queryKey: [MY_DEPLOYMENTS] }); },
  });
  if (!d || readImpersonation()) return null;
  const busy = answer.isPending;
  return (
    <RingScreen key={d.id} id={d.id} title={t("deployTitle")} note={t("deployNote")} icon={Siren}
      actions={refusing ? (
        <VisitReason choices={[t("deployWhyNoGuard"), t("visitWhyFar"), t("visitWhyEmergency")]} required busy={busy} back={t("back")} submit={t("deployRefuse")}
          onBack={() => setRefusing(false)} onSubmit={(reason) => answer.mutate({ id: d.id, accept: false, reason })} />
      ) : (
        <>
          <Button size="lg" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={busy} onClick={() => answer.mutate({ id: d.id, accept: true })}>
            {busy && <Loader2 className="h-5 w-5 animate-spin" />}{t("deployAccept")}
          </Button>
          <Button size="lg" variant="outline" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={busy} onClick={() => setRefusing(true)}>{t("deployRefuse")}</Button>
          <Button variant="ghost" className="h-11 rounded-full" disabled={busy} onClick={() => later.snooze(d.id)}>{t("notNow")}</Button>
          <DutyLanguageSwitch className="mx-auto" />
        </>
      )}>
      <DeploymentFacts d={d} />
    </RingScreen>
  );
}
