import "@/styles/control-room.css";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, Briefcase, ChevronDown, ChevronUp, Clock, List, Map as MapIcon, Phone, Radio, Search, Shield, ShieldAlert, Users, X, type LucideIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useAuth } from "@/lib/auth";
import { useCurrentPermissions } from "@/lib/rbac";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { pollMs } from "@/lib/device-perf";
import { indiaDate } from "@/lib/work-location";
import { clockIST } from "@/lib/radar-status";
import { timeAgo } from "@/lib/map-people";
import { boardCounts, boardView, CONTROL_KIND_LABEL, fetchBoard, fetchMissing, hoverPlace, isQuiet, startLabel, type BoardPerson, type ControlFilter, type MissingPerson } from "@/lib/control-room";
import { ControlRoomMap, type MapHover } from "@/components/control-room/ControlRoomMap";
import { PersonDay, usePersonDay, type OpenPerson } from "@/components/control-room/PersonDay";
import { PersonPhoto } from "@/components/control-room/PersonPhoto";
import { ClientMeetingsDueTile } from "@/components/radar/ClientMeetingsDue";
import { EmployeeRecordView } from "@/components/EmployeeRecordView";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/form-copy";
import { cn } from "@/lib/utils";

const TILES: Array<{ key: ControlFilter; label: string; icon: LucideIcon; tone: string }> = [
  { key: "guard", label: "Guards", icon: Shield, tone: "text-emerald-600 dark:text-emerald-400" },
  { key: "field_officer", label: "Field officers", icon: Radio, tone: "text-violet-600 dark:text-violet-400" },
  { key: "others", label: "Others", icon: Briefcase, tone: "text-blue-600 dark:text-blue-400" },
  { key: "missing", label: "Not started", icon: Clock, tone: "text-amber-600 dark:text-amber-400" },
  { key: "checks", label: "Checks missed", icon: ShieldAlert, tone: "text-rose-600 dark:text-rose-400" },
];
const STEP = 60;

/** Radar for managers: the live map, or the list of officers with their visits. */
export function RadarViewSwitch({ now }: { now: "map" | "list" }) {
  const tab = (on: boolean) => cn("flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium", on ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-foreground/[.06]");
  return (
    <nav aria-label="Radar view" className="flex gap-1 rounded-full bg-foreground/[.06] p-1">
      <Link to="/admin/field-sense" search={{}} aria-current={now === "map" ? "page" : undefined} className={tab(now === "map")}><MapIcon className="h-4 w-4 shrink-0" /><span className="truncate">Live map</span></Link>
      <Link to="/admin/field-sense" search={{ view: "list" }} aria-current={now === "list" ? "page" : undefined} className={tab(now === "list")}><List className="h-4 w-4 shrink-0" /><span className="truncate">Officers &amp; visits</span></Link>
    </nav>
  );
}

/** The same live map inside a dashboard, for everyone with Radar access. */
export function LiveMapSection() {
  const { can, isSuperAdmin } = useCurrentPermissions();
  const [person, setPerson] = useState<string | null>(null);
  if (!isSuperAdmin && !can("field_sense")) return null;
  return <section aria-label="Live map" className="min-w-0"><ControlRoomRadar embedded personId={person ?? undefined} onPerson={setPerson} /></section>;
}

/** One live map everywhere (Radar page, control room, dashboards): everybody on duty, with their day one tap away. */
export function ControlRoomRadar({ personId, onPerson, embedded = false, views = false }: {
  personId?: string;
  onPerson: (id: string | null) => void;
  /** Inside a dashboard: the page keeps its own frame. */
  embedded?: boolean;
  /** Managers can switch to the officers and visits list. */
  views?: boolean;
}) {
  const ready = useHasSupabaseSession();
  const { user } = useAuth();
  const { can, isSuperAdmin, canExplicit } = useCurrentPermissions();
  const controlRoom = !isSuperAdmin && canExplicit("field_sense", "control_room");
  const mobile = useMobileApp();
  const root = useRef<HTMLDivElement>(null);
  // Phones: the map starts under the top bar, whatever its height is.
  useEffect(() => {
    if (!mobile || embedded || !root.current) return;
    root.current.style.setProperty("--cr-top", `${Math.round(root.current.getBoundingClientRect().top + window.scrollY)}px`);
  }, [mobile, embedded]);

  const boardQ = useQuery({ queryKey: ["control-room-board", user?.phone], enabled: ready, staleTime: 25_000, refetchInterval: () => pollMs(30_000), queryFn: fetchBoard });
  const missingQ = useQuery({ queryKey: ["control-room-missing", user?.phone], enabled: ready, staleTime: 110_000, refetchInterval: () => pollMs(120_000), queryFn: fetchMissing });
  const [filter, setFilter] = useState<ControlFilter>("all");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<string[] | null>(null);
  const [limit, setLimit] = useState(STEP);
  const [sheet, setSheet] = useState(false);
  const [profile, setProfile] = useState<string | null>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [centre, setCentre] = useState(0);
  const search = useDeferredValue(query);
  // The page frame gives its whole space to the map; the "?" button moves out of the way of an open list.
  const covered = mobile && (sheet || !!personId);
  useEffect(() => {
    if (!embedded) document.documentElement.setAttribute("data-full-map", covered ? "open" : "");
  }, [covered, embedded]);
  useEffect(() => () => { if (!embedded) document.documentElement.removeAttribute("data-full-map"); }, [embedded]);

  const rows = useMemo(() => boardQ.data?.rows ?? [], [boardQ.data]);
  const missing = useMemo(() => missingQ.data ?? [], [missingQ.data]);
  const counts = useMemo(() => boardCounts(rows, missing), [rows, missing]);
  const view = useMemo(() => {
    if (group) {
      const g = new Set(group);
      return { people: rows.filter((r) => g.has(r.id)), missing: [] as MissingPerson[] };
    }
    return boardView(rows, missing, filter, search);
  }, [rows, missing, filter, search, group]);

  // The open person: from the map, from the not started list, or (a link from Employees) from the employee record.
  const board = rows.find((r) => r.id === personId);
  const gone = missing.find((r) => r.id === personId);
  const otherQ = useQuery({
    queryKey: ["control-room-person", personId],
    enabled: ready && !!personId && !board && !gone && boardQ.isSuccess,
    queryFn: async () => {
      const { data } = await supabase.from("candidates").select("id,full_name,employee_code,mobile,role_key,designations(name),units(name)").eq("id", personId!).maybeSingle();
      return data as unknown as { id: string; full_name: string; employee_code: string | null; mobile: string | null; role_key: string | null; designations: { name: string } | null; units: { name: string } | null } | null;
    },
  });
  const person = useMemo<OpenPerson | null>(() => {
    if (!personId) return null;
    if (board) return { ...board, board };
    if (gone) return { ...gone, missing: gone };
    const o = otherQ.data;
    return o
      ? { id: o.id, name: o.full_name, code: o.employee_code ?? undefined, mobile: o.mobile ?? undefined, role: o.designations?.name, site: o.units?.name,
          kind: o.role_key === "field_officer" ? "field_officer" : o.role_key === "transport" ? "driver" : !o.role_key || o.role_key === "guard" ? "guard" : "staff" }
      : null;
  }, [personId, board, gone, otherQ.data]);
  const date = (personId && dates[personId]) || board?.date || indiaDate();
  const day = usePersonDay(person, date);

  const [hover, setHover] = useState<MapHover | null>(null);
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keep = () => leave.current && clearTimeout(leave.current);
  const onHover = useCallback((h: typeof hover) => {
    if (leave.current) clearTimeout(leave.current);
    if (h) setHover(h);
    else leave.current = setTimeout(() => setHover(null), 220);
  }, []);
  const open = useCallback((id: string) => {
    setHover(null);
    setSheet(true);
    onPerson(id);
  }, [onPerson]);
  const onGroup = useCallback((ids: string[]) => {
    setGroup(ids);
    setSheet(true);
  }, []);
  const pick = (k: ControlFilter) => {
    setFilter(filter === k ? "all" : k);
    setGroup(null);
    setLimit(STEP);
    if (personId) onPerson(null);
    if (mobile) setSheet(k === "missing" && filter !== k);
  };
  const back = () => {
    onPerson(null);
    setDates({});
    if (mobile && !group) setSheet(false);
  };

  const pad = useMemo(() => (mobile ? personId ? { left: 0, top: 0, bottom: 470, edge: 24 } : { left: 0, top: 110, bottom: 150, edge: 40 } : { left: 352, top: 100, bottom: 0, edge: 60 }), [mobile, personId]);
  const mapPeople = useMemo(() => (board && !view.people.includes(board) ? [...view.people, board] : view.people), [view.people, board]);
  const total = view.people.length + view.missing.length;
  const title = group ? `${group.length} people here` : search.trim() ? `${total} found` : filter === "all" ? `${counts.all} on duty now` : filter === "missing" ? `${view.missing.length} not started, ${view.people.length} came late`
    : filter === "checks" ? `${counts.checks} missed by ${total} ${total === 1 ? "person" : "people"}` : `${TILES.find((t) => t.key === filter)!.label}: ${total}`;
  const failed = boardQ.error && !boardQ.data;
  const late = boardQ.data && (boardQ.error || Date.now() - boardQ.dataUpdatedAt > 150_000);

  const list = person ? (
    <PersonDay
      key={person.id}
      person={person}
      date={date}
      day={day}
      onDate={(d) => setDates((x) => ({ ...x, [person.id]: d }))}
      onBack={back}
      onCentre={board ? () => setCentre((n) => n + 1) : undefined}
      onProfile={can("employees") ? () => setProfile(person.id) : undefined}
    />
  ) : personId ? (
    <div className="p-6 text-center text-sm text-muted-foreground">
      {otherQ.isFetching || boardQ.isLoading ? "Opening…" : "This person cannot be shown."}
      <div className="mt-3"><Button variant="outline" className="rounded-full" onClick={back}>Everyone</Button></div>
    </div>
  ) : (
    <>
      <div className="shrink-0 px-3 pb-2 pt-3">
        {views && !mobile && <div className="mb-2"><RadarViewSwitch now="map" /></div>}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => { setQuery(e.target.value); setGroup(null); setLimit(STEP); }} onFocus={() => mobile && setSheet(true)} placeholder="Search name, ID or site" aria-label="Search name, ID or site" className="h-11 rounded-full !pl-10 !pr-10" />
          {query && <button type="button" aria-label="Clear search" onClick={() => setQuery("")} className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full hover:bg-secondary"><X className="h-4 w-4" /></button>}
        </div>
        <div className={cn("mt-2 flex min-h-8 items-center justify-between gap-2 px-1", mobile && !group && filter === "all" && "sr-only")}>
          <span className={cn("truncate text-[13px] font-medium", mobile && "invisible")} role="status">{boardQ.isLoading ? "Loading…" : title}</span>
          {(group || filter !== "all") && <button type="button" className="shrink-0 rounded-full px-2 py-1 text-[13px] font-medium text-accent hover:bg-secondary" onClick={() => { setGroup(null); setFilter("all"); }}>Show everyone</button>}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3" data-lenis-prevent>
        {failed ? (
          <p className="p-6 text-center text-sm text-destructive">{errorMessage(boardQ.error)}</p>
        ) : boardQ.isLoading ? (
          <div className="space-y-2 p-2">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-12 animate-pulse rounded-2xl bg-secondary" />)}</div>
        ) : (
          <>
            {view.missing.slice(0, limit).map((m) => (
              <Row key={m.id} id={m.id} name={m.name} line={`${CONTROL_KIND_LABEL[m.kind]}${m.site ? ` · ${m.site}` : ""}`} right={m.cannot_come ? "Cannot come" : `Due ${startLabel(m.starts)}`} warn mobile={m.mobile} onOpen={open} />
            ))}
            {view.people.slice(0, Math.max(0, limit - view.missing.length)).map((p) => (
              <Row key={p.id} id={p.id} name={p.name} selfie={p.selfie} line={p.on && p.at_client ? `At ${p.at_client}` : `${CONTROL_KIND_LABEL[p.kind]}${p.site ? ` · ${p.site}` : ""}`}
                right={filter === "checks" ? `${p.missed} missed` : !p.on ? "Ended" : p.late && filter === "missing" ? `Late ${clockIST(p.in_at)}` : clockIST(p.in_at)}
                warn={filter === "checks" || (filter === "missing" && !!p.late)} on={p.on} quiet={isQuiet(p)} mobile={p.mobile} onOpen={open} />
            ))}
            {!total && <p className="p-6 text-center text-sm text-muted-foreground">{search.trim() ? "Nobody found. Try the name, ID or site." : filter === "missing" ? "Everyone expected by now has started." : filter === "checks" ? "No check was missed." : "Nobody is on duty here now."}</p>}
            {total > limit && <div className="p-2 text-center"><Button variant="outline" size="sm" className="rounded-full" onClick={() => setLimit(limit + STEP)}>Show more ({total - limit})</Button></div>}
          </>
        )}
      </div>
    </>
  );

  return (
    <div ref={root} data-embedded={embedded || undefined} className={cn("cr-root relative isolate w-full overflow-hidden", embedded ? "rounded-[var(--r-card)]" : "lg:rounded-[var(--r-outer)]")}>
      {embedded ? <h2 className="sr-only">Live map</h2> : <h1 className="sr-only">Radar</h1>}
      <ControlRoomMap people={mapPeople} openId={personId ?? null} route={person ? day.drawn : null} fitKey={`${filter}:${group ? group.join() : ""}:${search}`} recentre={centre} pad={pad} touch={mobile} onHover={onHover} onOpen={open} onGroup={onGroup} />

      {/* Tiles: how many, one tap filters map and list. */}
      {!(mobile && personId) && <div className={cn("absolute z-[600] flex gap-2", mobile ? "scrollbar-hide inset-x-0 top-0 overflow-x-auto px-3 pb-2 pt-2" : "left-[352px] right-3 top-3")} role="group" aria-label="Show on the map">
        {views && mobile && (
          <Link to="/admin/field-sense" search={{ view: "list" }} className="cr-glass w-[112px] shrink-0 rounded-2xl px-3 py-2 text-left">
            <List className="h-[22px] w-5 text-accent" /><span className="mt-1.5 block truncate text-[12px] leading-tight text-muted-foreground">Officers, visits</span>
          </Link>
        )}
        {TILES.map((t) => {
          const on = filter === t.key && !group;
          const busy = t.key === "missing" ? missingQ.isLoading : boardQ.isLoading;
          const bad = t.key === "missing" ? missingQ.error && !missingQ.data : failed;
          return (
            <button key={t.key} type="button" data-panel="true" aria-pressed={on} onClick={() => pick(t.key)}
              className={cn("cr-glass min-w-0 rounded-2xl text-left transition", mobile ? "w-[112px] shrink-0 px-3 py-2" : "flex-1 px-3.5 py-2.5 xl:px-4", on && "ring-2 ring-accent")}>
              <span className="flex items-center justify-between gap-1">
                <span className="text-[22px] font-medium leading-none tabular-nums text-foreground">{bad ? "–" : busy ? "…" : counts[t.key].toLocaleString("en-IN")}</span>
                <t.icon className={cn("h-4 w-4 shrink-0", t.tone)} />
              </span>
              <span className="mt-1.5 block truncate text-[12px] leading-tight text-muted-foreground">{t.label}</span>
              {!mobile && <span className="block truncate text-[11px] leading-tight text-muted-foreground/80">{t.key === "missing" ? `${counts.late} came late` : t.key === "checks" ? "today" : t.key === "others" ? "managers, office" : "on duty now"}</span>}
            </button>
          );
        })}
        <ClientMeetingsDueTile className={mobile ? "w-[112px] shrink-0 px-3 py-2" : "flex-1 px-3.5 py-2.5 xl:px-4"} />
      </div>}

      {(late || failed) && (
        <div role="alert" className={cn("absolute z-[650] flex items-center gap-2 rounded-full bg-amber-500 px-4 py-2 text-[13px] font-medium text-black shadow-lg", mobile ? "inset-x-3 top-[84px] justify-center" : "left-[364px] top-[104px]")}>
          <AlertTriangle className="h-4 w-4 shrink-0" /> {failed ? "The map could not load." : `Not updating. Last picture ${clockIST(new Date(boardQ.dataUpdatedAt).toISOString())}.`}
          <button type="button" className="underline" onClick={() => void boardQ.refetch()}>Try again</button>
        </div>
      )}

      {/* List or the open person's day: one column, so nothing covers the tiles. */}
      <section aria-label="People" data-cr-panel="" className={cn("absolute z-[600] flex flex-col overflow-hidden cr-glass",
        mobile ? "inset-x-2 rounded-3xl" : "bottom-3 left-3 top-3 w-[328px] rounded-3xl")}
        style={mobile ? { bottom: embedded ? 8 : "calc(var(--dock-h) + var(--dock-gap) + var(--safe-bottom) + 8px)", height: sheet || personId ? "min(52dvh, 400px)" : 56 } : undefined}>
        {mobile && !personId && (
          <button type="button" data-panel="true" onClick={() => setSheet(!sheet)} aria-expanded={sheet} className="flex h-14 shrink-0 items-center gap-3 px-4 text-left">
            <Users className="h-5 w-5 text-accent" /><span className="min-w-0 flex-1 truncate text-[15px] font-medium">{boardQ.isLoading ? "Loading…" : title}</span>
            {sheet ? <ChevronDown className="h-5 w-5" /> : <ChevronUp className="h-5 w-5" />}
          </button>
        )}
        {(!mobile || sheet || personId) && list}
      </section>

      {hover && !mobile && hover.people[0]?.id !== personId && <HoverCard key={hover.people.map((p) => p.id).join()} h={hover} width={root.current?.clientWidth ?? 1000} height={root.current?.clientHeight ?? 700} onEnter={keep} onLeave={() => onHover(null)} onOpen={open} />}
      <EmployeeRecordView contactOnly={controlRoom} candidateId={profile} onClose={() => setProfile(null)} />
    </div>
  );
}

function Row({ id, name, selfie, line, right, warn, on, quiet, mobile, onOpen }: { id: string; name: string; selfie?: string; line: string; right: string; warn?: boolean; on?: boolean; quiet?: boolean; mobile?: string; onOpen: (id: string) => void }) {
  return (
    <div className="flex items-center rounded-2xl hover:bg-foreground/[.06]">
      <button type="button" data-panel="true" onClick={() => onOpen(id)} className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-2 py-2 text-left">
        <span className="relative shrink-0">
          <PersonPhoto id={id} name={name} selfie={selfie} />
          {on && <span className={cn("absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card", quiet ? "bg-amber-500" : "bg-emerald-500")} title={quiet ? "The phone has not sent its place for a while" : "On duty"} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[14px] font-medium text-foreground" title={name}>{name}</span>
            <span className={cn("shrink-0 text-[12px] tabular-nums", warn ? "font-medium text-destructive" : "text-muted-foreground")}>{right}</span>
          </span>
          <span className="block truncate text-[12px] text-muted-foreground" title={line}>{line}</span>
        </span>
      </button>
      {mobile && <a href={`tel:${mobile}`} aria-label={`Call ${name}`} className="mr-1 grid h-10 w-10 shrink-0 place-items-center rounded-full text-accent hover:bg-card"><Phone className="h-4 w-4" /></a>}
    </div>
  );
}

/** Hover on a pin: that person. Hover on a number: everyone in it, and the person under the mouse beside the list. */
function HoverCard({ h, width, height, onEnter, onLeave, onOpen }: { h: MapHover; width: number; height: number; onEnter: () => void; onLeave: () => void; onOpen: (id: string) => void }) {
  const [pick, setPick] = useState<BoardPerson | null>(null);
  const group = h.people.length > 1;
  const at = hoverPlace({ x: h.x, y: h.y, width, height, group });
  const up = at.below ? { top: h.y + 26 } : { top: h.y - 26, transform: "translateY(-100%)" };
  if (!group)
    return <div onMouseEnter={onEnter} onMouseLeave={onLeave} data-cr-hover="" className="absolute z-[700] cr-glass w-[270px] rounded-3xl p-4" style={{ left: at.left, ...up }}><PersonFacts p={h.people[0]} onOpen={onOpen} /></div>;
  const list = [...h.people].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div onMouseEnter={onEnter} onMouseLeave={onLeave} data-cr-hover="" className="absolute z-[700] w-[270px]" style={{ left: at.left, ...up }}>
      <div className="cr-glass flex flex-col overflow-hidden rounded-3xl" style={{ maxHeight: at.maxHeight }}>
        <p className="shrink-0 px-4 pb-1.5 pt-3.5 text-[13px] font-medium text-foreground">{list.length} people here</p>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2" data-lenis-prevent>
          {list.slice(0, 100).map((p) => (
            <button key={p.id} type="button" data-panel="true" aria-expanded={pick?.id === p.id} onMouseEnter={() => setPick(p)} onFocus={() => setPick(p)} onClick={() => setPick(p)}
              className={cn("flex w-full min-w-0 items-center gap-3 rounded-2xl px-2 py-1.5 text-left", pick?.id === p.id && "bg-foreground/[.08]")}>
              <PersonPhoto id={p.id} name={p.name} selfie={p.selfie} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium text-foreground" title={p.name}>{p.name}</span>
                <span className="block truncate text-[12px] text-muted-foreground">{CONTROL_KIND_LABEL[p.kind]}{p.site ? ` · ${p.site}` : ""}</span>
              </span>
            </button>
          ))}
          {list.length > 100 && <p className="px-2 py-2 text-[12px] text-muted-foreground">{list.length - 100} more. Click the number to zoom in.</p>}
        </div>
      </div>
      {/* The padding joins the two cards, so the mouse can travel across. */}
      {pick && <div className={cn("absolute w-[278px]", at.below ? "top-0" : "bottom-0", at.cardRight ? "left-full pl-2" : "right-full pr-2")}><div className="cr-glass rounded-3xl p-4"><PersonFacts p={pick} onOpen={onOpen} /></div></div>}
    </div>
  );
}

function PersonFacts({ p, onOpen }: { p: BoardPerson; onOpen: (id: string) => void }) {
  return (
    <>
      <div className="flex items-center gap-3">
        <PersonPhoto id={p.id} name={p.name} selfie={p.selfie} className="h-14 w-14 text-base" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-medium text-foreground" title={p.name}>{p.name}</div>
          <div className="truncate text-[12px] text-muted-foreground">{[p.code && `ID ${p.code}`, p.role ?? CONTROL_KIND_LABEL[p.kind]].filter(Boolean).join(" · ")}</div>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13px]">
        {([["Site", p.site], ["At client", p.on ? p.at_client : null], [p.on ? "On duty since" : "Duty", p.on ? clockIST(p.in_at) : p.out_at ? `${clockIST(p.in_at)} to ${clockIST(p.out_at)}` : clockIST(p.in_at)],
          ["Last seen", p.live ? timeAgo(p.seen_at) : "At start of duty"], ["Checks", p.passed || p.missed ? `${p.passed ?? 0} passed, ${p.missed ?? 0} missed` : null]] as Array<[string, string | null | undefined]>)
          .filter(([, v]) => v)
          .map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="truncate text-right text-foreground" title={v ?? ""}>{v}</dd></div>)}
      </dl>
      <div className="mt-3 flex gap-2">
        {p.mobile && <Button asChild size="sm" className="flex-1 rounded-full"><a href={`tel:${p.mobile}`}><Phone className="mr-1.5 h-4 w-4" />Call</a></Button>}
        <Button size="sm" variant="outline" className="flex-1 rounded-full" onClick={() => onOpen(p.id)}>See the day</Button>
      </div>
    </>
  );
}
