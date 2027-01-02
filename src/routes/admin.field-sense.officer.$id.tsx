import { useState } from "react";
import { useOfficerDayKm } from "@/components/field/OfficerDaySummary";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { FieldSenseAdminGuard } from "@/components/FieldSenseAdminGuard";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  Handshake,
  MapPinned,
  Radio,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { OfficerDayMap } from "@/components/OfficerDayMap";
import { OfficerDayTimeline, type DayPunch } from "@/components/radar/OfficerDayTimeline";
import { RadarStatusPill, siteLabel } from "@/components/radar/RadarOfficerBoard";
import { DayProofsDialog } from "@/components/DayProofsDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchPlansForDate, type FieldVisit } from "@/lib/field-visits";
import { indiaDate, previousIndiaDate } from "@/lib/work-location";
import { deriveRadarStatus, durationLabel } from "@/lib/radar-status";

export const Route = createFileRoute("/admin/field-sense/officer/$id")({
  // Anyone who can open the Radar dashboard can open an officer's day from it (read-only).
  component: () => (
    <FieldSenseAdminGuard sub={["day_patrol", "dashboard"]}>
      <OfficerViewPage />
    </FieldSenseAdminGuard>
  ),
  validateSearch: (search: Record<string, unknown>): { date?: string; from?: string } => ({
    date: (search.date as string | undefined) ?? undefined,
    from: (search.from as string | undefined) ?? undefined,
  }),
  head: () => ({
    meta: [
      { title: "Radar — Officer's day" },
      {
        name: "description",
        content: "A field officer's visits, client meetings, feedback and route for one day.",
      },
    ],
  }),
});

function fmtDate(iso: string): string {
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}
function nextIndiaDate(date: string) {
  const v = new Date(`${date}T12:00:00Z`);
  v.setUTCDate(v.getUTCDate() + 1);
  return v.toISOString().slice(0, 10);
}

type UnitInfo = {
  id: string;
  name: string;
  code: string | null;
  customers: { name: string | null } | null;
};

function OfficerViewPage() {
  const { id } = Route.useParams();
  const { date: rawDate, from } = Route.useSearch();
  const navigate = useNavigate();
  const today = indiaDate();
  const [preview, setPreview] = useState<{ kind?: "start" | "end" | "visit"; id?: string } | null>(null);
  const day = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) && rawDate <= today ? rawDate : today;
  const isToday = day === today;
  const km = useOfficerDayKm(id, day);

  const metaQ = useQuery({
    queryKey: ["field-sense-officer-meta", id],
    staleTime: 60_000,
    queryFn: async () => {
      const { data } = await supabase
        .from("candidates" as never)
        .select("id, full_name, employee_code")
        .eq("id", id)
        .maybeSingle();
      return (
        (data as { id: string; full_name: string; employee_code: string | null } | null) ?? null
      );
    },
  });

  const dayQ = useQuery({
    queryKey: ["radar-officer-day", id, day],
    refetchInterval: isToday ? 30_000 : false,
    queryFn: async () => {
      const [pRes, vRes, plans] = await Promise.all([
        supabase
          .from("self_attendance_punches" as never)
          .select("*")
          .eq("candidate_id", id)
          .eq("punch_date", day)
          .maybeSingle(),
        supabase
          .from("field_visits" as never)
          .select("*")
          .eq("candidate_id", id)
          .eq("visit_date", day)
          .order("check_in_at"),
        fetchPlansForDate([id], day),
      ]);
      if (pRes.error) throw pRes.error;
      if (vRes.error) throw vRes.error;
      const visits = (vRes.data ?? []) as unknown as FieldVisit[];
      const unitIds = [
        ...new Set([...visits.map((v) => v.unit_id), ...plans.map((p) => p.unit_id)]),
      ];
      const units = new Map<string, UnitInfo>();
      if (unitIds.length) {
        const { data } = await supabase
          .from("units" as never)
          .select("id, name, code, customers(name)")
          .in("id", unitIds);
        for (const u of (data ?? []) as unknown as UnitInfo[]) units.set(u.id, u);
      }
      const punch = (pRes.data as (DayPunch & { last_seen_at?: string | null }) | null) ?? null;
      return { punch, visits, plans, units };
    },
  });

  const d = dayQ.data;
  const siteName = (unitId: string) => {
    const u = d?.units.get(unitId);
    return u ? `${siteLabel(u)}${u.code ? ` (${u.code})` : ""}` : "Client site";
  };
  const visits = d?.visits ?? [];
  const openPlan = (d?.plans ?? []).filter((p) => p.status === "planned").at(-1) ?? null;
  const status = deriveRadarStatus({
    isToday,
    checkInAt: d?.punch?.check_in_at ?? null,
    checkOutAt: d?.punch?.check_out_at ?? null,
    lastSeenAt: d?.punch?.last_seen_at ?? null,
    visits: visits.map((v) => ({ ...v, siteName: siteName(v.unit_id) })),
    travellingTo: openPlan ? siteName(openPlan.unit_id) : null,
  });
  const done = visits.filter((v) => v.check_out_at).length;
  const meetings = visits.filter((v) => v.purpose === "client_meeting").length;
  const onDuty =
    d?.punch?.check_in_at && (d.punch.check_out_at || isToday)
      ? durationLabel(d.punch.check_in_at, d.punch.check_out_at)
      : "—";
  const loading = dayQ.isLoading;

  const backTo =
    from === "expenses"
      ? "/admin/field-sense/expenses"
      : from === "team"
        ? "/admin/field-sense/team"
        : "/admin/field-sense";
  const backLabel =
    from === "expenses" ? "Expense Manager" : from === "team" ? "Day Patrol" : "Radar";
  const go = (next: string) =>
    void navigate({
      to: "/admin/field-sense/officer/$id",
      params: { id },
      search: { date: next === today ? undefined : next, from },
      replace: true,
    });
  const name = metaQ.data?.full_name ?? "Field officer";

  return (
    <div className="space-y-4">
      <PageHeader
        title={name}
        description={`${metaQ.data?.employee_code ? `EMP ${metaQ.data.employee_code} · ` : ""}${fmtDate(day)} — ${status.detail}`}
        crumbs={[
          { label: "Admin", to: "/admin/dashboard" },
          { label: "Radar", to: "/admin/field-sense" },
          ...(backTo !== "/admin/field-sense" ? [{ label: backLabel, to: backTo }] : []),
          { label: name },
        ]}
        kpis={
          <>
            <PageStat
              label="Status"
              icon={Radio}
              value={loading ? "…" : status.label}
              sub={isToday ? "right now" : fmtDate(day)}
            />
            <PageStat
              label="Visits done"
              icon={MapPinned}
              value={loading ? "…" : done.toLocaleString("en-IN")}
              sub={`${visits.length - done} open · ${(d?.plans ?? []).length} planned`}
            />
            <PageStat
              label="Km travelled"
              value={km.data ? km.data.km.toLocaleString("en-IN", { maximumFractionDigits: 1 }) : "—"}
              sub={km.data?.source === "trips" ? "From recorded trips" : "From the duty route"}
            />
            <PageStat
              label="Client meetings"
              icon={Handshake}
              value={loading ? "…" : meetings.toLocaleString("en-IN")}
            />
            <PageStat
              label="On duty"
              icon={Clock}
              value={loading ? "…" : onDuty}
              sub={
                d?.punch?.check_out_at
                  ? "duty ended"
                  : d?.punch?.check_in_at
                    ? isToday
                      ? "so far"
                      : "not ended"
                    : "duty not started"
              }
            />
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Link
          to={backTo}
          search={backTo === "/admin/field-sense" ? { view: "list" } : undefined}
          className="mr-auto inline-flex items-center gap-1 text-[13px] font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to {backLabel}
        </Link>
        <div className="flex basis-full items-center gap-2 sm:basis-auto">
          <Button
            variant="outline"
            size="icon"
            className="rounded-full"
            aria-label="Previous day"
            onClick={() => go(previousIndiaDate(day))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Input
            type="date"
            aria-label="Day"
            max={today}
            value={day}
            onChange={(e) => go(e.target.value || today)}
            className="h-10 w-auto min-w-0 flex-1 rounded-full sm:w-44 sm:flex-none"
          />
          <Button
            variant="outline"
            size="icon"
            className="rounded-full"
            aria-label="Next day"
            disabled={isToday}
            onClick={() => go(nextIndiaDate(day))}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        {!isToday && (
          <Button variant="outline" className="rounded-full" onClick={() => go(today)}>
            Today
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section
          className="min-w-0 space-y-3 rounded-[var(--r-card)] bg-card p-4 sm:p-5"
          aria-label="Day timeline"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-medium leading-tight text-foreground">
              {isToday ? "Today" : fmtDate(day)}
            </h2>
            <span className="flex items-center gap-2">
              {!loading && <RadarStatusPill status={status} />}
              {!loading && (d?.punch || visits.length > 0) && (
                <Button size="sm" className="rounded-full" onClick={() => setPreview({})}>
                  Preview day
                </Button>
              )}
            </span>
          </div>
          {dayQ.error ? (
            <p className="text-sm text-destructive">
              This day could not load: {(dayQ.error as Error).message}
            </p>
          ) : loading ? (
            <p className="text-sm text-muted-foreground">Loading the day…</p>
          ) : (
            <OfficerDayTimeline
              punch={d?.punch ?? null}
              visits={visits}
              plans={d?.plans ?? []}
              siteName={siteName}
              isToday={isToday}
              onPreview={setPreview}
            />
          )}
        </section>
        <div className="min-w-0">
          <OfficerDayMap candidateId={id} date={day} />
        </div>
      </div>
      {preview && <DayProofsDialog candidateId={id} date={day} startAt={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
