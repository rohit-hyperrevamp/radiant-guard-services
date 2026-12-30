import { supabase } from "@/integrations/supabase/client";
import { isNativePlatform } from "@/lib/native";
import { SELFIE_BUCKET } from "@/lib/attendance-selfie";
import type { PresenceCheckSettings } from "@/lib/presence-check-schedule";

/**
 * Random presence checks (guard side + supervisor list + settings). Every write goes
 * through the database RPCs in 20261212232000_presence_checks_geofence_logout.sql: the
 * server picks the times, rings, re-rings, marks missed and measures the distance.
 */

export type OpenPresenceCheck = {
  id: string;
  seq: number;
  check_date: string;
  due_at: string;
  sent_at: string | null;
  expires_at: string;
  reminders_sent: number;
  unit_id: string | null;
  unit_name: string | null;
  require_selfie: boolean;
};

export type PresenceStatus = "scheduled" | "pending" | "passed" | "outside" | "missed";

export type PresenceCheckRow = {
  id: string;
  candidate_id: string;
  full_name: string | null;
  employee_code: string | null;
  unit_id: string | null;
  unit_name: string | null;
  unit_code: string | null;
  check_date: string;
  seq: number;
  due_at: string;
  sent_at: string | null;
  expires_at: string | null;
  responded_at: string | null;
  reminders_sent: number;
  status: PresenceStatus;
  selfie_path: string | null;
  place: string | null;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  distance_from_site: number | null;
  radius_m: number | null;
  within_geofence: boolean | null;
  unit_lat: number | null;
  unit_lng: number | null;
  minutes_to_respond: number | null;
  phase: "duty" | "overtime";
  uniform_ok: boolean | null;
  shaven_ok: boolean | null;
  neat_ok: boolean | null;
  review_note: string | null;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
  can_review: boolean;
};

export type PresenceCheckList = {
  total: number;
  filteredTotal: number;
  counts: Record<PresenceStatus | "to_look", number>;
  rows: PresenceCheckRow[];
};

export type PresenceSettingsRow = PresenceCheckSettings & {
  id: string;
  unit_id: string | null;
  updated_at: string;
};

export const MY_OPEN_PRESENCE_KEY = ["my-open-presence-checks"] as const;
export { PRESENCE_EVENT } from "@/lib/presence-check-schedule";

export async function fetchMyOpenPresenceChecks(): Promise<OpenPresenceCheck[]> {
  const { data, error } = await supabase.rpc("my_open_presence_checks" as never);
  if (error) throw error;
  return Array.isArray(data) ? (data as unknown as OpenPresenceCheck[]) : [];
}

export async function respondPresenceCheck(input: {
  id: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  photoPath: string | null;
  place: string | null;
}): Promise<{
  status: "passed" | "outside";
  distance_m: number | null;
  radius_m: number | null;
  unit_name: string | null;
}> {
  const { data, error } = await supabase.rpc(
    "presence_check_respond" as never,
    {
      _check: input.id,
      _lat: input.lat,
      _lng: input.lng,
      _accuracy: input.accuracy,
      _photo_path: input.photoPath,
      _place: input.place,
    } as never,
  );
  if (error) throw error;
  return data as never;
}

export async function fetchPresenceChecks(filters: {
  from: string;
  to: string;
  unitId: string | null;
  status: string;
  search: string;
  page: number;
  checkId?: string | null;
}): Promise<PresenceCheckList> {
  const { data, error } = await supabase.rpc(
    "presence_checks_list" as never,
    {
      _from: filters.from,
      _to: filters.to,
      _unit: filters.unitId,
      _status: filters.status,
      _search: filters.search,
      _page: filters.page,
      _check: filters.checkId ?? null,
    } as never,
  );
  if (error) throw error;
  return data as unknown as PresenceCheckList;
}

export async function fetchPresenceSettings(): Promise<PresenceSettingsRow[]> {
  const { data, error } = await supabase.from("presence_check_settings" as never).select("*");
  if (error) throw error;
  return (data ?? []) as PresenceSettingsRow[];
}

export async function savePresenceSettings(
  unitId: string | null,
  s: PresenceCheckSettings,
): Promise<void> {
  const { error } = await supabase.rpc(
    "presence_check_save_settings" as never,
    {
      _unit: unitId,
      _enabled: s.enabled,
      _checks_per_shift: s.checks_per_shift,
      _min_gap_minutes: s.min_gap_minutes,
      _response_window_minutes: s.response_window_minutes,
      _reminder_interval_minutes: s.reminder_interval_minutes,
      _max_reminders: s.max_reminders,
    } as never,
  );
  if (error) throw error;
}

export async function deleteSitePresenceSettings(unitId: string): Promise<void> {
  const { error } = await supabase.rpc(
    "presence_check_delete_site_settings" as never,
    { _unit: unitId } as never,
  );
  if (error) throw error;
}

export async function canEditPresenceChecks(): Promise<boolean> {
  const { data } = await supabase.rpc("current_user_can_edit_presence_checks" as never);
  return data === true;
}

/** Short-lived signed link to a presence selfie (5 minutes). */
export async function presenceSelfieUrl(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const { data } = await supabase.storage.from(SELFIE_BUCKET).createSignedUrl(path, 300);
  return data?.signedUrl ?? null;
}

// ---- Ringing while the app is open: repeating alarm tone + vibration until answered ----
type WindowWithWebkitAudio = Window & { webkitAudioContext?: typeof AudioContext };

export function startPresenceAlarm(): () => void {
  if (typeof window === "undefined") return () => undefined;
  let stopped = false;
  let ctx: AudioContext | null = null;
  try {
    const Ctor = window.AudioContext || (window as WindowWithWebkitAudio).webkitAudioContext;
    ctx = Ctor ? new Ctor() : null;
  } catch {
    ctx = null;
  }
  const ring = () => {
    if (stopped) return;
    if (ctx) {
      if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
      const now = ctx.currentTime;
      // Two-tone phone-style ring: 4 short bursts.
      for (let i = 0; i < 4; i += 1) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.value = i % 2 === 0 ? 880 : 1175;
        const t = now + i * 0.22;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.2);
      }
    }
    void vibrate();
  };
  ring();
  const timer = window.setInterval(ring, 1_800);
  return () => {
    stopped = true;
    window.clearInterval(timer);
    if (ctx) void ctx.close().catch(() => undefined);
  };
}

async function vibrate() {
  try {
    if (isNativePlatform()) {
      const { Haptics } = await import("@capacitor/haptics");
      await Haptics.vibrate({ duration: 600 });
      return;
    }
  } catch {
    /* fall back to the web API */
  }
  try {
    navigator.vibrate?.([400, 150, 400]);
  } catch {
    /* unsupported */
  }
}
