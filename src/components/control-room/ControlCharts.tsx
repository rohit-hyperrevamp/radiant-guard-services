import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { countWord, fetchCharts, fetchClientVisits } from "@/lib/deployments";
import { pollMs } from "@/lib/device-perf";
import { errorText } from "@/lib/form-copy";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

/** Two series only, checked for colour-blind readers in light and dark. */
export const VISIT_COLOR = "bg-[#1677f2] dark:bg-[#3b8df5]";
export const MEET_COLOR = "bg-[#2f9e4f]";
type Part = { label: string; value: number; tone: string };
type Column = { key: string; label: string; title: string; parts: Part[]; note?: string };
const short = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

function ChartCard({ title, text, children, legend }: { title: string; text: string; children: ReactNode; legend?: Array<[string, string]> }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col rounded-[var(--r-card)] bg-card p-4 shadow-sm sm:p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="text-[13px] text-muted-foreground">{text}</p>
      {legend && <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground">{legend.map(([l, c]) => <span key={l} className="inline-flex items-center gap-1.5"><span className={cn("h-2.5 w-2.5 rounded-full", c)} />{l}</span>)}</p>}
      <div className="mt-4 flex min-w-0 flex-1 flex-col justify-center">{children}</div>
    </section>
  );
}

/** Stacked columns. Point at, tap or tab to a column to read it; the last one is read first. */
function Columns({ data, unit }: { data: Column[]; unit: string }) {
  const [on, setOn] = useState<number | null>(null);
  const sum = (c: Column) => c.parts.reduce((n, p) => n + p.value, 0);
  const max = Math.max(1, ...data.map(sum));
  const now = data[on ?? data.length - 1];
  if (!now) return null;
  return (
    <div onMouseLeave={() => setOn(null)}>
      <p className="mb-3 flex min-h-10 flex-wrap items-baseline gap-x-2 text-[13px]" aria-live="polite"><span className="text-2xl font-semibold tabular-nums">{sum(now)}</span><span className="text-muted-foreground">{unit}, {now.title}{now.note ? ` (${now.note})` : ""}</span></p>
      <div className="flex h-36 items-end gap-1 border-b border-border sm:gap-1.5">
        {data.map((c, i) => (
          <button key={c.key} type="button" data-panel="true" aria-label={`${c.title}: ${sum(c)} ${unit}${c.note ? `, ${c.note}` : ""}`} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onClick={() => setOn(i)}
            className={cn("flex h-full min-w-0 flex-1 flex-col justify-end rounded-t-md transition-opacity", on != null && on !== i && "opacity-45")}>
            <span className="mx-auto flex w-full max-w-7 flex-col gap-[2px] overflow-hidden rounded-t-[4px]" style={{ height: `${(100 * sum(c)) / max}%` }}>
              {c.parts.filter((p) => p.value > 0).map((p) => <span key={p.label} className={cn("min-h-[3px] w-full", p.tone)} style={{ flexGrow: p.value, flexBasis: 0 }} />)}
            </span>
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex gap-1 text-[11px] text-muted-foreground sm:gap-1.5" aria-hidden>{data.map((c, i) => <span key={c.key} className="min-w-0 flex-1 whitespace-nowrap text-center">{(data.length - 1 - i) % (data.length > 8 ? 3 : 2) === 0 ? c.label : ""}</span>)}</div>
    </div>
  );
}

/** The dashboard's graphs: duty started per day, visits per week, clients reached this week, who visited most. */
export function ControlCharts() {
  const ready = useHasSupabaseSession();
  const q = useQuery({ queryKey: ["control-charts"], enabled: ready, staleTime: 60_000, refetchInterval: () => pollMs(300_000), queryFn: fetchCharts });
  // Same request as the client list below, so both always show the same numbers.
  const all = { week: null, show: "all" as const, state: "", district: "", search: "", page: 1 };
  const cv = useQuery({ queryKey: ["control-client-visits", null, "all", "", "", "", 1], enabled: ready, staleTime: 60_000, queryFn: () => fetchClientVisits(all) });
  if (q.isLoading) return <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-72 animate-pulse rounded-[var(--r-card)] bg-card" />)}</div>;
  if (!q.data) return q.error ? <p role="alert" className="rounded-2xl bg-card p-4 text-sm text-destructive">{errorText(q.error, "The graphs could not load.")}</p> : null;
  const { days, weeks, top } = q.data;
  const best = Math.max(1, ...top.map((x) => x.visits + x.meetings));
  const both: Array<[string, string]> = [["Site visits", VISIT_COLOR], ["Client meetings", MEET_COLOR]];
  const c = cv.data;
  const reach = c ? [{ label: "Reached this week", n: c.clients - c.none, tone: VISIT_COLOR }, { label: "No visit yet", n: c.none, tone: "bg-foreground/15" }] : [];
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <ChartCard title="Duty started in the app" text="Last 14 days, everyone you can see">
        <Columns unit="people started duty" data={days.map((d) => ({ key: d.d, label: short(d.d), title: short(d.d), note: `${d.guard} guards, ${d.field_officer} officers, ${d.driver} drivers, ${d.others} office`,
          parts: [{ label: "People", value: d.guard + d.field_officer + d.driver + d.others, tone: VISIT_COLOR }] }))} />
      </ChartCard>
      <ChartCard title="Visits every week" text="Last 8 weeks, Monday to Sunday" legend={both}>
        <Columns unit="visits" data={weeks.map((w, i) => ({ key: w.w, label: short(w.w), title: i === weeks.length - 1 ? "this week" : `week of ${short(w.w)}`, note: `${countWord(w.visits, "site visit")}, ${countWord(w.meetings, "client meeting")}`,
          parts: [{ label: "Client meetings", value: w.meetings, tone: MEET_COLOR }, { label: "Site visits", value: w.visits, tone: VISIT_COLOR }] }))} />
      </ChartCard>
      <ChartCard title="Clients reached this week" text="Active clients with a site visit or a client meeting">
        {!c ? <p className="text-sm text-muted-foreground">{cv.error ? errorText(cv.error, "The clients could not load.") : "Loading…"}</p> : <>
          <p className="text-3xl font-semibold tabular-nums">{(c.clients - c.none).toLocaleString("en-IN")} <span className="text-base font-normal text-muted-foreground">of {c.clients.toLocaleString("en-IN")} clients</span></p>
          <div className="mt-3 flex h-4 gap-[2px] overflow-hidden rounded-full" aria-hidden>{reach.filter((x) => x.n > 0).map((x) => <span key={x.label} className={cn("min-w-1.5", x.tone)} style={{ flexGrow: x.n, flexBasis: 0 }} />)}</div>
          <dl className="mt-4 grid grid-cols-3 gap-2">{([["Client met", c.met], ["Site visited", c.visited], ["No visit yet", c.none]] as const).map(([l, n]) => <div key={l} className="rounded-2xl bg-muted px-3 py-2"><dd className="text-xl font-semibold tabular-nums">{n.toLocaleString("en-IN")}</dd><dt className="text-[12px] text-muted-foreground">{l}</dt></div>)}</dl></>}
      </ChartCard>
      <ChartCard title="Most visits this week" text="Finished site visits and client meetings" legend={top.length ? both : undefined}>
        {top.length ? <ul className="space-y-3">{top.map((x) => (
          <li key={x.code ?? x.name}><p className="flex justify-between gap-3 text-[13px]"><span className="min-w-0 truncate font-medium">{x.name} <span className="font-normal text-muted-foreground">{x.code}</span></span><span className="shrink-0 tabular-nums text-muted-foreground">{countWord(x.visits, "visit")}, {countWord(x.meetings, "meeting")}</span></p>
            <div className="mt-1 flex h-2.5 gap-[2px] overflow-hidden rounded-r-[4px]" style={{ width: `${(100 * (x.visits + x.meetings)) / best}%` }} aria-hidden>{x.visits > 0 && <span className={VISIT_COLOR} style={{ flex: x.visits }} />}{x.meetings > 0 && <span className={MEET_COLOR} style={{ flex: x.meetings }} />}</div></li>))}</ul>
          : <p className="py-10 text-center text-sm text-muted-foreground">No finished visit this week yet.</p>}
      </ChartCard>
    </div>
  );
}
