import { glideTo } from "@/lib/map-glide";
import { useEffect, useMemo, useRef, useState } from "react";
import { CardInfo } from "@/components/WhyHint";
import { pollMs } from "@/lib/device-perf";
import { attachModernBasemap } from "@/lib/modern-map";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { SlitBar, SlitRing, VizStat } from "@/components/viz/Viz";
import { supabase } from "@/integrations/supabase/client";
import { ROLE_KEYS } from "@/lib/role-keys";
import { useManagerFieldOfficerScope } from "@/lib/use-manager-scope";
import { useCurrentPermissions } from "@/lib/rbac";
import { useAuth } from "@/lib/auth";
import {
  indiaDate,
  locationFreshness,
  validWorkCoordinates,
  type WorkPeople,
  type WorkPerson,
} from "@/lib/work-location";
import { bindPersonTooltip, clockTime, personPin, personTooltip, timeAgo } from "@/lib/map-people";
import { MapKindFilter, type MapKindChoice } from "@/components/MapKindFilter";

export type LivePunch = {
  id: string;
  candidate_id: string;
  check_in_at: string | null;
  last_lat: number | null;
  last_lng: number | null;
  last_seen_at: string | null;
  battery_pct: number | null;
  network_type: string | null;
  candidate: { full_name: string | null; employee_code: string | null } | null;
};

function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function guardLocation(p: WorkPerson) {
  const state = locationFreshness(p);
  return state === "check_in"
    ? "Start duty GPS"
    : state === "recent"
      ? "Live device location"
      : state === "stale"
        ? "Last known location"
        : null;
}

/**
 * Radar, consumed on the operations homepage: live field-officer map with the
 * day's ping counts. The full Radar screen stays one click away.
 */
export function useOperationsRadarLive(enabled = true) {
  const managerScope = useManagerFieldOfficerScope();
  // Managers only track the officers reporting to them.
  const officerIds = managerScope.isScoped ? [...managerScope.fieldOfficerIds].sort() : null;

  return useQuery({
    queryKey: ["ops-radar-live", today(), officerIds ?? "all"],
    enabled: enabled && !managerScope.isLoading,
    refetchInterval: () => pollMs(30_000),
    queryFn: async (): Promise<LivePunch[]> => {
      if (officerIds && officerIds.length === 0) return [];
      if (officerIds) {
        // Managers: one secure lookup of their own field officers live today
        // (row-by-row permission checks on check-ins are too slow for this).
        const { data, error } = await (
          supabase.rpc as unknown as (
            fn: string,
            args: Record<string, unknown>,
          ) => Promise<{ data: unknown; error: { message: string } | null }>
        )("team_live_field_officers", { _date: today() });
        if (error) throw new Error(error.message);
        return (
          (data ?? []) as Array<
            LivePunch & { full_name: string | null; employee_code: string | null }
          >
        ).map((r) => ({
          ...r,
          candidate: { full_name: r.full_name, employee_code: r.employee_code },
        }));
      }
      let q = supabase
        .from("self_attendance_punches" as never)
        .select(
          "id, candidate_id, check_in_at, last_lat, last_lng, last_seen_at, battery_pct, network_type, candidate:candidates!inner(full_name, employee_code, role_key)",
        )
        .eq("punch_date", today())
        .not("check_in_at", "is", null)
        .is("check_out_at", null)
        .eq("candidate.role_key", ROLE_KEYS.FIELD_OFFICER);
      if (officerIds) q = q.in("candidate_id", officerIds);
      const { data, error } = await q.order("last_seen_at", {
        ascending: false,
        nullsFirst: false,
      });
      if (error) throw error;
      return (data ?? []) as unknown as LivePunch[];
    },
  });
}

export function OperationsRadarSummary({ expanded = false }: { expanded?: boolean }) {
  const qc = useQueryClient();
  const mapEl = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const markersRef = useRef<Map<string, any>>(new Map());
  const LRef = useRef<any>(null);
  const [ready, setReady] = useState(false);
  const fittedRef = useRef(false);

  const liveQ = useOperationsRadarLive();

  const managerScope = useManagerFieldOfficerScope();
  const scopedOfficerCount = managerScope.isScoped ? managerScope.fieldOfficerIds.size : null;

  const totalsQ = useQuery({
    queryKey: ["ops-radar-totals", scopedOfficerCount],
    enabled: !managerScope.isLoading,
    staleTime: 60_000,
    queryFn: async () => {
      if (scopedOfficerCount != null) return { fo: scopedOfficerCount };
      const fo = await supabase
        .from("candidates" as never)
        .select("id", { count: "exact", head: true })
        .eq("role_key", ROLE_KEYS.FIELD_OFFICER)
        .in("status", ["approved", "active"]);
      return { fo: fo.count ?? 0 };
    },
  });

  const rows = useMemo(
    () => (liveQ.data ?? []).filter((r) => r.last_lat != null && r.last_lng != null),
    [liveQ.data],
  );

  // Guards on duty today with a saved check-in location (same scoped source as the Radar map).
  const { can, isSuperAdmin } = useCurrentPermissions();
  const { user } = useAuth();
  const canSeeTeam = isSuperAdmin || can("field_sense");
  const guardsQ = useQuery({
    queryKey: ["work-map-people", user?.phone, "radar", indiaDate()],
    enabled: canSeeTeam && !!user,
    staleTime: 30_000,
    refetchInterval: () => pollMs(30_000),
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        "work_map_people" as never,
        { _mode: "radar", _date: indiaDate() } as never,
      );
      if (error) throw error;
      return data as unknown as WorkPeople;
    },
  });
  const guards = useMemo(
    () =>
      (guardsQ.data?.rows ?? []).filter(
        (p) => p.kind === "guard" && p.present && validWorkCoordinates(p.lat, p.lng),
      ),
    [guardsQ.data],
  );
  // Office staff with "Show on Radar" on (Attendance Location Rules).
  const staff = useMemo(
    () =>
      (guardsQ.data?.rows ?? []).filter(
        (p) => p.kind === "staff" && p.present && validWorkCoordinates(p.lat, p.lng),
      ),
    [guardsQ.data],
  );
  const [kindFilter, setKindFilter] = useState<MapKindChoice>("all");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      await import("leaflet/dist/leaflet.css");
      if (cancelled || !mapEl.current) return;
      LRef.current = L;
      const map = L.map(mapEl.current, { center: [22.9734, 78.6569], zoom: 4, zoomControl: true });
      attachModernBasemap(L, map);
      mapRef.current = map;
      setReady(true);
    })();
    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      markersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (!ready || !mapRef.current || !LRef.current) return;
    const L = LRef.current;
    const map = mapRef.current;
    const seen = new Set<string>();
    const points: [number, number][] = [];
    const place = (key: string, lat: number, lng: number, icon: unknown, tip: HTMLElement) => {
      seen.add(key);
      points.push([lat, lng]);
      const existing = markersRef.current.get(key);
      if (existing) {
        glideTo(existing, [lat, lng]);
        existing.setIcon(icon);
        existing.setTooltipContent(tip);
      } else {
        const m = L.marker([lat, lng], { icon }).addTo(map);
        bindPersonTooltip(m, tip);
        markersRef.current.set(key, m);
      }
    };
    if (kindFilter === "all" || kindFilter === "field_officer")
      for (const r of rows) {
        const online =
          !!r.last_seen_at && Date.now() - new Date(r.last_seen_at).getTime() <= 5 * 60_000;
        const lowBattery = r.battery_pct != null && r.battery_pct <= 15;
        place(
          `fo:${r.id}`,
          r.last_lat as number,
          r.last_lng as number,
          L.divIcon(personPin("field_officer", { online, warn: lowBattery })),
          personTooltip({
            kind: "field_officer",
            name: r.candidate?.full_name ?? "Field officer",
            code: r.candidate?.employee_code,
            online,
            status: online ? "Online now" : "On duty",
            rows: [
              ["Duty started", clockTime(r.check_in_at)],
              ["Last seen", timeAgo(r.last_seen_at)],
              ["Battery", r.battery_pct != null ? `${r.battery_pct}%` : null],
              ["Network", r.network_type],
            ],
          }),
        );
      }
    if (kindFilter === "all" || kindFilter === "staff")
      for (const st of staff) {
        const online = !!st.check_in_at && !st.check_out_at;
        place(
          `s:${st.id}`,
          Number(st.lat),
          Number(st.lng),
          L.divIcon(personPin("staff", { online })),
          personTooltip({
            kind: "staff",
            name: st.full_name,
            code: st.employee_code,
            online,
            status: online ? "On duty" : st.check_out_at ? "Duty ended" : "Present",
            rows: [
              ["Office", st.unit_name],
              ["Duty started", clockTime(st.check_in_at)],
              ["Duty ended", clockTime(st.check_out_at)],
              ["Location", guardLocation(st)],
            ],
          }),
        );
      }
    if (kindFilter === "all" || kindFilter === "guard")
      for (const g of guards) {
        const online = !!g.check_in_at && !g.check_out_at;
        place(
          `g:${g.id}`,
          Number(g.lat),
          Number(g.lng),
          L.divIcon(personPin("guard", { online })),
          personTooltip({
            kind: "guard",
            name: g.full_name,
            code: g.employee_code,
            online,
            status: online ? "On duty" : g.check_out_at ? "Duty ended" : "Present",
            rows: [
              ["Site", g.unit_name],
              ["Duty started", clockTime(g.check_in_at)],
              ["Duty ended", clockTime(g.check_out_at)],
              ["Location", guardLocation(g)],
            ],
          }),
        );
      }
    for (const [id, m] of markersRef.current) {
      if (!seen.has(id)) {
        map.removeLayer(m);
        markersRef.current.delete(id);
      }
    }
    if (points.length > 0 && !fittedRef.current) {
      const bounds = L.latLngBounds(points);
      if (points.length === 1) map.setView(bounds.getCenter(), 13, { animate: true });
      else map.fitBounds(bounds.pad(0.25), { maxZoom: 13, animate: true });
      fittedRef.current = true;
    }
  }, [rows, guards, staff, kindFilter, ready]);

  const onDuty = (liveQ.data ?? []).length;
  const charged = rows.filter((r) => (r.battery_pct ?? 100) > 40).length;

  return (
    <section className="@container rounded-[var(--r-card)] bg-card">
      <header className="flex items-center justify-between gap-3 px-4 pt-4 sm:px-5">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Radar
          </div>
          <h3 className="mt-0.5 font-display text-[17px] font-medium text-foreground">
            Field team live now<CardInfo k="radar" />
          </h3>
        </div>
        {!expanded && (
          <Link
            to="/admin/field-sense"
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[12px] text-foreground ring-1 ring-border hover:bg-secondary"
          >
            Full map <ArrowUpRight className="h-3 w-3" />
          </Link>
        )}
      </header>

      <div className="grid grid-cols-1 gap-2 px-4 py-3 @lg:grid-cols-3 sm:gap-3 sm:px-5">
        <VizStat
          label="Field officers"
          value={totalsQ.data?.fo ?? 0}
          sub={`${onDuty} on duty now`}
          chartSide
          chart={
            <SlitRing
              value={onDuty}
              max={Math.max(1, totalsQ.data?.fo ?? 0)}
              size={48}
              segments={24}
            >
              <span className="text-[11px] font-medium tabular-nums text-foreground">
                {totalsQ.data?.fo ? `${Math.round((100 * onDuty) / totalsQ.data.fo)}%` : "—"}
              </span>
            </SlitRing>
          }
        />
        <VizStat
          label="With GPS ping"
          value={`${rows.length}/${onDuty}`}
          chart={<SlitBar value={rows.length} max={Math.max(1, onDuty)} segments={24} height={9} />}
        />
        <VizStat
          label="Healthy battery"
          value={charged}
          sub="Above 40% charge"
          chart={
            <SlitBar value={charged} max={Math.max(1, rows.length)} segments={24} height={9} />
          }
        />
      </div>

      <div className="px-4 pb-4 sm:px-5 sm:pb-5">
        <div className="relative isolate">
          <div
            ref={mapEl}
            className={`${expanded ? "h-[min(62vh,620px)] min-h-[440px]" : "h-[340px]"} w-full overflow-hidden rounded-[var(--r-inner)]`}
          />
          <div className="pointer-events-none absolute bottom-3 left-3 z-[500] max-w-[calc(100%-1.5rem)]">
            <MapKindFilter
              value={kindFilter}
              onChange={(v) => {
                setKindFilter(v);
                fittedRef.current = false;
              }}
              counts={{
                field_officer: rows.length,
                guard: canSeeTeam ? guards.length : 0,
                staff: canSeeTeam ? staff.length : 0,
              }}
              kinds={
                canSeeTeam
                  ? staff.length
                    ? ["field_officer", "guard", "staff"]
                    : ["field_officer", "guard"]
                  : ["field_officer"]
              }
            />
          </div>
        </div>
      </div>
    </section>
  );
}

// Location beacons update punches every few seconds. Refetching on each one
// flooded the database whenever a dashboard was open; refresh at most every 30s.
let lastRefresh = 0;
let pendingRefresh: ReturnType<typeof setTimeout> | null = null;
function throttledRefresh(run: () => void) {
  const wait = 30_000 - (Date.now() - lastRefresh);
  if (wait <= 0) {
    lastRefresh = Date.now();
    run();
    return;
  }
  if (pendingRefresh) return;
  pendingRefresh = setTimeout(() => {
    pendingRefresh = null;
    lastRefresh = Date.now();
    run();
  }, wait);
}
