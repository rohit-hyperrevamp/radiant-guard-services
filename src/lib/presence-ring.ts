import { isNativePlatform } from "@/lib/native";

/**
 * Android app 1.8+: a presence check rings like a call on a locked phone (RadiantPresenceRing). Older apps, iPhones and
 * browsers have no such part; there the loud notice and the full screen inside Radiant do the work.
 */
type RingPlugin = {
  status(): Promise<{ fullScreen: boolean; notices: boolean }>;
  allowFullScreen(): Promise<void>;
  done(): Promise<void>;
};

function ringPlugin(): RingPlugin | null {
  if (typeof window === "undefined" || !isNativePlatform()) return null;
  const cap = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown>; isPluginAvailable?: (n: string) => boolean } }).Capacitor;
  if (!cap?.isPluginAvailable?.("RadiantPresenceRing")) return null;
  return (cap.Plugins?.RadiantPresenceRing as RingPlugin | undefined) ?? null;
}

/** true / false on phones that can ring when locked; null where the question does not arise. */
export const canRingLocked = async (): Promise<boolean | null> => {
  try {
    return (await ringPlugin()?.status())?.fullScreen ?? null;
  } catch {
    return null;
  }
};
export const allowRingLocked = async () => {
  await ringPlugin()?.allowFullScreen().catch(() => undefined);
};
/** Answered: stop the phone's ring and put the phone's lock screen back over the app. */
export const presenceRingDone = async () => {
  await ringPlugin()?.done().catch(() => undefined);
};
