import { useEffect } from "react";
import { CelebrationHost, ShiftSoonBanner, ShiftStartScreen } from "@/components/celebration/CelebrationHost";
import { announceCelebration } from "@/lib/shift-start";

/** Review only (`?preview=start|soon|in|out|ot`): the real screens with sample data; nothing is saved or sent. */
export function CelebrationPreview({ kind }: { kind: string }) {
  useEffect(() => {
    if (kind !== "in" && kind !== "out" && kind !== "ot") return;
    const t = setTimeout(() => {
      const now = Date.now();
      if (kind === "in") announceCelebration({ kind: "in", firstName: "Ravi", checkInAt: new Date(now).toISOString(), location: "CLI0001 Sample Site (Gate 1)", shiftHours: 8 });
      else {
        const worked = (kind === "ot" ? 12.25 : 8.1) * 3_600_000;
        announceCelebration({ kind: "out", firstName: "Ravi", checkInAt: new Date(now - worked).toISOString(), checkOutAt: new Date(now).toISOString(), workedMs: worked, shiftHours: 8, location: "CLI0001 Sample Site (Gate 1)" });
      }
    }, 300);
    return () => clearTimeout(t);
  }, [kind]);
  if (kind === "soon") return <ShiftSoonBanner minutes={10} onLogIn={() => {}} onClose={() => {}} />;
  if (kind === "start") return <ShiftStartScreen preview firstName="Ravi" start="09:00" unitName="CLI0001 Sample Site (Gate 1)" minutesLate={0} onLogIn={() => {}} onLater={() => {}} />;
  return <CelebrationHost />;
}
