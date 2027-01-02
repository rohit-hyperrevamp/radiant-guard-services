import { useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, Loader2, Minus, Phone, Plus, Siren, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { SearchSelect } from "@/components/SearchSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { RegisterTabs } from "@/components/RegisterCard";
import { NightMap } from "@/components/night/NightMap";
import { NightHistory, SiteSearch, StopLine, StopPreview } from "@/components/night/NightParts";
import { NightSavedRoutes, NightWeeks, RemoveNightDialog } from "@/components/night/NightPlan";
import { UrgentDialog } from "@/components/night/NightRouteOfficer";
import { errorText } from "@/lib/form-copy";
import { approveNightRoutes, changeNightRoute, fetchNightBoard, fetchNightHistory, moveItem, nightsFrom, NIGHT_BOARD, NIGHT_STATUS, nightProgress, saveNightSettings, type NightBoard, type NightRoute, type NightSettings, type NightStop } from "@/lib/night-route";
import { cn } from "@/lib/utils";
import { indiaDate } from "@/lib/work-location";
import { istTimeLabel } from "@/lib/workday";

const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h! + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h! < 12 ? "AM" : "PM"}`; };
const shift = (d: string, n: number) => nightsFrom(d, 1).map((x) => { const t = new Date(`${x}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); })[0]!;
/** Before 7 in the morning "tonight" is still the night that began yesterday. */
export const nightOf = (now = new Date()) => indiaDate(new Date(now.getTime() - 7 * 3_600_000));

export type NightTab = "nights" | "plan" | "routes";
/** The control room makes and gives the routes; operations and leadership follow them. */
export function NightRouteManager({ tab, onTab, ...p }: { date: string; focus?: string; onDate: (d: string, focus?: string) => void; tab: NightTab; onTab: (t: NightTab) => void }) {
  return (
    <div className="space-y-4">
      <RegisterTabs label="Night route" value={tab} onChange={(v) => onTab(v as NightTab)} items={[{ value: "nights", label: "Live night" }, { value: "plan", label: "Next 2 weeks" }, { value: "routes", label: "Routes" }]} />
      {tab === "plan" ? <NightWeeks onOpen={(n) => p.onDate(n.date, n.id)} /> : tab === "routes" ? <NightSavedRoutes /> : <OneNight {...p} />}
    </div>
  );
}

function OneNight({ date, focus, onDate }: { date: string; focus?: string; onDate: (d: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [NIGHT_BOARD, date], queryFn: () => fetchNightBoard(date), refetchInterval: 20_000, placeholderData: keepPreviousData });
  const refresh = () => qc.invalidateQueries({ queryKey: [NIGHT_BOARD] });
  const fail = (e: unknown) => { toast.error(errorText(e, "Could not save. Try again.")); refresh(); };
  const approve = useMutation({ mutationFn: approveNightRoutes, onSuccess: (n) => { toast.success(`${n} ${n === 1 ? "route" : "routes"} approved`); refresh(); }, onError: fail });
  const routes = useMemo(() => q.data?.routes ?? [], [q.data]);
  const drafts = routes.filter((r) => r.status === "draft");
  const live = routes.filter((r) => ["accepted", "closed"].includes(r.status));
  const all = routes.reduce((a, r) => { const p = nightProgress(r); return { done: a.done + p.done, all: a.all + p.all }; }, { done: 0, all: 0 });
  const past = date < nightOf();
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (q.error) return <p className="text-sm text-destructive">{errorText(q.error, "Could not load the night routes.")}</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" className="h-11 w-11 rounded-full" aria-label="Night before" onClick={() => onDate(shift(date, -1))}><ChevronLeft className="h-5 w-5" /></Button>
        <b className="min-w-40 text-center text-base">{date === nightOf() ? "Tonight, " : ""}{new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</b>
        <Button variant="outline" size="icon" className="h-11 w-11 rounded-full" aria-label="Next night" onClick={() => onDate(shift(date, 1))}><ChevronRight className="h-5 w-5" /></Button>
        <span className="text-sm text-muted-foreground">{routes.length} {routes.length === 1 ? "officer" : "officers"} · {all.done} of {all.all} sites checked</span>
        {q.data?.can_edit && drafts.length > 0 && !past && <Button className="ml-auto h-11 rounded-full" disabled={approve.isPending} onClick={() => approve.mutate(drafts.map((r) => r.id))}>{approve.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />} Approve all {drafts.length}</Button>}
      </div>
      {(q.data?.settings ?? []).map((s) => (
        <SettingsBar key={`${s.branch_id}${s.stops_per_officer}${s.nights_per_week}`} s={s} edit={!!q.data?.can_edit} onSaved={refresh} />
      ))}
      {live.length > 0 && <NightMap routes={live} />}
      {!routes.length && <p className="rounded-[var(--r-card)] bg-card p-5 text-[15px] text-muted-foreground">{past ? "There was no night route on this night." : "No officer goes on this night. Give a route under \"Next 2 weeks\"."}</p>}
      <div className="grid items-start gap-4 lg:grid-cols-2">{routes.map((r) => <RouteCard key={r.id} r={r} board={q.data!} focus={focus === r.id} onSaved={refresh} approve={() => approve.mutate([r.id])} busy={approve.isPending} />)}</div>
    </div>
  );
}

function Count({ label, n, max, set }: { label: string; n: number; max: number; set: (n: number) => void }) {
  return <div className="flex items-center gap-1 text-sm"><span className="mr-1">{label}</span>
    <Button variant="outline" size="icon" className="h-11 w-11 rounded-full" aria-label={`Less: ${label}`} disabled={n <= 1} onClick={() => set(n - 1)}><Minus className="h-4 w-4" /></Button><b className="w-8 text-center text-base tabular-nums">{n}</b>
    <Button variant="outline" size="icon" className="h-11 w-11 rounded-full" aria-label={`More: ${label}`} disabled={n >= max} onClick={() => set(n + 1)}><Plus className="h-4 w-4" /></Button></div>;
}

function SettingsBar({ s, edit, onSaved }: { s: NightSettings; edit: boolean; onSaved: () => void }) {
  const [stops, setStops] = useState(s.stops_per_officer);
  const [nights, setNights] = useState(s.nights_per_week);
  const save = useMutation({ mutationFn: (a: { on?: boolean; approve?: boolean }) => saveNightSettings(s.branch_id, { on: a.on ?? s.enabled, approve: a.approve ?? s.approve_first, stops, nights }), onSuccess: () => { toast.success("Saved"); onSaved(); }, onError: (e) => toast.error(errorText(e, "Could not save. Try again.")) });
  return (
    <section className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[var(--r-card)] bg-card p-4" aria-label={`Night route settings ${s.branch}`}>
      <div className="min-w-44 flex-1"><b className="text-base capitalize">{s.branch.toLowerCase()}</b><p className="text-sm text-muted-foreground">{clock(s.start_at)} to {clock(s.end_at)} · the phone rings at {clock(s.tell_at)}{!edit && ` · ${s.nights_per_week} random nights a week for each officer`}</p></div>
      {edit && <>
        <label className="flex min-h-11 items-center gap-2 text-sm"><Switch checked={s.enabled} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ on })} aria-label="Plan random nights by itself" /> Plan random nights by itself</label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><Switch checked={s.approve_first} disabled={save.isPending} onCheckedChange={(approve) => save.mutate({ approve })} aria-label="I approve each night first" /> I approve each night first</label>
        <Count label="Nights a week" n={nights} max={7} set={setNights} /><Count label="Most sites a night" n={stops} max={30} set={setStops} />
        {(stops !== s.stops_per_officer || nights !== s.nights_per_week) && <Button className="h-11 rounded-full" data-no-confirm="true" disabled={save.isPending} onClick={() => save.mutate({})}>Save</Button>}
      </>}
    </section>
  );
}

function RouteCard({ r, board, focus, onSaved, approve, busy }: { r: NightRoute; board: NightBoard; focus: boolean; onSaved: () => void | Promise<unknown>; approve: () => void; busy: boolean }) {
  const [look, setLook] = useState<NightStop | null>(null);
  const [urgent, setUrgent] = useState(false);
  const [adding, setAdding] = useState(false);
  const [history, setHistory] = useState(false);
  const [away, setAway] = useState(false);
  const change = useMutation({ mutationFn: (c: { candidate?: string; saved?: string; units?: string[] }) => changeNightRoute(r.id, { ...c, seen: pending }), onSuccess: async () => { setAdding(false); await onSaved(); /* the arrows wait for the new order */ }, onError: (e) => { toast.error(errorText(e, "Could not save. Try again.")); onSaved(); } });
  const open = r.status !== "closed";
  const edit = open && board.can_edit;
  const pending = r.stops.filter((s) => s.status === "pending").map((s) => s.unit_id);
  const set = (units: string[]) => change.mutate({ units });
  const p = nightProgress(r);
  const st = NIGHT_STATUS[r.status];
  const officers = board.officers.filter((o) => o.branch_id === r.branch_id);
  const given = new Set(board.routes.filter((x) => x.id !== r.id).map((x) => x.saved_id));
  const taken = new Set(board.routes.map((x) => x.candidate_id));
  return (
    <section className={cn("space-y-3 rounded-[var(--r-card)] bg-card p-4", focus && "ring-2 ring-accent", r.status === "declined" && "border border-destructive/50")} aria-label={`Night route of ${r.officer}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0"><h3 className="break-words text-base font-semibold">{r.officer}</h3><p className="text-sm text-muted-foreground">{[r.route_name ?? (r.stops.every((s) => s.carried_from) ? "Left-over sites" : "Mixed sites"), `${p.done} of ${p.all} sites`, r.last_seen_at && `seen ${istTimeLabel(r.last_seen_at)}`].filter(Boolean).join(" · ")}</p></div>
        <div className="flex items-center gap-2"><span className={cn("rounded-full px-3 py-1 text-xs font-semibold", st.cls)}>{st.label}</span>
          {r.mobile && <a href={`tel:${r.mobile}`} aria-label={`Call ${r.officer}`} className="grid h-11 w-11 place-items-center rounded-full bg-success text-white"><Phone className="h-5 w-5" /></a>}</div>
      </div>
      {r.status === "declined" && <p className="rounded-2xl bg-destructive/10 px-3 py-2.5 text-[15px]"><b>Cannot go:</b> {r.decline_reason}. Call them, or choose another officer below. Without an officer the sites move to their next night.</p>}
      {r.status === "closed" && (r.unfinished_reason || r.reason_needed) && <p className="rounded-2xl bg-amber-500/10 px-3 py-2.5 text-[15px]"><b>Not finished:</b> {r.unfinished_reason ?? "the officer has not given the reason yet"}</p>}
      {edit && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-sm text-muted-foreground">Officer<SearchSelect value={r.candidate_id} disabled={change.isPending || p.done > 0} onChange={(v) => v && v !== r.candidate_id && change.mutate({ candidate: v })} options={officers.filter((o) => o.id === r.candidate_id || !taken.has(o.id)).map((o) => ({ value: o.id, label: o.name }))} /></label>
          <label className="text-sm text-muted-foreground">Route<SearchSelect value={r.saved_id ?? ""} disabled={change.isPending} onChange={(v) => v && v !== r.saved_id && change.mutate({ saved: v })} options={board.saved.filter((v) => v.branch_id === r.branch_id && !given.has(v.id)).map((v) => ({ value: v.id, label: v.name }))} /></label>
        </div>
      )}
      <ul className="space-y-2">{r.stops.map((s, i) => { const at = pending.indexOf(s.unit_id); return (
        <StopLine key={s.id} s={s} n={i + 1} onOpen={s.proofs.length ? () => setLook(s) : undefined}>
          {edit && s.status === "pending" && <span className="flex shrink-0">
            <Button variant="ghost" size="icon" className="h-10 w-9" aria-label={`Move ${s.site} up`} disabled={at === 0 || change.isPending} onClick={() => set(moveItem(pending, at, -1))}><ArrowUp className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" className="h-10 w-9" aria-label={`Move ${s.site} down`} disabled={at === pending.length - 1 || change.isPending} onClick={() => set(moveItem(pending, at, 1))}><ArrowDown className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" className="h-10 w-9 text-destructive" aria-label={`Remove ${s.site}`} data-no-confirm="true" disabled={change.isPending} onClick={() => set(pending.filter((x) => x !== s.unit_id))}><X className="h-4 w-4" /></Button></span>}
        </StopLine>); })}</ul>
      {adding && <SiteSearch skip={r.stops.map((s) => s.unit_id)} onPick={(u) => set([...pending, u.id])} />}
      <div className="flex flex-wrap gap-2">
        {edit && r.status === "draft" && <Button className="h-11 rounded-full" disabled={busy || change.isPending} onClick={approve}><Check className="mr-1.5 h-4 w-4" /> Approve</Button>}
        {edit && <Button variant="outline" className="h-11 rounded-full" onClick={() => setAdding(!adding)}><Plus className="mr-1.5 h-4 w-4" /> Add site</Button>}
        {open && r.status !== "declined" && <Button variant="outline" className="h-11 rounded-full text-destructive" onClick={() => setUrgent(true)}><Siren className="mr-1.5 h-4 w-4" /> Urgent site</Button>}
        <Button variant="ghost" className="h-11 rounded-full" onClick={() => setHistory(true)}>Earlier nights</Button>
        {edit && p.done === 0 && <Button variant="ghost" className="h-11 rounded-full text-destructive" onClick={() => setAway(true)}><Trash2 className="mr-1.5 h-4 w-4" /> Take away</Button>}
      </div>
      {look && <StopPreview stop={look} onClose={() => setLook(null)} />}
      {urgent && <UrgentDialog route={r} onClose={() => setUrgent(false)} onSaved={() => { setUrgent(false); onSaved(); }} />}
      {away && <RemoveNightDialog id={r.id} officer={r.officer} onClose={() => setAway(false)} onSaved={() => { setAway(false); onSaved(); }} />}
      {history && <HistoryDialog r={r} onClose={() => setHistory(false)} />}
    </section>
  );
}

function HistoryDialog({ r, onClose }: { r: NightRoute; onClose: () => void }) {
  const q = useQuery({ queryKey: ["night-history", r.candidate_id], queryFn: () => fetchNightHistory(r.candidate_id) });
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>{r.officer}</DialogTitle><DialogDescription>Earlier night routes</DialogDescription></DialogHeader><NightHistory routes={q.data ?? []} loading={q.isLoading} /></DialogContent></Dialog>;
}
