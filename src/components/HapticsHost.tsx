import { useEffect, useRef } from "react";
import { useSonner } from "sonner";
import { haptic, startTapHaptics } from "@/lib/haptics";

/** Vibration for taps, and for the answer that follows: saved, warning or error. */
export function HapticsHost() {
  useEffect(() => startTapHaptics(), []);
  const { toasts } = useSonner();
  const felt = useRef(new Set<string>());
  useEffect(() => {
    for (const t of toasts) {
      const type = t.type;
      if (type !== "success" && type !== "error" && type !== "warning") continue;
      const key = `${t.id}:${type}`;
      if (felt.current.has(key)) continue;
      felt.current.add(key);
      haptic(type);
    }
  }, [toasts]);
  return null;
}
