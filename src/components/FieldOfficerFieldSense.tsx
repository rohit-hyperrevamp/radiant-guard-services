import { dateRangeLabel } from "@/lib/date-range-label";
import { roadRoute } from "@/lib/road-route";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Camera,
  CheckCircle2,
  Flag,
  Loader2,
  MapPin,
  Navigation,
  PauseCircle,
  Route as RouteIcon,
  Search,
  Star,
  X,
} from "lucide-react";
import { matchesSearch, serverSearchWords } from "@/lib/search-match";
import { openVisitRequests } from "@/components/radar/VisitAlert";
import { CANCEL_REASONS, VisitReason } from "@/components/radar/VisitReason";
import { VisitTravelScreen } from "@/components/radar/VisitTravelScreen";
import { changeVisit, fetchHeldVisits, isCompletedVisit, isOpenVisit, navigationUrl, type HeldVisit } from "@/lib/visit-flow";
import { clockIST, durationLabel } from "@/lib/radar-status";
import { QuickWords, VisitPointsChecklist, VisitPointsView, visitPointsKey } from "@/components/radar/VisitPoints";
import { byDueThenNear, dueWords, fetchClientMeetings } from "@/lib/client-meetings";
import { bestPlace, fetchPlaces, fetchVisitPoints, type SitePlace } from "@/lib/site-places";


import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { SignaturePad } from "@/components/SignaturePad";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { captureVisitPhoto } from "@/lib/attendance-selfie";
import {
  distanceMeters,
  formatDistance,
  getCurrentPosition,
  pushTelemetry,
  readBattery,
  readNetworkType,
  verifyFaceForAttendance,
  type Geo,
  fetchTodayPunch,
} from "@/lib/self-attendance";
import {
  cancelPlan,
  clearLocalPlan,
  completeVisit,
  createVisit,
  fetchActivePlan,
  planVisit,
  visitOutcomeLabel,
  visitPurposeLabel,
  VISIT_OUTCOMES,
  VISIT_PURPOSES,
  VISIT_REASONS,
  visitReasonText,
  type VisitOutcome,
  type VisitPlan,
  type VisitPurpose,
  fetchLastVisitPerUnit,
  fetchMonthVisitCounts,
  fetchTodayTrackPoints,
  fetchTodayVisits,
  fetchVisitsInRange,
  insertTrackPoint,
  resolveRange,
  signedProofUrl,
  uploadVisitProof,
  type FieldVisit,
  type RangePreset,
} from "@/lib/field-visits";
import { FieldSenseRangeFilter } from "@/components/FieldSenseRangeFilter";
import {
  completeFieldVisitRequestForUnit,
  completeFieldVisitRequestByVisit,
  listOpenRequestsForCandidate,
} from "@/lib/field-visit-requests";
import { errorText } from "@/lib/form-copy";
import { isNetworkError } from "@/lib/error-recovery";
import { dutyText } from "@/lib/duty-words";
import { useCurrentUserRole } from "@/lib/use-current-user-role";


type FoUnit = {
  unit_id: string;
  unit_name: string;
  unit_code: string | null;
  customer_name: string | null;
  branch_name: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  /** This site's own allowed distance; empty = the field officer default. */
  radius_m?: number | null;
  /** Several places on this site ("Gate 1"); empty = the one pin above. */
  places?: SitePlace[];
  /** No client meeting yet in this person's period (week, or 2 weeks for an operations manager). */
  due?: boolean;
};

const TRACK_INTERVAL_MS = 30_000;
/**
 * How close a field officer must be to a client site to check in / finish. The database decides
 * (field_visit_proof_rules); this copy of its rule only drives the hints. Set in Attendance Location Rules.
 */
type VisitRule = { radiusM: number; photoRequired: boolean; signatureRequired: boolean; finishAtSite: boolean };
let visitRule: VisitRule = { radiusM: 300, photoRequired: true, signatureRequired: true, finishAtSite: true };
async function loadVisitRule(): Promise<void> {
  const { data } = await supabase.rpc("my_attendance_location_rule" as never);
  const r = data as { radius_m?: number; visit_photo_required?: boolean; visit_signature_required?: boolean; visit_checkout_at_site?: boolean } | null;
  if (r) visitRule = { radiusM: r.radius_m ?? 300, photoRequired: r.visit_photo_required !== false, signatureRequired: r.visit_signature_required !== false, finishAtSite: r.visit_checkout_at_site !== false };
}
const siteRadius = (unit: FoUnit | null) => unit?.radius_m ?? visitRule.radiusM;
/** GPS drift allowance added on top of the geofence, capped so it can't be abused. */
const MAX_ACCURACY_ALLOWANCE_M = 150;
/** Above this GPS uncertainty we do not trust the reading enough to save it on the site. */
const MAX_CAPTURE_ACCURACY_M = 100;

function geofenceAllowanceMeters(radius: number, accuracy: number | null | undefined): number {
  const acc = typeof accuracy === "number" && Number.isFinite(accuracy) ? Math.max(0, accuracy) : 0;
  return radius + Math.min(acc, MAX_ACCURACY_ALLOWANCE_M);
}

type RouteCoord = {
  lat: number;
  lng: number;
  at: string;
  kind: "punch-in" | "track" | "visit-in" | "visit-out" | "current" | "punch-out";
};

function hasGeo(lat: unknown, lng: unknown): lat is number {
  return typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng);
}

function pushRouteCoord(points: RouteCoord[], point: RouteCoord | null) {
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return;
  const prev = points[points.length - 1];
  if (prev) {
    const d = distanceMeters({ lat: prev.lat, lng: prev.lng }, { lat: point.lat, lng: point.lng }) ?? 0;
    if (d < 8 && prev.kind === point.kind) return;
  }
  points.push(point);
}

function unitGeo(unit: FoUnit | null | undefined): { lat: number; lng: number } | null {
  if (!unit || unit.latitude == null || unit.longitude == null) return null;
  const lat = Number(unit.latitude);
  const lng = Number(unit.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function whenAgo(iso: string | null): string {
  if (!iso) return "—";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function todayPunchDate(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Units come from the pre-joined `field_officer_scope` projection through
 * `get_my_field_scope()` — one indexed lookup by candidate id, no master-table
 * scans. The projection is kept current by database triggers on unit mappings,
 * scope assignments, units and organizations, so reads never recompute scope.
 */
type ScopeRow = {
  unit_id: string;
  unit_name: string;
  unit_code: string | null;
  customer_name: string | null;
  branch_name: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
};

const foUnitsCacheKey = (candidateId: string) => `radiant:fo-units:${candidateId}`;

function readUnitsSnapshot(candidateId: string): FoUnit[] | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.localStorage.getItem(foUnitsCacheKey(candidateId));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as FoUnit[];
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function writeUnitsSnapshot(candidateId: string, units: FoUnit[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(foUnitsCacheKey(candidateId), JSON.stringify(units));
  } catch {
    /* storage full or unavailable — cache is best-effort */
  }
}

function toFoUnits(rows: ScopeRow[]): FoUnit[] {
  return rows.map((r) => ({
    unit_id: r.unit_id,
    unit_name: r.unit_name,
    unit_code: r.unit_code,
    customer_name: r.customer_name,
    branch_name: r.branch_name,
    address: r.address,
    latitude: r.latitude,
    longitude: r.longitude,
  }));
}

async function loadFoUnits(candidateId: string): Promise<FoUnit[]> {
  // Always load the viewed officer's scope (not the viewer's) so admins on
  // Day Patrol see the officer's assigned sites.
  const { data, error } = await supabase.rpc("get_field_scope_for" as never, { _candidate_id: candidateId } as never);
  let rows = ((data ?? []) as unknown) as ScopeRow[];
  if (error) throw error;
  // Self-heal a cold projection row (first login after a mapping import).
  if (rows.length === 0) {
    const me = await supabase.rpc("current_user_candidate_id" as never);
    if ((me.data as string | null) === candidateId) {
      const fresh = await supabase.rpc("get_my_field_scope_fresh" as never);
      rows = ((fresh.data ?? []) as unknown) as ScopeRow[];
    }
  }
  // Client meetings that are due. An operations manager has no scope rows of their own: their sites come from here.
  const meetings = await fetchClientMeetings(candidateId).catch(() => []);
  const due = new Set(meetings.filter((m) => m.due).map((m) => m.unit_id));
  const known = new Set(rows.map((r) => r.unit_id));
  rows = [...rows, ...meetings.filter((m) => !known.has(m.unit_id))];
  const { fetchActiveClientIds } = await import("@/lib/active-clients");
  const activeIds = await fetchActiveClientIds();
  // The scope list is a saved copy; the place, address and distance come from the site itself, so a location saved today shows today.
  const ids = rows.map((r) => r.unit_id);
  const chunks = Array.from({ length: Math.ceil(ids.length / 150) }, (_, i) => ids.slice(i * 150, i * 150 + 150));
  const [sites, , places] = await Promise.all([
    Promise.all(chunks.map((c) => supabase.from("units" as never).select("id, latitude, longitude, client_address, geofence_radius_m").in("id", c))),
    loadVisitRule(),
    fetchPlaces(ids),
  ]);
  const own = new Map(sites.flatMap((r) => (r.data ?? []) as unknown as UnitRow[]).map((r) => [r.id, r]));
  const units = toFoUnits(rows)
    .filter((unit) => activeIds.has(unit.unit_id))
    .map((unit) => {
      const site = own.get(unit.unit_id);
      return site ? { ...unit, latitude: site.latitude, longitude: site.longitude, address: site.client_address ?? unit.address, radius_m: site.geofence_radius_m ?? null } : unit;
    })
    .map((unit) => ({ ...unit, places: places.get(unit.unit_id) ?? [], due: due.has(unit.unit_id) }));
  writeUnitsSnapshot(candidateId, units);
  return units;
}

const visitErrorText = (err: unknown, fallback: string) =>
  isNetworkError(err, navigator.onLine) ? dutyText("en", "noInternet") : errorText(err, fallback);

type UnitRow = { id: string; name: string; code: string | null; client_address: string | null; latitude: number | null; longitude: number | null; geofence_radius_m?: number | null; customers: { name: string | null } | null };
const UNIT_COLUMNS = "id, name, code, client_address, latitude, longitude, geofence_radius_m, customers(name)";
const toFoUnit = (r: UnitRow): FoUnit => ({ unit_id: r.id, unit_name: r.name, unit_code: r.code, customer_name: r.customers?.name ?? null, branch_name: null, address: r.client_address, latitude: r.latitude, longitude: r.longitude, radius_m: r.geofence_radius_m ?? null });

/** A site outside the officer's mapped list (requested visit, or picked from "Other client sites"). */
async function loadUnitById(unitId: string): Promise<FoUnit | null> {
  const [{ data }, places] = await Promise.all([supabase.from("units" as never).select(UNIT_COLUMNS).eq("id", unitId).maybeSingle(), fetchPlaces([unitId])]);
  return data ? { ...toFoUnit(data as unknown as UnitRow), places: places.get(unitId) ?? [] } : null;
}

/** Other active client sites by name / CLI code — whatever the officer's row security lets them read. */
async function searchOtherUnits(query: string, exclude: Set<string>): Promise<FoUnit[]> {
  const words = serverSearchWords(query);
  if (!words.length) return [];
  let q = supabase.from("units" as never).select(UNIT_COLUMNS).eq("status", "active");
  for (const w of words) q = q.or(`name.ilike.%${w}%,code.ilike.%${w}%`);
  const { data, error } = await q.order("name").limit(25);
  if (error) throw error;
  const found = ((data ?? []) as unknown as UnitRow[]).map(toFoUnit).filter((u) => !exclude.has(u.unit_id)).slice(0, 15);
  const places = await fetchPlaces(found.map((u) => u.unit_id));
  return found.map((u) => ({ ...u, places: places.get(u.unit_id) ?? [] }));
}



export function FieldOfficerFieldSense({ candidateId, viewDate }: { candidateId: string; viewDate?: string }) {
  const effectiveDate = viewDate ?? todayPunchDate();
  const isHistorical = !!viewDate && viewDate !== todayPunchDate();
  const qc = useQueryClient();
  const isOperationsManager = useCurrentUserRole().roleKey === "operations_manager";
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as {
    range?: string;
    start?: string;
    end?: string;
    highlight?: string;
    action?: string;
  };
  const presetInput = (search.range as RangePreset | undefined) ?? "today";
  const validPreset: RangePreset = (
    ["today", "yesterday", "this_week", "this_month", "last_month", "last_quarter", "custom"] as RangePreset[]
  ).includes(presetInput) ? presetInput : "today";
  const rangeInfo = useMemo(
    () => resolveRange(validPreset, search.start ?? null, search.end ?? null),
    [validPreset, search.start, search.end],
  );
  const highlight = (search.highlight as "most" | "least" | "unvisited" | undefined) ?? undefined;
  const setRange = (preset: RangePreset, extra?: { start?: string; end?: string; highlight?: string | null }) => {
    void navigate({
      to: "/admin/field-sense",
      search: (prev: Record<string, unknown>) => ({
        ...prev,
        range: preset,
        start: preset === "custom" ? extra?.start ?? (prev.start as string | undefined) : undefined,
        end: preset === "custom" ? extra?.end ?? (prev.end as string | undefined) : undefined,
        highlight: extra?.highlight === null ? undefined : extra?.highlight ?? (prev.highlight as string | undefined),
      }),
      replace: true,
    });
  };

  const [pos, setPos] = useState<Geo | null>(null);
  const [posError, setPosError] = useState<string | null>(null);

  // Data — paints from the last known units instantly, refreshes silently.
  const unitsQ = useQuery({
    queryKey: ["fo-fs-units-active", candidateId],
    queryFn: () => loadFoUnits(candidateId),
    staleTime: 60_000,
    refetchOnMount: "always",
    placeholderData: (prev) => prev,
  });

  const punchQ = useQuery({
    queryKey: ["fo-fs-punch", candidateId, effectiveDate],
    queryFn: async () => {
      // A night duty keeps the day it began: after midnight yesterday's open punch is still the duty.
      if (!isHistorical) return await fetchTodayPunch(candidateId);
      const { data, error } = await supabase
        .from("self_attendance_punches" as never)
        .select("id, check_in_at, check_in_lat, check_in_lng, check_out_at, check_out_lat, check_out_lng")
        .eq("candidate_id", candidateId)
        .eq("punch_date", effectiveDate)
        .maybeSingle();
      if (error && error.code !== "PGRST116") throw error;
      return (data as {
        id: string;
        check_in_at: string | null;
        check_in_lat: number | null;
        check_in_lng: number | null;
        check_out_at: string | null;
        check_out_lat: number | null;
        check_out_lng: number | null;
      } | null) ?? null;
    },
    refetchInterval: isHistorical ? false : 30_000,
  });
  const visitsQ = useQuery({
    queryKey: ["fo-fs-visits", candidateId, effectiveDate],
    queryFn: () => fetchTodayVisits(candidateId, effectiveDate),
    refetchInterval: isHistorical ? false : 30_000,
  });
  const monthCountsQ = useQuery({
    queryKey: ["fo-fs-month-counts", candidateId, effectiveDate.slice(0, 7)],
    queryFn: () => fetchMonthVisitCounts(candidateId),
    staleTime: 60_000,
  });
  const lastVisitQ = useQuery({
    queryKey: ["fo-fs-last-visit", candidateId],
    queryFn: () => fetchLastVisitPerUnit(candidateId),
    staleTime: 60_000,
  });
  const trackQ = useQuery({
    queryKey: ["fo-fs-track", candidateId, effectiveDate],
    queryFn: () => fetchTodayTrackPoints(candidateId, effectiveDate),
    refetchInterval: isHistorical ? false : 15_000,
  });
  const rangeVisitsQ = useQuery({
    queryKey: ["fo-fs-range-visits", candidateId, rangeInfo.start, rangeInfo.end],
    queryFn: () => fetchVisitsInRange(candidateId, rangeInfo.start, rangeInfo.end),
    staleTime: 30_000,
  });
  const requestsQ = useQuery({
    queryKey: ["fo-fs-requests", candidateId],
    queryFn: () => listOpenRequestsForCandidate(candidateId),
    refetchInterval: isHistorical ? false : 20_000,
    enabled: !isHistorical,
  });

  const units = unitsQ.data ?? [];
  const visits = visitsQ.data ?? [];
  const openVisit = visits.find(isOpenVisit) ?? null;
  const completedCount = visits.filter(isCompletedVisit).length;
  const isOnDuty = !!punchQ.data?.check_in_at && !punchQ.data?.check_out_at;
  // "I want to meet" plan: where the officer is heading (none while a visit is open).
  const planQ = useQuery({
    queryKey: ["fo-fs-plan", candidateId, effectiveDate],
    enabled: !isHistorical,
    queryFn: () => fetchActivePlan(candidateId, effectiveDate),
    refetchInterval: 60_000,
  });
  const activePlan = openVisit ? null : planQ.data ?? null;
  const focusUnitId = openVisit?.unit_id ?? activePlan?.unit_id ?? null;
  const inScopeFocusUnit = focusUnitId ? units.find((u) => u.unit_id === focusUnitId) ?? null : null;
  const heldQ = useQuery({
    queryKey: ["fo-fs-held", candidateId],
    enabled: !isHistorical,
    queryFn: () => fetchHeldVisits(candidateId),
    refetchInterval: 60_000,
  });
  const held = heldQ.data ?? [];
  const heldOutside = held.map((h) => h.unit_id).filter((id) => !units.some((u) => u.unit_id === id)).sort();
  const heldUnitsQ = useQuery({
    queryKey: ["fo-fs-held-units", heldOutside.join()],
    enabled: heldOutside.length > 0 && !unitsQ.isLoading,
    staleTime: 5 * 60_000,
    queryFn: async () => (await Promise.all(heldOutside.map(loadUnitById))).filter((u): u is FoUnit => !!u),
  });
  // Fallback: the meeting site may be outside the officer's mapped scope.
  const visitUnitQ = useQuery({
    queryKey: ["fo-fs-visit-unit", focusUnitId],
    enabled: !!focusUnitId && !inScopeFocusUnit && !unitsQ.isLoading,
    staleTime: 5 * 60_000,
    queryFn: () => loadUnitById(focusUnitId!),
  });
  const focusUnit = inScopeFocusUnit ?? visitUnitQ.data ?? null;
  const openVisitUnit = useMemo(() => (openVisit ? focusUnit : null), [openVisit, focusUnit]);
  const planUnit = activePlan ? focusUnit : null;
  // Only the officer themselves can record a visit (enforced in the database
  // too). Viewers with Radar access see the same day read-only.
  const myCandidateQ = useQuery({
    queryKey: ["my-candidate-id"],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("current_user_candidate_id" as never);
      if (error) throw error;
      return (data as string | null) ?? null;
    },
  });
  const isSelf = !myCandidateQ.isLoading && myCandidateQ.data === candidateId;
  const canRecord = isSelf && !isHistorical;
  // The viewer's own device GPS must never stand in for the officer's position.
  const officerPos = useMemo<Geo | null>(() => {
    if (isSelf) return pos;
    const p = punchQ.data as { last_lat?: number | null; last_lng?: number | null; check_out_at?: string | null } | null | undefined;
    if (!p || p.check_out_at || p.last_lat == null || p.last_lng == null) return null;
    return { lat: Number(p.last_lat), lng: Number(p.last_lng), accuracy: 0 } as Geo;
  }, [isSelf, pos, punchQ.data]);
  const snappedPosition = useMemo(() => unitGeo(openVisitUnit) ?? officerPos, [openVisitUnit, officerPos]);

  // Initial geolocation + polling for telemetry + track points (live only)
  useEffect(() => {
    if (isHistorical || !isSelf) return;
    let cancelled = false;
    let timer: number | null = null;

    async function tick() {
      try {
        const geo = await getCurrentPosition();
        if (cancelled) return;
        setPos(geo);
        setPosError(null);

        // Only write track points + telemetry if on duty
        if (isOnDuty && punchQ.data?.id) {
          try {
            const [bat, net] = await Promise.all([readBattery(), readNetworkType()]);
            await pushTelemetry(punchQ.data.id, { geo, battery: bat, network: net });
          } catch { /* noop */ }
          try {
            if (geo.accuracy != null && geo.accuracy > 100) throw new Error("low accuracy");
            await insertTrackPoint({
              candidateId,
              lat: geo.lat,
              lng: geo.lng,
              accuracy: geo.accuracy,
              visitId: openVisit?.id ?? null,
            });
            void qc.invalidateQueries({ queryKey: ["fo-fs-track", candidateId, todayPunchDate()] });
          } catch { /* noop */ }
        }
      } catch (err) {
        if (!cancelled) setPosError(errorText(err, "Location unavailable"));
      }
    }

    void tick();
    timer = window.setInterval(() => void tick(), TRACK_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [candidateId, isOnDuty, isSelf, punchQ.data?.id, openVisit?.id, qc]);

  // On the way to a client the place is read often, and at once when the officer comes back from Google Maps,
  // so "I have reached the client" opens on arrival.
  const travelling = isSelf && !isHistorical && !openVisit && !!activePlan;
  useEffect(() => {
    if (!travelling) return;
    let stopped = false;
    let reading = false;
    const read = async () => {
      if (reading || document.visibilityState !== "visible") return;
      reading = true;
      try {
        const geo = await getCurrentPosition();
        if (!stopped) { setPos(geo); setPosError(null); }
      } catch { /* the slower reading above shows the problem */ } finally { reading = false; }
    };
    const timer = window.setInterval(() => void read(), 10_000);
    const back = () => void read();
    document.addEventListener("visibilitychange", back);
    return () => { stopped = true; window.clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, [travelling]);

  const track = trackQ.data ?? [];
  const routeCoords = useMemo(() => {
    const points: RouteCoord[] = [];
    const punch = punchQ.data;
    if (punch?.check_in_at && hasGeo(punch.check_in_lat, punch.check_in_lng)) {
      pushRouteCoord(points, {
        lat: Number(punch.check_in_lat),
        lng: Number(punch.check_in_lng),
        at: punch.check_in_at,
        kind: "punch-in",
      });
    }

    const events: RouteCoord[] = [];
    {
      for (const t of track) {
        events.push({
          lat: Number(t.lat),
          lng: Number(t.lng),
          at: t.recorded_at,
          kind: "track",
        });
      }
    }
    for (const v of visits) {
      const unit = units.find((u) => u.unit_id === v.unit_id) ?? null;
      const geo = unitGeo(unit);
      const siteLat = geo?.lat ?? v.check_in_lat;
      const siteLng = geo?.lng ?? v.check_in_lng;
      if (v.check_in_at && hasGeo(siteLat, siteLng)) {
        events.push({ lat: Number(siteLat), lng: Number(siteLng), at: v.check_in_at, kind: "visit-in" });
      }
      const outLat = geo?.lat ?? v.check_out_lat;
      const outLng = geo?.lng ?? v.check_out_lng;
      if (v.check_out_at && hasGeo(outLat, outLng)) {
        events.push({ lat: Number(outLat), lng: Number(outLng), at: v.check_out_at, kind: "visit-out" });
      }
    }
    if (snappedPosition && isOnDuty) {
      events.push({ lat: snappedPosition.lat, lng: snappedPosition.lng, at: new Date().toISOString(), kind: "current" });
    }
    if (punch?.check_out_at && hasGeo(punch.check_out_lat, punch.check_out_lng)) {
      events.push({
        lat: Number(punch.check_out_lat),
        lng: Number(punch.check_out_lng),
        at: punch.check_out_at,
        kind: "punch-out",
      });
    }

    events
      .filter((event) => Number.isFinite(event.lat) && Number.isFinite(event.lng) && !!event.at)
      .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
      .forEach((event) => pushRouteCoord(points, event));

    return points;
  }, [isOnDuty, punchQ.data, snappedPosition, track, units, visits]);

  // Active-visit route: check-in origin → current position → destination unit.
  // Simulates a live navigation trail so the FO can see the intended route + km to destination.
  const distanceToDest = useMemo(() => {
    if (!openVisitUnit || openVisitUnit.latitude == null || openVisitUnit.longitude == null) return null;
    const from = snappedPosition ?? (openVisit && openVisit.check_in_lat != null && openVisit.check_in_lng != null
      ? { lat: Number(openVisit.check_in_lat), lng: Number(openVisit.check_in_lng) }
      : null);
    if (!from) return null;
    return distanceMeters(from, { lat: Number(openVisitUnit.latitude), lng: Number(openVisitUnit.longitude) });
  }, [openVisit, openVisitUnit, snappedPosition]);



  // Total kms today: along real roads through every recorded GPS point
  // (falls back to point-to-point GPS distance if road routing is unavailable).
  const straightKm = useMemo(() => {
    if (routeCoords.length < 2) return 0;
    let sum = 0;
    for (let i = 1; i < routeCoords.length; i += 1) {
      const a = routeCoords[i - 1];
      const b = routeCoords[i];
      const d = distanceMeters({ lat: Number(a.lat), lng: Number(a.lng) }, { lat: Number(b.lat), lng: Number(b.lng) });
      if (d != null) sum += d;
    }
    return sum / 1000;
  }, [routeCoords]);
  const roadKmQ = useQuery({
    queryKey: ["fo-road-km", routeCoords.map((c) => `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`).join(";")],
    enabled: routeCoords.length > 1,
    staleTime: 5 * 60_000,
    queryFn: async () => (await roadRoute(routeCoords.map((c) => [c.lat, c.lng] as [number, number])))?.meters ?? null,
  });
  const totalKmToday = roadKmQ.data != null ? Math.max(roadKmQ.data / 1000, straightKm) : straightKm;

  // Persist the daily distance to the punch row so admin
  // dashboards read the exact same number the FO sees. Skip for historical views.
  const lastPersistedKmRef = useRef<number | null>(null);
  useEffect(() => {
    // Only the officer's own device writes the day's distance (feeds expenses).
    if (isHistorical || !isSelf || roadKmQ.isFetching) return;
    const punchId = punchQ.data?.id;
    if (!punchId) return;
    if (!Number.isFinite(totalKmToday)) return;
    const rounded = Number(totalKmToday.toFixed(3));
    if (lastPersistedKmRef.current !== null && Math.abs(lastPersistedKmRef.current - rounded) < 0.01) return;
    lastPersistedKmRef.current = rounded;
    const timer = setTimeout(() => {
      void supabase
        .from("self_attendance_punches" as never)
        .update({ distance_km: rounded } as never)
        .eq("id", punchId);
    }, 800);
    return () => clearTimeout(timer);
  }, [totalKmToday, punchQ.data?.id, isHistorical, isSelf, roadKmQ.isFetching]);
  // Visit flow: choose a client → "I want to meet" (plan + route) → check in → feedback.
  const [planChoice, setPlanChoice] = useState<FoUnit | null>(null);
  const [checkOutOpen, setCheckOutOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const chooserRef = useRef<HTMLDivElement | null>(null);
  const handledActionRef = useRef<string | null>(null);

  useEffect(() => {
    if (!search.action || handledActionRef.current === search.action) return;
    if (!canRecord) return;
    if (search.action === "start-visit" && !openVisit) chooserRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (search.action === "complete-visit" && openVisit) setCheckOutOpen(true);
    if (search.action.startsWith("go")) setMapOpen(true); // just accepted, or opened from the dashboard
    handledActionRef.current = search.action;
  }, [search.action, openVisit, canRecord]);

  const nextSeq = Math.max(0, ...visits.filter((v) => v.visit_date === effectiveDate).map((v) => v.visit_seq)) + 1;
  const prevPoint = visits.length > 0
    ? { lat: visits[visits.length - 1].check_out_lat, lng: visits[visits.length - 1].check_out_lng }
    : null;

  // Total on-duty time (mm) for the day
  const totalMinutesOnDuty = useMemo(() => {
    if (!punchQ.data?.check_in_at) return 0;
    const start = new Date(punchQ.data.check_in_at).getTime();
    const end = punchQ.data.check_out_at ? new Date(punchQ.data.check_out_at).getTime() : Date.now();
    return Math.max(0, Math.round((end - start) / 60000));
  }, [punchQ.data?.check_in_at, punchQ.data?.check_out_at]);

  const planKey = ["fo-fs-plan", candidateId, effectiveDate] as const;
  const refreshVisitData = useCallback(() => {
    const day = todayPunchDate();
    for (const key of [
      ["fo-fs-visits", candidateId, day],
      ["fo-fs-track", candidateId, day],
      ["fo-fs-requests", candidateId],
      ["fo-fs-plan", candidateId],
      ["fo-fs-held", candidateId],
      ["fo-dashboard-visits-v2", candidateId],
      ["fo-fs-month-counts", candidateId, day.slice(0, 7)],
      ["fo-fs-last-visit", candidateId],
      ["fo-fs-units-active", candidateId],
      ["my-client-meetings", candidateId],
      ["client-meetings-due"],
    ]) void qc.invalidateQueries({ queryKey: key });
  }, [qc, candidateId]);

  // "always": without internet the tap answers at once instead of leaving a spinner with no words.
  const checkInMut = useMutation({
    networkMode: "always",
    mutationFn: async ({ unit, purpose }: { unit: FoUnit; purpose: VisitPurpose | null }) => {
      if (!pos) throw new Error("Location not available. Turn on GPS and try again.");
      return checkInAtSite({ candidateId, unit, pos, nextSeq, prevPoint, purpose });
    },
    onSuccess: (res) => {
      toast.success(res.capturedSiteLocation ? "You have reached. The site location is saved for next time." : "You have reached the client");
      setPlanChoice(null);
      setMapOpen(false);
      qc.setQueryData(planKey, null);
      refreshVisitData();
    },
    onError: (err) => {
      const msg = visitErrorText(err, "");
      toast.error(msg ? (/row-level security|permission/i.test(msg) ? "Only this field officer can mark their own visit." : msg) : "Failed to check in");
    },
  });
  const planMut = useMutation({
    networkMode: "always",
    mutationFn: ({ unit, purpose, note }: { unit: FoUnit; purpose: VisitPurpose; note: string }) =>
      planVisit({ candidateId, unitId: unit.unit_id, purpose, note, lat: pos?.lat ?? null, lng: pos?.lng ?? null }),
    onSuccess: (plan, vars) => {
      qc.setQueryData(["fo-fs-visit-unit", vars.unit.unit_id], vars.unit);
      qc.setQueryData(planKey, plan);
      setPlanChoice(null);
      setMapOpen(true);
    },
    onError: (err) => toast.error(visitErrorText(err, "Could not plan the visit")),
  });
  const cancelMut = useMutation({
    networkMode: "always",
    mutationFn: (a: { plan: VisitPlan; reason: string; another: boolean }) =>
      a.plan.local ? cancelPlan(a.plan) : changeVisit("plan", a.plan.id, "cancel", a.reason),
    onSuccess: (_v, a) => {
      qc.setQueryData(planKey, null);
      setMapOpen(false);
      refreshVisitData();
      toast.success(a.another ? "Now choose the new client" : "Visit cancelled");
      if (a.another) setTimeout(() => chooserRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 250);
    },
    onError: (err) => toast.error(visitErrorText(err, "Could not cancel the visit")),
  });
  const changeMut = useMutation({
    networkMode: "always",
    mutationFn: (a: { kind: "plan" | "visit"; id: string; action: "resume" | "cancel"; reason?: string }) => changeVisit(a.kind, a.id, a.action, a.reason),
    onSuccess: (_v, a) => {
      setLeaving(false);
      refreshVisitData();
      toast.success(a.action === "resume" ? "Visit continued" : "Visit cancelled. Your manager has been told.");
      if (a.action === "resume" && a.kind === "plan") setMapOpen(true);
    },
    onError: (err) => toast.error(visitErrorText(err, "Could not save. Try again.")),
  });

  const travel = siteReach(planUnit, pos);
  const siteName = (id: string) => {
    const u = [...units, ...(heldUnitsQ.data ?? [])].find((x) => x.unit_id === id);
    return u ? [u.customer_name, u.unit_name].filter(Boolean).join(" — ") : "Client site";
  };

  const step = openVisit ? 3 : activePlan ? 1 : 0;

  return (
    <div className="space-y-4">
      {canRecord && !isOnDuty && !openVisit && (
        <div className="rounded-2xl border border-amber-300/60 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          Start duty on your dashboard first — then you can plan and check in to visits.
        </div>
      )}
      {!canRecord && (
        <div className="rounded-2xl border border-border/60 bg-muted/40 px-3 py-2 text-[11px] font-semibold text-muted-foreground">
          View only — visits can only be marked by the officer on their own device.
        </div>
      )}

      {canRecord && <VisitSteps step={step} />}

      {/* Emergency / admin-requested visits */}
      {canRecord && <RequestedVisitsPanel count={(requestsQ.data ?? []).filter((r) => r.status === "pending" && Date.now() - Date.parse(r.created_at) < 86_400_000).length} />}

      {canRecord && openVisit && (
        <AtSiteCard visit={openVisit} unit={openVisitUnit} leaving={leaving} busy={changeMut.isPending} onFinish={() => setCheckOutOpen(true)} onLeave={setLeaving}
          onCancel={(reason) => changeMut.mutate({ kind: "visit", id: openVisit.id, action: "cancel", reason })} />
      )}
      {canRecord && !openVisit && activePlan && <TravelCard plan={activePlan} unit={planUnit} onOpen={() => setMapOpen(true)} />}
      {canRecord && !openVisit && activePlan && planUnit && mapOpen && (
        <VisitTravelScreen
          siteName={planUnit.unit_name}
          detail={[planUnit.customer_name, planUnit.address].filter(Boolean).join(" · ") || "Client site"}
          note={activePlan.note}
          start={activePlan.start_lat != null && activePlan.start_lng != null ? { lat: Number(activePlan.start_lat), lng: Number(activePlan.start_lng) } : null}
          pos={pos}
          to={travel.geo}
          atSite={travel.atSite}
          distance={travel.distance}
          mapsUrl={navigationUrl(travel.geo ? { ...planUnit, latitude: travel.geo.lat, longitude: travel.geo.lng } : planUnit)}
          urgent={!!activePlan.request_id}
          canArrive={!!pos && !travel.blocked && isOnDuty}
          arriving={checkInMut.isPending}
          changing={cancelMut.isPending}
          hint={!isOnDuty ? "Start duty on your dashboard first." : !pos ? posError ?? "Finding your location…" : !travel.geo ? "This site has no saved location. Tap when you are inside the site; it is saved for next time." : travel.blocked ? `Opens within ${travel.radius} m of the client.` : null}
          onArrive={() => checkInMut.mutate({ unit: planUnit, purpose: activePlan.purpose })}
          onChange={(reason, another) => cancelMut.mutate({ plan: activePlan, reason, another })}
          onClose={() => setMapOpen(false)}
        />
      )}
      {canRecord && (
        <HeldVisitsCard held={held} unitName={siteName} busy={changeMut.isPending} blocked={!!openVisit || !!activePlan}
          onResume={(h) => changeMut.mutate({ kind: h.kind, id: h.id, action: "resume" })}
          onCancel={(h, reason) => changeMut.mutate({ kind: h.kind, id: h.id, action: "cancel", reason })} />
      )}
      {canRecord && !openVisit && !activePlan && (
        <div ref={chooserRef} className="scroll-mt-20">
          <SiteChooser
            units={units}
            loading={unitsQ.isLoading}
            pos={pos}
            posError={pos ? null : posError}
            lastVisit={lastVisitQ.data}
            monthCounts={monthCountsQ.data}
            isManager={isOperationsManager}
            onPick={setPlanChoice}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <VisitSummary label="Visits today" value={`${completedCount}${openVisit ? " +1 open" : ""}`} />
        <VisitSummary label="Distance" value={`${totalKmToday.toFixed(2)} km`} />
        <VisitSummary
          label="On duty"
          value={isOnDuty || punchQ.data?.check_out_at ? `${Math.floor(totalMinutesOnDuty / 60)}h ${totalMinutesOnDuty % 60}m` : "—"}
        />
      </div>

      <FieldSenseTimeline
        visits={visits}
        units={units}
        openVisit={openVisit}
        openVisitUnit={openVisitUnit}
        distanceToDest={distanceToDest}
        totalKmToday={totalKmToday}
        onCompleteVisit={() => setCheckOutOpen(true)}
        canRecord={canRecord}
      />

      {/* Range-driven visit history & insights */}
      <RangeInsightsPanel
        units={units}
        visits={rangeVisitsQ.data ?? []}
        loading={rangeVisitsQ.isLoading}
        rangeInfo={rangeInfo}
        highlight={highlight}
        onChangePreset={(preset) => setRange(preset, { highlight: null })}
        onChangeCustom={(start, end) => setRange("custom", { start, end, highlight: null })}
        onClearHighlight={() => setRange(validPreset, { highlight: null })}
      />

      {planChoice && (
        <PlanVisitDialog
          unit={planChoice}
          pos={pos}
          canAct={canRecord && isOnDuty}
          lastVisit={lastVisitQ.data?.get(planChoice.unit_id) ?? null}
          monthCount={monthCountsQ.data?.get(planChoice.unit_id) ?? 0}
          planning={planMut.isPending}
          checkingIn={checkInMut.isPending}
          onClose={() => setPlanChoice(null)}
          onPlan={(purpose, note) => planMut.mutate({ unit: planChoice, purpose, note })}
          onCheckInNow={(purpose) => checkInMut.mutate({ unit: planChoice, purpose })}
        />
      )}

      {checkOutOpen && openVisit && (
        <CheckOutDialog
          candidateId={candidateId}
          visit={openVisit}
          unit={openVisitUnit}
          pos={pos}
          onClose={() => setCheckOutOpen(false)}
          onDone={() => {
            setCheckOutOpen(false);
            refreshVisitData();
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------ Visit flow pieces ------------------------------ */
const FLOW_STEPS = ["Choose client", "Go there", "Reached", "Complete"];

function VisitSteps({ step }: { step: number }) {
  return (
    <ol className="grid grid-cols-4 gap-1.5" aria-label="Visit steps">
      {FLOW_STEPS.map((label, i) => {
        const done = i < step;
        const current = i === step || (step === 1 && i === 2);
        return (
          <li key={label} aria-current={current ? "step" : undefined} className="flex min-w-0 flex-col items-center gap-1 text-center">
            <span
              className={cn(
                "grid h-7 w-7 place-items-center rounded-full text-[12px] font-semibold",
                done ? "bg-emerald-600 text-white" : current ? "bg-accent text-white" : "bg-secondary text-muted-foreground",
              )}
            >
              {done ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
            </span>
            <span className={cn("w-full truncate text-[11px]", current ? "font-semibold text-foreground" : "text-muted-foreground")}>{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function siteReach(unit: FoUnit | null, pos: Geo | null) {
  // Several places on the site: the one the person is at, or nearest to (same choice as the database).
  const best = bestPlace(unit?.places, pos, siteRadius(unit));
  const geo = best ? { lat: Number(best.place.latitude), lng: Number(best.place.longitude) } : unitGeo(unit);
  const radius = best?.radius ?? siteRadius(unit);
  const distance = pos && geo ? distanceMeters(pos, geo) : null;
  const atSite = distance != null && distance <= geofenceAllowanceMeters(radius, pos?.accuracy);
  return { geo, distance, atSite, radius, blocked: !!geo && distance != null && !atSite };
}

/** Same rules as before: geofence against saved site coordinates, else save this reading as the site. */
async function checkInAtSite(params: {
  candidateId: string;
  unit: FoUnit;
  pos: Geo;
  nextSeq: number;
  prevPoint: { lat: number | null; lng: number | null } | null;
  purpose: VisitPurpose | null;
}): Promise<{ capturedSiteLocation: boolean }> {
  const { candidateId, unit, pos } = params;
  const { geo, distance: d, atSite } = siteReach(unit, pos);
  if (geo) {
    if (!atSite) {
      throw new Error(
        `You are ${d == null ? "away from" : formatDistance(d) + " away from"} ${unit.unit_name}. Check in only after you reach the site.`,
      );
    }
  }
  const visit = await createVisit({
    candidateId,
    unitId: unit.unit_id,
    lat: pos.lat,
    lng: pos.lng,
    accuracy: pos.accuracy,
    visitSeq: params.nextSeq,
    prevLat: params.prevPoint?.lat ?? null,
    prevLng: params.prevPoint?.lng ?? null,
    purpose: params.purpose,
  });
  // Snap a track point to the unit so the map draws the route all the way to the site.
  if (geo) {
    try {
      await insertTrackPoint({ candidateId, lat: geo.lat, lng: geo.lng, accuracy: null, visitId: visit.id });
    } catch { /* noop */ }
  }
  // Site has no coordinates on record yet: store this on-site reading for future geofencing.
  let capturedSiteLocation = false;
  if (!geo && pos.accuracy <= MAX_CAPTURE_ACCURACY_M) {
    try {
      const { data } = await supabase.rpc("capture_unit_coordinates" as never, {
        _unit_id: unit.unit_id,
        _lat: pos.lat,
        _lng: pos.lng,
        _accuracy: Math.round(pos.accuracy),
      } as never);
      capturedSiteLocation = data === true;
    } catch { /* noop */ }
  }
  // Auto-complete any open admin request for this FO+unit
  try {
    await completeFieldVisitRequestForUnit({ candidateId, unitId: unit.unit_id, visitId: visit.id });
  } catch { /* noop */ }
  clearLocalPlan(candidateId);
  return { capturedSiteLocation };
}

function SiteChooser({
  units,
  loading,
  pos,
  posError,
  lastVisit,
  monthCounts,
  isManager,
  onPick,
}: {
  isManager: boolean;
  units: FoUnit[];
  loading: boolean;
  pos: Geo | null;
  posError: string | null;
  lastVisit: Map<string, string> | undefined;
  monthCounts: Map<string, number> | undefined;
  onPick: (unit: FoUnit) => void;
}) {
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const term = deferred.trim();
  const LIMIT = 30;
  const mine = useMemo(() => {
    const rows = units
      .filter((u) => matchesSearch(deferred, [u.unit_name, u.unit_code, u.customer_name, u.branch_name, u.address]))
      .map((u) => {
        const { distance } = siteReach(u, pos);
        return { u, d: distance, due: !!u.due, distance, name: u.unit_name };
      });
    rows.sort(byDueThenNear);
    return rows;
  }, [units, deferred, pos]);
  const mineIds = useMemo(() => new Set(units.map((u) => u.unit_id)), [units]);
  const otherQ = useQuery({
    queryKey: ["fo-fs-other-units", term],
    enabled: term.length >= 2,
    staleTime: 60_000,
    queryFn: () => searchOtherUnits(term, mineIds),
  });

  const dueCount = units.filter((u) => u.due).length;
  const row = (u: FoUnit, d: number | null, other = false) => {
    const last = lastVisit?.get(u.unit_id) ?? null;
    const count = monthCounts?.get(u.unit_id) ?? 0;
    return (
      <li key={u.unit_id}>
        <button
          type="button"
          data-panel="true"
          onClick={() => onPick(u)}
          className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition hover:bg-secondary/70 focus-visible:bg-secondary/70 focus-visible:outline-none"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-soft text-accent">
            <MapPin className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-foreground">
              {u.unit_name}
              {u.unit_code && <span className="ml-1 font-mono text-[11px] text-muted-foreground">{u.unit_code}</span>}
            </span>
            <span className="block truncate text-[12px] text-muted-foreground">
              {[u.customer_name, u.address].filter(Boolean).join(" · ")}
            </span>
            {u.due && <span className="block text-[12px] font-semibold text-destructive">{dueWords(isManager)}</span>}
            {!other && (
              <span className="block truncate text-[11px] text-muted-foreground">
                {last ? `Last visit ${whenAgo(last)}` : "Not visited yet"} · {count} this month
              </span>
            )}
          </span>
          <span className="shrink-0 text-right text-[12px] font-semibold tabular-nums text-accent">
            {d != null ? formatDistance(d) : unitGeo(u) || u.places?.length ? "" : "No pin"}
          </span>
        </button>
      </li>
    );
  };

  return (
    <section className="space-y-3 rounded-[var(--r-card)] bg-card p-4 shadow-sm sm:p-5" aria-label="Choose a client to visit">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-accent">Step 1 · Choose a client</div>
        <h2 className="mt-1 text-lg font-medium leading-tight text-foreground">Where are you going?</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">Tap a client site. Clients who need a meeting come first, then the nearest.</p>
        {dueCount > 0 && <p className="mt-2 rounded-xl bg-destructive/10 px-3 py-2 text-[13px] font-semibold text-destructive">{dueCount} of {units.length} {units.length === 1 ? "client" : "clients"} still {dueCount === 1 ? "needs" : "need"} a meeting {isManager ? "(once in 2 weeks)" : "this week"}</p>}
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search client, site or CLI code…"
          aria-label="Search client, site or CLI code"
          className="h-11 rounded-full !pl-10"
        />
      </div>
      {posError && <p className="text-[12px] font-semibold text-rose-600">{posError}</p>}
      <div>
        <div className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          My sites ({mine.length})
        </div>
        {loading ? (
          <p className="px-3 py-4 text-[13px] text-muted-foreground">Loading your sites…</p>
        ) : mine.length === 0 ? (
          <p className="px-3 py-4 text-[13px] text-muted-foreground">
            {units.length ? "None of your sites match. See other client sites below." : "No sites are mapped to you yet. Search to find any client site."}
          </p>
        ) : (
          <ul className="max-h-[420px] divide-y divide-border/60 overflow-y-auto">
            {mine.slice(0, LIMIT).map(({ u, d }) => row(u, d))}
          </ul>
        )}
        {mine.length > LIMIT && (
          <p className="px-3 pt-2 text-[12px] text-muted-foreground">Showing the first {LIMIT} of {mine.length} — search to narrow down.</p>
        )}
      </div>
      {term.length >= 2 && (
        <div>
          <div className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Other client sites</div>
          {otherQ.isLoading ? (
            <p className="px-3 py-3 text-[13px] text-muted-foreground">Searching…</p>
          ) : otherQ.error ? (
            <p className="px-3 py-3 text-[13px] text-destructive">Other sites could not load.</p>
          ) : (otherQ.data ?? []).length === 0 ? (
            <p className="px-3 py-3 text-[13px] text-muted-foreground">No other sites match “{term}”.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {(otherQ.data ?? []).map((u) => row(u, siteReach(u, pos).distance, true))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function PlanVisitDialog({
  unit,
  pos,
  canAct,
  lastVisit,
  monthCount,
  planning,
  checkingIn,
  onClose,
  onPlan,
  onCheckInNow,
}: {
  unit: FoUnit;
  pos: Geo | null;
  canAct: boolean;
  lastVisit: string | null;
  monthCount: number;
  planning: boolean;
  checkingIn: boolean;
  onClose: () => void;
  onPlan: (purpose: VisitPurpose, note: string) => void;
  onCheckInNow: (purpose: VisitPurpose) => void;
}) {
  const [purpose, setPurpose] = useState<VisitPurpose>(unit.due ? "client_meeting" : "site_visit");
  const [note, setNote] = useState("");
  const { geo, distance, atSite } = siteReach(unit, pos);
  const busy = planning || checkingIn;
  const canCheckInHere = canAct && !!pos && (atSite || !geo);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="pr-6">{unit.unit_name}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1 text-[13px]">
            <div className="text-muted-foreground">
              {[unit.customer_name, unit.unit_code].filter(Boolean).join(" · ") || "Client site"}
            </div>
            {unit.address && <div className="text-muted-foreground">{unit.address}</div>}
            <div className="flex flex-wrap gap-2 pt-1 text-[12px] font-medium">
              <span className="rounded-full bg-secondary px-2.5 py-1">
                {geo ? (distance != null ? `${formatDistance(distance)} from you` : "Finding your location…") : "No saved location yet"}
              </span>
              <span className="rounded-full bg-secondary px-2.5 py-1">{lastVisit ? `Last visit ${whenAgo(lastVisit)}` : "Not visited yet"}</span>
              <span className="rounded-full bg-secondary px-2.5 py-1">{monthCount} this month</span>
            </div>
          </div>

          <div>
            <div className="mb-2 text-[13px] font-semibold text-foreground">What kind of visit is it?</div>
            <div className="grid grid-cols-2 gap-2">
              {VISIT_PURPOSES.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  data-panel="true"
                  aria-pressed={purpose === p.value}
                  onClick={() => setPurpose(p.value)}
                  className={cn(
                    "rounded-2xl border px-3 py-2 text-left transition",
                    purpose === p.value ? "border-accent bg-accent/10" : "border-border hover:bg-secondary/60",
                  )}
                >
                  <span className="block text-[13px] font-semibold text-foreground">{p.label}</span>
                  <span className="block text-[11px] text-muted-foreground">{p.hint}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="radar-plan-note" className="mb-1 block text-[12px] font-semibold text-foreground">
              Who or what about? <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id="radar-plan-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              placeholder="e.g. Meet Mr. Sharma about the new guard roster"
              className="text-sm"
            />
          </div>

          {!canAct && (
            <div className="rounded-xl border border-amber-300/60 bg-amber-50 p-3 text-xs font-semibold text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              Start duty on your dashboard first to plan or check in.
            </div>
          )}
          {canAct && atSite && (
            <div className="rounded-xl border border-emerald-300/60 bg-emerald-50 p-3 text-xs font-semibold text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200">
              You are already at this site.
            </div>
          )}
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          {canCheckInHere && (
            <Button variant={atSite ? "default" : "outline"} disabled={busy} onClick={() => onCheckInNow(purpose)}>
              {checkingIn && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              I am already there
            </Button>
          )}
          <Button variant={atSite ? "outline" : "default"} disabled={busy || !canAct} onClick={() => onPlan(purpose, note)}>
            {planning ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Navigation className="mr-1.5 h-4 w-4" />}
            Start visit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Small card under the map: opens the full-screen map again. */
function TravelCard({ plan, unit, onOpen }: { plan: VisitPlan; unit: FoUnit | null; onOpen: () => void }) {
  return (
    <section className="space-y-3 rounded-[var(--r-card)] bg-card p-4 shadow-sm sm:p-5" aria-label={`Going to ${unit?.unit_name ?? "the site"}`}>
      <div>
        <div className="text-[13px] font-semibold text-accent">{plan.request_id ? "You were asked to go here" : "On the way"}</div>
        <h2 className="mt-1 text-lg font-medium leading-tight text-foreground">Going to {unit?.unit_name ?? "the site"}</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{[unit?.customer_name, visitPurposeLabel(plan.purpose), `since ${clockIST(plan.created_at)}`].filter(Boolean).join(" · ")}</p>
      </div>
      <Button size="lg" className="h-12 w-full rounded-full" onClick={onOpen}><Navigation className="mr-1.5 h-4 w-4" /> Open map and directions</Button>
    </section>
  );
}

/** Visits waiting while a more urgent one is done. */
function HeldVisitsCard({ held, unitName, busy, blocked, onResume, onCancel }: {
  held: HeldVisit[]; unitName: (id: string) => string; busy: boolean; blocked: boolean; onResume: (h: HeldVisit) => void; onCancel: (h: HeldVisit, reason: string) => void;
}) {
  const [cancelling, setCancelling] = useState<string | null>(null);
  if (!held.length) return null;
  return (
    <section className="space-y-3 rounded-[var(--r-card)] border border-amber-500/40 bg-amber-500/10 p-4 sm:p-5" aria-label="Visits on hold">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground"><PauseCircle className="h-5 w-5 text-amber-600" /> On hold</h2>
      {held.map((h) => (
        <div key={h.id} className="space-y-2">
          <p className="break-words text-[15px] font-medium">{unitName(h.unit_id)}{h.kind === "visit" ? " · you had already reached" : ""}</p>
          {cancelling === h.id ? (
            <VisitReason choices={CANCEL_REASONS} required busy={busy} back="Back" submit="Cancel visit" onBack={() => setCancelling(null)} onSubmit={(r) => onCancel(h, r)} />
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Button className="h-11 rounded-full" data-no-confirm="true" disabled={busy || blocked} onClick={() => onResume(h)}>Continue</Button>
              <Button variant="outline" data-no-confirm="true" className="h-11 rounded-full" disabled={busy} onClick={() => setCancelling(h.id)}>Cancel</Button>
            </div>
          )}
        </div>
      ))}
      {blocked && <p className="text-[13px] text-muted-foreground">Complete the visit you are on, then continue this one.</p>}
    </section>
  );
}

function AtSiteCard({ visit, unit, leaving, busy, onFinish, onLeave, onCancel }: { visit: FieldVisit; unit: FoUnit | null; leaving: boolean; busy: boolean; onFinish: () => void; onLeave: (open: boolean) => void; onCancel: (reason: string) => void }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return (
    <section className="space-y-3 rounded-[var(--r-card)] border border-emerald-500/30 bg-emerald-500/10 p-4 sm:p-5" aria-label="Current visit">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-300">You have reached</div>
        <h2 className="mt-1 text-lg font-medium leading-tight text-foreground">You are at {unit?.unit_name ?? "the site"}</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">
          {[
            unit?.customer_name,
            visitPurposeLabel(visit.purpose),
            `reached ${clockIST(visit.check_in_at)}`,
            `${durationLabel(visit.check_in_at, null)} so far`,
          ].filter(Boolean).join(" · ")}
        </p>
      </div>
      {leaving ? (
        <VisitReason choices={CANCEL_REASONS} required busy={busy} back="Back" submit="Cancel visit" onBack={() => onLeave(false)} onSubmit={onCancel} />
      ) : (
        <div className="grid gap-2">
          <Button size="lg" className="h-14 w-full rounded-full text-base" onClick={onFinish}>
            <CheckCircle2 className="mr-1.5 h-5 w-5" />
            Complete client visit
          </Button>
          <Button variant="ghost" data-no-confirm="true" className="h-11 rounded-full text-destructive" onClick={() => onLeave(true)}>Cancel visit</Button>
        </div>
      )}
    </section>
  );
}

/* ------------------------------ Finish visit (feedback) ------------------------------ */
const VISIT_FEEDBACK = ["Everything is fine", "Guards on duty, uniform proper", "Guard shortage", "Client wants a change"] as const;
function CheckOutDialog({
  candidateId,
  visit,
  unit,
  pos,
  onClose,
  onDone,
}: {
  candidateId: string;
  visit: FieldVisit;
  unit: FoUnit | null;
  pos: Geo | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [notes, setNotes] = useState<string>(visit.visit_notes ?? "");
  const [rating, setRating] = useState<number>(visit.customer_rating ?? 0);
  const [outcome, setOutcome] = useState<VisitOutcome | null>(visit.outcome ?? null);
  const [clientName, setClientName] = useState<string>(visit.client_name ?? "");
  const [nextStep, setNextStep] = useState<string>(visit.next_step ?? "");
  const [signature, setSignature] = useState<string>("");
  const [clientPhoto, setClientPhoto] = useState<string>("");
  const [photoPlace, setPhotoPlace] = useState<string | null>(null);
  const [takingPhoto, setTakingPhoto] = useState(false);
  // Site visit: place, reason, photo, feedback. Client meeting: also rating, name and signature (the database decides the same).
  const meeting = visit.purpose === "client_meeting";
  const { distance, blocked, geo: siteGeo, radius } = siteReach(unit, pos);
  // Several places on this site: a photo and review at each one take the place of the single photo.
  const places = unit?.places ?? [];
  const several = places.length > 1;
  const pointsQ = useQuery({ queryKey: visitPointsKey(visit.id), enabled: several, queryFn: () => fetchVisitPoints(visit.id) });
  const doneIds = new Set((pointsQ.data ?? []).map((p) => p.place_id));
  const left = several ? places.filter((p) => !doneIds.has(p.id)).length : 0;
  const [why, setWhy] = useState<string | null>(null);
  const [whyWords, setWhyWords] = useState("");
  const reason = meeting ? null : visitReasonText(why, whyWords);
  const tooFar = blocked && visitRule.finishAtSite;
  const meQ = useQuery({
    queryKey: ["fo-visit-me", candidateId],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.from("candidates" as never).select("full_name, employee_code").eq("id", candidateId).maybeSingle();
      const r = data as { full_name?: string; employee_code?: string } | null;
      return [r?.full_name, r?.employee_code].filter(Boolean).join(" · ") || "Field officer";
    },
  });
  const takePhoto = async () => {
    if (!pos) {
      toast.error("Waiting for your location. Turn on GPS and try again.");
      return;
    }
    setTakingPhoto(true);
    try {
      const shot = await captureVisitPhoto({ name: meQ.data ?? "Field officer", site: unit?.unit_name ?? "Client site", geo: pos });
      if (shot) {
        setClientPhoto(shot.dataUrl);
        setPhotoPlace(shot.place);
      }
    } catch (err) {
      toast.error(errorText(err, "The photo could not be taken"));
    } finally {
      setTakingPhoto(false);
    }
  };

  const missing: string[] = [];
  if (meeting && !rating) missing.push("the rating");
  if (meeting && !clientName.trim()) missing.push("who you met");
  if (!meeting && !reason) missing.push(why === "Other work" ? "which other work" : "why you visited");
  if (left) missing.push(`${left} ${left === 1 ? "location" : "locations"}`);
  if (!several && !notes.trim()) missing.push("your feedback");
  if (!several && !clientPhoto && visitRule.photoRequired) missing.push("a photo at the site");
  if (meeting && !signature && visitRule.signatureRequired) missing.push("the signature");

  const mutation = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      if (!pos) throw new Error("Location not available for checkout.");
      if (missing.length) throw new Error(`Missing: ${missing.join(", ")}`);
      const sigPath = signature
        ? await uploadVisitProof({ candidateId, visitId: visit.id, kind: "signature", dataUrl: signature })
        : null;
      const clientPath = clientPhoto
        ? await uploadVisitProof({ candidateId, visitId: visit.id, kind: "client", dataUrl: clientPhoto })
        : null;
      // Snap a checkout track point to the unit so the polyline closes on-site.
      if (siteGeo) {
        try {
          await insertTrackPoint({ candidateId, lat: siteGeo.lat, lng: siteGeo.lng, accuracy: null, visitId: visit.id });
        } catch { /* noop */ }
      }
      await completeVisit({
        id: visit.id,
        // Where the officer really is, so a finish away from the site can be seen.
        lat: pos.lat,
        lng: pos.lng,
        accuracy: pos.accuracy,
        place: photoPlace,
        visitNotes: notes.trim(),
        customerRating: meeting ? rating : null,
        clientSignatureUrl: sigPath,
        clientPhotoUrl: clientPath,
        clientName: clientName.trim() || null,
        outcome,
        nextStep,
        reason,
      });
      try {
        await completeFieldVisitRequestByVisit(visit.id);
      } catch { /* noop */ }
    },
    onSuccess: () => {
      toast.success(`Visit completed${unit?.unit_name ? `: ${unit.unit_name}` : ""}`, { description: "Your manager has been told." });
      onDone();
    },
    onError: (err) => {
      toast.error(visitErrorText(err, "Failed to finish the visit"));
    },
  });

  const label = "mb-1.5 block text-[12px] font-semibold text-foreground";
  return (
    <Dialog open onOpenChange={(o) => !o && !mutation.isPending && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="pr-6">{meeting ? "Complete meeting" : "Complete visit"}: {unit?.unit_name ?? "client site"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* First: at the bottom of this long form officers did not find it (owner 2-Jan). */}
          {!several && <div>
            <span className={label}>Photo at the site {visitRule.photoRequired ? "*" : <span className="font-normal text-muted-foreground">(optional)</span>}</span>
            {clientPhoto ? (
              <div className="relative">
                <img src={clientPhoto} alt="Visit" className="w-full rounded-lg border border-border object-cover" />
                <button
                  type="button"
                  onClick={() => setClientPhoto("")}
                  className="absolute right-2 top-2 grid !h-9 !min-h-0 w-9 place-items-center rounded-full bg-black/60 text-white"
                  aria-label="Remove photo"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={takingPhoto}
                onClick={() => void takePhoto()}
                className="flex h-24 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-accent/50 bg-accent/5 px-3 text-left text-base font-semibold text-accent"
              >
                {takingPhoto ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-5 w-5 shrink-0" />} <span>Take photo<span className="block text-[12px] font-normal">Name, place and time are added</span></span>
              </button>
            )}
          </div>}
          {meeting && <>
          <div>
            <span className={label}>Rating *</span>
            <div className="flex items-center gap-1">
              {Array.from({ length: 5 }).map((_, i) => {
                const n = i + 1;
                return (
                  <button key={n} type="button" onClick={() => setRating(n)} className="p-1" aria-label={`${n} stars`}>
                    <Star className={cn("h-7 w-7 transition-colors", n <= rating ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40")} />
                  </button>
                );
              })}
              <span className="ml-2 text-xs font-semibold text-muted-foreground">{rating ? `${rating} / 5` : "Tap to rate"}</span>
            </div>
          </div>

          <div>
            <span className={label}>Outcome <span className="font-normal text-muted-foreground">(optional)</span></span>
            <div className="flex flex-wrap gap-2">
              {VISIT_OUTCOMES.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={outcome === o.value}
                  onClick={() => setOutcome(o.value)}
                  className={cn(
                    "rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition",
                    outcome === o.value ? "border-accent bg-accent text-white" : "border-border hover:bg-secondary/60",
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="radar-met" className={label}>Who did you meet? *</label>
            <Input id="radar-met" value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="e.g. Mr. Sharma, Branch Manager" />
          </div>

          </>}
          {!meeting && (
            <div className="space-y-2">
              <span className={label}>Why did you visit? *</span>
              <QuickWords words={VISIT_REASONS} value={why ?? ""} onPick={(w) => setWhy(why === w ? null : w)} />
              <Input aria-label="More about the reason" value={whyWords} onChange={(e) => setWhyWords(e.target.value)} placeholder={why === "Other work" ? "Which work? *" : "Add more, or type your own reason"} className="h-11 text-base" />
            </div>
          )}
          {several && <VisitPointsChecklist visitId={visit.id} candidateId={candidateId} person={meQ.data ?? "Field officer"} site={unit?.unit_name ?? "Client site"} places={places} radius={siteRadius(unit)} pos={pos} />}
          <div>
            <label htmlFor="radar-notes" className={label}>Feedback {several ? <span className="font-normal text-muted-foreground">(optional)</span> : "*"}</label>
            <div className="mb-2"><QuickWords words={VISIT_FEEDBACK} value={notes} onPick={setNotes} /></div>
            <Textarea
              id="radar-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={4}
              placeholder="What you checked or discussed, what the client said…"
              className="text-sm"
            />
          </div>

          <div>
            <label htmlFor="radar-next" className={label}>Next step <span className="font-normal text-muted-foreground">(optional)</span></label>
            <Input id="radar-next" value={nextStep} onChange={(e) => setNextStep(e.target.value)} placeholder="e.g. Send revised quote by Monday" />
          </div>

          {meeting && (
          <div>
            <span className={label}>Signature of the person you met {visitRule.signatureRequired ? "*" : <span className="font-normal text-muted-foreground">(optional)</span>}</span>
            <SignaturePad value={signature} onChange={(v) => setSignature(v)} height={150} />
          </div>
          )}

          {tooFar && distance != null && (
            <div className="rounded-lg border border-rose-300/60 bg-rose-50 p-2 text-[12px] font-semibold text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200">
              You are {formatDistance(distance)} from the site. Finish the visit within {radius} m of it.
            </div>
          )}
        </div>

        <DialogFooter className="!flex-col !items-stretch">
          {/* Always in view with the button, so a grey button says why. */}
          {missing.length > 0 && <p role="status" className="text-[12px] font-semibold leading-snug text-amber-800 dark:text-amber-200">Still needed: {missing.join(", ")}</p>}
          <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" className="!flex-none px-3" onClick={onClose} disabled={mutation.isPending}>
            Not yet
          </Button>
          <Button className="min-w-0 flex-1 px-3" onClick={() => mutation.mutate()} disabled={mutation.isPending || missing.length > 0 || !pos || tooFar}>
            {mutation.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {meeting ? "Complete meeting" : "Complete visit"}
          </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


/** Small helper to resolve signed URL for a stored proof path (for admin views). */
export async function resolveProofUrl(path: string | null) {
  return signedProofUrl(path);
}

// ---------------------------------------------------------------------------
// Timeline column
// ---------------------------------------------------------------------------

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
}

function FieldSenseTimeline(props: {
  visits: FieldVisit[];
  units: FoUnit[];
  openVisit: FieldVisit | null;
  openVisitUnit: FoUnit | null;
  distanceToDest: number | null;
  totalKmToday: number;
  onCompleteVisit: () => void;
  canRecord: boolean;
}) {
  const {
    visits,
    units,
    openVisit,
    openVisitUnit,
    distanceToDest,
    totalKmToday,
    onCompleteVisit,
    canRecord,
  } = props;

  const unitFor = (id: string) => units.find((u) => u.unit_id === id) ?? null;
  const [selected, setSelected] = useState<FieldVisit | null>(null);
  const completedVisits = visits.filter(isCompletedVisit);

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm">
      <div className="flex items-center justify-between border-b border-border/50 px-3 py-2">
        <div className="text-[10px] font-bold uppercase tracking-[0.22em] text-muted-foreground">
          Today's timeline
        </div>
        <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
          <RouteIcon className="h-3 w-3" /> {totalKmToday.toFixed(2)} km
        </div>
      </div>

      <div className="flex-1 space-y-0 overflow-y-auto px-3 py-3">
        {/* Completed visits */}
        {completedVisits.map((v) => {
          const u = unitFor(v.unit_id);
          return (
            <button key={v.id} type="button" className="block w-full rounded-lg text-left hover:bg-muted/50" onClick={() => setSelected(v)}>
            <TimelineRow
              color="sky"
              icon={<Flag className="h-3.5 w-3.5" />}
              title={`Visit #${v.visit_seq} · ${u?.unit_name ?? "Client"}`}
              time={`${fmtTime(v.check_in_at)} → ${fmtTime(v.check_out_at)}`}
              subtitle={[visitPurposeLabel(v.purpose), visitOutcomeLabel(v.outcome), u?.customer_name].filter(Boolean).join(" · ")}
              chip={v.customer_rating != null ? `★ ${v.customer_rating}` : "Details"}
            />
            </button>
          );
        })}

        {/* Active visit */}
        {openVisit && (
          <div role="button" tabIndex={0} className="rounded-lg hover:bg-muted/50" onClick={() => setSelected(openVisit)} onKeyDown={(e) => { if (e.key === "Enter") setSelected(openVisit); }}>
          <TimelineRow
            color="amber"
            pulsing
            icon={<Navigation className="h-3.5 w-3.5" />}
            title={`In meeting · ${openVisitUnit?.unit_name ?? "Client"}`}
            time={`${fmtTime(openVisit.check_in_at)} · now`}
            subtitle={
              [openVisitUnit?.customer_name, openVisitUnit?.address].filter(Boolean).join(" · ") ||
              (distanceToDest != null ? `${formatDistance(distanceToDest)} to destination` : "")
            }
            action={
              canRecord ? (
                <Button
                  size="sm"
                  className="mt-2 h-8 w-full rounded-lg bg-emerald-600 text-[12px] font-semibold text-white hover:bg-emerald-700"
                  onClick={onCompleteVisit}
                >
                  Complete visit
                </Button>
              ) : undefined
            }
          />
          </div>
        )}

        {visits.length === 0 && (
          <div className="rounded-lg border border-dashed border-border/60 p-4 text-center text-[12px] text-muted-foreground">
            No site visits yet today.
          </div>
        )}
      </div>
      <VisitDetailDialog visit={selected} unit={selected ? unitFor(selected.unit_id) : null} onClose={() => setSelected(null)} />
    </div>
  );
}

function VisitDetailDialog({ visit, unit, onClose }: { visit: FieldVisit | null; unit: FoUnit | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ["visit-detail-proofs", visit?.id, visit?.client_photo_url, visit?.client_signature_url],
    enabled: !!visit,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [photo, sign, points, placeMap] = await Promise.all([signedProofUrl(visit?.client_photo_url ?? null), signedProofUrl(visit?.client_signature_url ?? null), fetchVisitPoints(visit!.id).catch(() => []), fetchPlaces([visit!.unit_id]).catch(() => new Map<string, SitePlace[]>())]);
      const names = new Map((placeMap.get(visit!.unit_id) ?? []).map((p) => [p.id, p.name]));
      const nameQ = unit ? null : await supabase.from("units").select("name").eq("id", visit!.unit_id).maybeSingle();
      return { photo, sign, points: points.map((p) => ({ place: names.get(p.place_id) ?? "Location", photo: p.photo_path, review: p.review })), fallbackName: nameQ?.data?.name ?? null };
    },
  });
  return (
    <Dialog open={!!visit} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Visit #{visit?.visit_seq} · {unit?.unit_name ?? q.data?.fallbackName ?? "Site"}</DialogTitle>
        </DialogHeader>
        {visit && (
          <div className="space-y-3 text-[13px]">
            {unit && <div className="text-muted-foreground">{[unit.customer_name, unit.address].filter(Boolean).join(" · ")}</div>}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-border p-2"><div className="text-[10px] uppercase text-muted-foreground">Checked in</div><div className="font-semibold">{fmtTime(visit.check_in_at)}</div></div>
              <div className="rounded-lg border border-border p-2"><div className="text-[10px] uppercase text-muted-foreground">Checked out</div><div className="font-semibold">{visit.check_out_at ? fmtTime(visit.check_out_at) : "In meeting"}</div></div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><div className="text-[10px] uppercase text-muted-foreground">Purpose</div><div className="font-semibold">{visitPurposeLabel(visit.purpose) ?? "—"}</div></div>
              <div><div className="text-[10px] uppercase text-muted-foreground">Outcome</div><div className="font-semibold">{visitOutcomeLabel(visit.outcome) ?? "—"}</div></div>
            </div>
            <div><div className="text-[10px] uppercase text-muted-foreground">Client met</div><div className="font-semibold">{visit.client_name || "—"}</div></div>
            <div><div className="text-[10px] uppercase text-muted-foreground">Rating</div><div className="font-semibold">{visit.customer_rating != null ? `★ ${visit.customer_rating} / 5` : "—"}</div></div>
            <div><div className="text-[10px] uppercase text-muted-foreground">Feedback / notes</div><div className="whitespace-pre-wrap">{visit.visit_notes || "—"}</div></div>
            {visit.visit_reason && <div><div className="text-[10px] uppercase text-muted-foreground">Reason</div><div className="font-semibold">{visit.visit_reason}</div></div>}
            <VisitPointsView points={q.data?.points} />
            {visit.next_step && <div><div className="text-[10px] uppercase text-muted-foreground">Next step</div><div className="whitespace-pre-wrap">{visit.next_step}</div></div>}
            {q.isLoading ? <div className="text-[12px] italic text-muted-foreground">Loading photo…</div> : (
              <div className="grid grid-cols-2 gap-2">
                <div><div className="text-[10px] uppercase text-muted-foreground">Photo</div>{q.data?.photo ? <a href={q.data.photo} target="_blank" rel="noopener noreferrer"><img src={q.data.photo} alt="Visit" className="mt-1 w-full rounded-lg border border-border" /></a> : <div>—</div>}</div>
                <div><div className="text-[10px] uppercase text-muted-foreground">Client signature</div>{q.data?.sign ? <img src={q.data.sign} alt="Signature" className="mt-1 w-full rounded-lg border border-border bg-background" /> : <div>—</div>}</div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TimelineRow(props: {
  color: "emerald" | "sky" | "amber" | "slate";
  icon: React.ReactNode;
  title: string;
  time: string;
  subtitle?: string;
  chip?: string;
  action?: React.ReactNode;
  pulsing?: boolean;
}) {
  const { color, icon, title, time, subtitle, chip, action, pulsing } = props;
  const dotColor: Record<typeof props.color, string> = {
    emerald: "bg-emerald-500",
    sky: "bg-sky-500",
    amber: "bg-amber-500",
    slate: "bg-slate-400",
  };
  return (
    <div className="relative flex gap-3 py-2">
      <div className="flex flex-col items-center">
        <div
          className={cn(
            "flex h-6 w-6 items-center justify-center rounded-full text-white shadow-sm",
            dotColor[color],
            pulsing && "ring-4 ring-amber-200 animate-pulse",
          )}
        >
          {icon}
        </div>
        <div className="mt-1 w-px flex-1 bg-border/70" />
      </div>
      <div className="flex-1 pb-1">
        <div className="flex items-start justify-between gap-2">
          <div className="text-[12.5px] font-semibold text-foreground leading-snug">{title}</div>
          {chip && (
            <span className="rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
              {chip}
            </span>
          )}
        </div>
        <div className="text-[11px] font-medium text-muted-foreground">{time}</div>
        {subtitle && (
          <div className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{subtitle}</div>
        )}
        {action}
      </div>
    </div>
  );
}

function VisitSummary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/60 bg-card px-3 py-2.5 shadow-sm">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-base font-semibold text-foreground">{value}</div>
    </div>
  );
}

type RangeInsightsProps = {
  units: FoUnit[];
  visits: FieldVisit[];
  loading: boolean;
  rangeInfo: { start: string; end: string; label: string; preset: RangePreset };
  highlight?: "most" | "least" | "unvisited";
  onChangePreset: (preset: RangePreset) => void;
  onChangeCustom: (start: string, end: string) => void;
  onClearHighlight: () => void;
};

function RangeInsightsPanel({
  units,
  visits,
  loading,
  rangeInfo,
  highlight,
  onChangePreset,
  onChangeCustom,
  onClearHighlight,
}: RangeInsightsProps) {
  const completed = visits.filter(isCompletedVisit);
  const totalVisits = completed.length;
  const rated = completed.filter((v) => v.customer_rating != null);
  const avgRating = rated.length
    ? rated.reduce((s, v) => s + (v.customer_rating ?? 0), 0) / rated.length
    : 0;

  const perUnit = new Map<string, number>();
  for (const v of completed) perUnit.set(v.unit_id, (perUnit.get(v.unit_id) ?? 0) + 1);
  const withCount = units.map((u) => ({ u, count: perUnit.get(u.unit_id) ?? 0 }));
  const visited = withCount.filter((r) => r.count > 0);
  const mostVisited = visited.length ? [...visited].sort((a, b) => b.count - a.count)[0] : null;
  const leastVisited = visited.length
    ? [...visited].sort((a, b) => a.count - b.count)[0]
    : null;
  const unvisited = withCount.filter((r) => r.count === 0);

  const highlightUnitIds = new Set<string>();
  if (highlight === "most" && mostVisited) highlightUnitIds.add(mostVisited.u.unit_id);
  else if (highlight === "least" && leastVisited) highlightUnitIds.add(leastVisited.u.unit_id);
  else if (highlight === "unvisited") for (const r of unvisited) highlightUnitIds.add(r.u.unit_id);

  const displayed =
    highlight === "unvisited"
      ? []
      : highlight && highlightUnitIds.size
      ? completed.filter((v) => highlightUnitIds.has(v.unit_id))
      : completed;

  const highlightLabel =
    highlight === "most"
      ? "Most visited"
      : highlight === "least"
      ? "Least visited"
      : highlight === "unvisited"
      ? "Not visited"
      : null;

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-3 shadow-sm">
      {/* Range filter bar */}
      <FieldSenseRangeFilter
        bare
        preset={rangeInfo.preset as RangePreset}
        onPresetChange={(p) => onChangePreset(p)}
        customStart={rangeInfo.start}
        customEnd={rangeInfo.end}
        onCustomChange={(s, e) => onChangeCustom(s, e)}
        resolvedLabel={dateRangeLabel(rangeInfo.start, rangeInfo.end)}
      />

      {/* Aggregate insights */}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-border/50 bg-background/60 p-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Visits</div>
          <div className="mt-0.5 font-display text-xl font-bold tabular-nums">{totalVisits}</div>
        </div>
        <div className="rounded-xl border border-border/50 bg-background/60 p-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Avg rating</div>
          <div className="mt-0.5 inline-flex items-baseline gap-1 font-display text-xl font-bold tabular-nums">
            {rated.length ? avgRating.toFixed(1) : "—"}
            {rated.length ? <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" /> : null}
          </div>
          <div className="text-[10px] text-muted-foreground">{rated.length} rated</div>
        </div>
        <div className="rounded-xl border border-border/50 bg-background/60 p-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Most visited</div>
          <div className="mt-0.5 truncate text-[13px] font-semibold">
            {mostVisited ? mostVisited.u.customer_name ?? mostVisited.u.unit_name : "—"}
          </div>
          <div className="text-[10px] text-muted-foreground">
            {mostVisited ? `${mostVisited.count} visit${mostVisited.count === 1 ? "" : "s"}` : "no visits"}
          </div>
        </div>
        <div className="rounded-xl border border-border/50 bg-background/60 p-2.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Not visited</div>
          <div className="mt-0.5 font-display text-xl font-bold tabular-nums">{unvisited.length}</div>
          <div className="text-[10px] text-muted-foreground">of {units.length} units</div>
        </div>
      </div>

      {/* Highlight callout */}
      {highlightLabel && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <span>Filter: {highlightLabel} · {rangeInfo.label.toLowerCase()}</span>
          <button
            type="button"
            onClick={onClearHighlight}
            className="ml-auto rounded-md bg-amber-900/10 px-2 py-0.5 text-[10px] text-amber-900 hover:bg-amber-900/20 dark:bg-amber-200/10 dark:text-amber-100"
          >
            Clear
          </button>
        </div>
      )}

      {/* Visit list / unvisited list */}
      <div className="mt-3">
        <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-muted-foreground">
          {highlight === "unvisited"
            ? `Clients not visited in ${rangeInfo.label.toLowerCase()} (${unvisited.length})`
            : `Visits — ${rangeInfo.label} (${displayed.length})`}
        </div>
        {loading ? (
          <div className="py-4 text-center text-[11px] italic text-muted-foreground">Loading…</div>
        ) : highlight === "unvisited" ? (
          unvisited.length === 0 ? (
            <div className="py-4 text-center text-[11px] italic text-muted-foreground">
              All units visited in this range. 🎉
            </div>
          ) : (
            <ul className="space-y-1.5">
              {unvisited.map(({ u }) => (
                <li key={u.unit_id} className="rounded-lg border border-border/50 bg-background/60 px-3 py-2">
                  <div className="truncate text-[13px] font-semibold">{u.unit_name}</div>
                  <div className="truncate text-[11px] text-muted-foreground">{u.customer_name ?? "—"}</div>
                </li>
              ))}
            </ul>
          )
        ) : displayed.length === 0 ? (
          <div className="py-4 text-center text-[11px] italic text-muted-foreground">
            No visits in this range.
          </div>
        ) : (
          <ul className="space-y-2">
            {displayed.map((v) => {
              const unit = units.find((u) => u.unit_id === v.unit_id);
              return (
                <li key={v.id} className="rounded-xl border border-border/50 bg-background/60 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-foreground">
                        {unit?.unit_name ?? "Client"}
                        <span className="ml-1 text-[10px] font-medium text-muted-foreground">
                          {unit?.customer_name ?? ""}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {v.visit_date} · In {whenAgo(v.check_in_at)}
                        {v.check_out_at ? ` · Out ${whenAgo(v.check_out_at)}` : " · in progress"}
                      </div>
                    </div>
                    {v.customer_rating != null && (
                      <div className="inline-flex items-center gap-0.5 text-amber-500">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star
                            key={i}
                            className={cn(
                              "h-3.5 w-3.5",
                              i < (v.customer_rating ?? 0) ? "fill-amber-400" : "opacity-30",
                            )}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                  {v.visit_notes && (
                    <div className="mt-1.5 rounded-md bg-muted/40 p-2 text-[11px] italic text-muted-foreground">
                      "{v.visit_notes}"
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ------------------------------ Requested visits panel ------------------------------ */
function RequestedVisitsPanel({ count }: { count: number }) {
  if (!count) return null;
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] border border-rose-500/40 bg-rose-500/10 p-4" aria-label="Visits to answer">
      <p className="text-[15px] font-semibold text-foreground">{count === 1 ? "Your manager sent you to a client" : `Your manager sent you ${count} client visits`}</p>
      <Button className="h-11 rounded-full" onClick={openVisitRequests}>Answer</Button>
    </section>
  );
}
