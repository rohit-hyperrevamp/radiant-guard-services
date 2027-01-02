import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CheckCircle2, Loader2, MapPin, Minus, Plus, Siren, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { ClientSearch } from "@/components/control-room/ClientSearch";
import { chip, PeoplePicker } from "@/components/control-room/PeoplePicker";
import { FormField } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DAY_STATE_LABEL, DEPLOYMENTS, dutyOver, fetchControlClient, requestDeployment, shiftTimes, VISITS_ASKED, type ClientPerson, type DeployLine, type Deployment } from "@/lib/deployments";
import { createFieldVisitRequest } from "@/lib/field-visit-requests";
import { errorText } from "@/lib/form-copy";
import { mapUrl, placeFromText, type LatLng } from "@/lib/map-link";
import { resolveMapLink } from "@/lib/map-link.functions";
import { cn } from "@/lib/utils";
import { indiaDate } from "@/lib/work-location";

/** Same roles as visit_request_send and the phone alert (VisitAlert). */
const VISITORS = new Set(["field_officer", "operations_manager"]);

export type RequestKind = "urgent" | "deploy";
export type RequestStart = { unit?: string | null; person?: string | null; kind?: RequestKind | null; /** Refused or not answered: the same request goes to somebody else. */ again?: Deployment | null };

const URGENT = ["There is a fight at the site", "The client is angry", "A guard is missing", "Theft or damage at the site", "Accident or someone is hurt", "The client wants to meet today"];
const ASKED = [{ key: "call", label: "Phone call" }, { key: "email", label: "Email" }, { key: "other", label: "Other" }] as const;
const lineKey = (l: Pick<DeployLine, "designation_id" | "hours">) => `${l.designation_id}|${l.hours}`;

/** The control room asks an officer or a manager: go there now, or put people there for some days. */
export function RaiseRequestDialog({ start, onClose }: { start: RequestStart | null; onClose: () => void }) {
  return (
    <Dialog open={!!start} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">{start && <RequestForm key={`${start.unit}${start.person}${start.again?.id}`} start={start} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function RequestForm({ start, onClose }: { start: RequestStart; onClose: () => void }) {
  const qc = useQueryClient();
  const again = start.again ?? null;
  const today = indiaDate();
  const [unit, setUnit] = useState<string | null>(again?.unit_id ?? start.unit ?? null);
  const [kind, setKind] = useState<RequestKind | null>(again ? "deploy" : start.kind ?? null);
  const [person, setPerson] = useState<{ id: string; name: string; role_key?: string; has_app?: boolean } | null>(null);
  const [other, setOther] = useState(!!again);
  const [message, setMessage] = useState(again?.message ?? "");
  const [spot, setSpot] = useState("");
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries((again?.lines ?? []).map((l) => [lineKey(l), l.qty])));
  const [from, setFrom] = useState(again && again.start_date > today ? again.start_date : today);
  const [to, setTo] = useState(again && again.end_date > today ? again.end_date : today);
  const [time, setTime] = useState({ start: again?.start_time ?? "", end: again?.end_time ?? "" });
  const [asked, setAsked] = useState<string>(again?.asked_by ?? "call");
  const [away, setAway] = useState(!!again?.place);
  const [place, setPlace] = useState({ name: again?.place ?? "", address: again?.place ? again.address ?? "" : "" });
  const [map, setMap] = useState(again?.place && again.lat != null ? `${again.lat}, ${again.lng}` : "");
  const key = useRef(crypto.randomUUID());
  const chosenFor = useRef<string | null>(null);

  const q = useQuery({ queryKey: ["control-client", unit], enabled: !!unit, staleTime: 30_000, queryFn: () => fetchControlClient(unit!) });
  const c = q.data;
  // An urgent visit rings only on the phones of field officers and operations managers.
  const cannotVisit = (p: { role_key?: string }) => kind === "urgent" && !!p.role_key && !VISITORS.has(p.role_key) ? "Gets no visit alert. Please call" : null;
  const team: ClientPerson[] = c ? [...c.officers, ...c.managers] : [];
  // The officer or manager pressed on the client page is already chosen; with only one officer there is nothing to choose.
  useEffect(() => {
    if (!c || again || chosenFor.current === c.id) return;
    chosenFor.current = c.id; // once per client: later the choice is the user's
    const first = [...c.officers, ...c.managers].find((p) => p.id === start.person) ?? (c.officers.length === 1 ? c.officers[0] : undefined);
    if (first) setPerson(first); else if (!c.officers.length && !c.managers.length) setOther(true);
  }, [c, again, start.person]);

  const typed = placeFromText(map);
  const link = !typed ? mapUrl(map)?.href ?? null : null;
  const found = useQuery({ queryKey: ["map-link", link], enabled: away && !!link, staleTime: Infinity, retry: 1, queryFn: () => resolveMapLink({ data: { link: link! } }) });
  const point: LatLng | null = typed ?? found.data ?? null;

  const lines: DeployLine[] = (c?.roles ?? []).filter((r) => (qty[lineKey(r)] ?? 0) > 0).map((r) => ({ ...r, qty: qty[lineKey(r)]! }));
  const people = lines.reduce((n, l) => n + l.qty, 0);
  const hours = lines[0]?.hours ?? c?.roles[0]?.hours ?? 8;
  const text = message.trim();
  const missing = !c ? "Choose the client" : !kind ? "Choose what is needed" : kind === "deploy" && !people ? "Choose how many people"
    : kind === "deploy" && (!from || from < today || to < from) ? "Check the dates" : kind === "deploy" && (!time.start || !time.end) ? "Choose the duty time"
    : kind === "deploy" && dutyOver(from, time.start, time.end, today, new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })) ? "This duty time is already over today. Change the first day or the time"
    : kind === "deploy" && away && !place.name.trim() ? "Write the name of the place" : kind === "deploy" && away && !point ? "Add the map location" : text.length < 3 ? (kind === "urgent" ? "Choose or write the reason" : "Write a message") : !person || cannotVisit(person) ? "Choose who should go" : "";

  const send = useMutation({
    mutationFn: async () => {
      if (kind === "urgent") {
        // A client meeting: photo, feedback and the client's sign are asked before the visit can be closed.
        await createFieldVisitRequest({ candidateId: person!.id, unitId: c!.id, priority: "emergency", purpose: "client_meeting", reason: [text, spot.trim() && `Where: ${spot.trim()}`].filter(Boolean).join("\n"), unitLabel: c!.name });
        return { has_app: person!.has_app !== false };
      }
      return requestDeployment({ candidate: person!.id, unit: c!.id, lines, from, to, start: time.start, end: time.end, asked_by: asked, message: text, replaces: again?.id, request_key: key.current,
        place: away ? { name: place.name.trim(), address: place.address.trim(), ...point! } : null });
    },
    onSuccess: (r) => {
      for (const k of [DEPLOYMENTS, VISITS_ASKED, "control-client"]) void qc.invalidateQueries({ queryKey: [k] });
      if (r.has_app) toast.success(`Sent to ${person!.name}. The phone is ringing.`);
      else toast.warning(`Saved, but ${person!.name} has no phone app signed in. Please also call.`, { duration: 10_000 });
      onClose();
    },
    onError: (e) => toast.error(errorText(e, "Could not send. Try again.")),
  });
  const step = (k: string, by: number) => setQty((v) => ({ ...v, [k]: Math.min(50, Math.max(0, (v[k] ?? 0) + by)) }));

  return (
    <form className="grid min-w-0 grid-cols-1 gap-5" onSubmit={(e) => { e.preventDefault(); if (!missing) send.mutate(); }}>
      <DialogHeader>
        <DialogTitle>{again ? "Send to someone else" : "Raise a request"}</DialogTitle>
        <DialogDescription>{again ? `${again.name} ${again.status === "declined" ? "refused" : "did not answer"}. Choose somebody else.` : "The phone rings with a full-screen alert that must be answered."}</DialogDescription>
      </DialogHeader>

      {!unit ? <ClientSearch autoFocus onPick={(s) => setUnit(s.id)} /> : (
        <div className="flex items-center gap-3 rounded-2xl bg-muted p-3">
          <Building2 className="h-5 w-5 shrink-0 text-accent" />
          <span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{c?.name ?? "Loading…"}</span><span className="block text-xs text-muted-foreground">{[c?.code, c?.district, c?.state].filter(Boolean).join(" · ")}</span></span>
          {!again && !start.unit && <Button type="button" size="sm" variant="outline" className="rounded-full" onClick={() => { setUnit(null); setPerson(null); setQty({}); setOther(false); }}>Change</Button>}
        </div>
      )}
      {q.error && <p role="alert" className="text-sm text-destructive">{errorText(q.error, "The client could not load.")}</p>}

      {c && !again && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="What is needed">
          {([["urgent", Siren, "Urgent visit", "Go to the client now"], ["deploy", UserPlus, "Temporary deployment", "People for some days"]] as const).map(([k, Icon, title, note]) => (
            <button key={k} type="button" data-panel="true" aria-pressed={kind === k} onClick={() => setKind(k)}
              className={cn("flex min-h-16 items-center gap-3 rounded-2xl border p-3 text-left transition", kind === k ? "border-accent bg-accent/10 ring-1 ring-accent" : "border-border bg-card hover:bg-secondary")}>
              <Icon className={cn("h-6 w-6 shrink-0", k === "urgent" ? "text-destructive" : "text-accent")} /><span><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-muted-foreground">{note}</span></span></button>))}
        </div>
      )}

      {c && kind === "urgent" && (
        <>
          <div className="grid gap-2"><p className="text-sm font-medium">What happened?</p>
            <div className="flex flex-wrap gap-2">{URGENT.map((u) => <button key={u} type="button" aria-pressed={message === u} className={chip(message === u)} onClick={() => setMessage(u)}>{u}</button>)}</div></div>
          <FormField label="Message" required><Textarea rows={2} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Choose above or write here" /></FormField>
          <FormField label="Where at the client" optional hint={c.lat != null ? "The map opens the client's saved location." : "This client has no saved map location; the address is used."}>
            <Input value={spot} maxLength={120} onChange={(e) => setSpot(e.target.value)} placeholder={c.places.length ? `Example: ${c.places.slice(0, 2).join(", ")}` : "Example: Gate 2"} className="h-11" /></FormField>
        </>
      )}

      {c && kind === "deploy" && (
        <>
          <div className="grid gap-2"><p className="text-sm font-medium">Who is needed?</p>
            {c.roles.length ? <ul className="divide-y divide-border/60 rounded-2xl border border-border">{c.roles.map((r) => { const k = lineKey(r); const n = qty[k] ?? 0; return (
              <li key={k} className={cn("flex min-h-14 items-center gap-3 px-3 py-2", n > 0 && "bg-accent/10")}><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{r.role}</span><span className="block text-xs text-muted-foreground">{r.hours}-hour duty</span></span>
                <Button type="button" size="icon" variant="outline" className="h-11 w-11 rounded-full" disabled={!n} aria-label={`One ${r.role} less`} onClick={() => step(k, -1)}><Minus /></Button>
                <span className="w-7 text-center text-lg font-semibold tabular-nums" aria-live="polite">{n}</span>
                <Button type="button" size="icon" variant="outline" className="h-11 w-11 rounded-full" aria-label={`One ${r.role} more`} onClick={() => step(k, 1)}><Plus /></Button></li>); })}</ul>
              : <p className="rounded-2xl bg-amber-500/10 p-3 text-sm">This client has no active contract with roles, so there is no rate to bill. Ask the contracts team first.</p>}
            <p className="text-xs text-muted-foreground">Billed at this client's own rates, on a separate temporary invoice. For another role, ask the contracts team to add it to the contract.</p></div>
          <div className="grid grid-cols-2 gap-3">
            <FormField label="First day" required><Input type="date" min={today} value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} className="h-11" /></FormField>
            <FormField label="Last day" required><Input type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} className="h-11" /></FormField>
          </div>
          <div className="grid gap-2"><p className="text-sm font-medium">Duty time</p>
            <div className="flex flex-wrap gap-2">{shiftTimes(hours).map((s) => <button key={s.label} type="button" aria-pressed={time.start === s.start && time.end === s.end} className={chip(time.start === s.start && time.end === s.end)} onClick={() => setTime({ start: s.start, end: s.end })}>{s.label}</button>)}</div>
            <div className="grid grid-cols-2 gap-3"><FormField label="From" required><Input type="time" value={time.start} onChange={(e) => setTime({ ...time, start: e.target.value })} className="h-11" /></FormField>
              <FormField label="To" required><Input type="time" value={time.end} onChange={(e) => setTime({ ...time, end: e.target.value })} className="h-11" /></FormField></div></div>
          <div className="grid gap-2"><p className="text-sm font-medium">Where?</p>
            <div className="flex flex-wrap gap-2"><button type="button" aria-pressed={!away} className={chip(!away)} onClick={() => setAway(false)}>At this client's site</button><button type="button" aria-pressed={away} className={chip(away)} onClick={() => setAway(true)}>Another place</button></div>
            {away ? <div className="grid gap-3">
              <FormField label="Name of the place" required><Input value={place.name} maxLength={80} onChange={(e) => setPlace({ ...place, name: e.target.value })} placeholder="Example: Wedding hall, MG Road" className="h-11" /></FormField>
              <FormField label="Address" optional><Input value={place.address} maxLength={300} onChange={(e) => setPlace({ ...place, address: e.target.value })} className="h-11" /></FormField>
              <FormField label="Map location" required hint={!map ? "Paste the Google Maps link the client sent, or type latitude, longitude." : undefined}>
                <Input value={map} maxLength={2000} onChange={(e) => setMap(e.target.value)} placeholder="Link, or 18.5204, 73.8567" className="h-11" inputMode="url" /></FormField>
              {map.trim() && <p role="status" className="-mt-1 flex items-center gap-2 text-sm">{point ? <><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /><span className="tabular-nums">{point.lat.toFixed(5)}, {point.lng.toFixed(5)}</span><a className="font-medium text-accent underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${point.lat},${point.lng}`}>Check on map</a></>
                : found.isFetching ? <><Loader2 className="h-4 w-4 animate-spin" />Reading the link…</> : <span className="text-destructive">No location found in this. Open the link, press and hold the place, and copy the numbers.</span>}</p>}
            </div> : c.lat == null && <p className="flex items-start gap-2 text-sm text-muted-foreground"><MapPin className="mt-0.5 h-4 w-4 shrink-0" />This client has no saved map location. The first guard's log in saves it.</p>}</div>
          <FormField label="Message" required><Textarea rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Example: Event at the main gate. Meet the site manager." /></FormField>
          <div className="grid gap-2" role="group" aria-label="The client asked by"><p className="text-sm font-medium">The client asked by</p>
            <div className="flex flex-wrap gap-2">{ASKED.map((a) => <button key={a.key} type="button" aria-pressed={asked === a.key} className={chip(asked === a.key)} onClick={() => setAsked(a.key)}>{a.label}</button>)}</div></div>
        </>
      )}

      {c && kind && (
        <div className="grid gap-2"><p className="text-sm font-medium">Who should go?</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {team.map((p) => { const no = cannotVisit(p); const said = again?.candidate_id === p.id || !!no; return <button key={p.id} type="button" data-panel="true" disabled={said} aria-pressed={person?.id === p.id} onClick={() => { setPerson(p); setOther(false); }}
              className={cn("min-h-14 rounded-2xl border px-3 py-2 text-left transition disabled:opacity-60", person?.id === p.id ? "border-accent bg-accent/10 ring-1 ring-accent" : "border-border bg-card hover:bg-secondary")}>
              <span className="block truncate text-sm font-semibold">{p.name}</span><span className="block truncate text-xs text-muted-foreground">{[p.code, p.role, DAY_STATE_LABEL[p.state]].filter(Boolean).join(" · ")}</span>{(said || p.has_app === false) && <span className="block text-xs text-amber-700 dark:text-amber-400">{no ?? (said ? "Refused or did not answer" : "No phone app, call too")}</span>}</button>; })}
            <button type="button" data-panel="true" aria-pressed={other} onClick={() => { setOther(true); setPerson(null); }} className={cn("min-h-14 rounded-2xl border px-3 py-2 text-left text-sm font-semibold transition", other ? "border-accent bg-accent/10" : "border-border bg-card hover:bg-secondary")}>Somebody else<span className="block text-xs font-normal text-muted-foreground">Search by area or name</span></button>
          </div>
          {other && <PeoplePicker unit={c.id} area={c} value={person?.id ?? null} onPick={setPerson} cannot={cannotVisit} refused={again ? { id: again.candidate_id, text: again.status === "declined" ? "Refused this request" : "Did not answer this request" } : undefined} />}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="text-sm text-muted-foreground">{missing || `To ${person!.name}`}</span>
        <Button type="submit" size="lg" data-no-confirm="true" className="h-12 rounded-full" disabled={!!missing || send.isPending}>{send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Siren className="h-4 w-4" />}Send request</Button>
      </div>
    </form>
  );
}
