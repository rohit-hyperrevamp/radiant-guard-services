import { useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDutyLanguage } from "@/lib/duty-language";
import { allowRingLocked, canRingLocked } from "@/lib/presence-ring";

/** Android 14 and newer: ringing on a locked phone needs one switch by the person. Shown only while it is off. */
export function RingWhenLocked() {
  const { t } = useDutyLanguage();
  const [off, setOff] = useState(false);
  useEffect(() => {
    const look = () => document.visibilityState === "visible" && void canRingLocked().then((ok) => setOff(ok === false));
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);
  if (!off) return null;
  return (
    <section className="flex items-center gap-3 rounded-[var(--r-card)] bg-amber-500/15 p-4" data-testid="ring-when-locked">
      <BellRing className="h-5 w-5 shrink-0 text-amber-700 dark:text-amber-300" />
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] font-semibold text-foreground">{t("ringLockedTitle")}</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{t("ringLockedBody")}</p>
      </div>
      <Button className="h-11 shrink-0 rounded-full" onClick={() => void allowRingLocked()}>{t("allow")}</Button>
    </section>
  );
}
