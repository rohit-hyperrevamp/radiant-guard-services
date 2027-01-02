import { ReadFailed } from "@/components/ReadFailed";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, Loader2, MapPin, Navigation, Siren } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { NightHistory, SiteSearch, StopLine, StopPreview } from "@/components/night/NightParts";
import { useMyNightRoute } from "@/components/night/NightRouteAlert";
import { SignaturePad } from "@/components/SignaturePad";
import { Input } from "@/components/ui/input";
import { VisitReason } from "@/components/radar/VisitReason";
import { captureVisitPhoto } from "@/lib/attendance-selfie";
import { uploadVisitProof } from "@/lib/field-visits";
import { errorText } from "@/lib/form-copy";
import { addUrgentSite, FEEDBACK_CHOICES, fetchNightHistory, finishNightRoute, metresAway, MY_NIGHT, nightProgress, pingNightRoute, placesLeft, sendNightProof, UNFINISHED_REASONS, URGENT_REASONS, type NightRoute, type NightStop } from "@/lib/night-route";
import { PHONE_RING_EVENT } from "@/lib/phone-ring";
import { formatDistance, getCurrentPosition } from "@/lib/self-attendance";
import { navigationUrl } from "@/lib/visit-flow";
import { istTimeLabel } from "@/lib/workday";
import { cn } from "@/lib/utils";

type Pos = Awaited<ReturnType<typeof getCurrentPosition>>;

/** Read the phone's place while the route runs, and share it with operations and the control room. */
function usePlace(route: NightRoute | null, running: boolean) {
  const [pos, setPos] = useState<Pos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = route?.id;
  useEffect(() => {
    if (!id || !running) return;
    let stop = false, busy = false;
    const read = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      try { const p = await getCurrentPosition(); if (!stop) { setPos(p); setError(null); void pingNightRoute(id, p).catch(() => undefined); } }
      catch (e) { if (!stop) setError(errorText(e, "Turn on location to complete a site.")); }
      finally { busy = false; }
    };
    void read();
    const t = window.setInterval(() => void read(), 15_000);
    document.addEventListener("visibilitychange", read);
    return () => { stop = true; window.clearInterval(t); document.removeEventListener("visibilitychange", read); };
  }, [id, running]);
  return { pos, error };
}

export function NightRouteOfficer({ candidateId, name }: { candidateId: string; name: string }) {
  const qc = useQueryClient();
  const q = useMyNightRoute();
  const r = q.data ?? null;
  const history = useQuery({ queryKey: ["night-history", candidateId], queryFn: () => fetchNightHistory(null) });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 20_000); return () => window.clearInterval(t); }, []);
  const started = !!r && r.status === "accepted" && now >= Date.parse(r.starts_at);
  const { pos, error } = usePlace(r, !!r && r.status === "accepted" && now >= Date.parse(r.starts_at) - 15 * 60_000);
  const [doing, setDoing] = useState<NightStop | null>(null);
  const [look, setLook] = useState<NightStop | null>(null);
  const [ending, setEnding] = useState(false);
  const [urgent, setUrgent] = useState(false);
  const refresh = () => { void qc.invalidateQueries({ queryKey: MY_NIGHT }); void qc.invalidateQueries({ queryKey: ["night-history"] }); };
  const finish = useMutation({
    mutationFn: (reason?: string) => finishNightRoute(r!.id, reason),
    onSuccess: () => { setEnding(false); refresh(); toast.success("Night route finished. The control room has been told."); },
    onError: (e) => toast.error(errorText(e, "Could not save. Try again.")),
  });
  const next = r?.stops.find((s) => s.status === "pending") ?? null;
  const p = r ? nightProgress(r) : null;
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : q.error && !q.data ? <ReadFailed what="Your night route" onRetry={() => void q.refetch()} /> : !r ? (
        <section className="rounded-[var(--r-card)] bg-card p-5"><h2 className="text-lg font-semibold">No night route now</h2><p className="mt-1 text-sm text-muted-foreground">When the control room gives you one, your phone rings and the sites show here. The night route is from 11 PM to 6 AM.</p></section>
      ) : r.reason_needed ? (
        <section className="space-y-3 rounded-[var(--r-card)] border border-destructive/40 bg-card p-5">
          <h2 className="text-lg font-semibold">Why were some sites not checked?</h2>
          <ul className="space-y-2">{r.stops.filter((s) => s.status === "missed").map((s, i) => <StopLine key={s.id} s={s} n={i + 1} />)}</ul>
          <VisitReason choices={UNFINISHED_REASONS} required busy={finish.isPending} back="Later" submit="Send reason" onBack={() => window.history.back()} onSubmit={(x) => finish.mutate(x)} />
        </section>
      ) : r.status === "sent" ? (
        <section className="rounded-[var(--r-card)] bg-card p-5"><h2 className="text-lg font-semibold">Night route is waiting for your answer</h2><Button className="mt-3 h-12 w-full rounded-full" onClick={() => window.dispatchEvent(new CustomEvent(PHONE_RING_EVENT, { detail: "night" }))}>Answer</Button></section>
      ) : (
        <>
          <section className="space-y-3 rounded-[var(--r-card)] bg-card p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div><h2 className="text-lg font-semibold">{started ? "Night route is running" : `Starts at ${istTimeLabel(r.starts_at)}`}</h2><p className="text-sm text-muted-foreground">{r.route_name ? `${r.route_name} · ` : ""}until {istTimeLabel(r.ends_at)}</p></div>
              <span className="rounded-full bg-secondary px-3 py-1 text-sm font-semibold tabular-nums">{p!.done} of {p!.all}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-success" style={{ width: `${p!.all ? (p!.done / p!.all) * 100 : 0}%` }} /></div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </section>
          {next && (
            <section className={cn("space-y-3 rounded-[var(--r-card)] border bg-card p-4 sm:p-5", next.urgent ? "border-destructive" : "border-accent")} aria-label="Next site">
              <div><p className={cn("text-sm font-semibold", next.urgent ? "text-destructive" : "text-accent")}>{next.urgent ? "Urgent: go here first" : "Next site"}</p>
                <h3 className="break-words text-lg font-semibold">{next.site}</h3>
                <p className="break-words text-sm text-muted-foreground">{next.address || next.code}</p>
                {next.urgent_reason && <p className="mt-1 text-[15px]">“{next.urgent_reason}”</p>}
                {next.places.length > 1 && <p className="mt-1 text-sm font-medium">{next.places.length} locations here, a photo at each one.</p>}</div>
              <div className="grid gap-2 sm:grid-cols-2">
                <a href={navigationUrl({ unit_name: next.site, address: next.address, latitude: next.lat, longitude: next.lng })} target="_blank" rel="noopener noreferrer" className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-border px-4 font-semibold"><Navigation className="h-5 w-5" /> Google Maps</a>
                <Button className="h-12 rounded-full text-base" disabled={!started} onClick={() => setDoing(next)}><MapPin className="mr-1.5 h-5 w-5" /> Complete this site</Button>
              </div>
            </section>
          )}
          <section className="rounded-[var(--r-card)] bg-card p-4 sm:p-5">
            <h3 className="mb-2 text-base font-semibold">All sites tonight</h3>
            <ul className="space-y-2">{r.stops.map((s, i) => <StopLine key={s.id} s={s} n={i + 1} onOpen={s.status === "done" ? () => setLook(s) : started && !(next?.request_id && !s.request_id) ? () => setDoing(s) : undefined} />)}</ul>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button variant="outline" className="h-11 rounded-full" onClick={() => setUrgent(true)}><Siren className="mr-1.5 h-4 w-4" /> Urgent site</Button>
              <Button variant="outline" className="h-11 rounded-full" disabled={finish.isPending} onClick={() => (next ? setEnding(true) : finish.mutate(undefined))}>Finish route</Button>
            </div>
          </section>
        </>
      )}
      <section><h3 className="mb-2 text-base font-semibold">Earlier nights</h3><NightHistory routes={history.data ?? []} loading={history.isLoading} /></section>
      {doing && r && <ProofDialog stop={r.stops.find((s) => s.id === doing.id) ?? doing} candidateId={candidateId} name={name} pos={pos} onClose={() => setDoing(null)} onSaved={(done) => { refresh(); if (done) setDoing(null); }} />}
      {look && <StopPreview stop={look} onClose={() => setLook(null)} />}
      {ending && (
        <Dialog open onOpenChange={(o) => !o && setEnding(false)}><DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Finish without all sites?</DialogTitle><DialogDescription>{p!.all - p!.done} sites are left. They come first on your next night. Tell why.</DialogDescription></DialogHeader>
          <VisitReason choices={UNFINISHED_REASONS} required busy={finish.isPending} back="Keep going" submit="Finish" onBack={() => setEnding(false)} onSubmit={(x) => finish.mutate(x)} />
        </DialogContent></Dialog>
      )}
      {urgent && r && <UrgentDialog route={r} onClose={() => setUrgent(false)} onSaved={() => { setUrgent(false); refresh(); }} />}
    </div>
  );
}

function ProofDialog({ stop, candidateId, name, pos, onClose, onSaved }: { stop: NightStop; candidateId: string; name: string; pos: Pos | null; onClose: () => void; onSaved: (done: boolean) => void }) {
  const left = placesLeft(stop);
  // Nearest open place first: at gate 2 the form is for gate 2.
  const best = useMemo(() => [...left].sort((a, b) => (metresAway(a, pos) ?? 0) - (metresAway(b, pos) ?? 0))[0] ?? null, [left, pos]);
  const [picked, setPicked] = useState<string | null>(null);
  const place = left.find((x) => x.id === picked) ?? best;
  const away = place ? metresAway(place, pos) : null;
  const [photo, setPhoto] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [taking, setTaking] = useState(false);
  // Asked by the control room: the client signs at the last place.
  const signed = !!stop.request_id && left.length <= 1;
  const [met, setMet] = useState("");
  const [sign, setSign] = useState("");
  const take = async () => {
    if (!pos || !place) return;
    setTaking(true);
    setPicked(place.id); // the photo belongs to this place, wherever the phone says we are next
    try { const s = await captureVisitPhoto({ name, site: place.name, geo: pos }); if (s) setPhoto(s.dataUrl); } catch (e) { toast.error(errorText(e, "The photo could not be taken")); } finally { setTaking(false); }
  };
  const save = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      const at = await getCurrentPosition();
      const path = await uploadVisitProof({ candidateId, visitId: stop.id, kind: "client", dataUrl: photo! });
      const signPath = signed ? await uploadVisitProof({ candidateId, visitId: stop.id, kind: "signature", dataUrl: sign }) : null;
      return sendNightProof({ stop: stop.id, place: place!.id, photo: path, feedback: text.trim(), lat: at.lat, lng: at.lng, accuracy: at.accuracy ?? null, sign: signPath, met: signed ? met : undefined });
    },
    onSuccess: (x) => { setPhoto(null); setText(""); setPicked(null); toast.success(x.done ? "Site complete" : `Saved. ${x.left} more ${x.left === 1 ? "location" : "locations"} at this site.`); onSaved(x.done); },
    onError: (e) => toast.error(errorText(e, "Could not save. Try again.")),
  });
  const need = [away !== 0 && "be at the place", !photo && "photo", !text.trim() && "feedback", signed && !met.trim() && "name of the person you met", signed && !sign && "their sign"].filter(Boolean);
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle className="pr-6">{stop.site}</DialogTitle><DialogDescription>{stop.places.length > 1 ? `Location ${stop.places.length - left.length + 1} of ${stop.places.length}` : "Photo and feedback"}</DialogDescription></DialogHeader>
        <div className="space-y-4">
          {left.length > 1 && <div className="flex flex-wrap gap-2">{left.map((x) => <button key={x.id} type="button" aria-pressed={x.id === place?.id} onClick={() => { setPicked(x.id); setPhoto(null); }} className={cn("min-h-11 rounded-full border px-4 text-sm font-medium", x.id === place?.id ? "border-accent bg-accent text-white" : "border-border")}>{x.name}</button>)}</div>}
          <p className={cn("rounded-2xl px-3 py-2.5 text-[15px] font-medium", away === 0 && place?.lat != null ? "bg-success/15 text-success" : "bg-amber-500/15 text-amber-800 dark:text-amber-200")}>{away == null ? "Finding your location…" : place && (place.lat == null || place.lng == null) ? "No location is saved for this place yet. Complete it only when you are there: where you stand is saved as its location." : away === 0 ? `You are at ${place?.name}` : `${place?.name} is ${formatDistance(away)} away. Go there to complete it.`}</p>
          {photo ? <button type="button" onClick={() => void take()} className="block w-full"><img src={photo} alt="Site" className="max-h-72 w-full rounded-2xl object-contain" /><span className="mt-1 block text-sm font-semibold text-accent">Take again</span></button>
            : <Button variant="outline" className="h-14 w-full rounded-2xl" disabled={taking || away !== 0} onClick={() => void take()}>{taking ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Camera className="mr-2 h-5 w-5" />} Take photo of the site</Button>}
          <div><p className="mb-2 text-sm font-semibold">Feedback</p>
            <div className="mb-2 flex flex-wrap gap-2">{FEEDBACK_CHOICES.map((c) => <button key={c} type="button" aria-pressed={text === c} onClick={() => setText(c)} className={cn("min-h-10 rounded-full border px-3 text-sm", text === c ? "border-accent bg-accent text-white" : "border-border")}>{c}</button>)}</div>
            <Textarea aria-label="Feedback" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Or write it yourself" className="text-base" /></div>
          {signed && <div className="space-y-3"><label className="block text-sm font-semibold">Who did you meet?<Input value={met} onChange={(e) => setMet(e.target.value)} placeholder="Name" className="mt-1 text-base font-normal" /></label><div><p className="mb-1 text-sm font-semibold">Their sign</p><SignaturePad value={sign} onChange={setSign} height={150} /></div></div>}
          {need.length > 0 && <p className="text-sm text-muted-foreground">Still needed: {need.join(", ")}</p>}
        </div>
        <DialogFooter><Button variant="ghost" disabled={save.isPending} onClick={onClose}>Not yet</Button><Button data-no-confirm="true" disabled={need.length > 0 || save.isPending} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{left.length > 1 ? "Save this location" : "Complete site"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** An urgent site goes to the top of the list, added by the officer, operations or the control room. */
export function UrgentDialog({ route, onClose, onSaved }: { route: NightRoute; onClose: () => void; onSaved: () => void }) {
  const [site, setSite] = useState<{ id: string; label: string } | null>(null);
  const save = useMutation({ mutationFn: (reason: string) => addUrgentSite(route.id, site!.id, reason), onSuccess: () => { toast.success("Added on top of the night route"); onSaved(); }, onError: (e) => toast.error(errorText(e, "Could not save. Try again.")) });
  const open = route.stops.filter((s) => s.status === "pending" && !s.urgent);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
      <DialogHeader><DialogTitle>Urgent site</DialogTitle><DialogDescription>{route.officer} goes there first.</DialogDescription></DialogHeader>
      {site ? (<><div className="flex items-center justify-between gap-2 rounded-2xl bg-secondary/60 p-3"><b className="min-w-0 break-words font-medium">{site.label}</b><Button variant="ghost" size="sm" onClick={() => setSite(null)}>Change</Button></div>
        <VisitReason choices={URGENT_REASONS} required busy={save.isPending} back="Back" submit="Send as urgent" onBack={onClose} onSubmit={(x) => save.mutate(x)} /></>)
        : (<div className="space-y-3"><SiteSearch skip={route.stops.filter((s) => s.status === "done").map((s) => s.unit_id)} onPick={setSite} />
          {open.length > 0 && <div><p className="mb-1 text-sm text-muted-foreground">Or one from the list</p>{open.map((s) => <button key={s.id} type="button" className="min-h-11 w-full rounded-xl px-3 text-left text-[15px] hover:bg-secondary" onClick={() => setSite({ id: s.unit_id, label: s.site })}>{s.site}</button>)}</div>}</div>)}
    </DialogContent></Dialog>
  );
}
