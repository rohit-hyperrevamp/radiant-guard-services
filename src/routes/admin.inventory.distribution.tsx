import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Building2, ChevronRight, Loader2, Package, ShieldCheck, UserRound, UserX } from "lucide-react";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useSessionState } from "@/lib/use-session-state";
import { matchesSearch, rankBySearch } from "@/lib/search-match";
import {
  distributionState, distributionStates,
  type DistBranch, type DistDoc, type DistGuard, type DistOfficer, type DistState,
} from "@/lib/inventory-api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/inventory/distribution")({
  head: () => ({ meta: [{ title: "State-wise distribution — Radiant" }] }),
  component: DistributionPage,
});

type Period = "all" | "this_month" | "last_3" | "this_fy" | "custom";
const PERIOD_LABEL: Record<Period, string> = { all: "All time", this_month: "This month", last_3: "Last 3 months", this_fy: "This financial year", custom: "Pick dates" };
const isoDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
function periodDates(p: Period, from: string, to: string): { from: string | null; to: string | null } {
  const now = new Date();
  if (p === "all") return { from: null, to: null };
  if (p === "this_month") return { from: isoDay(new Date(now.getFullYear(), now.getMonth(), 1)), to: isoDay(now) };
  if (p === "last_3") return { from: isoDay(new Date(now.getFullYear(), now.getMonth() - 2, 1)), to: isoDay(now) };
  if (p === "this_fy") return { from: isoDay(new Date(now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1, 3, 1)), to: isoDay(now) };
  return { from: from || null, to: to || null };
}
/** Money to the paisa (no rounding). */
const rs = (n: number | null | undefined) => `₹${Number(n ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const num = (n: number | null | undefined) => Number(n ?? 0).toLocaleString("en-IN");
const day = (s: string | null | undefined) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const DOC_STATUS: Record<string, string> = {
  in_transit: "On the way", received: "Received", partially_received: "Part received", issued: "Waiting for code", completed: "Received",
};

function DistributionPage() {
  const session = useHasSupabaseSession();
  const [period, setPeriod] = useSessionState<Period>("admin.inventory.distribution:period", "all");
  const [from, setFrom] = useSessionState("admin.inventory.distribution:from", "");
  const [to, setTo] = useSessionState("admin.inventory.distribution:to", "");
  const [state, setState] = useSessionState<string | null>("admin.inventory.distribution:state", null);
  const [q, setQ] = useSessionState("admin.inventory.distribution:q", "");
  const dq = useDeferredValue(q);
  const dates = periodDates(period, from, to);

  const statesQ = useQuery({
    queryKey: ["inv", "distribution", dates.from, dates.to],
    enabled: session,
    placeholderData: keepPreviousData,
    queryFn: () => distributionStates(dates.from, dates.to),
  });
  const states = statesQ.data?.states ?? [];
  const canCosts = !!statesQ.data?.can_costs;
  const total = useMemo(() => {
    const t = { sent: 0, value: 0, cost: 0, fo: 0, guardQty: 0, received: 0, waiting: 0, without: 0, guards: 0 };
    for (const s of states) {
      t.sent += Number(s.sent_qty); t.value += Number(s.value); t.cost += Number(s.cost ?? 0); t.fo += Number(s.fo_qty);
      t.guardQty += Number(s.guard_qty); t.received += s.guards_received; t.waiting += s.guards_waiting;
      t.without += s.guards_without; t.guards += s.guards_total;
    }
    return t;
  }, [states]);
  const shown = useMemo(() => rankBySearch(states.filter((s) => matchesSearch(dq, [s.state])), dq, (s) => [s.state]), [states, dq]);

  const periodPicker = (
    <div className="flex flex-wrap items-end gap-2">
      <Select value={period} onValueChange={(v) => setPeriod(v as Period)}>
        <SelectTrigger className="h-10 w-full rounded-full sm:w-48"><SelectValue /></SelectTrigger>
        <SelectContent>
          {(Object.keys(PERIOD_LABEL) as Period[]).map((p) => <SelectItem key={p} value={p}>{PERIOD_LABEL[p]}</SelectItem>)}
        </SelectContent>
      </Select>
      {period === "custom" && (
        <>
          <Input type="date" aria-label="From" className="h-10 w-full sm:w-40" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          <Input type="date" aria-label="To" className="h-10 w-full sm:w-40" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </>
      )}
    </div>
  );

  if (state) return <StateView state={state} dates={dates} periodPicker={periodPicker} canCosts={canCosts} onBack={() => setState(null)} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="State-wise distribution"
        description="How many uniform pieces went to each state, what they are worth, and who has received them — branch, field officer and guard."
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        kpis={
          <>
            <PageStat label="Sent to branches" value={`${num(total.sent)} pcs`} sub={`Worth ${rs(total.value)}${canCosts ? ` · cost ${rs(total.cost)}` : ""}`} />
            <PageStat label="Given to field officers" value={`${num(total.fo)} pcs`} sub={`${states.reduce((a, s) => a + s.fo_count, 0)} officers`} />
            <PageStat label="Guards received" value={num(total.received)} sub={`${num(total.guardQty)} pcs · ${num(total.waiting)} waiting for code`} />
            <PageStat label="Guards without uniform" value={num(total.without)} tone="warning" sub={`of ${num(total.guards)} working guards`} />
          </>
        }
      />
      <RegisterCard
        title="States"
        subtitle={`${PERIOD_LABEL[period]} · tap a state to see every branch, field officer and guard.`}
        filters={periodPicker}
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search state…" />}
        count={`${shown.length} ${shown.length === 1 ? "state" : "states"}`}
      >
        <table className="ios-table w-full">
          <thead>
            <tr>
              <th>State</th><th>Sent to branches</th><th>Worth</th>{canCosts && <th>Cost</th>}<th>To field officers</th><th>Guards received</th><th>Without uniform</th><th aria-label="Open" />
            </tr>
          </thead>
          <tbody>
            {statesQ.isLoading ? (
              <tr><td colSpan={8} className="py-10 text-center text-sm text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading states…</td></tr>
            ) : statesQ.error ? (
              <tr><td colSpan={8} className="py-10 text-center text-sm text-destructive">{(statesQ.error as Error).message}</td></tr>
            ) : shown.length === 0 ? (
              <tr><td colSpan={8} className="py-10 text-center text-sm text-muted-foreground">No state matches your search.</td></tr>
            ) : (
              shown.map((s: DistState) => (
                <tr key={s.state} className="cursor-pointer hover:bg-secondary/40" onClick={() => setState(s.state)}>
                  <td data-label="State"><RegisterNameCell name={s.state} secondary={`${s.branches_sent}/${s.branches} branches sent`} /></td>
                  <td data-label="Sent to branches" className="tabular-nums">{num(s.sent_qty)} pcs <span className="text-muted-foreground">· {num(s.received_qty)} received</span></td>
                  <td data-label="Worth" className="tabular-nums">{rs(s.value)}</td>
                  {canCosts && <td data-label="Cost" className="tabular-nums">{rs(s.cost)}</td>}
                  <td data-label="To field officers" className="tabular-nums">{num(s.fo_qty)} pcs <span className="text-muted-foreground">· {s.fo_count} officers</span></td>
                  <td data-label="Guards received" className="tabular-nums">{num(s.guards_received)}{s.guards_waiting > 0 && <span className="text-amber-700 dark:text-amber-300"> · {s.guards_waiting} waiting</span>}</td>
                  <td data-label="Without uniform" className={cn("tabular-nums", s.guards_without > 0 && "text-amber-700 dark:text-amber-300")}>{num(s.guards_without)} <span className="text-muted-foreground">of {num(s.guards_total)}</span></td>
                  <td data-label="Open"><Button size="sm" variant="outline" className="rounded-full" onClick={(e) => { e.stopPropagation(); setState(s.state); }}>Open <ChevronRight className="h-4 w-4" /></Button></td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </RegisterCard>
    </div>
  );
}

function StateView({ state, dates, periodPicker, canCosts, onBack }: {
  state: string; dates: { from: string | null; to: string | null }; periodPicker: React.ReactNode; canCosts: boolean; onBack: () => void;
}) {
  const session = useHasSupabaseSession();
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q);
  const data = useQuery({
    queryKey: ["inv", "distribution", state, dates.from, dates.to],
    enabled: session,
    placeholderData: keepPreviousData,
    queryFn: () => distributionState(state, dates.from, dates.to),
  });
  const branches = data.data?.branches ?? [];
  const sum = (f: (b: DistBranch) => number) => branches.reduce((a, b) => a + f(b), 0);
  const guardsGot = sum((b) => [...b.direct_guards, ...b.field_officers.flatMap((o) => o.guards)].filter((g) => g.status === "received").length);
  // Search keeps a branch when its name, an officer or a guard matches; inside it only matching people are shown.
  const visible = useMemo(() => {
    if (!dq.trim()) return branches.map((b) => ({ b, match: null as null | ((n: { name: string | null; code: string | null; unit?: string | null }) => boolean) }));
    const m = (n: { name: string | null; code: string | null; unit?: string | null }) => matchesSearch(dq, [n.name, n.code, n.unit]);
    return branches
      .filter((b) => matchesSearch(dq, [b.name]) || b.field_officers.some((o) => m(o) || o.guards.some(m)) || b.direct_guards.some(m) || b.without.some(m))
      .map((b) => ({ b, match: matchesSearch(dq, [b.name]) ? null : m }));
  }, [branches, dq]);

  return (
    <div className="space-y-4">
      <PageHeader
        title={state}
        description="Every branch in this state: what was sent, which field officers took it, which guards received it — and who is still without a uniform."
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }, { label: "State-wise distribution", to: "/admin/inventory/distribution" }]}
        actions={<Button variant="outline" className="rounded-full" onClick={onBack}><ArrowLeft className="h-4 w-4" /> All states</Button>}
        kpis={
          <>
            <PageStat label="Sent to branches" value={`${num(sum((b) => Number(b.sent_qty)))} pcs`} sub={`Worth ${rs(sum((b) => Number(b.value)))}${canCosts ? ` · cost ${rs(sum((b) => Number(b.cost ?? 0)))}` : ""}`} />
            <PageStat label="Field officers" value={num(sum((b) => b.field_officers.length))} sub={`${num(sum((b) => b.field_officers.reduce((a, o) => a + Number(o.qty), 0)))} pcs taken`} />
            <PageStat label="Guards received" value={num(guardsGot)} sub={`of ${num(sum((b) => b.guards_total))} working guards`} />
            <PageStat label="Without uniform" value={num(sum((b) => b.without_count))} tone="warning" sub="Working guards with nothing confirmed" />
          </>
        }
      />
      <RegisterCard
        title="Branches"
        subtitle="Open a branch to follow the chain to every guard."
        filters={periodPicker}
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search branch, field officer, guard or ID…" />}
        count={`${visible.length} ${visible.length === 1 ? "branch" : "branches"}`}
      >
        <div className="space-y-3 p-3 sm:p-4">
          {data.isLoading ? (
            <p className="py-10 text-center text-sm text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Loading {state}…</p>
          ) : data.error ? (
            <p className="py-10 text-center text-sm text-destructive">{(data.error as Error).message}</p>
          ) : visible.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Nothing matches your search.</p>
          ) : (
            visible.map(({ b, match }) => <BranchNode key={b.id} b={b} canCosts={canCosts} match={match} open={!!dq.trim()} />)
          )}
        </div>
      </RegisterCard>
    </div>
  );
}

type Match = null | ((n: { name: string | null; code: string | null; unit?: string | null }) => boolean);

function Node({ icon: Icon, title, meta, right, open: initial, children, tone }: {
  icon: typeof Package; title: React.ReactNode; meta?: React.ReactNode; right?: React.ReactNode; open?: boolean; children?: React.ReactNode; tone?: "warn";
}) {
  const [open, setOpen] = useState(!!initial);
  const has = !!children;
  return (
    <div className="min-w-0 rounded-2xl border border-border/70 bg-card">
      <button type="button" disabled={!has} onClick={() => setOpen((v) => !v)} className="flex w-full min-w-0 items-center gap-3 px-3 py-2.5 text-left">
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90", !has && "opacity-0")} />
        <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-full bg-secondary", tone === "warn" && "bg-[rgb(var(--tint-amber))] text-amber-700 dark:text-amber-300")}><Icon className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{title}</span>
          {meta && <span className="block truncate text-xs text-muted-foreground">{meta}</span>}
        </span>
        {right && <span className="shrink-0 text-right text-xs tabular-nums">{right}</span>}
      </button>
      {open && has && <div className="space-y-2 border-t border-border/60 py-2 pl-6 pr-2 sm:pl-10">{children}</div>}
    </div>
  );
}

function Docs({ docs, canCosts }: { docs: DistDoc[]; canCosts: boolean }) {
  if (docs.length === 0) return null;
  return (
    <ul className="space-y-1 px-1 text-xs">
      {docs.map((d) => (
        <li key={d.no + d.date} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-muted-foreground">
          <span className="font-medium text-foreground">{d.no}</span>
          <span>{day(d.date)}</span>
          <span className={cn(d.status === "issued" || d.status === "in_transit" ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300")}>{DOC_STATUS[d.status] ?? d.status}</span>
          <span className="tabular-nums">{num(d.qty)} pcs · {rs(d.value)}{canCosts && d.cost != null ? ` · cost ${rs(d.cost)}` : ""}</span>
          <span className="min-w-0 basis-full truncate sm:basis-auto">{d.items}</span>
        </li>
      ))}
    </ul>
  );
}

function GuardNode({ g, canCosts }: { g: DistGuard; canCosts: boolean }) {
  return (
    <Node icon={ShieldCheck} title={<>{g.name ?? "Guard"} <span className="text-muted-foreground">{g.code}</span></>} meta={g.unit ?? undefined}
      right={<><div className={g.status === "received" ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}>{g.status === "received" ? "Received" : "Waiting for code"}</div><div className="text-muted-foreground">{num(g.qty)} pcs · {rs(g.value)}</div></>}>
      <Docs docs={g.docs} canCosts={canCosts} />
    </Node>
  );
}

function OfficerNode({ o, canCosts, match, open }: { o: DistOfficer; canCosts: boolean; match: Match; open: boolean }) {
  const guards = match && !match(o) ? o.guards.filter(match) : o.guards;
  return (
    <Node icon={UserRound} open={open} title={<>{o.name ?? "Field officer"} <span className="text-muted-foreground">{o.code}</span></>}
      meta={`Field officer · gave ${num(o.given_qty)} pcs to ${o.guards.length} ${o.guards.length === 1 ? "guard" : "guards"}`}
      right={<><div>{num(o.qty)} pcs taken</div><div className="text-muted-foreground">{rs(o.value)}</div></>}>
      <Docs docs={o.docs} canCosts={canCosts} />
      {guards.map((g) => <GuardNode key={g.id} g={g} canCosts={canCosts} />)}
    </Node>
  );
}

function BranchNode({ b, canCosts, match, open }: { b: DistBranch; canCosts: boolean; match: Match; open: boolean }) {
  const officers = match ? b.field_officers.filter((o) => match(o) || o.guards.some(match)) : b.field_officers;
  const direct = match ? b.direct_guards.filter(match) : b.direct_guards;
  const without = match ? b.without.filter(match) : b.without;
  return (
    <Node icon={Building2} open={open} title={b.name}
      meta={`${b.field_officers.length} field officers · ${num(b.guards_total)} working guards · ${num(b.without_count)} without uniform`}
      right={<><div>{num(b.sent_qty)} pcs sent · {num(b.received_qty)} received</div><div className="text-muted-foreground">{rs(b.value)}{canCosts && b.cost != null ? ` · cost ${rs(b.cost)}` : ""}</div></>}>
      {b.shipments.length > 0 && (
        <Node icon={Package} title="Shipments from the warehouse" meta={`${b.shipments.length} ${b.shipments.length === 1 ? "transfer" : "transfers"}`}>
          <Docs docs={b.shipments} canCosts={canCosts} />
        </Node>
      )}
      {officers.map((o) => <OfficerNode key={o.id} o={o} canCosts={canCosts} match={match} open={open} />)}
      {direct.length > 0 && (
        <Node icon={Building2} open={open} title="Given directly by the branch" meta={`${direct.length} ${direct.length === 1 ? "guard" : "guards"}`}>
          {direct.map((g) => <GuardNode key={g.id} g={g} canCosts={canCosts} />)}
        </Node>
      )}
      {without.length > 0 && (
        <Node icon={UserX} tone="warn" open={open && !!match} title={`Not received yet — ${num(match ? without.length : b.without_count)} guards`} meta="Working guards at this branch's sites with no confirmed uniform">
          <ul className="grid gap-1 px-1 text-xs sm:grid-cols-2">
            {without.map((w) => (
              <li key={w.id} className="flex min-w-0 items-baseline gap-2">
                <span className="truncate font-medium">{w.name ?? "Guard"}</span>
                <span className="shrink-0 text-muted-foreground">{w.code}</span>
                <span className="min-w-0 truncate text-muted-foreground">{w.unit}</span>
                {w.waiting && <span className="shrink-0 text-amber-700 dark:text-amber-300">waiting for code</span>}
              </li>
            ))}
          </ul>
        </Node>
      )}
      {officers.length === 0 && direct.length === 0 && b.shipments.length === 0 && without.length === 0 && (
        <p className="px-1 text-xs text-muted-foreground">Nothing sent to this branch in this period.</p>
      )}
    </Node>
  );
}
