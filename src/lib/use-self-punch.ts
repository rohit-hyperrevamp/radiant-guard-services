import { useEffect, useState } from "react";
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
import { captureAttendanceSelfie } from "@/lib/attendance-selfie";
import { requireLocation } from "@/lib/location-prompt";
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
} from "@/lib/workday";
import { MY_WORKDAY_KEY, shiftHoursForPunch, useMyWorkday } from "@/lib/my-workday";
import { errorText } from "@/lib/form-copy";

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
  /** True when this request comes from the site's registered office internet (attendance_office_networks). */
  onOfficeNetwork?: boolean;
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
  const ruleQ = useQuery({
    queryKey: ["my-attendance-location-rule", candidateId],
    enabled: !!candidateId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("my_attendance_location_rule" as never);
      if (error) throw error;
      return (data as AttendanceLocationRule | null) ?? null;
    },
  });
  const rule = ruleQ.data ?? null;
  const allowedUnits: AllowedUnit[] | undefined = rule
    ? rule.mode === "anywhere"
      ? undefined
      : rule.units
    : allowedUnitsProp;
  const proximityThresholdM = rule?.radius_m ?? proximityProp;
  // Default to requiring the photo when no rule is loaded yet (safe side).
  const selfieRequired = rule?.require_selfie !== false;
  const gated = Array.isArray(allowedUnits);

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

  const punchQ = useQuery({
    queryKey: selfPunchTodayKey(candidateId),
    enabled: !!candidateId,
    queryFn: () => (candidateId ? fetchTodayPunch(candidateId) : null),
    refetchInterval: 60_000,
  });
  const punch = (punchQ.data ?? null) as SelfPunch | null;
  const state: PunchState = !punch ? "idle" : punch.check_out_at ? "done" : "in";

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
          )
        : null;
    if (early) {
      return confirmAction({
        title: early.title,
        description: `${early.description} (${istTimeLabel(Date.now())} · ${location})`,
        confirmText: `End duty — mark ${early.code}`,
        cancelText: "Keep working",
        tone: "warning",
      });
    }
    return confirmAction({
      title: action === "in" ? "Start duty now?" : "End duty now?",
      description:
        action === "in"
          ? `${istTimeLabel(Date.now())} · ${location}. Today is marked P now; end duty when your work is over.`
          : `${istTimeLabel(Date.now())} · ${location}. This ends your work day.`,
      confirmText: action === "in" ? "Start duty" : "End duty",
      cancelText: "Not now",
    });
  };

  // Trusted office network (owner 15-Dec): old desktops/laptops cannot locate themselves, so on the site's
  // registered office internet the punch needs no location fix. Asked fresh at punch time — the server
  // (enforce_attendance_location_rule / …_checkout_…) checks the same network again and decides.
  const officeNetworkUnits = async (): Promise<AllowedUnit[]> => {
    if (!gated) return [];
    const { data } = await supabase.rpc("my_attendance_location_rule" as never);
    const fresh = (data as AttendanceLocationRule | null)?.units ?? [];
    return fresh.filter((u) => u.onOfficeNetwork);
  };

  const checkOfficeDistance = (distance: number, geo: Geo, unitName: string) => {
    if (distance < 0) return;
    const status = attendancePositionStatus(distance, geo.accuracy, proximityThresholdM);
    if (status === "uncertain") {
      throw new Error(
        `Your device's location is not precise enough to confirm you are at ${unitName} (reported accuracy ±${Math.round(geo.accuracy)}m). Enable precise location and retry, or use your phone with GPS on. The office limit remains ${proximityThresholdM}m.`,
      );
    }
    if (status === "outside") {
      throw new Error(
        `Your device reports ${formatDistance(distance)} from ${unitName} (accuracy ±${Math.round(geo.accuracy)}m). You must be within ${proximityThresholdM}m. If you are already there, enable precise location and retry or use your phone with GPS on.`,
      );
    }
  };

  const showPunchError = (action: "in" | "out", error: unknown) =>
    confirmAction({
      title: action === "in" ? "Could not start duty" : "Could not end duty",
      description:
        punchErrorMessage(error) ??
        `${action === "in" ? "Starting" : "Ending"} duty could not be completed.`,
      confirmText: "Got it",
      hideCancel: true,
      tone: "warning",
    });

  const takeSelfie = (action: "in" | "out", geo: Geo | null) =>
    captureAttendanceSelfie({
      candidateId: candidateId!,
      name: meNameQ.data?.label ?? "Employee",
      action,
      geo,
    });

  const performCheckIn = async (
    unitId: string | null,
    geo: Geo | null,
    face: boolean,
    viaNetwork = false,
  ) => {
    if (!candidateId) throw new Error("Profile not ready.");
    if (!geo && !viaNetwork) throw new Error("Location is required.");
    const photo = selfieRequired ? await takeSelfie("in", geo) : null;
    const [row, battery, network] = await Promise.allSettled([
      checkIn(candidateId, geo, face, unitId, photo),
      readBattery(),
      readNetworkType(),
    ]);
    if (row.status !== "fulfilled") throw row.reason;
    await pushTelemetry(row.value.id, {
      geo,
      battery: battery.status === "fulfilled" ? battery.value : null,
      network: network.status === "fulfilled" ? network.value : null,
    });
    return row.value;
  };

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: selfPunchTodayKey(candidateId) });
    void qc.invalidateQueries({ queryKey: ["self-attendance-month", candidateId] });
    void qc.invalidateQueries({ queryKey: ["attendance-person-month"] });
    void qc.invalidateQueries({ queryKey: MY_WORKDAY_KEY });
    // A first login at a site without coordinates saves them as its reference
    // location (capture_unit_coordinates); re-read this person's one-row rule so
    // the card stops saying "No coordinates set" without a page refresh.
    void qc.invalidateQueries({ queryKey: ["my-attendance-location-rule", candidateId] });
  };

  const announceLogin = (row: SelfPunch, location: string) => {
    // Full-screen welcome (owner 16-Dec) when the companion is mounted; otherwise the toast.
    if (
      announceCelebration({
        kind: "in",
        firstName,
        checkInAt: row.check_in_at ?? new Date().toISOString(),
        location,
        shiftHours: shiftHoursForPunch(workdayQ.data, row.unit_id),
      })
    )
      return;
    void notifySaved({
      title: `Duty started at ${istTimeLabel(row.check_in_at ?? Date.now())}`,
      description: `${firstName ? `Have a great day, ${firstName}!` : "Have a great day!"} · ${location}`,
      actionText: "Thanks",
    });
  };

  const inMut = useMutation({
    mutationFn: async (opts?: { skipConfirm?: boolean }) => {
      if (!candidateId) throw new Error("Profile not ready.");
      const skipConfirm = opts?.skipConfirm === true;
      let face = false;
      if (selfieRequired && isNativePlatform()) {
        face = await verifyFaceForAttendance("Start duty");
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
        const units = allowedUnits ?? [];
        if (units.length === 0)
          throw new Error(
            "No site is mapped to you for attendance. Ask your admin to map your site.",
          );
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
        checkOfficeDistance(only.distance, geo, only.unit.name);
        if (!skipConfirm && !(await confirmPunch("in", only.unit.name))) return null;
        return { row: await performCheckIn(only.unit.id, geo, face), location: only.unit.name };
      }
      if (!skipConfirm && !(await confirmPunch("in", "Current GPS location"))) return null;
      return { row: await performCheckIn(null, geo, face), location: "Current GPS location" };
    },
    onSuccess: (res) => {
      if (!res) return; // waiting for the person to pick a unit, or cancelled
      announceLogin(res.row, res.location);
      refresh();
    },
    onError: (e: unknown) => {
      void showPunchError("in", e);
    },
  });

  const confirmUnitMut = useMutation({
    mutationFn: async (unitId: string) => {
      if (!pendingGeo) throw new Error("Location expired. Try again.");
      const picked = nearby.find((item) => item.unit.id === unitId);
      if (!picked) throw new Error("Please select a mapped site.");
      checkOfficeDistance(picked.distance, pendingGeo.geo, picked.unit.name);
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
      void showPunchError("in", e);
    },
  });

  const outMut = useMutation({
    mutationFn: async () => {
      if (!punch?.id) throw new Error("You have not started duty yet.");
      if (openVisitQ.data?.id)
        throw new Error("Complete your active client visit before ending duty.");
      let face = false;
      if (selfieRequired && isNativePlatform()) {
        face = await verifyFaceForAttendance("End duty");
      }
      // Office network: same rule as log in — no location fix needed on the site's office internet.
      const onNet = await officeNetworkUnits();
      const netUnit = onNet.find((u) => u.id === punch.unit_id);
      if (netUnit) {
        const soft = await requireLocation("out", true);
        if (soft === "cancel") return null;
        if (!(await confirmPunch("out", `${netUnit.name} (office network)`))) return null;
        const photo = selfieRequired ? await takeSelfie("out", soft) : null;
        return await checkOut(punch.id, soft, face, photo);
      }
      const got = await requireLocation("out", false);
      if (got === "cancel" || !got) return null;
      const geo: Geo = got;
      // Log out follows the same geofence as log in: the site of today's punch, same
      // radius (the server trigger enforce_attendance_checkout_location_rule decides).
      const punchUnit = gated
        ? (allowedUnits ?? []).find((unit) => unit.id === punch.unit_id)
        : undefined;
      if (punchUnit) {
        const distance =
          punchUnit.latitude == null || punchUnit.longitude == null
            ? -1
            : (distanceMeters(
                { lat: geo.lat, lng: geo.lng },
                { lat: punchUnit.latitude, lng: punchUnit.longitude },
              ) ?? Number.POSITIVE_INFINITY);
        checkOfficeDistance(distance, geo, punchUnit.name);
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
      if (!(await confirmPunch("out", nearest?.unit.name ?? "Current GPS location"))) return null;
      const photo = selfieRequired ? await takeSelfie("out", geo) : null;
      return await checkOut(punch.id, geo, face, photo);
    },
    onSuccess: (row) => {
      if (!row) return;
      const worked = workedMs(row.check_in_at, row.check_out_at, Date.now());
      const shift = shiftHoursForPunch(workdayQ.data, row.unit_id);
      const shown = announceCelebration({
        kind: "out",
        firstName,
        checkInAt: row.check_in_at ?? null,
        checkOutAt: row.check_out_at ?? new Date().toISOString(),
        workedMs: worked,
        shiftHours: shift,
        location: (allowedUnits ?? []).find((u) => u.id === row.unit_id)?.name ?? null,
      });
      if (!shown)
        void notifySaved({
          ...logoutSummary(firstName, worked, overtimeMs(worked, shift)),
          actionText: "Done",
        });
      refresh();
    },
    onError: (e: unknown) => {
      void showPunchError("out", e);
    },
  });

  useOnDutyTelemetry(punch?.id ?? null, candidateId, proximityThresholdM, state === "in");

  return {
    candidateId,
    punch,
    state,
    isLoading: punchQ.isLoading,
    firstName,
    workday: workdayQ.data ?? null,
    shiftHours: shiftHoursForPunch(workdayQ.data, punch?.unit_id),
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
