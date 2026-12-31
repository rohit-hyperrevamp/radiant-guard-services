import { useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, Loader2, Minus, Phone, Plus, RefreshCw, Siren, X } from "lucide-react";
import { toast } from "sonner";
import { SearchSelect } from "@/components/SearchSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { NightMap } from "@/components/night/NightMap";
import { NightHistory, SiteSearch, StopLine, StopPreview } from "@/components/night/NightParts";
import { UrgentDialog } from "@/components/night/NightRouteOfficer";
import { errorText } from "@/lib/form-copy";
import { approveNightRoutes, changeNightRoute, fetchNightBoard, fetchNightHistory, makeNightRoutes, moveItem, NIGHT_BOARD, NIGHT_STATUS, nightProgress, saveNightSettings, type NightBoard, type NightRoute, type NightSettings, type NightStop } from "@/lib/night-route";
import { cn } from "@/lib/utils";
import { indiaDate } from "@/lib/work-location";
import { istTimeLabel } from "@/lib/workday";

const clock = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h! + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h! < 12 ? "AM" : "PM"}`; };
const shift = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** Before 7 in the morning "tonight" is still the night that began yesterday. */
export const nightOf = (now = new Date()) => indiaDate(new Date(now.getTime() - 7 * 3_600_000));

/** Operations and the control room: tonight's routes to check, change, approve and follow live. */
export function NightRouteManager({ date, focus, onDate }: { date: string; focus?: string; onDate: (d: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [NIGHT_BOARD, date], queryFn: () => fetchNightBoard(date), refetchInterval: 20_000, placeholderData: keepPreviousData });
  const refresh = () => void qc.invalidateQueries({ queryKey: [NIGHT_BOARD] });
  const fail = (e: unknown) => { toast.error(errorText(e, "Could not save. Try again.")); refresh(); };
  const approve = useMutation({ mutationFn: approveNightRoutes, onSuccess: (n) => { toast.success(`${n} ${n === 1 ? "route" : "routes"} approved`); refresh(); }, onError: fail });
  const make = useMutation({ mutationFn: (a: { branch: string; again: boolean }) => makeNightRoutes(a.branch, date, a.again), onSuccess: (n) => { toast.success(n ? `${n} routes made. Check and approve them.` : "No route could be made. At least 2 field officers with sites are needed."); refresh(); }, onError: fail });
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
        <span className="text-sm text-muted-foreground">{routes.length} officers · {all.done} of {all.all} sites checked</span>
        {drafts.length > 0 && !past && <Button className="ml-auto h-11 rounded-full" disabled={approve.isPending} onClick={() => approve.mutate(drafts.map((r) => r.id))}>{approve.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />} Approve all {drafts.length}</Button>}
      </div>
      {(q.data?.settings ?? []).map((s) => (
        <SettingsBar key={`${s.branch_id}${s.stops_per_officer}${s.enabled}`} s={s} onSaved={refresh}
          make={past ? null : { has: routes.some((r) => r.branch_id === s.branch_id), free: routes.filter((r) => r.branch_id === s.branch_id).every((r) => r.status === "draft"), busy: make.isPending, run: (again) => make.mutate({ branch: s.branch_id, again }) }} />
      ))}
      {live.length > 0 && <NightMap routes={live} />}
      {!routes.length && <p className="rounded-[var(--r-card)] bg-card p-5 text-[15px] text-muted-foreground">{past ? "There was no night route on this night." : "The list is made by itself every evening. You can also make it now."}</p>}
      <div className="grid items-start gap-4 lg:grid-cols-2">{routes.map((r) => <RouteCard key={r.id} r={r} board={q.data!} focus={focus === r.id} onSaved={refresh} approve={() => approve.mutate([r.id])} busy={approve.isPending} />)}</div>
    </div>
  );
}

function SettingsBar({ s, onSaved, make }: { s: NightSettings; onSaved: () => void; make: { has: boolean; free: boolean; busy: boolean; run: (again: boolean) => void } | null }) {
  const [n, setN] = useState(s.stops_per_officer);
  const save = useMutation({ mutationFn: (a: { on: boolean; n: number }) => saveNightSettings(s.branch_id, a.on, a.n), onSuccess: () => { toast.success("Saved"); onSaved(); }, onError: (e) => { setN(s.stops_per_officer); toast.error(errorText(e, "Could not save. Try again.")); } });
  return (
    <section className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[var(--r-card)] bg-card p-4" aria-label={`Night route settings ${s.branch}`}>
      <div className="min-w-44 flex-1"><b className="text-base capitalize">{s.branch.toLowerCase()}</b><p className="text-sm text-muted-foreground">{clock(s.start_at)} to {clock(s.end_at)} · list made at {clock(s.make_at)} · officers told at {clock(s.tell_at)}</p></div>
      <label className="flex min-h-11 items-center gap-2 text-sm"><Switch checked={s.enabled} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ on, n })} aria-label="Make the list every evening" /> Make it every evening</label>
      <div className="flex items-center gap-1 text-sm"><span className="mr-1">Sites for each officer</span>
        <Button variant="outline" size="icon" className="h-11 w-11 rounded-full" aria-label="Fewer sites" disabled={n <= 1} onClick={() => setN(n - 1)}><Minus className="h-4 w-4" /></Button><b className="w-8 text-center text-base tabular-nums">{n}</b>
        <Button variant="outline" size="icon" className="h-11 w-11 rounded-full" aria-label="More sites" disabled={n >= 30} onClick={() => setN(n + 1)}><Plus className="h-4 w-4" /></Button>
        {n !== s.stops_per_officer && <Button className="h-11 rounded-full" data-no-confirm="true" disabled={save.isPending} onClick={() => save.mutate({ on: s.enabled, n })}>Save</Button>}</div>
      {make && (!make.has || make.free) && <Button variant="outline" className="h-11 rounded-full" data-no-confirm="true" disabled={make.busy} onClick={() => make.run(make.has)}>{make.busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}{make.has ? "Make a new random list" : "Make the list now"}</Button>}
    </section>
  );
}

function RouteCard({ r, board, focus, onSaved, approve, busy }: { r: NightRoute; board: NightBoard; focus: boolean; onSaved: () => void; approve: () => void; busy: boolean }) {
  const [look, setLook] = useState<NightStop | null>(null);
  const [urgent, setUrgent] = useState(false);
  const [adding, setAdding] = useState(false);
  const [history, setHistory] = useState(false);
  const change = useMutation({ mutationFn: (c: { candidate?: string; source?: string; units?: string[] }) => changeNightRoute(r.id, c), onSuccess: () => { setAdding(false); onSaved(); }, onError: (e) => { toast.error(errorText(e, "Could not save. Try again.")); onSaved(); } });
  const open = r.status !== "closed";
  const pending = r.stops.filter((s) => s.status === "pending").map((s) => s.unit_id);
  const set = (units: string[]) => change.mutate({ units });
  const p = nightProgress(r);
  const st = NIGHT_STATUS[r.status];
  const officers = board.officers.filter((o) => o.branch_id === r.branch_id);
  const taken = new Set(board.routes.map((x) => x.candidate_id));
  return (
    <section className={cn("space-y-3 rounded-[var(--r-card)] bg-card p-4", focus && "ring-2 ring-accent", r.status === "declined" && "border border-destructive/50")} aria-label={`Night route of ${r.officer}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0"><h3 className="break-words text-base font-semibold">{r.officer}</h3><p className="text-sm text-muted-foreground">{[r.code, `${p.done} of ${p.all} sites`, r.last_seen_at && `seen ${istTimeLabel(r.last_seen_at)}`].filter(Boolean).join(" · ")}</p></div>
        <div className="flex items-center gap-2"><span className={cn("rounded-full px-3 py-1 text-xs font-semibold", st.cls)}>{st.label}</span>
          {r.mobile && <a href={`tel:${r.mobile}`} aria-label={`Call ${r.officer}`} className="grid h-11 w-11 place-items-center rounded-full bg-success text-white"><Phone className="h-5 w-5" /></a>}</div>
      </div>
      {r.status === "declined" && <p className="rounded-2xl bg-destructive/10 px-3 py-2.5 text-[15px]"><b>Cannot go:</b> {r.decline_reason}. Call them, or choose another officer below.</p>}
      {r.status === "closed" && (r.unfinished_reason || r.reason_needed) && <p className="rounded-2xl bg-amber-500/10 px-3 py-2.5 text-[15px]"><b>Not finished:</b> {r.unfinished_reason ?? "the officer has not given the reason yet"}</p>}
      {open && p.done === 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-sm text-muted-foreground">Officer<SearchSelect value={r.candidate_id} disabled={change.isPending} onChange={(v) => v && v !== r.candidate_id && change.mutate({ candidate: v })} options={officers.filter((o) => o.id === r.candidate_id || !taken.has(o.id)).map((o) => ({ value: o.id, label: o.name }))} /></label>
          <label className="text-sm text-muted-foreground">Goes to the sites of<SearchSelect value={r.source_id ?? ""} disabled={change.isPending} onChange={(v) => v && v !== r.source_id && change.mutate({ source: v })} options={officers.filter((o) => o.id !== r.candidate_id).map((o) => ({ value: o.id, label: o.name }))} /></label>
        </div>
      )}
      <ul className="space-y-2">{r.stops.map((s, i) => { const at = pending.indexOf(s.unit_id); return (
        <StopLine key={s.id} s={s} n={i + 1} onOpen={s.proofs.length ? () => setLook(s) : undefined}>
          {open && s.status === "pending" && <span className="flex shrink-0">
            <Button variant="ghost" size="icon" className="h-10 w-9" aria-label={`Move ${s.site} up`} disabled={at === 0 || change.isPending} onClick={() => set(moveItem(pending, at, -1))}><ArrowUp className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" className="h-10 w-9" aria-label={`Move ${s.site} down`} disabled={at === pending.length - 1 || change.isPending} onClick={() => set(moveItem(pending, at, 1))}><ArrowDown className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" className="h-10 w-9 text-destructive" aria-label={`Remove ${s.site}`} data-no-confirm="true" disabled={change.isPending} onClick={() => set(pending.filter((x) => x !== s.unit_id))}><X className="h-4 w-4" /></Button></span>}
        </StopLine>); })}</ul>
      {adding && <SiteSearch skip={r.stops.map((s) => s.unit_id)} onPick={(u) => set([...pending, u.id])} />}
      <div className="flex flex-wrap gap-2">
        {r.status === "draft" && <Button className="h-11 rounded-full" disabled={busy || change.isPending} onClick={approve}><Check className="mr-1.5 h-4 w-4" /> Approve</Button>}
        {open && <Button variant="outline" className="h-11 rounded-full" onClick={() => setAdding(!adding)}><Plus className="mr-1.5 h-4 w-4" /> Add site</Button>}
        {open && r.status !== "declined" && <Button variant="outline" className="h-11 rounded-full text-destructive" onClick={() => setUrgent(true)}><Siren className="mr-1.5 h-4 w-4" /> Urgent site</Button>}
        <Button variant="ghost" className="h-11 rounded-full" onClick={() => setHistory(true)}>Earlier nights</Button>
      </div>
      {look && <StopPreview stop={look} onClose={() => setLook(null)} />}
      {urgent && <UrgentDialog route={r} onClose={() => setUrgent(false)} onSaved={() => { setUrgent(false); onSaved(); }} />}
      {history && <HistoryDialog r={r} onClose={() => setHistory(false)} />}
    </section>
  );
}

function HistoryDialog({ r, onClose }: { r: NightRoute; onClose: () => void }) {
  const q = useQuery({ queryKey: ["night-history", r.candidate_id], queryFn: () => fetchNightHistory(r.candidate_id) });
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>{r.officer}</DialogTitle><DialogDescription>Earlier night routes</DialogDescription></DialogHeader><NightHistory routes={q.data ?? []} loading={q.isLoading} /></DialogContent></Dialog>;
}
