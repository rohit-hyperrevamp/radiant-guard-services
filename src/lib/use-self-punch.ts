import { siteFrom } from "@/lib/site-places";
import { flexDutyKey, flexOvertimeMs, flexWorkedMs, useFlexDuty } from "@/lib/flex-duty";
import { MY_OT_DUTY_KEY } from "@/lib/ot-duty";
import { isGuardRole } from "@/lib/role-keys";
import { useEffect, useState, useRef } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { confirmAction, notifySaved } from "@/components/ConfirmProvider";
import {
  checkIn,
  checkOut,
  distanceMeters,
  fetchTodayPunch,
  formatDistance,
  getCurrentPosition,
  istDateOf,
  pushTelemetry,
  readBattery,
  readNetworkType,
  verifyFaceForAttendance,
  type Geo,
  type SelfPunch,
} from "@/lib/self-attendance";
import { isNativePlatform } from "@/lib/native";
import { sendDutyPhoto, takeDutyPhoto, type DutyPhoto } from "@/lib/attendance-selfie";
import { asPressed, keepPunch, sendWaiting, useWaitingPunches, WAITING_ID, withWaiting, type WaitingPunch } from "@/lib/waiting-punch";
import { requireLocation } from "@/lib/location-prompt";
import { tripAction } from "@/lib/transport";
import { attendancePositionStatus } from "@/lib/attendance-position";
import { announceCelebration } from "@/lib/shift-start";
import { earlyLeaveWarning, istTodayAt } from "@/lib/office-hours";
import {
  earlyLogoutWarning,
  firstNameOf,
  istTimeLabel,
  logoutSummary,
  overtimeMs,
  workedMs,
  formatHoursMinutes,
} from "@/lib/workday";
import { MY_WORKDAY_KEY, shiftHoursForPunch, useMyWorkday } from "@/lib/my-workday";
import { errorText } from "@/lib/form-copy";
import { isNetworkError } from "@/lib/error-recovery";
import { flushAllTravelQueues } from "@/lib/field-travel";
import { useDutyLanguage } from "@/lib/duty-language";

/**
 * The one self-attendance log in / log out flow (location rule, Face ID, GPS geofence,
 * selfie, unit picker, open client visit check, live telemetry). MarkAttendanceCard and the
 * work-day companion both use it, so every entry point applies exactly the same rules.
 */

export type AllowedUnit = {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  /** Present attendance is only accepted at the primary unit. */
  isPrimary?: boolean;
  /** Allowed distance at this site (its own setting, else the role's). */
  radiusM?: number;
  /** True when this request comes from the site's registered office internet (attendance_office_networks). */
  onOfficeNetwork?: boolean;
  /** Several places on the site ("Gate 2"): only the one this person is posted to, or all of them. */
  places?: { name: string; latitude: number; longitude: number; radiusM: number }[];
};

type AttendanceLocationRule = {
  mode: "anywhere" | "assigned_unit" | "home_unit";
  radius_m: number;
  units: AllowedUnit[];
  /** When false (e.g. laptop-based office staff), no face photo is taken at log in / log out. */
  require_selfie?: boolean;
  /** Office hours for the role ("HH:MM", Attendance Location Rules) — office staff only. */
  shift_start?: string | null;
  shift_end?: string | null;
};

/** A second part on the same day (flexible duty): the server keeps the first start and adds the hours. */
async function startAgain(candidateId: string, geo: Geo | null, photo: { path: string; place: string | null } | null): Promise<SelfPunch> {
  const { error } = await supabase.rpc("duty_start_again" as never, {
    _lat: geo?.lat ?? null, _lng: geo?.lng ?? null, _accuracy: geo?.accuracy ?? null, _photo: photo?.path ?? null, _place: photo?.place ?? null,
  } as never);
  if (error) throw error;
  const row = await fetchTodayPunch(candidateId);
  if (!row) throw new Error("Duty started, but it could not be read. Open the app again.");
  return row;
}

export type PunchState = "idle" | "in" | "done";

export const selfPunchTodayKey = (candidateId: string | null) =>
  ["self-attendance-today", candidateId] as const;

/** Server errors arrive as plain objects (not Error), so read their message too. */
export function punchErrorMessage(error: unknown): string | null {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object") {
    const e = error as { message?: unknown; details?: unknown; hint?: unknown };
    const parts = [e.message, e.details, e.hint].filter(
      (x): x is string => typeof x === "string" && x.trim() !== "",
    );
    if (parts.length) return parts.join(" — ");
  }
  if (typeof error === "string" && error.trim()) return error;
  return null;
}

// ---- Live telemetry: one loop per on-duty punch, however many components show it ----
type TelemetryLoop = {
  refs: number;
  timer: ReturnType<typeof setInterval> | null;
  threshold: number;
  qc: QueryClient;
  candidateId: string | null;
};
const telemetryLoops = new Map<string, TelemetryLoop>();

function startTelemetry(punchId: string, loop: TelemetryLoop) {
  const send = async () => {
    try {
      const [geo, battery, network] = await Promise.allSettled([
        getCurrentPosition(),
        readBattery(),
        readNetworkType(),
      ]);
      if (!telemetryLoops.has(punchId)) return;
      await pushTelemetry(punchId, {
        // A coarse network estimate must not overwrite a precise saved fix.
        geo:
          geo.status === "fulfilled" &&
          geo.value.accuracy > 0 &&
          geo.value.accuracy <= loop.threshold
            ? geo.value
            : null,
        battery: battery.status === "fulfilled" ? battery.value : null,
        network: network.status === "fulfilled" ? network.value : null,
      });
      void loop.qc.invalidateQueries({ queryKey: selfPunchTodayKey(loop.candidateId) });
    } catch {
      /* ignore transient errors */
    }
  };
  void send();
  loop.timer = setInterval(send, 45_000);
}

function useOnDutyTelemetry(
  punchId: string | null,
  candidateId: string | null,
  threshold: number,
  active: boolean,
) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!active || !punchId) return;
    let loop = telemetryLoops.get(punchId);
    if (loop) {
      loop.refs += 1;
      loop.threshold = threshold;
    } else {
      loop = { refs: 1, timer: null, threshold, qc, candidateId };
      telemetryLoops.set(punchId, loop);
      startTelemetry(punchId, loop);
    }
    return () => {
      const current = telemetryLoops.get(punchId);
      if (!current) return;
      current.refs -= 1;
      if (current.refs <= 0) {
        if (current.timer) clearInterval(current.timer);
        telemetryLoops.delete(punchId);
      }
    };
  }, [active, punchId, candidateId, threshold, qc]);
}

export type PunchPlace = { allowedUnits: AllowedUnit[] | undefined; gated: boolean; proximityThresholdM: number; selfieRequired: boolean };
/** Where a person may start and end duty: the server's rule, else the page's own list. No rule = photo needed (safe side). */
export function punchPlace(rule: AttendanceLocationRule | null, units: AllowedUnit[] | undefined, distance: number): PunchPlace {
  const allowedUnits = rule ? (rule.mode === "anywhere" ? undefined : rule.units) : units;
  return { allowedUnits, gated: Array.isArray(allowedUnits), proximityThresholdM: rule?.radius_m ?? distance, selfieRequired: rule?.require_selfie !== false };
}

export function useSelfPunch({
  candidateId,
  allowedUnits: allowedUnitsProp,
  proximityThresholdM: proximityProp = 300,
}: {
  candidateId: string | null;
  /** Fallback only — the Control Center attendance location rule (server) wins. */
  allowedUnits?: AllowedUnit[];
  proximityThresholdM?: number;
}) {
  const qc = useQueryClient();
  const { lang, t } = useDutyLanguage();
  const ruleOptions = {
    queryKey: ["my-attendance-location-rule", candidateId],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("my_attendance_location_rule" as never);
      if (error) throw error;
      return (data as AttendanceLocationRule | null) ?? null;
    },
  };
  const ruleQ = useQuery({ ...ruleOptions, enabled: !!candidateId });
  const rule = ruleQ.data ?? null;
  const place = punchPlace(rule, allowedUnitsProp, proximityProp);
  const { allowedUnits, proximityThresholdM, selfieRequired, gated } = place;
  /** What the running Start / End duty works with: the loaded rule, also when it arrived after the tap. */
  const placeRef = useRef(place);
  if (ruleQ.data !== undefined) placeRef.current = place;
  /** A quick tap can come before the rule is loaded: wait for it, never judge by the empty fallback list. */
  const readyPlace = async (): Promise<PunchPlace> => {
    if (ruleQ.data === undefined) {
      if (!navigator.onLine) throw new Error(t("noInternet")); // without the sites nobody can say where the duty is
      const late = await qc.fetchQuery(ruleOptions).catch(() => undefined);
      // Not readable just now: the server decides about the place.
      placeRef.current = late === undefined
        ? punchPlace(null, allowedUnitsProp?.length ? allowedUnitsProp : undefined, proximityProp)
        : punchPlace(late, allowedUnitsProp, proximityProp);
    }
    return placeRef.current;
  };

  const meNameQ = useQuery({
    queryKey: ["attendance-me-name", candidateId],
    enabled: !!candidateId,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data } = await supabase
        .from("candidates" as never)
        .select("full_name, employee_code")
        .eq("id", candidateId!)
        .maybeSingle();
      const r = data as { full_name?: string; employee_code?: string } | null;
      return {
        full: r?.full_name ?? "",
        label: [r?.full_name, r?.employee_code].filter(Boolean).join(" · ") || "Employee",
      };
    },
  });
  const firstName = firstNameOf(meNameQ.data?.full);
  const workdayQ = useMyWorkday(!!candidateId);
  /** A guard gets OT only from an OT duty the officer assigned (owner 28-Dec), never from logging out late. */
  const isGuard = !!workdayQ.data && isGuardRole(workdayQ.data.role_key?.trim() || "guard");

  const punchQ = useQuery({
    queryKey: selfPunchTodayKey(candidateId),
    enabled: !!candidateId,
    queryFn: () => (candidateId ? fetchTodayPunch(candidateId) : null),
    refetchInterval: 60_000,
  });
  const waiting = useWaitingPunches(candidateId);
  const punchUnknown = !!candidateId && punchQ.data === undefined && !waiting.length;
  // A duty pressed without signal counts here at once, although the server hears of it later.
  const punch = withWaiting(candidateId, (punchQ.data ?? null) as SelfPunch | null, waiting);
  const state: PunchState = !punch ? "idle" : punch.check_out_at ? "done" : "in";

  const flexQ = useFlexDuty(candidateId);
  const flex = flexQ.data ?? null;
  /** Today's duty follows the flexible rules (parts, OT only after "Continue"). */
  const flexDay = flex?.tracked && flex.punch_id === punch?.id ? flex : null;
  const canStartAgain = state === "done" && !!flex?.can_start_again && flex.punch_id === punch?.id;

  const openVisitQ = useQuery({
    queryKey: ["fo-open-visit", candidateId],
    enabled: !!candidateId && state === "in",
    queryFn: async () => {
      if (!candidateId) return null;
      // Only a visit started today can block logout — older unclosed visits are stale.
      const startOfDay = new Date(`${istDateOf()}T00:00:00+05:30`);
      const { data, error } = await supabase
        .from("field_visits" as never)
        .select("id")
        .eq("candidate_id", candidateId)
        .is("check_out_at", null)
        .gte("check_in_at", startOfDay.toISOString())
        .limit(1)
        .maybeSingle();
      if (error && error.code !== "PGRST116") throw error;
      return (data as { id: string } | null) ?? null;
    },
  });

  // ---- Location permission ----
  const [locState, setLocState] = useState<"granted" | "denied" | "prompt" | "unavailable" | null>(
    null,
  );
  const [askingLoc, setAskingLoc] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { checkLocationPermission } = await import("@/lib/location-permission");
      const s = await checkLocationPermission();
      if (!cancelled) setLocState(s);
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const enableLocation = async () => {
    setAskingLoc(true);
    try {
      const { requestLocationPermission } = await import("@/lib/location-permission");
      const s = await requestLocationPermission();
      setLocState(s);
      const { toast } = await import("sonner");
      if (s === "granted") {
        try {
          await getCurrentPosition();
          toast.success("Location is on");
        } catch (err) {
          toast.error(errorText(err, "Turn on GPS to continue"));
        }
      } else if (s === "denied") {
        toast.error(
          "Location is blocked. Allow location for this site in your browser or device settings.",
        );
      } else if (s === "unavailable") {
        toast.error("This device cannot provide a location.");
      } else {
        toast.error("Could not get your location. Check that location is on, then try again.");
      }
    } finally {
      setAskingLoc(false);
    }
  };

  // ---- Unit picker (more than one mapped site) ----
  const [pickerOpen, setPickerOpen] = useState(false);
  const [nearby, setNearby] = useState<Array<{ unit: AllowedUnit; distance: number }>>([]);
  const [pendingGeo, setPendingGeo] = useState<{
    geo: Geo;
    face: boolean;
    skipConfirm: boolean;
  } | null>(null);

  const confirmPunch = (action: "in" | "out", location: string) => {
    // Short duty (owner 16-Dec): say how long is left and what today becomes (HD / A) before logging out.
    // Office staff (owner 21-Dec): before the office end time it is "leaving early".
    if (action === "out" && flexDay) {
      const now = Date.now() + (workdayQ.data?.skewMs ?? 0);
      const left = 8 * 3_600_000 - flexWorkedMs(flexDay, now);
      const lateNoOt = !flexDay.ot_from && !!flexDay.regular_end_at && now - new Date(flexDay.regular_end_at).getTime() >= 60_000;
      return confirmAction({
        title: t("endNowAsk"),
        description: left >= 60_000 ? t("flexEarly", { left: formatHoursMinutes(left, lang) }) : lateNoOt ? t("flexNoOt") : t("endNowText", { time: istTimeLabel(now), place: location }),
        confirmText: t("endDuty"),
        cancelText: t("keepWorking"),
        ...(left >= 60_000 || lateNoOt ? { tone: "warning" as const } : {}),
      });
    }
    const officeEnd = rule?.shift_end ?? null;
    const leaving =
      action === "out" && punch?.check_in_at && officeEnd
        ? earlyLeaveWarning(Date.now(), officeEnd, istTimeLabel(istTodayAt(Date.now(), officeEnd)))
        : null;
    if (leaving) {
      return confirmAction({
        title: leaving.title,
        description: `${leaving.description} (${istTimeLabel(Date.now())} · ${location})`,
        confirmText: "End duty early",
        cancelText: "Keep working",
        tone: "warning",
      });
    }
    const early =
      action === "out" && punch?.check_in_at && !officeEnd
        ? earlyLogoutWarning(
            workedMs(punch.check_in_at, null, Date.now()),
            shiftHoursForPunch(workdayQ.data, punch.unit_id),
            lang,
          )
        : null;
    if (early) {
      return confirmAction({
        title: early.title,
        description: `${early.description} (${istTimeLabel(Date.now())} · ${location})`,
        confirmText: t("endAndMark", { code: early.code }),
        cancelText: t("keepWorking"),
        tone: "warning",
      });
    }
    return confirmAction({
      title: t(action === "in" ? "startNowAsk" : "endNowAsk"),
      description: t(action === "in" ? "startNowText" : "endNowText", {
        time: istTimeLabel(Date.now()),
        place: location,
      }),
      confirmText: t(action === "in" ? "startDuty" : "endDuty"),
      cancelText: t("notNow"),
    });
  };

  // Trusted office network (owner 15-Dec): old desktops/laptops cannot locate themselves, so on the site's
  // registered office internet the punch needs no location fix. Asked fresh at punch time — the server
  // (enforce_attendance_location_rule / …_checkout_…) checks the same network again and decides.
  const officeNetworkUnits = async (): Promise<AllowedUnit[]> => {
    if (!placeRef.current.gated || !navigator.onLine) return [];
    const { data } = await supabase.rpc("my_attendance_location_rule" as never);
    const fresh = (data as AttendanceLocationRule | null)?.units ?? [];
    return fresh.filter((u) => u.onOfficeNetwork);
  };

  const checkOfficeDistance = (distance: number, geo: Geo, unit: AllowedUnit) => {
    const unitName = unit.name;
    const limit = unit.radiusM ?? placeRef.current.proximityThresholdM;
    if (distance < 0) return;
    const status = attendancePositionStatus(distance, geo.accuracy, limit);
    if (status === "uncertain") {
      throw new Error(
        t("notPrecise", {
          place: unitName,
          accuracy: Math.round(geo.accuracy),
          limit,
        }),
      );
    }
    if (status === "outside") {
      throw new Error(
        t("tooFar", {
          distance: formatDistance(distance),
          place: unitName,
          accuracy: Math.round(geo.accuracy),
          limit,
        }),
      );
    }
  };

  const showPunchError = (action: "in" | "out", error: unknown) =>
    confirmAction({
      title: t(action === "in" ? "couldNotStart" : "couldNotEnd"),
      description:
        (isNetworkError(error, navigator.onLine) ? t("noInternet") : punchErrorMessage(error)) ??
        t(action === "in" ? "startNotDone" : "endNotDone"),
      confirmText: t("gotIt"),
      hideCancel: true,
      tone: "warning",
    });

  const takeSelfie = (action: "in" | "out", geo: Geo | null) =>
    takeDutyPhoto({
      candidateId: candidateId!,
      name: meNameQ.data?.label ?? "Employee",
      action,
      geo,
    });

  /** Saves on the server, or on the phone when there is no signal. */
  const saveOrKeep = async (kind: "in" | "out", geo: Geo | null, photo: DutyPhoto | null, unitId: string | null, save: () => Promise<SelfPunch>): Promise<SelfPunch> => {
    const pressed = photo?.at ?? Date.now();
    try {
      if (!navigator.onLine) throw new TypeError("Failed to fetch");
      if (photo) await sendDutyPhoto(photo);
      return await save();
    } catch (e) {
      // Only a missing signal is kept; starting a second part of the day needs the server.
      if (!candidateId || !geo || (kind === "in" && canStartAgain) || !isNetworkError(e, navigator.onLine)) throw e;
      const press: WaitingPunch = { kind, at: pressed, lat: geo.lat, lng: geo.lng, accuracy: geo.accuracy, photo: photo?.dataUrl ?? null, path: photo?.path ?? null, place: photo?.place ?? null, unitId,
        ...(kind === "out" ? { duty: punch && punch.id !== WAITING_ID ? punch.id : null } : {}) };
      keepPunch(candidateId, press);
      return asPressed(candidateId, punch, press);
    }
  };

  const performCheckIn = async (
    unitId: string | null,
    geo: Geo | null,
    face: boolean,
    viaNetwork = false,
  ) => {
    if (!candidateId) throw new Error("Profile not ready.");
    if (!geo && !viaNetwork) throw new Error("Location is required.");
    const photo = placeRef.current.selfieRequired ? await takeSelfie("in", geo) : null;
    const [row, battery, network] = await Promise.allSettled([
      saveOrKeep("in", geo, photo, unitId, () => (canStartAgain ? startAgain(candidateId, geo, photo) : checkIn(candidateId, geo, face, unitId, photo))),
      readBattery(),
      readNetworkType(),
    ]);
    if (row.status !== "fulfilled") throw row.reason;
    if (row.value.id === WAITING_ID) return row.value;
    // Duty has started; battery and network are extras and must not say it failed.
    await pushTelemetry(row.value.id, {
      geo,
      battery: battery.status === "fulfilled" ? battery.value : null,
      network: network.status === "fulfilled" ? network.value : null,
    }).catch(() => undefined);
    return row.value;
  };

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: MY_OT_DUTY_KEY });
    void qc.invalidateQueries({ queryKey: selfPunchTodayKey(candidateId) });
    void qc.invalidateQueries({ queryKey: ["self-attendance-month", candidateId] });
    void qc.invalidateQueries({ queryKey: ["attendance-person-month"] });
    void qc.invalidateQueries({ queryKey: MY_WORKDAY_KEY });
    void qc.invalidateQueries({ queryKey: flexDutyKey(candidateId) });
    // A first login at a site without coordinates saves them as its reference
    // location (capture_unit_coordinates); re-read this person's one-row rule so
    // the card stops saying "No coordinates set" without a page refresh.
    void qc.invalidateQueries({ queryKey: ["my-attendance-location-rule", candidateId] });
  };

  const announceLogin = (row: SelfPunch, location: string) => {
    if (canStartAgain) {
      void notifySaved({ title: t("dutyStartedAt", { time: istTimeLabel(Date.now()) }), description: location, actionText: t("thanks") });
      return;
    }
    // Full-screen welcome (owner 16-Dec) when the companion is mounted; otherwise the toast.
    if (
      announceCelebration({
        kind: "in",
        firstName,
        checkInAt: row.check_in_at ?? new Date().toISOString(),
        location,
        shiftHours: shiftHoursForPunch(workdayQ.data, row.unit_id),
        officeEnd: rule?.shift_end ?? null,
      })
    )
      return;
    void notifySaved({
      title: t("dutyStartedAt", { time: istTimeLabel(row.check_in_at ?? Date.now()) }),
      description: `${firstName ? t("haveGreatDayName", { name: firstName }) : t("haveGreatDay")} · ${location}`,
      actionText: t("thanks"),
    });
  };

  // Without internet the tap answers at once ("no internet") instead of leaving a grey button waiting.
  const needInternet = () => {
    if (!navigator.onLine && (canStartAgain || punchUnknown)) throw new Error(t("noInternet"));
  };

  const inMut = useMutation({
    networkMode: "always",
    mutationFn: async (opts?: { skipConfirm?: boolean }) => {
      needInternet();
      if (!candidateId) throw new Error("Profile not ready.");
      const { allowedUnits, gated, selfieRequired } = await readyPlace();
      const skipConfirm = opts?.skipConfirm === true;
      let face = false;
      if (selfieRequired && isNativePlatform()) {
        face = await verifyFaceForAttendance(t("startDuty"));
      }
      // On the site's office internet the location is optional (desktops without GPS).
      const onNet = await officeNetworkUnits();
      const netUnit = onNet.length === 1 ? onNet[0] : (onNet.find((u) => u.isPrimary) ?? onNet[0]);
      if (netUnit) {
        // Still ask to turn location on — the person may continue without it on the office network.
        const soft = await requireLocation("in", true);
        if (soft === "cancel") return null;
        const where = `${netUnit.name} (office network)`;
        if (!skipConfirm && !(await confirmPunch("in", where))) return null;
        return { row: await performCheckIn(netUnit.id, soft, face, true), location: where };
      }
      // Location is MANDATORY for every other attendance punch — prompt until it is on.
      const got = await requireLocation("in", false);
      if (got === "cancel" || !got) return null;
      const geo: Geo = got;

      if (gated) {
        const units = (allowedUnits ?? []).map((u) => siteFrom(u, geo));
        if (units.length === 0)
          throw new Error(t("noSiteMapped"));
        const withDist = units
          .map((u) => ({
            unit: u,
            // -1 = site has no saved location yet; this punch will set it.
            distance:
              u.latitude == null || u.longitude == null
                ? -1
                : (distanceMeters(
                    { lat: geo.lat, lng: geo.lng },
                    { lat: u.latitude as number, lng: u.longitude as number },
                  ) ?? Number.POSITIVE_INFINITY),
          }))
          .sort((a, b) => a.distance - b.distance);
        // More than one assigned unit → the person always chooses where they are.
        if (withDist.length > 1) {
          setNearby(withDist);
          setPendingGeo({ geo, face, skipConfirm });
          setPickerOpen(true);
          return null;
        }
        const only = withDist[0];
        if (!only) throw new Error("No site is mapped to you for attendance.");
        checkOfficeDistance(only.distance, geo, only.unit);
        if (!skipConfirm && !(await confirmPunch("in", only.unit.name))) return null;
        return { row: await performCheckIn(only.unit.id, geo, face), location: only.unit.name };
      }
      const here = t("currentLocation");
      if (!skipConfirm && !(await confirmPunch("in", here))) return null;
      return { row: await performCheckIn(null, geo, face), location: here };
    },
    onSuccess: (res) => {
      if (!res) return; // waiting for the person to pick a unit, or cancelled
      announceLogin(res.row, res.location);
      refresh();
    },
    onError: (e: unknown) => {
      refresh(); // the punch may be saved although its answer was lost
      void showPunchError("in", e);
    },
  });

  const confirmUnitMut = useMutation({
    networkMode: "always",
    mutationFn: async (unitId: string) => {
      if (!pendingGeo) throw new Error("Location expired. Try again.");
      const picked = nearby.find((item) => item.unit.id === unitId);
      if (!picked) throw new Error("Please select a mapped site.");
      checkOfficeDistance(picked.distance, pendingGeo.geo, picked.unit);
      if (!pendingGeo.skipConfirm && !(await confirmPunch("in", picked.unit.name))) return null;
      return {
        row: await performCheckIn(unitId, pendingGeo.geo, pendingGeo.face),
        location: picked.unit.name,
      };
    },
    onSuccess: (res) => {
      if (!res) return;
      setPickerOpen(false);
      setPendingGeo(null);
      setNearby([]);
      announceLogin(res.row, res.location);
      refresh();
    },
    onError: (e: unknown) => {
      refresh(); // the punch may be saved although its answer was lost
      void showPunchError("in", e);
    },
  });

  const outMut = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      needInternet();
      if (!punch?.id) throw new Error("You have not started duty yet.");
      // The start is still on the phone: send it first, so the end meets a duty that exists.
      if (punch.id === WAITING_ID && navigator.onLine && candidateId) {
        const { refused } = await sendWaiting(candidateId);
        if (refused) { refresh(); throw new Error(refused.why); }
      }
      const { allowedUnits, gated, selfieRequired } = await readyPlace();
      if (openVisitQ.data?.id)
        throw new Error(t("closeVisitFirst"));
      // Drivers: the ride is completed before the duty ends.
      if (workdayQ.data?.role_key === "transport" && candidateId) {
        const { data: ride } = await supabase
          .from("driver_trips" as never)
          .select("id")
          .eq("driver_id", candidateId)
          .eq("status", "started")
          .limit(1)
          .maybeSingle();
        const open = ride as unknown as { id: string } | null;
        if (open) {
          const yes = await confirmAction({
            title: t("rideOpenTitle"),
            description: t("rideOpenBody"),
            confirmText: t("rideOpenYes"),
            cancelText: t("rideOpenNo"),
          });
          if (!yes) return null;
          await tripAction(open.id, "complete");
          void qc.invalidateQueries({ queryKey: ["driver-trips", candidateId] });
        }
      }
      let face = false;
      if (selfieRequired && isNativePlatform()) {
        face = await verifyFaceForAttendance(t("endDuty"));
      }
      // Office network: same rule as log in — no location fix needed on the site's office internet.
      const onNet = await officeNetworkUnits();
      const netUnit = onNet.find((u) => u.id === punch.unit_id);
      if (netUnit) {
        const soft = await requireLocation("out", true);
        if (soft === "cancel") return null;
        if (!(await confirmPunch("out", `${netUnit.name} (office network)`))) return null;
        const photo = selfieRequired ? await takeSelfie("out", soft) : null;
        await flushAllTravelQueues();
        return await saveOrKeep("out", soft, photo, punch.unit_id ?? null, () => checkOut(punch.id, soft, face, photo));
      }
      const got = await requireLocation("out", false);
      if (got === "cancel" || !got) return null;
      const geo: Geo = got;
      // Log out follows the same geofence as log in: the site of today's punch, same
      // radius (the server trigger enforce_attendance_checkout_location_rule decides).
      const punchUnit = gated
        ? (allowedUnits ?? []).map((u) => siteFrom(u, geo)).find((unit) => unit.id === punch.unit_id)
        : undefined;
      if (punchUnit) {
        const distance =
          punchUnit.latitude == null || punchUnit.longitude == null
            ? -1
            : (distanceMeters(
                { lat: geo.lat, lng: geo.lng },
                { lat: punchUnit.latitude, lng: punchUnit.longitude },
              ) ?? Number.POSITIVE_INFINITY);
        checkOfficeDistance(distance, geo, punchUnit);
      }
      const nearest = punchUnit
        ? { unit: punchUnit }
        : (allowedUnits ?? [])
            .filter((unit) => unit.latitude != null && unit.longitude != null)
            .map((unit) => ({
              unit,
              distance:
                distanceMeters(
                  { lat: geo.lat, lng: geo.lng },
                  { lat: unit.latitude as number, lng: unit.longitude as number },
                ) ?? Number.POSITIVE_INFINITY,
            }))
            .sort((a, b) => a.distance - b.distance)[0];
      if (!(await confirmPunch("out", nearest?.unit.name ?? t("currentLocation")))) return null;
      const photo = selfieRequired ? await takeSelfie("out", geo) : null;
      await flushAllTravelQueues();
      return await saveOrKeep("out", geo, photo, punch.unit_id ?? null, async () => {
        const id = punch.id === WAITING_ID ? (await fetchTodayPunch(punch.candidate_id))?.id : punch.id;
        if (!id) throw new TypeError("Failed to fetch"); // the start has not arrived yet: the end waits behind it
        return checkOut(id, geo, face, photo);
      });
    },
    onSuccess: (row) => {
      if (!row) return;
      const ended = new Date(row.check_out_at ?? Date.now()).getTime();
      const worked = flexDay ? flexWorkedMs(flexDay, ended) : workedMs(row.check_in_at, row.check_out_at, Date.now());
      const noOt = isGuard || (!!flexDay && !flexDay.ot_from);
      const shift = shiftHoursForPunch(workdayQ.data, row.unit_id);
      const shown = announceCelebration({
        kind: "out",
        firstName,
        checkInAt: row.check_in_at ?? null,
        checkOutAt: row.check_out_at ?? new Date().toISOString(),
        workedMs: worked,
        shiftHours: shift,
        location: (allowedUnits ?? []).find((u) => u.id === row.unit_id)?.name ?? null,
        noOvertime: noOt,
      });
      if (!shown)
        void notifySaved({
          ...logoutSummary(firstName, worked, noOt ? 0 : flexDay ? flexOvertimeMs(flexDay, ended) : overtimeMs(worked, shift), lang),
          actionText: t("done"),
        });
      refresh();
    },
    onError: (e: unknown) => {
      refresh();
      void showPunchError("out", e);
    },
  });

  useOnDutyTelemetry(
    punch && punch.id !== WAITING_ID ? punch.id : null,
    candidateId,
    allowedUnits?.find((u) => u.id === punch?.unit_id)?.radiusM ?? proximityThresholdM,
    state === "in",
  );

  return {
    candidateId,
    punch,
    state,
    /** Not read yet (loading or no internet): on duty or not is unknown, so no Start / End is offered. */
    isLoading: punchUnknown,
    /** Pressed without signal and not sent yet. */
    waitingToSend: waiting.length > 0,
    /** The read failed: show "try again", never "Not marked". */
    unreadable: punchUnknown && punchQ.isError,
    retryRead: () => void punchQ.refetch(),
    firstName,
    workday: workdayQ.data ?? null,
    shiftHours: shiftHoursForPunch(workdayQ.data, punch?.unit_id),
    isGuard,
    flex: flexDay,
    canStartAgain,
    /** Office staff: role office hours ("HH:MM"), else null. */
    officeStart: rule?.shift_start ?? null,
    officeEnd: rule?.shift_end ?? null,
    allowedUnits,
    gated,
    proximityThresholdM,
    selfieRequired,
    locState,
    askingLoc,
    enableLocation,
    logIn: (opts?: { skipConfirm?: boolean }) => inMut.mutate(opts),
    logOut: () => outMut.mutate(),
    loggingIn: inMut.isPending || confirmUnitMut.isPending,
    loggingOut: outMut.isPending,
    picker: {
      open: pickerOpen,
      nearby,
      accuracy: pendingGeo?.geo.accuracy ?? 0,
      proximityThresholdM,
      busy: confirmUnitMut.isPending,
      onPick: (unitId: string) => confirmUnitMut.mutate(unitId),
      onClose: () => {
        if (!confirmUnitMut.isPending) setPickerOpen(false);
      },
    },
  };
}

export type SelfPunchController = ReturnType<typeof useSelfPunch>;
