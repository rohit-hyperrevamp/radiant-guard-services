import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { BellRing, type LucideIcon } from "lucide-react";
import { useTopAlert } from "@/hooks/use-top-alert";
import { useRing } from "@/lib/phone-ring";

/** Full screen for something new that must be answered (a trip, a task). It rings on phones until answered, at most a minute. */
export function RingScreen({ id, title, note, icon: Icon = BellRing, silent = false, children, actions }: { id: string; silent?: boolean; title: string; note?: string; icon?: LucideIcon; children?: ReactNode; actions: ReactNode }) {
  const top = useTopAlert();
  useRing(!silent, id);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div {...top} role="alertdialog" aria-modal="true" aria-label={title} data-ring-screen
      className="fixed inset-0 z-[170] flex flex-col overflow-y-auto bg-background px-6 text-foreground"
      style={{ ...top.style, paddingTop: "calc(var(--safe-top) + 1.5rem)", paddingBottom: "calc(var(--safe-bottom) + 1.5rem)" }}>
      <div className="m-auto flex w-full max-w-md flex-col items-center gap-4 text-center">
        <span className="grid h-24 w-24 place-items-center rounded-full bg-accent/15 text-accent"><Icon className="h-12 w-12 animate-pulse motion-reduce:animate-none" aria-hidden /></span>
        <h2 className="text-2xl font-bold">{title}</h2>
        {note && <p className="text-base text-muted-foreground">{note}</p>}
        {children && <div className="w-full rounded-2xl bg-card p-4 text-left">{children}</div>}
        <div className="grid w-full gap-2">{actions}</div>
      </div>
    </div>,
    document.body,
  );
}
