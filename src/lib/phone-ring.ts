import { useEffect, useState } from "react";
import { readImpersonation } from "@/lib/impersonation";
import { isNativePlatform } from "@/lib/native";
import { startPresenceAlarm } from "@/lib/presence-checks";

/**
 * Phones ring for duty and new work (owner 31-Dec). The server rings the closed phone (`duty_rings_tick`,
 * `_transport_ring`); inside the open app the same moment rings here, next to its full screen.
 */
export const PHONE_RING_EVENT = "radiant:phone-ring";
export type RingKind = "soon" | "start" | "end" | "trip" | "duty" | "task" | "visit" | "night";

export function ringKindOf(link: string | null | undefined): RingKind | null {
  const m = /[?&](?:ring=(soon|start|end)\b|(trip|duty|task|visit|night)=[0-9a-f-]{36}\b)/i.exec(link ?? "");
  return ((m?.[1] ?? m?.[2])?.toLowerCase() as RingKind | undefined) ?? null;
}
/** A push that rang or was tapped: the matching screen reads its data again and opens. */
export function announceRing(link: string | null | undefined) {
  const kind = ringKindOf(link);
  if (kind && typeof window !== "undefined") window.dispatchEvent(new CustomEvent(PHONE_RING_EVENT, { detail: kind }));
}
export function onRing(fn: (kind: RingKind) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<RingKind>).detail);
  window.addEventListener(PHONE_RING_EVENT, h);
  return () => window.removeEventListener(PHONE_RING_EVENT, h);
}

// Looking at somebody else's screen ("View as user") stays silent.
const onPhone = () => typeof window !== "undefined" && !readImpersonation() && (isNativePlatform() || document.documentElement.hasAttribute("data-mobile-app"));
/** Rings while `active`, at most `seconds`; never on a computer. `id` = what it rings for: a new one rings again. */
export function useRing(active: boolean, id: string | null | undefined, seconds = 60) {
  useEffect(() => {
    if (!active || !onPhone()) return;
    const stop = startPresenceAlarm();
    const timer = window.setTimeout(stop, seconds * 1000);
    return () => { window.clearTimeout(timer); stop(); };
  }, [active, id, seconds]);
}

/** "Not now" for a new trip or task: hidden for 5 minutes, then it asks again until it is answered. */
export function useSnooze(minutes = 5) {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    if (!ids.length) return;
    const timer = window.setTimeout(() => setIds([]), minutes * 60_000);
    return () => window.clearTimeout(timer);
  }, [ids, minutes]);
  return { snoozed: (id: string) => ids.includes(id), snooze: (id: string) => setIds((l) => [...l, id]), clear: () => setIds([]) };
}
