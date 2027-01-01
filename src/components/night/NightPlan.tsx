import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, CalendarPlus, Loader2, Pencil, Plus, Shuffle, X } from "lucide-react";
import { toast } from "sonner";
import { SearchSelect } from "@/components/SearchSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SiteSearch } from "@/components/night/NightParts";
import { errorText } from "@/lib/form-copy";
import { assignNightRoute, fetchNightPlan, moveItem, NIGHT_BOARD, NIGHT_STATUS, nightsFrom, removeNightRoute, saveNightSavedRoute, shuffleNightWeeks, type NightPlan, type NightPlanNight, type NightSavedRoute } from "@/lib/night-route";
import { rankBySearch } from "@/lib/search-match";
import { cn } from "@/lib/utils";

const PLAN = [NIGHT_BOARD, "plan"] as const;
const day = (d: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "2-digit", month: "short" }) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", opts);

function usePlan() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: PLAN, queryFn: fetchNightPlan, refetchInterval: 60_000 });
  return { q, refresh: () => void qc.invalidateQueries({ queryKey: [NIGHT_BOARD] }) };
}
const onFail = (e: unknown) => toast.error(errorText(e, "Could not save. Try again."));

/** The next two weeks: who goes on which route. Made at random, every night can be changed. */
export function NightWeeks({ onOpen }: { onOpen: (night: NightPlanNight) => void }) {
  const { q, refresh } = usePlan();
  const [assign, setAssign] = useState<{ date?: string } | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const shuffle = useMutation({ mutationFn: shuffleNightWeeks, onSuccess: (n) => { toast.success(`${n} nights planned at random`); setSure(null); refresh(); }, onError: onFail });
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (q.error || !q.data) return <p className="text-sm text-destructive">{errorText(q.error, "Could not load the plan.")}</p>;
  const d = q.data;
  const branches = d.settings.filter((s) => d.saved.some((v) => v.branch_id === s.branch_id));
  return (
    <div className="space-y-4">
      {d.can_edit && (
        <div className="flex flex-wrap gap-2">
          <Button className="h-11 rounded-full" disabled={!d.saved.length} onClick={() => setAssign({})}><CalendarPlus className="mr-1.5 h-4 w-4" /> Give a route</Button>
          {branches.map((s) => <Button key={s.branch_id} variant="outline" className="h-11 rounded-full" onClick={() => setSure(s.branch_id)}><Shuffle className="mr-1.5 h-4 w-4" /> Jumble again{branches.length > 1 ? `: ${s.branch}` : ""}</Button>)}
        </div>
      )}
      {!d.saved.length && <p className="rounded-[var(--r-card)] bg-card p-5 text-[15px] text-muted-foreground">Make a route first, under "Routes".</p>}
      <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
        {nightsFrom(d.tonight, 14).map((date) => {
          const rows = d.nights.filter((n) => n.date === date);
          return (
            <section key={date} className="rounded-[var(--r-card)] bg-card p-4" aria-label={day(date)}>
              <div className="mb-2 flex items-center justify-between gap-2"><h3 className="text-base font-semibold">{date === d.tonight ? "Tonight, " : ""}{day(date)}</h3>
                {d.can_edit && d.saved.length > 0 && <Button variant="ghost" size="icon" className="h-10 w-10 rounded-full" aria-label={`Give a route on ${day(date)}`} onClick={() => setAssign({ date })}><Plus className="h-4 w-4" /></Button>}</div>
              {rows.length ? <ul className="divide-y divide-border/60">{rows.map((n) => (
                <li key={n.id}><button type="button" onClick={() => onOpen(n)} className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left">
                  <span className="min-w-0"><span className="block truncate text-[15px] font-medium">{n.officer}</span><span className="block truncate text-[13px] text-muted-foreground">{[n.route ?? (n.left_over === n.sites ? "Left-over sites" : "Mixed sites"), `${n.sites} sites`, n.left_over > 0 && n.route && `${n.left_over} left over`].filter(Boolean).join(" · ")}</span></span>
                  {n.status !== "approved" && <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold", NIGHT_STATUS[n.status].cls)}>{NIGHT_STATUS[n.status].label}</span>}
                </button></li>))}</ul> : <p className="text-sm text-muted-foreground">No one yet</p>}
            </section>);
        })}
      </div>
      {assign && <AssignDialog plan={d} date={assign.date} onClose={() => setAssign(null)} onSaved={() => { setAssign(null); refresh(); }} />}
      {sure && (
        <Dialog open onOpenChange={(o) => !o && setSure(null)}><DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Jumble the nights again?</DialogTitle><DialogDescription>From tomorrow, officers get new random nights and routes. Nights you set yourself and left-over sites stay.</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="ghost" onClick={() => setSure(null)}>No</Button><Button data-no-confirm="true" disabled={shuffle.isPending} onClick={() => shuffle.mutate(sure)}>{shuffle.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Yes, jumble</Button></DialogFooter>
        </DialogContent></Dialog>
      )}
    </div>
  );
}

function AssignDialog({ plan, date, route, onClose, onSaved }: { plan: NightPlan; date?: string; route?: string; onClose: () => void; onSaved: () => void }) {
  const [saved, setSaved] = useState(route ?? "");
  const [officer, setOfficer] = useState("");
  const [dates, setDates] = useState<string[]>(date ? [date] : []);
  const save = useMutation({ mutationFn: () => assignNightRoute(saved, officer, dates), onSuccess: () => { toast.success("Given. The officer is told before the night."); onSaved(); }, onError: onFail });
  const branch = plan.saved.find((v) => v.id === saved)?.branch_id;
  const taken = (d: string) => plan.nights.some((n) => n.date === d && ((n.candidate_id === officer && n.saved_id) || n.saved_id === saved));
  const need = [!saved && "route", !officer && "officer", !dates.length && "night"].filter(Boolean);
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader><DialogTitle>Give a night route</DialogTitle><DialogDescription>Choose the route, the officer and one or more nights.</DialogDescription></DialogHeader>
      <div className="space-y-4">
        <label className="block text-sm text-muted-foreground">Route<SearchSelect value={saved} onChange={(v) => { setSaved(v ?? ""); setDates(date ? [date] : []); }} options={plan.saved.map((v) => ({ value: v.id, label: v.name, hint: `${v.sites.length} sites` }))} /></label>
        <label className="block text-sm text-muted-foreground">Field officer<SearchSelect value={officer} onChange={(v) => { setOfficer(v ?? ""); setDates(date ? [date] : []); }} options={plan.officers.filter((o) => !branch || o.branch_id === branch).map((o) => ({ value: o.id, label: o.name, hint: o.code ?? undefined }))} /></label>
        <div><p className="mb-2 text-sm text-muted-foreground">Nights</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{nightsFrom(plan.tonight, 14).map((d) => { const on = dates.includes(d), off = taken(d); return <button key={d} type="button" aria-pressed={on} disabled={off} onClick={() => setDates(on ? dates.filter((x) => x !== d) : [...dates, d])} className={cn("min-h-11 rounded-2xl border px-2 text-sm font-medium disabled:opacity-40", on ? "border-accent bg-accent text-white" : "border-border")}>{d === plan.tonight ? "Tonight" : day(d)}</button>; })}</div>
          {saved && officer && <p className="mt-2 text-[13px] text-muted-foreground">Grey nights are taken: this officer or this route is already planned.</p>}</div>
        {need.length > 0 && <p className="text-sm text-muted-foreground">Still needed: {need.join(", ")}</p>}
      </div>
      <DialogFooter><Button variant="ghost" disabled={save.isPending} onClick={onClose}>Cancel</Button><Button data-no-confirm="true" disabled={need.length > 0 || save.isPending} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Give route</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}

/** The saved routes of the control room, and the client sites that are on no route yet. */
export function NightSavedRoutes() {
  const { q, refresh } = usePlan();
  const [edit, setEdit] = useState<{ route?: NightSavedRoute; add?: { id: string; site: string; code: string | null } } | null>(null);
  const [give, setGive] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const d = q.data;
  const shown = useMemo(() => rankBySearch(d?.saved ?? [], find, (v) => [v.name, v.sites.map((s) => `${s.code ?? ""} ${s.site}`).join(" ")]), [d, find]);
  const loose = useMemo(() => rankBySearch(d?.loose ?? [], find, (u) => [u.code, u.site, u.address]), [d, find]);
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (q.error || !d) return <p className="text-sm text-destructive">{errorText(q.error, "Could not load the routes.")}</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {d.can_edit && <Button className="h-11 rounded-full" onClick={() => setEdit({})}><Plus className="mr-1.5 h-4 w-4" /> New route</Button>}
        <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a route or a client" aria-label="Find a route or a client" className="h-11 min-w-56 flex-1 rounded-full sm:max-w-sm" />
        <span className="text-sm text-muted-foreground">{d.saved.length} {d.saved.length === 1 ? "route" : "routes"} · {d.saved.reduce((n, v) => n + v.sites.length, 0)} sites</span>
      </div>
      <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((v) => { const next = d.nights.find((n) => n.saved_id === v.id && n.status !== "closed"); return (
          <section key={v.id} className="space-y-3 rounded-[var(--r-card)] bg-card p-4" aria-label={v.name}>
            <div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="break-words text-base font-semibold">{v.name}</h3><p className="text-[13px] text-muted-foreground">{v.sites.length} sites · {next ? `next ${day(next.date)}, ${next.officer}` : "no night planned"}</p>
              {v.last && <p className="text-[13px] text-muted-foreground">Last {day(v.last.date)}: {v.last.done} of {v.last.all} checked, {v.last.officer}</p>}</div>
              {d.can_edit && <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label={`Edit ${v.name}`} onClick={() => setEdit({ route: v })}><Pencil className="h-4 w-4" /></Button>}</div>
            <details><summary className="min-h-10 cursor-pointer text-sm font-medium text-accent">See the sites</summary>
              <ol className="mt-1 space-y-1.5 text-sm">{v.sites.map((s, i) => <li key={s.id} className={cn("break-words", !s.active && "text-muted-foreground line-through")}>{i + 1}. {s.site} <span className="text-muted-foreground">{s.code}</span></li>)}</ol></details>
            {d.can_edit && <Button variant="outline" className="h-11 rounded-full" onClick={() => setGive(v.id)}><CalendarPlus className="mr-1.5 h-4 w-4" /> Give to an officer</Button>}
          </section>); })}
      </div>
      {!d.saved.length && <p className="rounded-[var(--r-card)] bg-card p-5 text-[15px] text-muted-foreground">No route yet. Press "New route", give it a name and add clients.</p>}
      {loose.length > 0 && (
        <details className="rounded-[var(--r-card)] bg-card p-4" open={find.trim().length > 1 || undefined}>
          <summary className="min-h-10 cursor-pointer text-base font-semibold">{loose.length} clients are on no route yet</summary>
          <ul className="mt-2 divide-y divide-border/60">{loose.slice(0, 100).map((u) => (
            <li key={u.id} className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-2"><span className="min-w-0 flex-1"><span className="block break-words text-[15px]">{u.site}</span><span className="block break-words text-[13px] text-muted-foreground">{[u.code, u.address].filter(Boolean).join(" · ")}</span></span>
              {d.can_edit && <SearchSelect value="" placeholder="Add to a route" className="w-48" onChange={(id) => { const route = d.saved.find((v) => v.id === id); if (route) setEdit({ route, add: u }); }} options={d.saved.filter((v) => v.branch_id === u.branch_id).map((v) => ({ value: v.id, label: v.name }))} />}</li>))}</ul>
          {loose.length > 100 && <p className="pt-2 text-sm text-muted-foreground">First 100 shown. Search above for others.</p>}
        </details>
      )}
      {edit && <RouteForm plan={d} route={edit.route} add={edit.add} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh(); }} />}
      {give && <AssignDialog plan={d} route={give} onClose={() => setGive(null)} onSaved={() => { setGive(null); refresh(); }} />}
    </div>
  );
}

function RouteForm({ plan, route, add, onClose, onSaved }: { plan: NightPlan; route?: NightSavedRoute; add?: { id: string; site: string; code: string | null }; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(route?.name ?? "");
  const [branch, setBranch] = useState(route?.branch_id ?? plan.settings[0]?.branch_id ?? "");
  const [sites, setSites] = useState<{ id: string; site: string }[]>([...(route?.sites ?? []), ...(add ? [add] : [])]);
  const [off, setOff] = useState(false);
  const save = useMutation({ mutationFn: (active: boolean) => saveNightSavedRoute({ id: route?.id ?? null, branch, name, units: active ? sites.map((s) => s.id) : null, active }), onSuccess: (_d, active) => { toast.success(active ? "Route saved" : "Route removed"); onSaved(); }, onError: onFail });
  const max = plan.settings.find((s) => s.branch_id === branch)?.stops_per_officer ?? 20;
  const need = [name.trim().length < 2 && "name", !sites.length && "at least one client"].filter(Boolean);
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}><DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle>{route ? "Change route" : "New night route"}</DialogTitle><DialogDescription>The officer goes from the top to the bottom.</DialogDescription></DialogHeader>
      {off ? <p className="text-[15px]">Remove {route?.name}? Its coming nights are taken away. Earlier nights stay in the records.</p> : (
        <div className="space-y-4">
          <label className="block text-sm text-muted-foreground">Name<Input autoFocus={!route} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Route 1: Viman Nagar" className="mt-1 text-base" /></label>
          {plan.settings.length > 1 && !route && <label className="block text-sm text-muted-foreground">Branch<SearchSelect value={branch} onChange={(v) => setBranch(v ?? "")} options={plan.settings.map((s) => ({ value: s.branch_id, label: s.branch }))} /></label>}
          <div><p className="mb-1 text-sm text-muted-foreground">Add a client</p><SiteSearch skip={sites.map((s) => s.id)} onPick={(u) => setSites([...sites, { id: u.id, site: u.label }])} /></div>
          <ul className="space-y-2">{sites.map((s, i) => (
            <li key={s.id} className={cn("flex items-center gap-1 rounded-2xl px-3 py-1.5", s.id === add?.id ? "bg-accent/10" : "bg-secondary/50")}><span className="min-w-0 flex-1 break-words text-[15px]">{i + 1}. {s.site}</span>
              <Button variant="ghost" size="icon" className="h-10 w-9" aria-label={`Move ${s.site} up`} disabled={i === 0} onClick={() => setSites(moveItem(sites, i, -1))}><ArrowUp className="h-4 w-4" /></Button>
              <Button variant="ghost" size="icon" className="h-10 w-9" aria-label={`Move ${s.site} down`} disabled={i === sites.length - 1} onClick={() => setSites(moveItem(sites, i, 1))}><ArrowDown className="h-4 w-4" /></Button>
              <Button variant="ghost" size="icon" className="h-10 w-9 text-destructive" aria-label={`Take ${s.site} off`} data-no-confirm="true" onClick={() => setSites(sites.filter((x) => x.id !== s.id))}><X className="h-4 w-4" /></Button></li>))}</ul>
          {sites.length > max && <p className="rounded-2xl bg-amber-500/10 px-3 py-2.5 text-sm">One night holds {max} sites. The last {sites.length - max} would not be given.</p>}
          {need.length > 0 && <p className="text-sm text-muted-foreground">Still needed: {need.join(", ")}</p>}
        </div>
      )}
      <DialogFooter>
        {route && !off && <Button variant="ghost" className="text-destructive sm:mr-auto" onClick={() => setOff(true)}>Remove route</Button>}
        <Button variant="ghost" disabled={save.isPending} onClick={() => (off ? setOff(false) : onClose())}>{off ? "Keep it" : "Cancel"}</Button>
        <Button data-no-confirm="true" variant={off ? "destructive" : "default"} disabled={(!off && need.length > 0) || save.isPending} onClick={() => save.mutate(!off)}>{save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{off ? "Yes, remove" : "Save route"}</Button>
      </DialogFooter>
    </DialogContent></Dialog>
  );
}

/** Takes one officer's night away, after a question. */
export function RemoveNightDialog({ id, officer, onClose, onSaved }: { id: string; officer: string; onClose: () => void; onSaved: () => void }) {
  const save = useMutation({ mutationFn: () => removeNightRoute(id), onSuccess: () => { toast.success("Taken away"); onSaved(); }, onError: onFail });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>Take this night away?</DialogTitle><DialogDescription>{officer} will have no night route on this night. Sites left over from earlier nights are taken off too.</DialogDescription></DialogHeader>
      <DialogFooter><Button variant="ghost" onClick={onClose}>Keep it</Button><Button variant="destructive" data-no-confirm="true" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Yes, take away</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}
