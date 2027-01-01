import { useDeferredValue, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Briefcase, Car, Phone, Radio, Shield, type LucideIcon } from "lucide-react";
import { CharterPagination } from "@/components/CharterPagination";
import { RegisterSearch } from "@/components/RegisterCard";
import { AttendanceTodayCard } from "@/components/AttendanceTodayCard";
import { ControlCharts } from "@/components/control-room/ControlCharts";
import { NEGATIVE, SlitRing } from "@/components/viz/Viz";
import { useCurrentPermissions } from "@/lib/rbac";
import { ClientSearch } from "@/components/control-room/ClientSearch";
import { ClientVisitsRegister } from "@/components/control-room/ClientVisitsRegister";
import { DeploymentsCard } from "@/components/control-room/DeploymentsRegister";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CONTROL_KIND_LABEL } from "@/lib/control-room";
import { DAY_STATE_LABEL, fetchOverview, fetchToday, overviewCards, type DayState, type KindCount } from "@/lib/deployments";
import { pollMs } from "@/lib/device-perf";
import { errorText } from "@/lib/form-copy";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";
import { istTimeLabel } from "@/lib/workday";

const ICON: Record<string, LucideIcon> = { guard: Shield, field_officer: Radio, driver: Car, others: Briefcase };
const DOT: Record<string, string> = { live: "var(--success)", present: "var(--accent)", absent: NEGATIVE, leave: "color-mix(in oklab, var(--foreground) 35%, transparent)", unmarked: "color-mix(in oklab, var(--foreground) 14%, transparent)" };
/** The ring splits everyone once: on duty, came and finished, absent, leave, not marked. */
const ring = (n: KindCount) => [
  { label: "On duty now", value: n.live, color: DOT.live }, { label: "Came today", value: Math.max(0, n.present - n.live), color: DOT.present }, { label: "Absent", value: n.absent, color: DOT.absent },
  { label: "Leave or off", value: n.leave, color: DOT.leave }, { label: "Not marked", value: n.unmarked, color: DOT.unmarked }];
type Pick = { kind: string; state: string; title: string };

/** The control room's numbers for today: people, temporary deployments, client visits. */
export function ControlDashboard() {
  const ready = useHasSupabaseSession();
  const navigate = useNavigate();
  const [pick, setPick] = useState<Pick | null>(null);
  const q = useQuery({ queryKey: ["control-overview"], enabled: ready, staleTime: 30_000, refetchInterval: () => pollMs(60_000), queryFn: fetchOverview });
  const cards = overviewCards(q.data);
  // Only whoever Access Control names sees their own team here (the control room manager).
  const { canExplicit, canSub, isSuperAdmin } = useCurrentPermissions();
  const maySend = isSuperAdmin || (canExplicit("field_sense", "deployments") && canSub("field_sense", "deployments", "edit"));
  // One clear line instead of a page of empty graphs for someone without this access.
  if (q.error && !q.data) return <p role="alert" className="rounded-2xl bg-card p-4 text-sm text-destructive">{errorText(q.error, "The numbers could not load.")}</p>;
  return (
    <div className="space-y-4">
        {maySend && <ClientSearch placeholder="A client called? Search the client" onPick={(s) => void navigate({ to: "/admin/field-sense/clients", search: { unit: s.id } as never })} />}
        <div className={cn("grid grid-cols-1 gap-3 md:grid-cols-2", cards.length === 3 ? "xl:grid-cols-3" : "xl:grid-cols-4")}>
          {(q.isLoading ? [] : cards).map((c) => {
            const Icon = ICON[c.kind]!;
            const cells: Array<[DayState | "all", string, number, string]> = [
              ["live", "On duty now", c.n.live, "text-emerald-700 dark:text-emerald-400"], ["present", "Present today", c.n.present, "text-blue-700 dark:text-blue-400"], ["absent", "Absent", c.n.absent, "text-destructive"],
              c.kind === "guard" || c.kind === "others" || c.n.unmarked > 0 ? ["unmarked", "Not marked", c.n.unmarked, "text-muted-foreground"] : ["leave", "Leave or off", c.n.leave, "text-muted-foreground"]];
            const canOpen = c.kind !== "others";
            const open = (state: string, title: string) => canOpen && setPick({ kind: c.kind, state, title: `${c.label}: ${title}` });
            return (
              <section key={c.kind} className="rounded-[var(--r-card)] bg-card p-4 shadow-sm" aria-label={c.label}>
                <button type="button" data-panel="true" disabled={!canOpen} onClick={() => open("all", "everyone")} className="flex w-full items-center justify-between gap-3 text-left">
                  <span><span className="block text-[13px] text-muted-foreground">Total {c.label.toLowerCase()}</span><span className="block text-3xl font-semibold tabular-nums">{c.n.total.toLocaleString("en-IN")}</span></span>
                  <SlitRing size={76} segments={32} series={ring(c.n)}><Icon className="h-5 w-5 text-foreground" /></SlitRing></button>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {cells.map(([key, label, n, tone]) => <button key={key} type="button" data-panel="true" disabled={!canOpen} onClick={() => open(key, label.toLowerCase())} className="min-h-14 rounded-2xl bg-muted px-3 py-2 text-left enabled:hover:bg-secondary">
                    <span className={cn("block text-xl font-semibold tabular-nums", tone)}>{n.toLocaleString("en-IN")}</span><span className="flex items-center gap-1.5 text-[12px] text-muted-foreground"><span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: DOT[key] }} />{label}</span></button>)}
                </div>
              </section>
            );
          })}
          {q.isLoading && [0, 1, 2, 3].map((i) => <div key={i} className="h-52 animate-pulse rounded-[var(--r-card)] bg-card" />)}
        </div>
      <p className="px-1 text-[13px] text-muted-foreground">On duty now includes last night's duty that is still running. Absent = marked absent, cannot come, or an officer or driver who has not started by 10 am. "Not marked" = no duty started in the app and nothing on today's attendance sheet.</p>
      {canExplicit("dashboard", "w_attendance_today") && <AttendanceTodayCard title="My staff attendance" />}
      <ControlCharts />
      <DeploymentsCard onOpen={(id) => void navigate({ to: "/admin/field-sense/deployments", search: { id } as never })} />
      <ClientVisitsRegister />
      <PeopleDialog pick={pick} onClose={() => setPick(null)} />
    </div>
  );
}

function PeopleDialog({ pick, onClose }: { pick: Pick | null; onClose: () => void }) {
  return (
    <Dialog open={!!pick} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{pick?.title}</DialogTitle><DialogDescription>Today</DialogDescription></DialogHeader>
        {pick && <PeopleList key={`${pick.kind}${pick.state}`} pick={pick} />}
      </DialogContent>
    </Dialog>
  );
}
function PeopleList({ pick }: { pick: Pick }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const s = useDeferredValue(search.trim());
  const q = useQuery({ queryKey: ["control-today", pick.kind, pick.state, s, page], placeholderData: keepPreviousData, refetchInterval: () => pollMs(60_000), queryFn: () => fetchToday(pick.kind, pick.state, s, page) });
  const rows = q.data?.rows ?? [];
  return (
    <div className="grid gap-3">
      <RegisterSearch value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search name, ID, site or district" className="sm:w-full" />
      <ul className="divide-y divide-border/60">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-3 py-2">
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{r.name} <span className="font-normal text-muted-foreground">{r.code}</span></span>
              <span className="block truncate text-xs text-muted-foreground">{[CONTROL_KIND_LABEL[r.kind], r.site, r.district].filter(Boolean).join(" · ")}</span></span>
            <span className={cn("shrink-0 text-right text-xs font-medium", r.state === "absent" ? "text-destructive" : r.state === "live" ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>{DAY_STATE_LABEL[r.state]}{r.in_at && <span className="block font-normal text-muted-foreground">from {istTimeLabel(r.in_at)}</span>}</span>
            {r.mobile && <a href={`tel:${r.mobile}`} aria-label={`Call ${r.name}`} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-accent hover:bg-secondary"><Phone className="h-4 w-4" /></a>}
          </li>
        ))}
        {!rows.length && <li className="py-8 text-center text-sm text-muted-foreground">{q.isLoading ? "Loading…" : q.error ? errorText(q.error, "The list could not load.") : "Nobody here."}</li>}
      </ul>
      <CharterPagination page={page - 1} pageCount={Math.max(1, Math.ceil((q.data?.total ?? 0) / 50))} total={q.data?.total ?? 0} pageSize={50} onPageChange={(p) => setPage(p + 1)} noun="people" />
    </div>
  );
}
