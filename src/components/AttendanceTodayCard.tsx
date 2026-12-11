import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { MiniSegBar } from "@/components/charts/MiniViz";
import { CardGeometry, SpeedGauge } from "@/components/Gauge";
import { useAttendancePeople } from "@/lib/attendance-people";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

/**
 * Today's attendance as one hero card: a speedometer for "present today" and the three
 * follow-up counts beside it (each opens Live staff filtered to that status).
 */
export function AttendanceTodayCard({ className }: { className?: string } = {}) {
  const { canWidget } = useCurrentPermissions();
  const q = useAttendancePeople();
  if (!canWidget("attendance_today")) return null;
  // Not allowed to load (no Dashboard access): hide instead of showing "…" forever.
  if (q.isPending && q.fetchStatus === "idle") return null;
  const total = q.data?.total ?? 0;
  const present = q.data?.present;
  const number = (n: number | undefined) => (q.error ? "—" : n === undefined ? "…" : n.toLocaleString("en-IN"));
  const share = (n: number | undefined) =>
    q.data && total > 0 ? `${((100 * Number(n ?? 0)) / total).toFixed(1)}%` : "";
  const rows: Array<{ label: string; value: number | undefined; filter: string; tone: "navy" | "ink" | "red" }> = [
    { label: "Checked in today", value: q.data?.checkedIn, filter: "checked_in", tone: "navy" },
    { label: "On duty", value: q.data?.onDuty, filter: "on_duty", tone: "ink" },
    { label: "Not marked present", value: q.data ? total - q.data.present : undefined, filter: "not_present", tone: "red" },
  ];
  return (
    <section
      aria-label="Today's attendance"
      className={cn("relative min-w-0 overflow-hidden rounded-[var(--r-card,22px)] bg-card p-4 sm:p-6", className)}
    >
      <CardGeometry />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-normal text-foreground">
            <span className="relative flex h-2 w-2" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
            </span>
            Today&apos;s attendance
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Live across the people you can see</p>
        </div>
        <Link
          to="/admin/live-staff"
          search={{ status: "present" }}
          aria-label="Open live staff"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground ring-1 ring-border transition-transform hover:-translate-y-0.5"
        >
          <ArrowUpRight className="h-4 w-4" />
        </Link>
      </div>
      <div className="relative mt-4 grid min-w-0 items-center gap-4 sm:grid-cols-[minmax(0,220px)_minmax(0,1fr)] sm:gap-6">
        <Link to="/admin/live-staff" search={{ status: "present" }} className="mx-auto w-full max-w-[240px] rounded-[var(--r-inner,14px)]">
          <SpeedGauge
            value={Number(present ?? 0)}
            max={Math.max(1, total)}
            tone="auto"
            size={220}
            display={number(present)}
            label="Present today"
            caption={q.data && total > 0 ? `${share(present)} of ${total.toLocaleString("en-IN")}` : undefined}
            className="w-full"
          />
        </Link>
        <ul className="grid min-w-0 grid-cols-1 gap-2">
          {rows.map((r) => (
            <li key={r.filter}>
              <Link
                to="/admin/live-staff"
                search={{ status: r.filter }}
                className="block rounded-[var(--r-inner,14px)] bg-secondary/60 px-3.5 py-2.5 transition-colors hover:bg-secondary"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-[13px] text-muted-foreground">{r.label}</span>
                  <span className="display-num shrink-0 text-[20px] text-foreground">{number(r.value)}</span>
                </div>
                {q.data && total > 0 && (
                  <div className="mt-1.5 flex items-center gap-2">
                    <MiniSegBar
                      className="flex-1"
                      parts={[
                        { value: Number(r.value ?? 0), tone: r.tone, label: r.label },
                        { value: Math.max(0, total - Number(r.value ?? 0)), tone: "empty", label: "Rest of headcount" },
                      ]}
                    />
                    <span className="w-12 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{share(r.value)}</span>
                  </div>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
