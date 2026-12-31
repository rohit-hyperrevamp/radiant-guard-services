import { LiveStaffLink, useCanOpenLiveStaff } from "@/components/dashboard/LiveStaffLink";
import { Link } from "@tanstack/react-router";
import { CardInfo } from "@/components/WhyHint";
import { ArrowUpRight } from "lucide-react";
import { CardGeometry } from "@/components/Gauge";
import { DotMatrix, NEGATIVE, PAGE, SlitBar } from "@/components/viz/Viz";
import { useAttendancePeople } from "@/lib/attendance-people";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

/**
 * Today's attendance as one hero card: a headcount dot matrix for "present today" (one dot ≈
 * an equal share of the people you can see) and the three follow-up counts beside it as slit
 * bars (each opens Live staff filtered to that status).
 */
export function AttendanceTodayCard({ className, title = "Today's attendance" }: { className?: string; title?: string } = {}) {
  const canOpen = useCanOpenLiveStaff();
  const { canWidget } = useCurrentPermissions();
  const q = useAttendancePeople();
  if (!canWidget("attendance_today")) return null;
  // Not allowed to load (no Dashboard access): hide instead of showing "…" forever.
  if (q.isPending && q.fetchStatus === "idle") return null;
  // Only yourself in view (a sales person, say): My attendance already says it.
  if (q.data && q.data.total <= 1) return null;
  const total = q.data?.total ?? 0;
  const present = q.data?.present;
  const number = (n: number | undefined) => (q.error ? "—" : n === undefined ? "…" : n.toLocaleString("en-IN"));
  const share = (n: number | undefined) =>
    q.data && total > 0 ? `${((100 * Number(n ?? 0)) / total).toFixed(1)}%` : "";
  const rows: Array<{ label: string; value: number | undefined; filter: string; negative?: boolean }> = [
    { label: "Started duty today", value: q.data?.checkedIn, filter: "checked_in" },
    { label: "On duty", value: q.data?.onDuty, filter: "on_duty" },
    { label: "Not marked present", value: q.data ? total - q.data.present : undefined, filter: "not_present", negative: true },
  ];
  const presentN = Number(present ?? 0);
  return (
    <section
      aria-label={title}
      className={cn("@container relative min-w-0 overflow-hidden rounded-[var(--r-card)] bg-card p-4 sm:p-6", className)}
    >
      <CardGeometry />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-normal text-foreground">
            <span className="relative flex h-2 w-2" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
            </span>
            <span>{title}<CardInfo k="attendance_today" /></span>
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Live across the people you can see</p>
        </div>
        {canOpen && (
          <Link
            to="/admin/live-staff"
            search={{ status: "present" }}
            aria-label="Open live staff"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground ring-1 ring-border transition-transform hover:-translate-y-0.5"
          >
            <ArrowUpRight className="h-4 w-4" />
          </Link>
        )}
      </div>
      <div className="relative mt-4 grid min-w-0 items-stretch gap-3 sm:gap-4 @lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <LiveStaffLink
          status="present"
          className="flex min-w-0 flex-col gap-3 rounded-[var(--r-inner)] bg-secondary/60 p-3.5 transition-colors hover:bg-secondary"
        >
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12px] text-muted-foreground">Present today</div>
              <div className="display-num mt-1 text-[34px] leading-none text-foreground">{number(present)}</div>
            </div>
            {q.data && total > 0 && (
              <div className="shrink-0 text-right">
                <div className="display-num text-[18px] leading-none" style={{ color: PAGE }}>{share(present)}</div>
                <div className="mt-1 text-[11px] text-muted-foreground">of {total.toLocaleString("en-IN")}</div>
              </div>
            )}
          </div>
          <DotMatrix
            cols={24}
            rows={8}
            className="mt-auto"
            series={[
              // Anyone present keeps at least one dot lit (192 dots, so 1 dot ≈ 0.5% of headcount).
              { label: "Present", value: q.data ? (presentN > 0 ? Math.max(presentN, total / 192) : 0) : 0, color: PAGE },
              { label: "Not present", value: q.data ? Math.max(0, total - presentN) : 0, color: "color-mix(in oklab, var(--foreground) 9%, transparent)" },
            ]}
          />
        </LiveStaffLink>
        <ul className="grid min-w-0 grid-cols-1 gap-2">
          {rows.map((r) => (
            <li key={r.filter} className="min-w-0">
              <LiveStaffLink
                status={r.filter}
                className="flex h-full flex-col justify-center rounded-[var(--r-inner)] bg-secondary/60 px-3.5 py-2.5 transition-colors hover:bg-secondary"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-[13px] text-muted-foreground">{r.label}</span>
                  <span className="display-num shrink-0 text-[20px] text-foreground">{number(r.value)}</span>
                </div>
                {q.data && total > 0 && (
                  <div className="mt-2 flex items-center gap-2">
                    <SlitBar
                      className="flex-1"
                      value={Number(r.value ?? 0)}
                      max={total}
                      segments={30}
                      height={9}
                      color={r.negative ? NEGATIVE : PAGE}
                    />
                    <span className="w-12 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{share(r.value)}</span>
                  </div>
                )}
              </LiveStaffLink>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
