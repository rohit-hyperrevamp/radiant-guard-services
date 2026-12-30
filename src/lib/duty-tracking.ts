import { supabase } from "@/integrations/supabase/client";
import { confirmAction } from "@/components/ConfirmProvider";
import { dutyText, type DutyKey } from "@/lib/duty-words";
import { readLang } from "@/lib/duty-language";
import { isNativePlatform } from "@/lib/native";

/**
 * Live location from Start duty to End duty, also with the phone locked or another app open.
 * The work is done by the phone app itself (Android DutyTrackingService, iOS RadiantDutyTracking);
 * here it is only switched on and off. Older versions of the app and browsers have no such part:
 * there the position is sent only while Radiant is open (use-live-location-beacon).
 */
type State = { running: boolean; duty: string; batteryFree?: boolean };
type DutyTrackingPlugin = {
  start(options: Record<string, unknown>): Promise<State>;
  stop(): Promise<State>;
  status(): Promise<State>;
  openBatterySettings?(): Promise<void>;
};
type Start = { key: string; duty: string; kind: string; until: number; fix: number; send: number; move: number };

export const TOLD_KEY = "radiant.duty-location-told";
const BATTERY_KEY = "radiant.duty-battery-asked";

export function dutyTrackingPlugin(): DutyTrackingPlugin | null {
  if (typeof window === "undefined" || !isNativePlatform()) return null;
  const cap = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown>; isPluginAvailable?: (n: string) => boolean } }).Capacitor;
  if (cap?.isPluginAvailable && !cap.isPluginAvailable("RadiantDutyTracking")) return null;
  return (cap?.Plugins?.RadiantDutyTracking as DutyTrackingPlugin | undefined) ?? null;
}

/** What to do now: the phone part must run exactly while this person's duty is open. */
export function trackingStep(dutyId: string | null, onDuty: boolean, state: State): "start" | "stop" | "none" {
  if (!onDuty || !dutyId) return state.running || state.duty ? "stop" : "none";
  return state.running && state.duty === dutyId ? "none" : "start";
}

let busy = false;
/** Bring the phone part in line with the duty. Returns true while the phone part is doing the work. */
export async function syncDutyTracking(dutyId: string | null, onDuty: boolean): Promise<boolean> {
  const plugin = dutyTrackingPlugin();
  if (!plugin) return false;
  if (busy) return false;
  busy = true;
  try {
    const state = await plugin.status();
    const step = trackingStep(dutyId, onDuty, state);
    if (step === "none") return onDuty;
    if (step === "stop") {
      await plugin.stop();
      return false;
    }
    const { data, error } = await supabase.rpc("duty_track_start" as never);
    if (error) throw error;
    const s = data as unknown as Start | null;
    if (!s) return false; // this person is not followed (Attendance Location Rules)
    const lang = readLang();
    const say = (key: DutyKey) => dutyText(lang, key);
    if (!localStorage.getItem(TOLD_KEY)) {
      // Told once, in plain words, before the phone asks for permission.
      await confirmAction({ title: say("trackTitle"), description: say("trackBody"), confirmText: say("gotIt"), hideCancel: true });
      localStorage.setItem(TOLD_KEY, "1");
    }
    const now = await plugin.start({ ...s, lang, url: `${window.location.origin}/api/public/duty-track` });
    if (now.batteryFree === false && plugin.openBatterySettings && !localStorage.getItem(BATTERY_KEY)) {
      localStorage.setItem(BATTERY_KEY, "1");
      const yes = await confirmAction({ title: say("batteryTitle"), description: say("batteryBody"), confirmText: say("batteryYes"), cancelText: say("batteryNo") });
      if (yes) await plugin.openBatterySettings().catch(() => {});
    }
    return true;
  } catch {
    return false; // the older way (while the app is open) goes on
  } finally {
    busy = false;
  }
}
