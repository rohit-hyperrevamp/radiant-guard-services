import { useDeferredValue, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRight, Handshake, MapPinned, Radio, Users } from "lucide-react";
import { pollMs } from "@/lib/device-perf";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useAuth } from "@/lib/auth";
import { useCurrentPermissions } from "@/lib/rbac";
import { useSessionState } from "@/lib/use-session-state";
import { matchesSearch } from "@/lib/search-match";
import { indiaDate, type WorkPeople } from "@/lib/work-location";
import { fetchPlansForDate, type FieldVisit, type VisitPlan } from "@/lib/field-visits";
import {
  agoLabel,
  clockIST,
  deriveRadarStatus,
  lastActivityAt,
  RADAR_STATUS_LABEL,
  RADAR_STATUS_ORDER,
  type RadarStatus,
  type RadarStatusKey,
} from "@/lib/radar-status";
import { PageHeader, PageStat } from "@/components/PageHeader";
import {
  RegisterCard,
  RegisterNameCell,
  RegisterSearch,
  RegisterTabs,
} from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const RADAR_STATUS_CLS: Record<RadarStatusKey, string> = {
  on_visit: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  travelling: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  checked_in: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
  idle: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  off_duty: "bg-secondary text-muted-foreground",
};

export function RadarStatusPill({
  status,
  className,
}: {
  status: RadarStatus;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium",
        RADAR_STATUS_CLS[status.key],
        className,
      )}
    >
      {status.key === "on_visit" || status.key === "travelling" ? (
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-current opacity-60" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-current" />
        </span>
      ) : null}
      {status.label}
    </span>
  );
}

type UnitInfo = {
  id: string;
  name: string;
  code: string | null;
  customers: { name: string | null } | null;
};
export type RadarOfficerRow = {
  id: string;
  full_name: string;
  employee_code: string | null;
  kind?: "field_officer" | "guard" | "driver" | "staff";
  status: RadarStatus;
  checkInAt: string | null;
  lastActivity: string | null;
  done: number;
  meetings: number;
  open: number;
  planned: number;
  sites: string[];
};

export function siteLabel(u: UnitInfo | undefined | null): string {
  if (!u) return "Client site";
  return u.customers?.name && !u.name.toLowerCase().includes(u.customers.name.toLowerCase())
    ? `${u.customers.name} — ${u.name}`
    : u.name;
}

/**
 * Today's field-officer board for Radar managers: one row per officer the reader may see
 * (same `work_map_people` scope as the team map), with a live status, visits and meetings.
 * Read-only — rows open the officer's day.
 */
export function RadarManagerOverview({ moreTools }: { moreTools: React.ReactNode }) {
  const ready = useHasSupabaseSession();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { can, canSub, isSuperAdmin } = useCurrentPermissions();
  const allowed = isSuperAdmin || can("field_sense");
  const canOpen =
    isSuperAdmin || canSub("field_sense", "day_patrol") || canSub("field_sense", "dashboard");
  const today = indiaDate();
  const [storedDate, setDate] = useSessionState<string>("radar:board:date", today);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(storedDate) && storedDate <= today ? storedDate : today;
  const isToday = date === today;
  const [tab, setTab] = useSessionState<string>("radar:board:tab", "all");
  const [query, setQuery] = useSessionState<string>("radar:board:search", "");
  const deferred = useDeferredValue(query);

  // Same key + RPC as the team map below, so React Query shares one request.
  const peopleQ = useQuery({
    queryKey: ["work-map-people", user?.phone, "radar", date],
    enabled: ready && allowed,
    staleTime: 30_000,
    refetchInterval: () => (isToday ? pollMs(30_000) : false),
    queryFn: async () => {
      const { data, error } = await supabase.rpc(
        "work_map_people" as never,
        { _mode: "radar", _date: date } as never,
      );
      if (error) throw error;
      return data as unknown as WorkPeople;
    },
  });
  const officers = useMemo(
    () =>
      // Office staff appear when Attendance Location Rules has "Show on Radar" on for them.
      (peopleQ.data?.rows ?? []).filter((p) => p.kind === "field_officer" || p.kind === "staff"),
    [peopleQ.data],
  );

  const dayQ = useQuery({
    queryKey: ["radar-board-day", user?.phone, date],
    enabled: ready && allowed,
    staleTime: 30_000,
    refetchInterval: () => (isToday ? pollMs(30_000) : false),
    queryFn: async () => {
      const [visitsRes, plans, reqRes] = await Promise.all([
        supabase
          .from("field_visits" as never)
          .select("*")
          .eq("visit_date", date)
          .order("check_in_at"),
        fetchPlansForDate(null, date),
        isToday
          ? supabase
              .from("field_visit_requests" as never)
              .select("candidate_id, unit_id")
              .eq("status", "acknowledged")
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (visitsRes.error) throw visitsRes.error;
      const visits = (visitsRes.data ?? []) as unknown as FieldVisit[];
      const requests = (reqRes.data ?? []) as unknown as Array<{
        candidate_id: string;
        unit_id: string;
      }>;
      const unitIds = [
        ...new Set([
          ...visits.map((v) => v.unit_id),
          ...plans.map((p) => p.unit_id),
          ...requests.map((r) => r.unit_id),
        ]),
      ];
      const units = new Map<string, UnitInfo>();
      for (let i = 0; i < unitIds.length; i += 150) {
        const { data } = await supabase
          .from("units" as never)
          .select("id, name, code, customers(name)")
          .in("id", unitIds.slice(i, i + 150));
        for (const u of (data ?? []) as unknown as UnitInfo[]) units.set(u.id, u);
      }
      return { visits, plans, requests, units };
    },
  });

  const rows = useMemo<RadarOfficerRow[]>(() => {
    const d = dayQ.data;
    const visitsBy = new Map<string, FieldVisit[]>();
    for (const v of d?.visits ?? [])
      visitsBy.set(v.candidate_id, [...(visitsBy.get(v.candidate_id) ?? []), v]);
    const planBy = new Map<string, VisitPlan>();
    for (const p of d?.plans ?? []) if (p.status === "planned") planBy.set(p.candidate_id, p);
    const reqBy = new Map<string, string>();
    for (const r of d?.requests ?? []) reqBy.set(r.candidate_id, r.unit_id);
    return officers
      .map((o) => {
        const visits = visitsBy.get(o.id) ?? [];
        const plan = planBy.get(o.id);
        const travelUnit = plan?.unit_id ?? reqBy.get(o.id) ?? null;
        const named = visits.map((v) => ({ ...v, siteName: siteLabel(d?.units.get(v.unit_id)) }));
        const status = deriveRadarStatus({
          isToday,
          checkInAt: o.check_in_at,
          checkOutAt: o.check_out_at,
          lastSeenAt: o.located_at,
          visits: named,
          travellingTo: travelUnit ? siteLabel(d?.units.get(travelUnit)) : null,
        });
        return {
          id: o.id,
          full_name: o.full_name,
          employee_code: o.employee_code,
          kind: o.kind,
          status,
          checkInAt: o.check_in_at,
          lastActivity: lastActivityAt({
            checkInAt: o.check_in_at,
            lastSeenAt: o.located_at,
            visits,
          }),
          done: visits.filter((v) => v.check_out_at).length,
          open: visits.filter((v) => !v.check_out_at).length,
          meetings: visits.filter((v) => v.purpose === "client_meeting").length,
          planned: (d?.plans ?? []).filter((p) => p.candidate_id === o.id).length,
          sites: [...new Set(named.map((v) => v.siteName))],
        };
      })
      .sort(
        (a, b) =>
          RADAR_STATUS_ORDER.indexOf(a.status.key) - RADAR_STATUS_ORDER.indexOf(b.status.key) ||
          b.done + b.open - (a.done + a.open) ||
          a.full_name.localeCompare(b.full_name),
      );
  }, [officers, dayQ.data, isToday]);

  const counts = useMemo(() => {
    const c = Object.fromEntries(RADAR_STATUS_ORDER.map((k) => [k, 0])) as Record<
      RadarStatusKey,
      number
    >;
    for (const r of rows) c[r.status.key] += 1;
    return c;
  }, [rows]);
  const totals = useMemo(
    () => ({
      visits: rows.reduce((s, r) => s + r.done + r.open, 0),
      meetings: rows.reduce((s, r) => s + r.meetings, 0),
      onDuty: rows.length - counts.off_duty,
    }),
    [rows, counts],
  );

  const shown = useMemo(
    () =>
      rows.filter(
        (r) =>
          (tab === "all" || r.status.key === tab) &&
          matchesSearch(deferred, [r.full_name, r.employee_code, r.status.detail, ...r.sites]),
      ),
    [rows, tab, deferred],
  );
  const loading = peopleQ.isLoading || dayQ.isLoading;
  const error = peopleQ.error ?? dayQ.error;
  const n = (v: number) => (loading ? "…" : v.toLocaleString("en-IN"));
  const open = (id: string) => {
    if (!canOpen) return;
    void navigate({
      to: "/admin/field-sense/officer/$id",
      params: { id },
      search: { date: isToday ? undefined : date, from: "radar" },
    });
  };

  if (!allowed) return null;
  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Radar"
        description="Which field officers are out, where they are going and how each visit went."
        crumbs={[{ label: "Admin", to: "/admin/dashboard" }, { label: "Radar" }]}
        kpis={
          <>
            <PageStat
              label="Field officers"
              icon={Users}
              value={n(rows.length)}
              sub={`${n(totals.onDuty)} on duty ${isToday ? "now" : "that day"}`}
            />
            <PageStat
              label="On a visit"
              icon={MapPinned}
              value={n(counts.on_visit)}
              sub="checked in at a client"
            />
            <PageStat
              label="Travelling"
              icon={Radio}
              value={n(counts.travelling)}
              sub="heading to a client"
            />
            <PageStat
              label="Visits"
              icon={Handshake}
              value={n(totals.visits)}
              sub={`${n(totals.meetings)} client meetings`}
            />
          </>
        }
      />

      <RegisterCard
        title={isToday ? "Field officers today" : `Field officers on ${date}`}
        subtitle={
          canOpen
            ? "Tap an officer to see their day — visits, meetings, feedback and route."
            : "Live status from attendance, visits and location."
        }
        tabs={
          <RegisterTabs
            label="Officer status"
            value={tab}
            onChange={setTab}
            items={[
              { value: "all", label: "All", count: loading ? null : rows.length },
              ...RADAR_STATUS_ORDER.map((k) => ({
                value: k,
                label: RADAR_STATUS_LABEL[k],
                count: loading ? null : counts[k],
              })),
            ]}
          />
        }
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              aria-label="Radar date"
              max={today}
              className="h-10 w-44 rounded-full"
              value={date}
              onChange={(e) => setDate(e.target.value || today)}
            />
            {!isToday && (
              <Button variant="outline" className="rounded-full" onClick={() => setDate(today)}>
                Today
              </Button>
            )}
          </div>
        }
        search={
          <RegisterSearch
            value={query}
            onChange={setQuery}
            placeholder="Search officer, ID or site…"
          />
        }
        count={`${shown.length.toLocaleString("en-IN")} officer${shown.length === 1 ? "" : "s"}`}
      >
        <table className="ios-table w-full text-sm">
          <thead className="text-left text-[12px] text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-5 py-3.5 font-medium">Field officer</th>
              <th className="px-5 py-3.5 font-medium">Status</th>
              <th className="px-5 py-3.5 font-medium">Visits</th>
              <th className="px-5 py-3.5 font-medium">Sites</th>
              <th className="px-5 py-3.5 font-medium">Last seen</th>
              <th className="px-5 py-3.5" data-col="actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.map((r) => (
              <tr
                key={r.id}
                className={cn("hover:bg-secondary/70", canOpen && "cursor-pointer")}
                onClick={() => open(r.id)}
              >
                <td className="px-5 py-3" data-label="Field officer">
                  <RegisterNameCell
                    name={r.full_name}
                    secondary={`${r.employee_code ? `EMP ${r.employee_code}` : "No employee ID"}${r.kind === "staff" ? " · Office staff" : ""}`}
                  />
                </td>
                <td className="max-w-[280px] px-5 py-3" data-label="Status">
                  <RadarStatusPill status={r.status} />
                  <div className="mt-1 line-clamp-2 text-[12px] text-muted-foreground">
                    {r.status.detail}
                  </div>
                </td>
                <td className="whitespace-nowrap px-5 py-3" data-label="Visits">
                  <span className="font-medium tabular-nums">
                    {r.done} done{r.open ? ` · ${r.open} open` : ""}
                  </span>
                  <span className="text-[12px] text-muted-foreground">
                    {" · "}
                    {r.meetings} meeting{r.meetings === 1 ? "" : "s"}
                    {r.planned ? ` · ${r.planned} planned` : ""}
                  </span>
                </td>
                <td className="max-w-[260px] px-5 py-3" data-label="Sites">
                  <span className="line-clamp-2 text-[13px]">
                    {r.sites.length ? (
                      r.sites.join(", ")
                    ) : (
                      <span className="text-muted-foreground">No visits yet</span>
                    )}
                  </span>
                </td>
                <td className="whitespace-nowrap px-5 py-3" data-label="Last seen">
                  <div className="text-[13px]">
                    {r.lastActivity
                      ? isToday
                        ? agoLabel(r.lastActivity)
                        : clockIST(r.lastActivity)
                      : "—"}
                  </div>
                  <div className="text-[12px] text-muted-foreground">
                    {r.checkInAt ? `Started duty ${clockIST(r.checkInAt)}` : "Duty not started"}
                  </div>
                </td>
                <td className="px-5 py-3 text-right" data-col="actions" data-label="">
                  {canOpen && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="rounded-full"
                      onClick={(e) => {
                        e.stopPropagation();
                        open(r.id);
                      }}
                    >
                      View day <ChevronRight className="ml-1 h-3.5 w-3.5" />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td
                  colSpan={6}
                  className="px-5 py-10 text-center text-sm text-muted-foreground"
                  data-label=""
                >
                  {loading
                    ? "Loading field officers…"
                    : error
                      ? `Radar could not load: ${error.message}`
                      : rows.length
                        ? "No officers match this filter."
                        : "Nobody has started duty on this date yet. Officers appear here as they start."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </RegisterCard>

      {moreTools}
    </div>
  );
}
