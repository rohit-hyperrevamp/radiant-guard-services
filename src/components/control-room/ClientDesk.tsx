import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, MapPin, Phone, Siren, UserPlus, X } from "lucide-react";
import { ClientSearch } from "@/components/control-room/ClientSearch";
import { ClientVisitsDialog } from "@/components/control-room/ClientVisitsDialog";
import { RaiseRequestDialog, type RequestStart } from "@/components/control-room/RaiseRequestDialog";
import { VisitsAskedRegister } from "@/components/control-room/VisitsAskedRegister";
import { Button } from "@/components/ui/button";
import { DAY_STATE_LABEL, fetchControlClient, type ClientPerson, type ClientVisitRow, type DayState } from "@/lib/deployments";
import { pollMs } from "@/lib/device-perf";
import { errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";
import { navigationUrl } from "@/lib/visit-flow";

const TONE: Record<DayState, string> = { live: "text-emerald-700 dark:text-emerald-400", present: "text-blue-700 dark:text-blue-400", absent: "text-destructive", leave: "text-muted-foreground", unmarked: "text-muted-foreground" };

/** A client calls: find it, see who looks after it, raise the request. */
export function ClientDesk({ unit, onUnit, canSend }: { unit?: string; onUnit: (id: string | null) => void; canSend: boolean }) {
  const [start, setStart] = useState<RequestStart | null>(null);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <ClientSearch autoFocus={!unit} onPick={(s) => onUnit(s.id)} />
      {unit && <ClientCard key={unit} unit={unit} canSend={canSend} onRaise={setStart} onClose={() => onUnit(null)} />}
      <VisitsAskedRegister canSend={canSend} onAgain={(v) => setStart({ unit: v.unit_id, kind: "urgent" })} />
      <RaiseRequestDialog start={start} onClose={() => setStart(null)} />
    </div>
  );
}

function ClientCard({ unit, canSend, onRaise, onClose }: { unit: string; canSend: boolean; onRaise: (s: RequestStart) => void; onClose: () => void }) {
  const q = useQuery({ queryKey: ["control-client", unit], staleTime: 30_000, refetchInterval: () => pollMs(60_000), queryFn: () => fetchControlClient(unit) });
  const [visits, setVisits] = useState(false);
  const [all, setAll] = useState(false);
  const c = q.data;
  if (!c) return <section className="rounded-[var(--r-card)] bg-card p-5 text-sm text-muted-foreground">{q.error ? <span role="alert" className="text-destructive">{errorText(q.error, "The client could not load.")}</span> : "Loading…"}</section>;
  const on = c.guards.filter((g) => g.state === "live").length;
  return (
    <section className="grid min-w-0 grid-cols-1 gap-5 rounded-[var(--r-card)] bg-card p-4 shadow-sm sm:p-5" aria-label={c.name}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="break-words text-xl font-semibold">{c.name}</h2>
          <p className="text-sm text-muted-foreground">{[c.code, c.district, c.state].filter(Boolean).join(" · ")}</p>
          {c.address && <p className="mt-1 break-words text-sm">{c.address}</p>}
          {c.open > 0 && <p className="mt-1 text-sm font-medium text-amber-700 dark:text-amber-400">{c.open} open {c.open === 1 ? "request" : "requests"} now</p>}</div>
        <Button size="icon" variant="ghost" className="h-11 w-11 shrink-0 rounded-full" aria-label="Close this client" onClick={onClose}><X /></Button>
      </div>
      <div className="flex flex-wrap gap-2">
        {canSend && <><Button size="lg" variant="destructive" className="h-12 rounded-full" onClick={() => onRaise({ unit: c.id, kind: "urgent" })}><Siren className="h-5 w-5" />Urgent visit</Button>
          <Button size="lg" className="h-12 rounded-full" onClick={() => onRaise({ unit: c.id, kind: "deploy" })}><UserPlus className="h-5 w-5" />Temporary deployment</Button></>}
        <Button asChild size="lg" variant="outline" className="h-12 rounded-full"><a target="_blank" rel="noreferrer" href={navigationUrl({ latitude: c.lat, longitude: c.lng, unit_name: c.name, address: c.address })}><MapPin className="h-5 w-5" />Map</a></Button>
        <Button size="lg" variant="outline" className="h-12 rounded-full" onClick={() => setVisits(true)}><Camera className="h-5 w-5" />Past visits</Button>
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <People title="Field officers" rows={c.officers} empty="No field officer is assigned to this client." action={canSend ? (p) => onRaise({ unit: c.id, person: p.id }) : undefined} />
        <People title="Operations managers" rows={c.managers} empty="No operations manager is set for these officers." action={canSend ? (p) => onRaise({ unit: c.id, person: p.id }) : undefined} />
      </div>
      <People title={`Guards (${c.guards.length}), ${on} on duty now`} rows={all ? c.guards : c.guards.slice(0, 8)} empty="No guard is on this client." wide />
      {c.guards.length > 8 && <Button variant="outline" className="-mt-2 h-11 justify-self-start rounded-full" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${c.guards.length} guards`}</Button>}
      {c.roles.length > 0 && <p className="text-sm text-muted-foreground">On the contract: {c.roles.map((r) => `${r.qty} ${r.role} (${r.hours} hours)`).join(", ")}</p>}
      <ClientVisitsDialog client={visits ? ({ id: c.id, code: c.code, name: c.name, district: c.district, state: c.state } as ClientVisitRow) : null} onClose={() => setVisits(false)} />
    </section>
  );
}

function People({ title, rows, empty, action, wide }: { title: string; rows: ClientPerson[]; empty: string; action?: (p: ClientPerson) => void; wide?: boolean }) {
  return (
    <div className="min-w-0"><h3 className="text-sm font-semibold">{title}</h3>
      {rows.length ? <ul className={cn("mt-1 grid grid-cols-1", wide && "gap-x-6 md:grid-cols-2")}>{rows.map((p) => (
        <li key={p.id} className="flex min-h-14 items-center gap-2 border-b border-border/60 py-2">
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{p.name} <span className="font-normal text-muted-foreground">{p.code}</span></span>
            <span className="block truncate text-xs text-muted-foreground">{p.role}{p.role ? " · " : ""}<span className={cn("font-medium", TONE[p.state])}>{DAY_STATE_LABEL[p.state]}</span>{p.home === false ? " · main duty elsewhere" : ""}</span></span>
          {p.mobile && <a href={`tel:${p.mobile}`} aria-label={`Call ${p.name}`} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-accent hover:bg-secondary"><Phone className="h-4 w-4" /></a>}
          {action && <Button size="sm" variant="outline" className="h-10 shrink-0 rounded-full" onClick={() => action(p)}>Raise request</Button>}
        </li>))}</ul> : <p className="mt-1 text-sm text-muted-foreground">{empty}</p>}
    </div>
  );
}
