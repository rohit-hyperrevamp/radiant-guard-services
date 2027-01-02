import { formatDate } from '@/lib/format';
import { ScrollingText } from '@/components/ScrollingText';
import { CardInfo } from "@/components/WhyHint";
import { attachModernBasemap } from "@/lib/modern-map";
import { glideTo } from "@/lib/map-glide";
import { useEffect, useMemo, useRef, useState, useDeferredValue } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Map as LeafletMap, Marker } from 'leaflet';
import { supabase } from '@/integrations/supabase/client';
import { useHasSupabaseSession } from '@/lib/supabase-ready';
import { useAuth } from '@/lib/auth';
import { useCurrentPermissions } from '@/lib/rbac';
import { indiaDate, previousIndiaDate, validWorkCoordinates, locationFreshness, type WorkPerson, type WorkPeople } from '@/lib/work-location';
import { matchesSearch } from '@/lib/search-match';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { LocateFixed, Shield, Radio, Truck, Briefcase, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { bindPersonTooltip, clockTime, personPin, personTooltip, timeAgo } from '@/lib/map-people';
import { MapKindFilter, type MapKindChoice } from '@/components/MapKindFilter';
import { DriverDayMap } from '@/components/DriverDayMap';
import { tripPurposeLabel, tripRoute } from '@/lib/transport';
import { DriverDutyRows, driverState } from '@/components/DriverDutyRows';
const kinds = { field_officer: { label: 'Field Officer', icon: Radio }, guard: { label: 'Security Guard', icon: Shield }, driver: { label: 'Driver', icon: Truck }, staff: { label: 'Office staff', icon: Briefcase } };
const time = (iso: string | null) => iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Not recorded';
// Driver hover card ("radar"): vehicle, where he is going and why, last update.
function tripLine(p: WorkPerson) { return p.trip_id ? `${tripRoute(p.trip_from, p.trip_to)} · ${driverState(p).label}` : 'No car given'; }
function driverRows(p: WorkPerson): Array<[string, string | null]> { return [['Car', p.vehicle_number ?? null], ['Ride', tripLine(p)], ...(p.trip_id ? [['Purpose', [tripPurposeLabel(p.trip_purpose_kind), p.trip_purpose].filter(Boolean).join(' · ') || null], ['Start', p.trip_start ? p.trip_start.slice(0, 5) : null]] as Array<[string, string | null]> : []), ['Duty started', clockTime(p.check_in_at)], ['Location', locationLabel(p)], ['Updated', timeAgo(p.located_at)]]; }
function locationLabel(p: WorkPerson) { if (!validWorkCoordinates(p.lat, p.lng)) return 'No location recorded'; const state = locationFreshness(p); return state === 'check_in' ? 'Start duty GPS' : state === 'recent' ? 'Live location' : state === 'stale' ? 'Last reported location — stale' : 'No location recorded'; }
export function WorkTeamMap({ mode = 'radar' }: { mode?: 'radar' | 'transport' }) {
  const ready = useHasSupabaseSession(); const { user } = useAuth(); const { can, canSub, canWidget, isSuperAdmin } = useCurrentPermissions();
  const allowed = isSuperAdmin || (mode === 'transport' ? can('vehicles') && canWidget('driver_team') : can('field_sense'));
  const [date, setDate] = useState(indiaDate()); const today = indiaDate(); const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today;
  const q = useQuery({ queryKey: ['work-map-people', user?.phone, mode, date], enabled: ready && allowed && valid, staleTime: 30_000, refetchInterval: date === today ? 30_000 : false, queryFn: async () => {
    const { data, error } = await supabase.rpc('work_map_people' as never, { _mode: mode, _date: date } as never); if (error) throw error; return data as unknown as WorkPeople;
  }});
  const el = useRef<HTMLDivElement>(null); const map = useRef<LeafletMap | null>(null);
  const markers = useRef(new Map<string, Marker>()); const leaflet = useRef<typeof import('leaflet') | null>(null);
  const [mapReady, setMapReady] = useState(false); const [mapError, setMapError] = useState(''); const fitted = useRef(false);
  const [filter, setFilter] = useState('all'); const [kind, setKind] = useState('all');
  const [search, setSearch] = useState(''); const deferred = useDeferredValue(search); const [person, setPerson] = useState<WorkPerson | null>(null); const [page, setPage] = useState(0);
  const people = useMemo(() => (q.data?.rows ?? []).filter(p => (kind === 'all' || p.kind === kind) && (filter === 'all' || (filter === 'present' ? p.present : filter === 'absent' ? !p.present : p.check_in_at && !p.check_out_at)) && matchesSearch(deferred, [p.full_name, p.employee_code, p.unit_name, p.vehicle_number, p.trip_to])), [q.data, kind, filter, deferred]);
  const kindCounts = useMemo(() => { const c = { field_officer: 0, guard: 0, driver: 0, staff: 0 }; for (const p of q.data?.rows ?? []) if ((filter === 'all' || (filter === 'present' ? p.present : filter === 'absent' ? !p.present : p.check_in_at && !p.check_out_at)) && validWorkCoordinates(p.lat, p.lng)) c[p.kind]++; return c; }, [q.data, filter]);
  const located = useMemo(() => people.filter(p => validWorkCoordinates(p.lat, p.lng)), [people]);
  const currentPage = Math.min(page, Math.max(0, Math.ceil(people.length / 10) - 1));
  const selectDate = (value: string) => { setDate(value); fitted.current = false; setPage(0); setPerson(null); };
  useEffect(() => {
    if (!allowed) return; let cancelled = false; let observer: ResizeObserver | undefined;
    void (async () => {
      try {
        const L = await import('leaflet'); await import('leaflet/dist/leaflet.css'); if (cancelled || !el.current) return;
        leaflet.current = L; map.current = L.map(el.current, { center: [22.9734, 78.6569], zoom: 5 });
        attachModernBasemap(L as never, map.current);
        observer = new ResizeObserver(() => map.current?.invalidateSize()); observer.observe(el.current); setMapReady(true);
      } catch { if (!cancelled) setMapError('The map could not load. Saved employee locations remain available below.'); }
    })();
    return () => { cancelled = true; observer?.disconnect(); map.current?.remove(); map.current = null; markers.current.clear(); setMapReady(false); fitted.current = false; };
  }, [allowed]);
  useEffect(() => {
    const L = leaflet.current; const m = map.current; if (!mapReady || !L || !m) return; const ids = new Set<string>();
    for (const p of located) {
      if (p.lat == null || p.lng == null) continue; ids.add(p.id);
      // Online = on duty right now (checked in, not out) or a live device fix in the last 2 minutes.
      const online = (p.present && !!p.check_in_at && !p.check_out_at && date === today) || locationFreshness(p) === 'recent';
      const tip = personTooltip({ kind: p.kind, name: p.full_name, code: p.employee_code, online, status: !p.present ? 'Not marked' : p.check_out_at ? 'Duty ended' : p.check_in_at ? 'On duty' : 'Present',
        rows: mode === 'transport' ? driverRows(p) : [['Site', p.unit_name], ['Duty started', clockTime(p.check_in_at)], ['Duty ended', clockTime(p.check_out_at)], ['Location', locationLabel(p)], ['Updated', timeAgo(p.located_at)]] });
      const icon = L.divIcon(personPin(p.kind, { online }));
      const existing = markers.current.get(p.id);
      if (existing) { glideTo(existing, [p.lat, p.lng]); existing.setIcon(icon); existing.setTooltipContent(tip); existing.off('click'); existing.on('click', () => setPerson(p)); }
      else { const marker = L.marker([p.lat, p.lng], { icon }).addTo(m); bindPersonTooltip(marker as never, tip); marker.on('click', () => setPerson(p)); markers.current.set(p.id, marker); }
    }
    for (const [id, marker] of markers.current) if (!ids.has(id)) { m.removeLayer(marker); markers.current.delete(id); }
    // Follow people who move: when nobody is left in the picture, fit it again (someone who zoomed in on one person is not disturbed).
    if (fitted.current && located.length && date === today && !located.some(p => p.lat != null && p.lng != null && m.getBounds().contains([p.lat, p.lng]))) fitted.current = false;
    if (!fitted.current && located.length) { m.fitBounds(L.latLngBounds(located.flatMap(p => p.lat != null && p.lng != null ? [[p.lat, p.lng] as [number, number]] : [])).pad(.15), { maxZoom: 15 }); fitted.current = true; }
  }, [mapReady, located, date, today, mode]);
  if (!allowed) return null;
  return <section className="my-4 min-w-0 space-y-3 rounded-[var(--r-card)] bg-card p-4 sm:p-6" aria-label={mode === 'transport' ? 'Drivers on the map' : 'Field team locations'}>
    <header className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-medium leading-tight text-foreground">{mode === 'transport' ? 'My drivers' : 'Field team locations'}<CardInfo k={mode === 'transport' ? 'driver_team' : 'radar'} /></h2><div className="flex flex-wrap items-center gap-2"><Button size="sm" variant={date === today ? 'default' : 'outline'} onClick={() => selectDate(today)}>Today</Button><Button size="sm" variant={date === previousIndiaDate() ? 'default' : 'outline'} onClick={() => selectDate(previousIndiaDate())}>Yesterday</Button><Input type="date" aria-label="Map date" max={today} className="w-40" value={date} onChange={e => selectDate(e.target.value)} /></div></header>
    {!valid && <p className="text-sm text-destructive">Choose a date no later than today.</p>}
    <div className="flex flex-wrap gap-3">{mode === 'transport' ? [{ label: 'All drivers', n: q.data?.total, f: 'all' }, { label: 'Present', n: q.data?.present, f: 'present' }, { label: 'Not in', n: q.data ? q.data.total - q.data.present : undefined, f: 'absent' }, { label: 'On duty', n: q.data?.onDuty, f: 'on_duty' }].map(s => <Button key={s.f} variant="outline" data-panel="true" className={cn('h-auto min-w-32 flex-1 flex-col gap-2 p-3', filter === s.f && 'ring-2 ring-ring')} onClick={() => { setFilter(s.f); setPage(0); }}><span className="text-xs text-muted-foreground">{s.label}</span><b className="text-2xl">{q.error ? '—' : s.n ?? '…'}</b></Button>) : null}</div>
    {/* The drivers come first: who is in, on which job and car. The map below shows where. */}
    {mode === 'transport' && <DriverDutyRows people={people.slice(currentPage * 10, (currentPage + 1) * 10)} today={date === today} canAssign={canSub('vehicles', 'trips', 'edit')} onLive={setPerson} onChanged={() => void q.refetch()} />}
    <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground"><div className="flex flex-wrap gap-4">{(mode === 'transport' ? ['driver'] as const : ['field_officer', 'guard', 'staff'] as const).map(k => { const v = kinds[k]; return <span key={k} className="flex items-center gap-2"><span aria-hidden className={cn('rmap-legend-dot', `rmap-legend-${k}`)} />{v.label}</span>; })}<span className="flex items-center gap-2"><span aria-hidden className="relative inline-block h-2.5 w-2.5 rounded-full bg-emerald-500 ring-4 ring-emerald-500/25" />Online now</span></div><span>{located.length} saved locations · {formatDate(date)}</span></div>
    {q.error ? <p role="alert" className="text-sm text-destructive">Locations could not load: {q.error.message}</p> : !q.isLoading && valid && !located.length ? <p className="text-sm text-muted-foreground">{people.length ? 'These employees have no saved GPS location for this date.' : `No recorded check-ins for this selection on ${date}.`}</p> : null}
    {mapError && <p role="alert" className="text-sm text-destructive">{mapError}</p>}
    <div className="relative isolate z-0 w-full overflow-hidden rounded-[var(--r-card)]"><div ref={el} className="work-team-map h-[300px] w-full sm:h-[380px]" />{mode === 'radar' && <div className="pointer-events-none absolute bottom-8 left-3 z-[500] max-w-[calc(100%-5rem)]"><MapKindFilter value={kind as MapKindChoice} onChange={v => { setKind(v); setPage(0); fitted.current = false; }} counts={kindCounts} kinds={['field_officer', 'guard', 'staff']} /></div>}<div className="pointer-events-none absolute inset-x-0 bottom-0 z-[500] flex justify-end p-3 pb-7"><Button variant="outline" size="icon" aria-label="Fit team locations" title="Fit team locations" disabled={!located.length || !mapReady} className="pointer-events-auto static shadow-md" onClick={() => { const L = leaflet.current; const m = map.current; if (L && m && located.length) m.fitBounds(L.latLngBounds(located.flatMap(p => p.lat != null && p.lng != null ? [[p.lat, p.lng] as [number, number]] : [])).pad(.15), { maxZoom: 15 }); }}><LocateFixed className="h-4 w-4" /></Button></div></div>
    {(mode !== 'transport' || (q.data?.rows.length ?? 0) > 10) && <Input aria-label="Search mapped employees" placeholder="Search name, employee ID or site…" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} />}
    {mode !== 'transport' &&
    <div className="grid w-full grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">{people.slice(currentPage * 10, (currentPage + 1) * 10).map(p => <Button key={p.id} variant="ghost" data-panel="true" className="flex h-auto w-full min-w-0 items-center justify-between gap-3 bg-muted p-3 text-left hover:bg-muted/70" onClick={() => setPerson(p)}><span className="min-w-0 flex-1"><ScrollingText text={`${p.full_name} · ${p.employee_code ?? 'No ID'}`} className="font-medium" /><ScrollingText text={[kinds[p.kind].label, p.unit_name, locationLabel(p)].filter(Boolean).join(' · ')} className="text-xs text-muted-foreground" /></span><Badge variant="outline">{!p.present ? 'Not marked' : p.check_out_at ? 'Duty ended' : p.check_in_at ? 'On duty' : 'Present'}</Badge></Button>)}</div>}
    {people.length > 10 && <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground"><span>{people.length} employees · Page {currentPage + 1} of {Math.ceil(people.length / 10)}</span><div className="flex gap-2"><Button variant="outline" size="icon" aria-label="Previous map employee page" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><ChevronLeft className="h-4 w-4" /></Button><Button variant="outline" size="icon" aria-label="Next map employee page" disabled={(currentPage + 1) * 10 >= people.length} onClick={() => setPage(currentPage + 1)}><ChevronRight className="h-4 w-4" /></Button></div></div>}
    {person && <Dialog open onOpenChange={open => { if (!open) setPerson(null); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"><DialogHeader><DialogTitle>{person.full_name}</DialogTitle></DialogHeader>{person.kind !== 'staff' && <DriverDayMap driverId={person.id} date={date} radar={mode === 'radar'} />}<dl className="grid grid-cols-[minmax(90px,1fr)_minmax(0,2fr)] gap-3 text-sm">{[['Employee ID', person.employee_code], ['Role', kinds[person.kind].label], ...(mode === 'transport' ? driverRows(person).filter(([l]) => l !== 'Checked in' && l !== 'Location' && l !== 'Updated') : []), ['Site', person.unit_name], ['Attendance', person.present ? 'Present' : 'Not marked present'], ['Check-in', time(person.check_in_at)], ['Check-out', time(person.check_out_at)], ['Location source', locationLabel(person)], ['Recorded at', time(person.located_at)], ['Accuracy', person.accuracy != null ? `±${Math.round(person.accuracy)} m` : 'Not recorded']].map(([label, value]) => <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="break-words">{value ?? 'Not recorded'}</dd></div>)}</dl>{validWorkCoordinates(person.lat, person.lng) && <a className="text-sm text-accent underline" href={`https://www.google.com/maps?q=${person.lat},${person.lng}`} target="_blank" rel="noreferrer">Open recorded coordinates</a>}</DialogContent></Dialog>}
  </section>;
}
