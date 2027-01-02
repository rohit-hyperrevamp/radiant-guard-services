import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, MoonStar, Siren } from "lucide-react";
import { toast } from "sonner";
import { RingScreen } from "@/components/RingScreen";
import { Button } from "@/components/ui/button";
import { VisitReason } from "@/components/radar/VisitReason";
import { errorText } from "@/lib/form-copy";
import { readImpersonation } from "@/lib/impersonation";
import { answerNightRoute, DECLINE_REASONS, fetchMyNightRoute, MY_NIGHT } from "@/lib/night-route";
import { onRing, useSnooze } from "@/lib/phone-ring";
import { istTimeLabel } from "@/lib/workday";

/** The officer's own night route, shared by the alert, the dashboard card and the page. */
export const useMyNightRoute = () => useQuery({ queryKey: MY_NIGHT, queryFn: fetchMyNightRoute, refetchInterval: (query) => (query.state.data?.status === "accepted" ? 10_000 : 30_000), refetchOnWindowFocus: true, retry: false });

/** Field officers: tonight's route to accept or decline, and an urgent site while on the route. Full screen, rings on phones. */
export function NightRouteAlert() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const later = useSnooze();
  const [declining, setDeclining] = useState(false);
  const q = useMyNightRoute();
  const clear = later.clear;
  useEffect(() => onRing((k) => { if (k === "night") { clear(); void qc.invalidateQueries({ queryKey: MY_NIGHT }); } }), [qc, clear]);
  const [seen, setSeen] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem("radiant.night.urgent") ?? "[]") as string[]; } catch { return []; } });
  const open = () => void navigate({ to: "/admin/field-sense/night-route" as never });
  const answer = useMutation({
    networkMode: "always", // offline: say so, never spin
    mutationFn: (a: { id: string; accept: boolean; reason?: string }) => answerNightRoute(a.id, a.accept, a.reason),
    onSuccess: (_d, a) => {
      setDeclining(false);
      toast.success(a.accept ? "Accepted. Here is your list." : "Declined. The control room has been told.");
      void qc.invalidateQueries({ queryKey: MY_NIGHT });
      if (a.accept) open();
    },
    onError: (e) => { toast.error(errorText(e, "Could not save. Try again.")); void qc.invalidateQueries({ queryKey: MY_NIGHT }); },
  });
  const r = q.data;
  if (!r || readImpersonation()) return null;
  if (r.status === "accepted") {
    // A visit asked by the control room rings with its own screen (VisitAlert).
    const s = r.stops.find((x) => x.urgent && x.status === "pending" && !seen.includes(x.id) && !x.mine && !x.request_id);
    if (!s) return null;
    const ok = () => { const next = [...seen, s.id].slice(-50); setSeen(next); try { localStorage.setItem("radiant.night.urgent", JSON.stringify(next)); } catch { /* shown again next time */ } open(); };
    return (
      <RingScreen id={s.id} title="Urgent: go here first" note="This site is now on top of your night route." icon={Siren}
        actions={<Button size="lg" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" onClick={ok}>OK, I am going</Button>}>
        <p className="break-words text-lg font-semibold">{s.site}</p>
        {s.address && <p className="mt-1 break-words text-sm text-muted-foreground">{s.address}</p>}
        <p className="mt-2 break-words text-base">“{s.urgent_reason}”</p>
      </RingScreen>
    );
  }
  if (r.status !== "sent" || later.snoozed(r.id)) return null;
  const busy = answer.isPending;
  return (
    <RingScreen id={r.id} title="Night route is assigned to you" note={`${r.route_name ? `${r.route_name} · ` : ""}${istTimeLabel(r.starts_at)} to ${istTimeLabel(r.ends_at)} · ${r.stops.length} sites`} icon={MoonStar}
      actions={declining ? (
        <VisitReason choices={DECLINE_REASONS} required busy={busy} back="Back" submit="Decline" onBack={() => setDeclining(false)} onSubmit={(reason) => answer.mutate({ id: r.id, accept: false, reason })} />
      ) : (
        <>
          <Button size="lg" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={busy} onClick={() => answer.mutate({ id: r.id, accept: true })}>{busy && <Loader2 className="h-5 w-5 animate-spin" />}Accept</Button>
          <Button size="lg" variant="outline" data-no-confirm="true" className="h-14 w-full rounded-full text-lg" disabled={busy} onClick={() => setDeclining(true)}>Decline</Button>
          <Button variant="ghost" className="h-11 rounded-full" disabled={busy} onClick={() => later.snooze(r.id)}>Not now</Button>
        </>
      )}>
      <ol className="space-y-2">
        {r.stops.map((s, i) => <li key={s.id} className="flex gap-2 text-[15px]"><span className="w-5 shrink-0 font-semibold tabular-nums text-muted-foreground">{i + 1}</span><span className="min-w-0 break-words font-medium">{s.site}{s.urgent && <b className="ml-1 text-destructive">Urgent</b>}</span></li>)}
      </ol>
    </RingScreen>
  );
}
