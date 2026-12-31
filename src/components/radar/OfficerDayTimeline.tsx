import {
  CalendarClock,
  CheckCircle2,
  CircleDot,
  Eye,
  LogIn,
  LogOut,
  MapPin,
  Star,
  XCircle,
} from "lucide-react";
import type { FieldVisit, VisitPlan } from "@/lib/field-visits";
import { visitOutcomeLabel, visitPurposeLabel } from "@/lib/field-visits";
import { clockIST, durationLabel } from "@/lib/radar-status";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type DayPunch = {
  check_in_at: string | null;
  check_out_at: string | null;
  check_in_place?: string | null;
  check_out_place?: string | null;
} | null;

type Item =
  | { kind: "login"; at: string; place: string | null }
  | { kind: "logout"; at: string; place: string | null }
  | { kind: "visit"; at: string; visit: FieldVisit; plan: VisitPlan | null }
  | { kind: "plan"; at: string; plan: VisitPlan };

const OUTCOME_CLS: Record<string, string> = {
  positive: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  neutral: "bg-secondary text-foreground",
  follow_up: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  issue: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

/**
 * Read-only story of one officer's day for Radar managers: log-in, each planned and completed
 * visit (purpose, times, duration, outcome, feedback, photos) and log-out, in time order.
 */
export function OfficerDayTimeline({
  punch,
  visits,
  plans,
  siteName,
  isToday,
  onPreview,
}: {
  punch: DayPunch;
  visits: FieldVisit[];
  plans: VisitPlan[];
  siteName: (unitId: string) => string;
  isToday: boolean;
  /** Opens the photo, place and distance of one record. */
  onPreview: (at: { kind: "start" | "end" | "visit"; id?: string }) => void;
}) {
  const planByVisit = new Map(
    plans.filter((p) => p.visit_id).map((p) => [p.visit_id as string, p]),
  );
  const items: Item[] = [];
  if (punch?.check_in_at)
    items.push({ kind: "login", at: punch.check_in_at, place: punch.check_in_place ?? null });
  for (const v of visits)
    items.push({ kind: "visit", at: v.check_in_at, visit: v, plan: planByVisit.get(v.id) ?? null });
  for (const p of plans) if (!p.visit_id) items.push({ kind: "plan", at: p.created_at, plan: p });
  if (punch?.check_out_at)
    items.push({ kind: "logout", at: punch.check_out_at, place: punch.check_out_place ?? null });
  items.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  if (!items.length) {
    return (
      <p className="rounded-2xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        Nothing recorded for this day yet.
      </p>
    );
  }
  return (
    <ol className="relative space-y-3">
      {items.map((it, i) => {
        const last = i === items.length - 1;
        if (it.kind === "login" || it.kind === "logout") {
          const Icon = it.kind === "login" ? LogIn : LogOut;
          return (
            <Row
              key={`${it.kind}-${it.at}`}
              last={last}
              icon={<Icon className="h-3.5 w-3.5" />}
              tone="muted"
            >
              <div className="text-[13px] font-medium text-foreground">
                {it.kind === "login" ? "Started duty" : "Ended duty"} · {clockIST(it.at)}
              </div>
              {it.place && <div className="text-[12px] text-muted-foreground">{it.place}</div>}
              <PreviewButton onClick={() => onPreview({ kind: it.kind === "login" ? "start" : "end" })} />
            </Row>
          );
        }
        if (it.kind === "plan") {
          const p = it.plan;
          const cancelled = p.status === "cancelled";
          return (
            <Row
              key={p.id}
              last={last}
              icon={
                cancelled ? (
                  <XCircle className="h-3.5 w-3.5" />
                ) : (
                  <CalendarClock className="h-3.5 w-3.5" />
                )
              }
              tone={cancelled ? "muted" : "sky"}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium text-foreground">
                  Planned: {siteName(p.unit_id)}
                </span>
                <Chip
                  className={
                    cancelled
                      ? "bg-secondary text-muted-foreground"
                      : "bg-sky-500/15 text-sky-700 dark:text-sky-300"
                  }
                >
                  {cancelled ? "Cancelled" : isToday ? "On the way" : "Not reached"}
                </Chip>
              </div>
              <div className="text-[12px] text-muted-foreground">
                {[visitPurposeLabel(p.purpose), `planned ${clockIST(p.created_at)}`]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              {p.note && <div className="mt-1 text-[13px] text-foreground">“{p.note}”</div>}
            </Row>
          );
        }
        const v = it.visit;
        const done = !!v.check_out_at;
        return (
          <Row
            key={v.id}
            last={last}
            icon={
              done ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <CircleDot className="h-3.5 w-3.5" />
              )
            }
            tone={done ? "emerald" : "amber"}
          >
            <div className="rounded-2xl border border-border bg-card p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[14px] font-medium leading-snug text-foreground">
                    <MapPin className="mr-1 inline h-3.5 w-3.5 text-muted-foreground" />
                    {siteName(v.unit_id)}
                  </div>
                  <div className="mt-0.5 text-[12px] text-muted-foreground">
                    Visit #{v.visit_seq}
                    {visitPurposeLabel(v.purpose) ? ` · ${visitPurposeLabel(v.purpose)}` : ""}
                    {it.plan ? ` · planned ${clockIST(it.plan.created_at)}` : ""}
                  </div>
                </div>
                <Chip
                  className={
                    done
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                  }
                >
                  {done ? "Done" : isToday ? "In progress" : "Not closed"}
                </Chip>
              </div>
              <div className="mt-2 text-[13px] tabular-nums text-foreground">
                {clockIST(v.check_in_at)} →{" "}
                {done ? clockIST(v.check_out_at) : isToday ? "now" : "—"}
                <span className="text-muted-foreground">
                  {" "}
                  · {done || isToday ? durationLabel(v.check_in_at, v.check_out_at) : "—"}
                </span>
              </div>
              {done && (
                <div className="mt-2 space-y-1.5 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    {v.outcome && (
                      <Chip className={OUTCOME_CLS[v.outcome] ?? "bg-secondary"}>
                        {visitOutcomeLabel(v.outcome)}
                      </Chip>
                    )}
                    {v.customer_rating != null && (
                      <span
                        className="inline-flex items-center gap-0.5"
                        aria-label={`${v.customer_rating} out of 5`}
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star
                            key={n}
                            className={cn(
                              "h-3.5 w-3.5",
                              n <= (v.customer_rating ?? 0)
                                ? "fill-amber-400 text-amber-400"
                                : "text-muted-foreground/40",
                            )}
                          />
                        ))}
                      </span>
                    )}
                  </div>
                  {v.visit_reason && <div><span className="text-muted-foreground">Reason: </span>{v.visit_reason}</div>}
                  {v.client_name && (
                    <div>
                      <span className="text-muted-foreground">Met: </span>
                      {v.client_name}
                    </div>
                  )}
                  {v.visit_notes && (
                    <div className="whitespace-pre-wrap break-words">{v.visit_notes}</div>
                  )}
                  {v.next_step && (
                    <div>
                      <span className="text-muted-foreground">Next step: </span>
                      {v.next_step}
                    </div>
                  )}
                </div>
              )}
              <PreviewButton onClick={() => onPreview({ kind: "visit", id: v.id })} />
            </div>
          </Row>
        );
      })}
    </ol>
  );
}

function PreviewButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="outline" size="sm" className="mt-2 rounded-full" onClick={onClick}>
      <Eye className="mr-1.5 h-3.5 w-3.5" /> Preview
    </Button>
  );
}

const TONE: Record<string, string> = {
  muted: "bg-secondary text-muted-foreground",
  sky: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  emerald: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  amber: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
};

function Row({
  icon,
  tone,
  last,
  children,
}: {
  icon: React.ReactNode;
  tone: keyof typeof TONE;
  last: boolean;
  children: React.ReactNode;
}) {
  return (
    <li className="relative flex gap-3">
      <div className="flex flex-col items-center">
        <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full", TONE[tone])}>
          {icon}
        </span>
        {!last && <span className="mt-1 w-px flex-1 bg-border" />}
      </div>
      <div className="min-w-0 flex-1 pb-1 pt-0.5">{children}</div>
    </li>
  );
}

function Chip({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium",
        className,
      )}
    >
      {children}
    </span>
  );
}
