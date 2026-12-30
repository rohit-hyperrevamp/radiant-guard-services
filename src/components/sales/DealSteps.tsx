import { Check } from "lucide-react";
import { JOURNEY } from "@/lib/crm-insights";
import { cn } from "@/lib/utils";

/** Where the deal is, prospect to client: done, now, and still locked. */
export function DealSteps({ at }: { at: number }) {
  return (
    <div>
      <p className="mb-2 text-[13px] font-medium sm:hidden">{at < JOURNEY.length ? `Step ${at + 1} of ${JOURNEY.length}: ${JOURNEY[at]}` : "All steps done"}</p>
      <ol aria-label="Steps from prospect to client" className="grid grid-cols-6 gap-1.5 sm:gap-2">
        {JOURNEY.map((label, i) => {
          const done = i < at, now = i === at;
          return (
            <li key={label} aria-current={now ? "step" : undefined} className="min-w-0">
              <span className={cn("block h-1.5 rounded-full", done ? "bg-emerald-500" : now ? "bg-primary" : "bg-foreground/10")} />
              <span className={cn("mt-1.5 hidden items-center gap-1 text-xs leading-4 sm:flex", now ? "font-semibold text-foreground" : "text-muted-foreground")}>
                {done ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0 text-emerald-600" /> : null}
                <span className="min-w-0">{label}<span className="sr-only">{done ? " (done)" : now ? " (now)" : " (later)"}</span></span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
