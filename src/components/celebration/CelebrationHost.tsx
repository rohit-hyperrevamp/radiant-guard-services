import { useEffect, useState } from "react";
import { readyModule } from "@/lib/ready-module";
import { onCelebration, type CelebrationDetail } from "@/lib/shift-start";

/** The full-screen shift screens and strips, fetched after sign-in so they never slow the first page. */
export const shiftScreens = readyModule(() => import("@/components/celebration/Celebrations"));
const LoginCelebration = shiftScreens.part((m) => m.LoginCelebration);
const LogoutCelebration = shiftScreens.part((m) => m.LogoutCelebration);
export const ShiftSoonBanner = shiftScreens.part((m) => m.ShiftSoonBanner);
export const EndSoonBanner = shiftScreens.part((m) => m.EndSoonBanner);
export const ShiftStartScreen = shiftScreens.part((m) => m.ShiftStartScreen);

/** Listens for log in / log out and shows the full-screen celebration (owner 16-Dec). */
export function CelebrationHost() {
  const [d, setD] = useState<CelebrationDetail | null>(null);
  useEffect(() => onCelebration(setD), []);
  if (!d) return null;
  return d.kind === "in" ? <LoginCelebration d={d} onClose={() => setD(null)} /> : <LogoutCelebration d={d} onClose={() => setD(null)} />;
}
