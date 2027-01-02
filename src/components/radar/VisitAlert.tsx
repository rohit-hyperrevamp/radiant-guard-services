import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MapPinned, PauseCircle } from "lucide-react";
import { toast } from "sonner";
import { RingScreen } from "@/components/RingScreen";
import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { Button } from "@/components/ui/button";
import { VisitReason } from "@/components/radar/VisitReason";
import { supabase } from "@/integrations/supabase/client";
import { useDutyLanguage } from "@/lib/duty-language";
import type { FieldVisitRequestPriority } from "@/lib/field-visit-requests";
import { errorText } from "@/lib/form-copy";
import { readImpersonation } from "@/lib/impersonation";
import { MY_NIGHT } from "@/lib/night-route";
import { useMyNightRoute } from "@/components/night/NightRouteAlert";
import { useMyWorkday } from "@/lib/my-workday";
import { onRing, PHONE_RING_EVENT, useSnooze } from "@/lib/phone-ring";
import { getCurrentPosition } from "@/lib/self-attendance";
import { answerVisitRequest, changeVisit, type VisitAnswer } from "@/lib/visit-flow";

type NewVisit = { id: string; priority: FieldVisitRequestPriority; reason: string; purpose: string; units: { name: string; client_address: string | null; customers: { name: string | null } | null } | null };
const KEY = ["my-new-visit-requests"] as const;
const siteOf = (v: NewVisit) => [v.units?.customers?.name, v.units?.name].filter(Boolean).join(" — ") || "Client site";

/** Opens the waiting visit request again ("Answer" on My visits). */
export const openVisitRequests = () => window.dispatchEvent(new CustomEvent(PHONE_RING_EVENT, { detail: "visit" }));

/** Field officers and operations managers: a manager or the control room sends them to a client. Full screen, rings on phones, Accept or Decline. */
export function VisitAlert({ manager = false }: { manager?: boolean }) {
  const me = useMyWorkday().data?.candidate_id;
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { t } = useDutyLanguage();
  const later = useSnooze();
  const [declining, setDeclining] = useState(false);
  const [held, setHeld] = useState<{ site: string; old: NonNullable<VisitAnswer["held"]> } | null>(null);
  const q = useQuery({
    queryKey: [...KEY, me], enabled: !!me, refetchInterval: 30_000, refetchOnWindowFocus: true, retry: false,
    queryFn: async (): Promise<NewVisit[]> => {
      const { data, error } = await supabase.from("field_visit_requests" as never).select("id,priority,reason,purpose,units(name,client_address,customers(name))")
        .eq("candidate_id", me!).eq("status", "pending").gte("created_at", new Date(Date.now() - 86_400_000).toISOString()).order("created_at", { ascending: false }).limit(5);
      if (error) throw error;
      return (data ?? []) as unknown as NewVisit[];
    },
  });
  const night = useMyNightRoute();
  const clear = later.clear;
  useEffect(() => onRing((k) => { if (k === "visit") { clear(); void qc.invalidateQueries({ queryKey: KEY }); } }), [qc, clear]);
  const visit = (q.data ?? []).find((v) => !later.snoozed(v.id));
  const go = () => {
    setHeld(null);
    for (const key of ["fo-fs-plan", "fo-fs-visits", "fo-fs-held", "fo-fs-requests", "fo-dashboard-visits-v2"]) void qc.invalidateQueries({ queryKey: [key] });
    void navigate({ to: "/admin/field-sense", search: { action: `go-${Date.now()}`, ...(manager ? { my: "1" } : {}) } as never });
  };
  const answer = useMutation({
    networkMode: "always", // offline: say so, never spin
    mutationFn: async (a: { visit: NewVisit; accept: boolean; reason?: string }) => {
      // The start point on the map; the answer never waits long for it.
      const pos = a.accept ? await Promise.race([getCurrentPosition().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 4_000))]) : null;
      return answerVisitRequest(a.visit.id, a.accept, a.reason, pos);
    },
    onSuccess: (res, a) => {
      qc.setQueryData<NewVisit[]>([...KEY, me], (l) => (l ?? []).filter((v) => v.id !== a.visit.id));
      setDeclining(false);
      if (!a.accept) { void qc.invalidateQueries({ queryKey: ["fo-fs-requests"] }); toast.success(t("visitDeclined")); }
      else if (res.night) { void qc.invalidateQueries({ queryKey: MY_NIGHT }); void navigate({ to: "/admin/field-sense/night-route" as never }); }
      else if (res.held) setHeld({ site: siteOf(a.visit), old: res.held });
      else { if (res.waiting) toast.success(t("visitWaits")); go(); }
    },
    onError: (e) => { toast.error(errorText(e, "Could not save. Try again.")); void qc.invalidateQueries({ queryKey: KEY }); },
  });
  const drop = useMutation({
    networkMode: "always", // offline: say so, never spin
    mutationFn: (h: NonNullable<typeof held>) => changeVisit(h.old.kind, h.old.id, "cancel", `Urgent visit: ${h.site}`),
    onSuccess: go,
    onError: (e) => toast.error(errorText(e, "Could not save. Try again.")),
  });
  if (readImpersonation()) return null;
  if (held) return (
    <RingScreen id={`held-${held.old.id}`} silent title={t("visitHeldTitle")} note={t("visitHeldNote")} icon={PauseCircle}
      actions={<>
        <Button size="lg" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={drop.isPending} onClick={go}>{t("visitKeepHold")}</Button>
        <Button size="lg" variant="outline" data-no-confirm="true" className="h-14 w-full rounded-full text-lg text-destructive" disabled={drop.isPending} onClick={() => drop.mutate(held)}>
          {drop.isPending && <Loader2 className="h-5 w-5 animate-spin" />}{t("visitDropOld")}
        </Button>
        <DutyLanguageSwitch className="mx-auto" />
      </>}>
      <p className="text-sm text-muted-foreground">{t("visitOnHold")}</p>
      <p className="break-words text-lg font-semibold">{held.old.site}</p>
      <p className="mt-3 text-sm text-muted-foreground">{t("visitGoingNow")}</p>
      <p className="break-words text-lg font-semibold">{held.site}</p>
    </RingScreen>
  );
  if (!visit) return null;
  const onNight = night.data?.status === "accepted" && night.data.stops.some((s) => s.request_id === visit.id);
  const busy = answer.isPending;
  return (
    <RingScreen key={visit.id} id={visit.id} title={t(visit.priority === "emergency" ? "visitUrgentTitle" : "visitNewTitle")} note={t(onNight ? "visitNightNote" : "visitNewNote")} icon={MapPinned}
      actions={declining ? (
        <VisitReason choices={[t("visitWhyFar"), t("visitWhyBusy"), t("visitWhyEmergency")]} required busy={busy} back={t("back")} submit={t("decline")}
          onBack={() => setDeclining(false)} onSubmit={(reason) => answer.mutate({ visit, accept: false, reason })} />
      ) : (
        <>
          <Button size="lg" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={busy} onClick={() => answer.mutate({ visit, accept: true })}>
            {busy && <Loader2 className="h-5 w-5 animate-spin" />}{t("visitAccept")}
          </Button>
          <Button size="lg" variant="outline" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={busy} onClick={() => setDeclining(true)}>{t("decline")}</Button>
          {/* Urgent: must be answered. */}
          {visit.priority !== "emergency" && <Button variant="ghost" className="h-11 rounded-full" disabled={busy} onClick={() => later.snooze(visit.id)}>{t("notNow")}</Button>}
          <DutyLanguageSwitch className="mx-auto" />
        </>
      )}>
      <p className="break-words text-lg font-semibold">{siteOf(visit)}</p>
      {visit.units?.client_address && <p className="mt-1 line-clamp-3 break-words text-sm text-muted-foreground">{visit.units.client_address}</p>}
      <p className="mt-2 text-sm font-semibold text-accent">{t(visit.purpose === "client_meeting" ? "visitKindMeeting" : "visitKindRegular")}</p>
      <p className="mt-2 whitespace-pre-line break-words text-base">“{visit.reason}”</p>
    </RingScreen>
  );
}
