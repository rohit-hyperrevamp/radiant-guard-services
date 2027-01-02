import { DayProofsDialog } from "@/components/DayProofsDialog";
import { dateRangeLabel } from "@/lib/date-range-label";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { PageHeader, PageStat } from "@/components/PageHeader";
import {
  RegisterCard,
  RegisterNameCell,
  RegisterSearch,
  RegisterTabs,
} from "@/components/RegisterCard";
import { SearchSelect } from "@/components/SearchSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCurrentPermissions } from "@/lib/rbac";
import { useUnits } from "@/lib/admin-data";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useSessionState } from "@/lib/use-session-state";
import { istDateOf, mapsUrl } from "@/lib/self-attendance";
import { istTimeLabel } from "@/lib/workday";
import {
  fetchPresenceChecks,
  presenceSelfieUrl,
  type PresenceCheckRow,
  type PresenceStatus,
} from "@/lib/presence-checks";
import { PhotoQuestions } from "@/components/duty/GuardPhotoReview";
import { cn } from "@/lib/utils";

type Search = { check?: string };

export const Route = createFileRoute("/admin/field-sense/presence-checks")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    check: typeof s.check === "string" ? s.check : undefined,
  }),
  head: () => ({ meta: [{ title: "Presence checks — Radiant Guard" }] }),
  component: PresenceChecksGate,
});

/** Attendance view or Radar Day Patrol view (Access Control); the RPC scopes rows by unit reach. */
function PresenceChecksGate() {
  const { isLoading, isSuperAdmin, can, canSub } = useCurrentPermissions();
  const navigate = useNavigate();
  const allowed = isSuperAdmin || can("attendance") || canSub("field_sense", "day_patrol");
  useEffect(() => {
    if (!isLoading && !allowed) void navigate({ to: "/admin/dashboard", replace: true });
  }, [isLoading, allowed, navigate]);
  if (!allowed) return null;
  return <PresenceChecksPage />;
}

type Tab = "all" | "to_look" | PresenceStatus;
const TABS: { value: Tab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "to_look", label: "To look at" },
  { value: "pending", label: "Waiting" },
  { value: "passed", label: "On site" },
  { value: "outside", label: "Outside" },
  { value: "missed", label: "Missed" },
  { value: "scheduled", label: "Upcoming" },
];
const STATUS_LABEL: Record<PresenceStatus, string> = {
  scheduled: "Upcoming",
  pending: "Waiting",
  passed: "On site",
  outside: "Outside",
  missed: "Missed",
};
const STATUS_CLASS: Record<PresenceStatus, string> = {
  scheduled: "bg-secondary text-muted-foreground",
  pending: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  passed: "bg-success/15 text-success",
  outside: "bg-warning/15 text-warning",
  missed: "bg-destructive/15 text-destructive",
};
const PAGE = 50;

/** What the person who looked at the photo answered; a dash when there is nothing to look at. */
function lookResult(r: PresenceCheckRow): string {
  if (!r.selfie_path || !r.responded_at) return "—";
  if (!r.reviewed_at) return "Not looked at";
  const no = [r.uniform_ok === false && "uniform", r.shaven_ok === false && "shaving", r.neat_ok === false && "not neat"].filter(Boolean);
  return no.length ? `Not proper: ${no.join(", ")}` : "Proper";
}

function PresenceChecksPage() {
  const hasSession = useHasSupabaseSession();
  const { check } = Route.useSearch();
  const navigate = useNavigate();
  const today = istDateOf();
  const [from, setFrom] = useSessionState("admin.field-sense.presence-checks:from", today);
  const [to, setTo] = useSessionState("admin.field-sense.presence-checks:to", today);
  const [unitId, setUnitId] = useSessionState("admin.field-sense.presence-checks:unit", "");
  const [tab, setTab] = useSessionState<Tab>("admin.field-sense.presence-checks:tab", "all");
  const [page, setPage] = useSessionState("admin.field-sense.presence-checks:page", 0);
  const [q, setQ] = useSessionState("admin.field-sense.presence-checks:q", "");
  const dq = useDeferredValue(q);
  const [open, setOpen] = useState<PresenceCheckRow | null>(null);

  const { units } = useUnits();
  const unitOptions = useMemo(
    () => [
      { value: "", label: "All sites" },
      ...units
        .filter((u) => u.status === "active")
        .map((u) => ({ value: u.id, label: u.name, hint: u.code })),
    ],
    [units],
  );

  const list = useQuery({
    queryKey: ["presence-checks", from, to, unitId, tab, dq, page, check ?? null],
    enabled: hasSession,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    queryFn: () =>
      fetchPresenceChecks({
        from,
        to,
        unitId: unitId || null,
        status: check ? "all" : tab,
        search: check ? "" : dq,
        page: check ? 0 : page,
        checkId: check ?? null,
      }),
  });
  const rows = list.data?.rows ?? [];
  const counts = list.data?.counts;
  const total = list.data?.total ?? 0;
  const filtered = list.data?.filteredTotal ?? 0;
  const pageCount = Math.max(1, Math.ceil(filtered / PAGE));
  const answered = (counts?.passed ?? 0) + (counts?.outside ?? 0);

  // A notification link (?check=) opens that check directly.
  const listRows = list.data?.rows;
  const openedFor = useRef<string | null>(null); // once per link: saving the review must not open it again
  useEffect(() => {
    if (!check) openedFor.current = null;
    if (check && openedFor.current !== check && listRows?.length === 1 && listRows[0].id === check) {
      openedFor.current = check;
      setOpen(listRows[0]);
    }
  }, [check, listRows]);

  const changeFilter = (fn: () => void) => {
    fn();
    setPage(0);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Presence checks"
        description="Random photo and place checks while a guard is on duty."
        crumbs={[{ label: "Radar", to: "/admin/field-sense" }]}
        kpis={
          <>
            <PageStat
              label="Checks"
              value={total.toLocaleString("en-IN")}
              sub={dateRangeLabel(from, to)}
            />
            <PageStat
              label="On site"
              value={(counts?.passed ?? 0).toLocaleString("en-IN")}
              sub={answered ? `${answered} answered` : "Answered inside the site"}
              tone="success"
            />
            <PageStat
              label="Outside"
              value={(counts?.outside ?? 0).toLocaleString("en-IN")}
              sub="Answered away from site"
              tone="warning"
            />
            <PageStat
              label="Missed"
              value={(counts?.missed ?? 0).toLocaleString("en-IN")}
              sub="Not answered in time"
              tone="destructive"
            />
          </>
        }
      />

      <RegisterCard
        title="Presence checks"
        subtitle="Newest first. Tap a row to see the photo and answer the three questions."
        tabs={
          <RegisterTabs
            label="Status"
            items={TABS.map((t) => ({
              value: t.value,
              label: t.label,
              count: t.value === "all" ? total : (counts?.[t.value] ?? null),
            }))}
            value={tab}
            onChange={(v) => changeFilter(() => setTab(v as Tab))}
          />
        }
        filters={
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-xs text-muted-foreground">
              From
              <Input
                type="date"
                className="h-10 w-full sm:w-40"
                value={from}
                max={to}
                onChange={(e) => e.target.value && changeFilter(() => setFrom(e.target.value))}
              />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              To
              <Input
                type="date"
                className="h-10 w-full sm:w-40"
                value={to}
                min={from}
                onChange={(e) => e.target.value && changeFilter(() => setTo(e.target.value))}
              />
            </label>
            <div className="grid gap-1 text-xs text-muted-foreground">
              Site
              <SearchSelect
                value={unitId}
                onChange={(v) => changeFilter(() => setUnitId(v))}
                options={unitOptions}
                placeholder="All sites"
                ariaLabel="Site"
                className="h-10 w-full sm:w-64"
              />
            </div>
            {check && (
              <Button
                variant="outline"
                className="h-10 rounded-full"
                onClick={() =>
                  void navigate({
                    to: "/admin/field-sense/presence-checks",
                    search: {},
                    replace: true,
                  })
                }
              >
                One check <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        }
        search={
          <RegisterSearch
            value={q}
            onChange={(v) => changeFilter(() => setQ(v))}
            placeholder="Search guard, ID or site…"
          />
        }
        count={`${filtered.toLocaleString("en-IN")} checks`}
      >
        <table className="ios-table w-full text-sm">
          <thead className="text-left text-[12px] text-muted-foreground">
            <tr className="border-b border-border">
              <th className="px-5 py-3.5 font-medium">Guard</th>
              <th className="px-5 py-3.5 font-medium">Site</th>
              <th className="px-5 py-3.5 font-medium">Check time</th>
              <th className="px-5 py-3.5 font-medium">Answered</th>
              <th className="px-5 py-3.5 text-right font-medium">Distance</th>
              <th className="px-5 py-3.5 font-medium">Status</th>
              <th className="whitespace-nowrap px-5 py-3.5 font-medium">Uniform status</th>
              <th className="px-5 py-3.5 font-medium" data-col="actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr
                key={r.id}
                className="cursor-pointer hover:bg-secondary/70"
                onClick={() => setOpen(r)}
              >
                <td className="px-5 py-3" data-label="Guard">
                  <RegisterNameCell
                    name={r.full_name ?? "—"}
                    secondary={r.employee_code ?? undefined}
                  />
                </td>
                <td className="px-5 py-3" data-label="Site">
                  {r.unit_name ?? "—"}
                </td>
                <td
                  className="whitespace-nowrap px-5 py-3 text-xs text-muted-foreground"
                  data-label="Check time"
                >
                  {/* One day chosen: the date is above the list. Reminders are in the opened check. */}
                  {from !== to && `${r.check_date} · `}
                  {istTimeLabel(r.sent_at ?? r.due_at)}
                  {r.phase === "overtime" && " · overtime"}
                </td>
                <td className="whitespace-nowrap px-5 py-3 text-xs" data-label="Answered">
                  {r.responded_at
                    ? `${istTimeLabel(r.responded_at)}${r.minutes_to_respond != null ? ` · ${r.minutes_to_respond} min` : ""}`
                    : "—"}
                </td>
                <td className="px-5 py-3 text-right tabular-nums" data-label="Distance">
                  {r.distance_from_site != null
                    ? `${Math.round(Number(r.distance_from_site))} m`
                    : r.responded_at
                      ? "No site location"
                      : "—"}
                </td>
                <td className="px-5 py-3" data-label="Status">
                  <span
                    className={cn(
                      "inline-flex rounded-full px-2.5 py-1 text-xs font-medium",
                      STATUS_CLASS[r.status],
                    )}
                  >
                    {STATUS_LABEL[r.status]}
                  </span>
                </td>
                <td className="whitespace-nowrap px-5 py-3 text-xs" data-label="Uniform status">
                  {lookResult(r)}
                </td>
                <td className="px-5 py-3" data-label="" data-col="actions">
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpen(r);
                    }}
                  >
                    View
                  </Button>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td
                  colSpan={8}
                  className="px-5 py-8 text-center text-muted-foreground"
                  data-label=""
                >
                  {list.isLoading
                    ? "Loading…"
                    : list.isError
                      ? (list.error as Error).message
                      : "No presence checks for these filters."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {filtered > PAGE && !check && (
          <div className="flex items-center justify-between gap-2 px-4 py-3 text-[13px] text-muted-foreground">
            <span className="tabular-nums">
              {(page * PAGE + 1).toLocaleString("en-IN")}–
              {Math.min(filtered, (page + 1) * PAGE).toLocaleString("en-IN")} of{" "}
              {filtered.toLocaleString("en-IN")}
            </span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                aria-label="Previous page"
                disabled={page === 0 || list.isFetching}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="px-2 tabular-nums">
                {page + 1} / {pageCount}
              </span>
              <Button
                variant="outline"
                size="icon"
                aria-label="Next page"
                disabled={page + 1 >= pageCount || list.isFetching}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </RegisterCard>

      <PresenceCheckDialog row={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function PresenceCheckDialog({
  row,
  onClose,
}: {
  row: PresenceCheckRow | null;
  onClose: () => void;
}) {
  const selfie = useQuery({
    queryKey: ["presence-selfie", row?.selfie_path ?? null],
    enabled: !!row?.selfie_path,
    staleTime: 4 * 60_000, // links live 5 minutes
    queryFn: () => presenceSelfieUrl(row?.selfie_path),
  });
  const [wholeDay, setWholeDay] = useState(false);
  const guardMap = row ? mapsUrl(row.lat, row.lng) : null;
  const siteMap = row ? mapsUrl(row.unit_lat, row.unit_lng) : null;
  return (
    <Dialog open={!!row} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        {row && (
          <>
            <DialogHeader>
              <DialogTitle>{row.full_name ?? "Presence check"}</DialogTitle>
              <DialogDescription>
                {row.unit_name ?? "—"} · {row.check_date} · check {row.seq}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              {row.selfie_path ? (
                selfie.data ? (
                  <img
                    src={selfie.data}
                    alt={`Duty photo of ${row.full_name ?? "guard"}`}
                    className="mx-auto max-h-80 rounded-xl object-contain"
                  />
                ) : (
                  <p className="text-muted-foreground">
                    {selfie.isLoading ? "Loading photo…" : "Photo could not be opened."}
                  </p>
                )
              ) : (
                <p className="text-muted-foreground">No photo.</p>
              )}
              {row.selfie_path && row.can_review && (
                <PhotoQuestions
                  checkId={row.id}
                  initial={{ uniform: row.uniform_ok, shaven: row.shaven_ok, neat: row.neat_ok }}
                  note={row.review_note}
                  onSaved={onClose}
                />
              )}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                {row.reviewed_at && (
                  <>
                    <dt className="text-muted-foreground">Uniform</dt>
                    <dd>
                      {lookResult(row)}
                      {row.review_note ? `. ${row.review_note}` : ""}
                      <span className="block text-xs text-muted-foreground">
                        {row.reviewed_by_name ?? "Looked at"}, {istTimeLabel(row.reviewed_at)}
                      </span>
                    </dd>
                  </>
                )}
                <dt className="text-muted-foreground">Status</dt>
                <dd>
                  <span
                    className={cn(
                      "inline-flex rounded-full px-2.5 py-1 text-xs font-medium",
                      STATUS_CLASS[row.status],
                    )}
                  >
                    {STATUS_LABEL[row.status]}
                  </span>
                </dd>
                <dt className="text-muted-foreground">Alert sent</dt>
                <dd>
                  {row.sent_at ? istTimeLabel(row.sent_at) : "—"}
                  {row.reminders_sent > 0 ? ` (+${row.reminders_sent} reminders)` : ""}
                </dd>
                <dt className="text-muted-foreground">Answered</dt>
                <dd>
                  {row.responded_at
                    ? `${istTimeLabel(row.responded_at)}${row.minutes_to_respond != null ? ` · ${row.minutes_to_respond} min` : ""}`
                    : "—"}
                </dd>
                <dt className="text-muted-foreground">Distance from site</dt>
                <dd>
                  {row.distance_from_site != null
                    ? `${Math.round(Number(row.distance_from_site))} m (limit ${row.radius_m ?? "—"} m)`
                    : "—"}
                </dd>
                <dt className="text-muted-foreground">GPS accuracy</dt>
                <dd>{row.accuracy != null ? `±${Math.round(Number(row.accuracy))} m` : "—"}</dd>
                {row.place && (
                  <>
                    <dt className="text-muted-foreground">Place</dt>
                    <dd>{row.place}</dd>
                  </>
                )}
              </dl>
              <div className="flex flex-wrap gap-2">
                {guardMap && (
                  <Button asChild variant="outline" size="sm" className="rounded-full">
                    <a href={guardMap} target="_blank" rel="noreferrer">
                      Guard's point <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </Button>
                )}
                <Button size="sm" className="rounded-full" onClick={() => setWholeDay(true)}>
                  Preview the whole day
                </Button>
                {siteMap && (
                  <Button asChild variant="outline" size="sm" className="rounded-full">
                    <a href={siteMap} target="_blank" rel="noreferrer">
                      Site location <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </Button>
                )}
              </div>
            </div>
            {wholeDay && (
              <DayProofsDialog candidateId={row.candidate_id} date={row.check_date} startAt={{ kind: "check", id: row.id }} onClose={() => setWholeDay(false)} />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
