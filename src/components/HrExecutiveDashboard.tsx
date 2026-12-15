import { matchesSearch } from "@/lib/search-match";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Building2, CalendarRange, Landmark, MapPin, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { PageStat } from "@/components/PageHeader";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Row = {
  id: string; code: string | null; name: string | null; status: string | null;
  client_type: string | null; mapping_payroll_window_id: string | null;
  mapping_pay_day: number | null; dividing_factor: number | null;
  salary_slip_required: boolean | null; payroll_manager_id: string | null;
  customers: { name: string | null; code: string | null } | null;
};

const PAGE = 25;
const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

export async function fetchMyClients() {
  const { data: me } = await supabase.rpc("current_user_candidate_id");
  if (!me) return { rows: [] as Row[], windows: new Map<string, string>(), people: new Map<string, string>() };
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await (supabase as any)
      .from("units")
      .select("id,code,name,status,client_type,mapping_payroll_window_id,mapping_pay_day,dividing_factor,salary_slip_required,payroll_manager_id,customers:customer_id(name,code)")
      .eq("status", "active")
      .eq("hr_executive_id", me as string).order("code").range(from, from + 999);
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as Row[]));
    if (!data || data.length < 1000) break;
  }
  const { data: w } = await supabase.from("payroll_windows").select("id,label");
  const windows = new Map((w ?? []).map((x) => [x.id, String(x.label ?? "")]));
  const ids = [...new Set(rows.map((r) => r.payroll_manager_id).filter(Boolean))] as string[];
  const people = new Map<string, string>();
  if (ids.length) {
    const { data: p } = await supabase.from("candidates").select("id,full_name").in("id", ids);
    (p ?? []).forEach((x) => people.set(x.id, x.full_name));
  }
  return { rows, windows, people };
}

function Breakdown({ title, items, active, onPick, onAll }: { title: string; items: [string, number][]; active: string[]; onPick: (k: string) => void; onAll: () => void }) {
  return (
    <div className="min-w-0">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{title}</div>
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" variant={!active.length ? "default" : "outline"} size="sm"
          onClick={onAll} className="h-8 rounded-lg px-2.5 text-xs">
          All <span className="tabular-nums opacity-70">{items.reduce((sum, [, count]) => sum + count, 0)}</span>
        </Button>
        {items.map(([key, count]) => (
          <Button key={key} type="button" variant={active.includes(key) ? "default" : "outline"} size="sm"
            onClick={() => onPick(key)} className="h-8 gap-2 rounded-lg px-2.5 text-xs">
            <span className="max-w-40 truncate">{key}</span><span className="tabular-nums opacity-70">{count}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

export function HrExecutiveDashboard() {
  // Wait for a real session: without the bearer token RLS returns nothing and
  // the empty answer was cached as "0 clients".
  const sessionReady = useHasSupabaseSession();
  const q = useQuery({ queryKey: ["hr-executive-clients"], queryFn: fetchMyClients, staleTime: 60_000, enabled: sessionReady });
  const pendingValue = q.isError ? "—" : "…";
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Partial<Record<"df" | "cycle" | "day" | "type", string[]>>>({});
  const [page, setPage] = useState(0);
  const view = useMemo(() => {
    const rows = q.data?.rows ?? [];
    const cycle = (r: Row) => (r.mapping_payroll_window_id && q.data?.windows.get(r.mapping_payroll_window_id)) || "Not set";
    const df = (r: Row) => r.dividing_factor == null ? "Not set" : String(Number(r.dividing_factor));
    const day = (r: Row) => r.mapping_pay_day ? ordinal(r.mapping_pay_day) : "Not set";
    const type = (r: Row) => r.client_type || "Not set";
    const count = (fn: (r: Row) => string) => {
      const values = new Map<string, number>();
      rows.forEach((r) => values.set(fn(r), (values.get(fn(r)) ?? 0) + 1));
      return [...values.entries()].sort((a, b) => b[1] - a[1]);
    };
    const pick = { df, cycle, day, type };
    const term = search.trim().toLowerCase();
    const filtered = rows.filter((r) => Object.entries(filters).every(([kind, values]) => values.includes(pick[kind as keyof typeof pick](r)))
      && (!term || matchesSearch(term, [r.code, r.name, r.customers?.name])));
    return { rows, filtered, cycle, df, day, type, byDf: count(df), byCycle: count(cycle), byDay: count(day), byType: count(type) };
  }, [q.data, search, filters]);
  const toggleF = (kind: "df" | "cycle" | "day" | "type") => (value: string) => {
    setFilters((current) => {
      const next = { ...current };
      const selected = current[kind] ?? [];
      const updated = selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value];
      if (updated.length) next[kind] = updated;
      else delete next[kind];
      return next;
    });
    setPage(0);
  };
  const clearF = (kind: "df" | "cycle" | "day" | "type") => () => {
    setFilters((current) => {
      const next = { ...current };
      delete next[kind];
      return next;
    });
    setPage(0);
  };
  const active = (kind: "df" | "cycle" | "day" | "type") => filters[kind] ?? [];
  const pages = Math.max(1, Math.ceil(view.filtered.length / PAGE));
  const shown = view.filtered.slice(page * PAGE, page * PAGE + PAGE);
  const organizations = new Set(view.rows.map((r) => r.customers?.code || r.customers?.name).filter(Boolean)).size;
  const payCycles = new Set(
    view.rows
      .map((r) => view.cycle(r))
      .filter((value) => value !== "Not set"),
  ).size;
  const banks = view.rows.filter((r) => r.client_type?.trim().toLowerCase() === "bank").length;

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex items-baseline justify-between px-1">
        <h2 className="text-base font-semibold">My clients <span className="ml-1 text-sm font-normal text-muted-foreground tabular-nums">{q.data ? view.rows.length : ""}</span></h2>
        <span className="text-xs text-muted-foreground">Payroll schedules, dividing factors and salary-slip needs</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        <PageStat
          label="My organizations"
          value={!q.data ? pendingValue : organizations}
          icon={Building2}
          sub="Of the clients assigned to you"
          accent="violet"
        />
        <PageStat
          label="Salary slips"
          value={!q.data ? pendingValue : view.rows.filter((r) => r.salary_slip_required).length}
          icon={MapPin}
          sub="Clients needing slips"
          accent="sky"
        />
        <PageStat
          label="Banks"
          value={!q.data ? pendingValue : banks}
          icon={Landmark}
          sub="Client bifurcation"
          accent="emerald"
          active={active("type").some((value) => value.toLowerCase() === "bank")}
          onClick={() => {
            const bankType = view.byType.find(([key]) => key.toLowerCase() === "bank")?.[0];
            if (bankType) toggleF("type")(bankType);
          }}
        />
        <PageStat
          label="Pay cycles"
          value={!q.data ? pendingValue : payCycles}
          icon={CalendarRange}
          sub="Configured schedules"
          accent="amber"
        />
      </div>
      <div className="grid gap-4 border-y border-border/60 bg-card/45 px-3 py-4 sm:grid-cols-2 sm:px-4 xl:grid-cols-4">
        <Breakdown title="By client type" items={view.byType} active={active("type")} onPick={toggleF("type")} onAll={clearF("type")} />
        <Breakdown title="By dividing factor" items={view.byDf} active={active("df")} onPick={toggleF("df")} onAll={clearF("df")} />
        <Breakdown title="By pay cycle" items={view.byCycle} active={active("cycle")} onPick={toggleF("cycle")} onAll={clearF("cycle")} />
        <Breakdown title="By pay date" items={view.byDay} active={active("day")} onPick={toggleF("day")} onAll={clearF("day")} />
      </div>
      <section className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card/70 shadow-sm sm:rounded-2xl">
        <div className="flex flex-col gap-2 border-b border-border/60 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="flex min-w-0 flex-wrap items-center gap-2"><h2 className="font-display text-base font-semibold">My clients</h2>
            {Object.entries(filters).flatMap(([kind, values]) => values.map((value) => (
              <Badge key={`${kind}-${value}`} variant="secondary" className="cursor-pointer" onClick={() => toggleF(kind as "df" | "cycle" | "day" | "type")(value)}>
                {value} ×
              </Badge>
            )))}
          </div>
          <div className="relative w-full sm:max-w-sm"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="h-10 rounded-xl border-border/60 bg-background pl-9" placeholder="Search client ID or name" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} />
          </div>
        </div>
        <div className="overflow-x-auto">
        <Table className="w-full [&_td]:!whitespace-nowrap [&_td]:![overflow-wrap:normal] [&_td]:![word-break:normal] [&_th]:!whitespace-nowrap">
          <TableHeader className="bg-secondary/50"><TableRow><TableHead className="px-4">Client ID</TableHead><TableHead className="px-4">Client</TableHead><TableHead className="px-4">Organization</TableHead><TableHead className="px-4">Type</TableHead><TableHead className="px-4">Pay cycle</TableHead><TableHead className="px-4">Pay date</TableHead><TableHead className="px-4">Dividing factor</TableHead><TableHead className="px-4">Salary slip</TableHead><TableHead className="px-4">Payroll manager</TableHead></TableRow></TableHeader>
          <TableBody>
            {shown.map((r) => <TableRow key={r.id}>
              <TableCell className="px-4 font-mono text-xs font-semibold"><Link to="/admin/customers/unit-manager" search={{ client: r.code ?? undefined }} className="text-accent hover:underline">{r.code || "—"}</Link></TableCell>
              <TableCell className="px-4 font-semibold"><Link to="/admin/customers/unit-manager" search={{ client: r.code ?? undefined }} className="block max-w-[18rem] truncate text-foreground hover:text-accent hover:underline" title={r.name ?? undefined}>{r.name || "—"}</Link></TableCell>
              <TableCell className="px-4 text-muted-foreground" title={r.customers?.name ?? undefined}><span className="block max-w-[14rem] truncate">{r.customers?.name || "—"}</span></TableCell><TableCell className="truncate px-4" title={view.type(r)}>{view.type(r)}</TableCell><TableCell className="whitespace-nowrap px-4">{view.cycle(r)}</TableCell>
              <TableCell className="whitespace-nowrap px-4">{view.day(r)}</TableCell><TableCell className="px-4 tabular-nums">{view.df(r)}</TableCell><TableCell className="px-4">{r.salary_slip_required == null ? "—" : r.salary_slip_required ? "Yes" : "No"}</TableCell>
              <TableCell className="max-w-[12rem] truncate px-4" title={(r.payroll_manager_id && q.data?.people.get(r.payroll_manager_id)) || undefined}>{(r.payroll_manager_id && q.data?.people.get(r.payroll_manager_id)) || "—"}</TableCell>
            </TableRow>)}
            {!shown.length && <TableRow><TableCell colSpan={9} className="h-28 text-center text-muted-foreground">{q.isError ? "Your clients could not be loaded. Refresh to try again." : !q.data ? "Loading…" : "No clients match this view. Clear the filters or search."}</TableCell></TableRow>}
          </TableBody>
        </Table>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 px-3 py-3 text-sm sm:px-5">
          <span className="text-muted-foreground">Page {page + 1} of {pages} · {view.filtered.length} clients</span>
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      </section>
    </div>
  );
}


const DAY = 86_400_000;
/** Next calendar date (India) on which a monthly pay day falls, from today. */
function nextPayDate(day: number, todayIst: Date) {
  const y = todayIst.getUTCFullYear(), m = todayIst.getUTCMonth(), d = todayIst.getUTCDate();
  const last = (yy: number, mm: number) => new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  const thisMonth = Math.min(day, last(y, m));
  if (thisMonth >= d) return new Date(Date.UTC(y, m, thisMonth));
  return new Date(Date.UTC(y, m + 1, Math.min(day, last(y, m + 1))));
}

/**
 * "Your month" (HR executive right rail, owner 16-Dec): what an HR executive acts on next —
 * upcoming pay dates of their clients, the PF/ESIC due date and client set-up gaps.
 * Reuses the My clients query (same key), so it costs no extra request.
 */
export function HrMonthCard({ due }: { due: { label: string; days: number; wages: string } }) {
  const sessionReady = useHasSupabaseSession();
  const q = useQuery({ queryKey: ["hr-executive-clients"], queryFn: fetchMyClients, staleTime: 60_000, enabled: sessionReady });
  const rows = q.data?.rows ?? [];
  const now = new Date(Date.now() + 330 * 60_000);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const byDate = new Map<number, number>();
  rows.forEach((r) => {
    if (!r.mapping_pay_day) return;
    const t = nextPayDate(r.mapping_pay_day, now).getTime();
    byDate.set(t, (byDate.get(t) ?? 0) + 1);
  });
  const upcoming = [...byDate.entries()].sort((a, b) => a[0] - b[0]).slice(0, 4);
  const gaps = [
    { label: "Dividing factor not set", n: rows.filter((r) => r.dividing_factor == null).length },
    { label: "Pay cycle not set", n: rows.filter((r) => !r.mapping_payroll_window_id).length },
    { label: "Pay date not set", n: rows.filter((r) => !r.mapping_pay_day).length },
    { label: "No payroll manager", n: rows.filter((r) => !r.payroll_manager_id).length },
  ].filter((g) => g.n > 0);
  return (
    <div className="rounded-[24px] bg-card p-4 shadow-sm ring-1 ring-border/50">
      <div className="text-base font-semibold">Your month</div>
      <div className="mt-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Next pay dates</div>
      <ul className="mt-1.5 divide-y divide-border/60">
        {!q.data && <li className="py-2 text-sm text-muted-foreground">Loading…</li>}
        {q.data && !upcoming.length && <li className="py-2 text-sm text-muted-foreground">No pay dates set</li>}
        {upcoming.map(([t, n]) => {
          const days = Math.round((t - today) / DAY);
          return (
            <li key={t} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span className="font-medium">{new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}</span>
              <span className="text-muted-foreground tabular-nums">{n} client{n === 1 ? "" : "s"}</span>
              <span className={days <= 3 ? "text-xs font-semibold text-warning" : "text-xs text-muted-foreground"}>{days === 0 ? "Today" : `in ${days}d`}</span>
            </li>
          );
        })}
      </ul>
      <Link to="/admin/compliance" className="mt-3 flex items-center justify-between rounded-2xl bg-secondary/60 px-3 py-2.5 text-sm hover:bg-secondary">
        <span><span className="font-medium">PF &amp; ESIC</span> <span className="text-muted-foreground">· {due.wages} wages</span></span>
        <span className="tabular-nums"><span className="font-semibold">{due.label}</span> <span className="text-xs text-muted-foreground">· {due.days}d</span></span>
      </Link>
      {gaps.length > 0 && (
        <>
          <div className="mt-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Client set-up to complete</div>
          <ul className="mt-1.5 space-y-1">
            {gaps.map((g) => (
              <li key={g.label} className="flex items-center justify-between text-sm">
                <span>{g.label}</span>
                <span className="rounded-full bg-warning/15 px-2 text-xs font-semibold tabular-nums text-warning">{g.n}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
