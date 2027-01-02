/**
 * Months before December 2026 came over from Pages Payroll. They open on the normal Attendance, Payroll and
 * Invoice pages with the same month selector (owner 2-Jan-2027: no separate tab), view only, exact old figures.
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { supabaseSessionReady } from "@/lib/supabase-ready";

/** First and last old month. Radiant's own sheets start after the last one. */
export const OLD_FROM_YEAR = 2020;
const OLD_LAST = "2026-11";
/** Kept in Radiant's own sheets, with the clients' cards, real bills and invoices. */
const OWN_LISTS: ReadonlySet<string> = new Set(["2026-09"]);

export const ymOf = (year: number, monthIdx: number) => `${year}-${String(monthIdx + 1).padStart(2, "0")}`;
export const isOldMonth = (ym: string) => ym <= OLD_LAST;
/** The list of clients comes from the old records for this month. */
export const isOldList = (year: number, monthIdx: number) => isOldMonth(ymOf(year, monthIdx)) && !OWN_LISTS.has(ymOf(year, monthIdx));

export type OldMonth = { y: number; m: number; start: string; end: string; own: boolean };
export type OldSite = {
  id: string | null; code: string; name: string | null; alias: string | null; org: string | null; state: string | null; start: string; end: string;
  people: number | null; duties: number | null; gross: number | null; net: number | null; bill: number | null; own: boolean;
};
export type OldLine = { id: number; y: number; m: number; code: string | null; name: string | null; post: string | null; shift: string | null; days: Record<string, string>; duty: number; ot: number; doj: string | null };
export type OldClient = { code: string; name: string | null; org: string | null; address?: string | null };
export type OldPayLine = { name: string; amount: number };
export type OldPayslip = {
  id: string; code: string | null; name: string | null; post: string | null; start: string; end: string; duty: number; ot: number;
  gross?: number; ded?: number; net?: number; earnings?: OldPayLine[]; deductions?: OldPayLine[];
  rates?: { rates?: OldPayLine[]; rate?: number; costs?: OldPayLine[]; total_costs?: number } | null;
  ctc?: number | null; fee?: number | null; gst?: string | null; bill?: number | null;
};

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  await supabaseSessionReady();
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw error;
  return data as unknown as T;
}

const DAY = 24 * 60 * 60_000;
export const useOldMonths = (client: string, enabled = true) =>
  useQuery({ queryKey: ["old-client-months", client], enabled, staleTime: 5 * 60_000, queryFn: () => call<OldMonth[]>("old_client_months", { _client: client }) });
export const useOldSites = (year: number, monthIdx: number, what: "attendance" | "payroll" | "invoice") =>
  useQuery({ queryKey: ["old-month-sites", year, monthIdx, what], staleTime: 5 * 60_000, queryFn: () => call<OldSite[]>("old_month_sites", { _year: year, _month: monthIdx + 1, _what: what }) });
export const useOldLines = (client: string, start: string, end: string) =>
  useQuery({ queryKey: ["old-month-lines", client, start, end], staleTime: DAY, queryFn: () => call<{ client: OldClient; lines: OldLine[] }>("old_month_lines", { _client: client, _start: start, _end: end }) });
export const useOldPayslips = (client: string, y: number, m: number, what: "payroll" | "invoice") =>
  useQuery({ queryKey: ["old-month-payslips", client, y, m, what], staleTime: DAY, queryFn: () => call<{ client: OldClient; rows: OldPayslip[] }>("old_month_payslips", { _client: client, _year: y, _month: m, _what: what }) });

/** What one old mark is worth in regular duties; undefined = the line's own total decides (rare codes). */
const WORTH: Record<string, number> = { P: 1, D: 1, DD: 1, WO: 1, "W-Off": 1, PH: 1, PHL: 1, PL: 1, HD: 0.5, HAD: 0.5, X: 0, A: 0, L: 0, W: 0 };
/** The same letters as today's muster. */
const SHOW: Record<string, string> = { D: "P", DD: "P", W: "WO", "W-Off": "WO", HAD: "HD", PHL: "PH", AHL: "PH", PL: "L", X: "", ED: "", "0.5": "" };

export type OldCell = { code: string; ed: number };
export type OldRow = { key: string; code: string; name: string; post: string; doj: string | null; cells: Record<string, OldCell>; p: number; wo: number; ph: number; ed: number; total: number };
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const pad = (n: number) => String(n).padStart(2, "0");

export function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** The days of one line with their worth, so that the whole line always adds up to its old total. */
function lineDays(l: OldLine) {
  const days = Object.entries(l.days).map(([d, mark]) => {
    const [code, extra] = mark.split(",");
    return { date: `${l.y}-${pad(l.m)}-${pad(Number(d))}`, code, ed: Number(extra) || 0, worth: WORTH[code] as number | undefined };
  }).sort((a, b) => a.date.localeCompare(b.date));
  const known = days.reduce((t, d) => t + (d.worth ?? 0), 0);
  const open = days.filter((d) => d.worth === undefined);
  const rest = r4(Number(l.duty) - known);
  if (open.length) for (const d of open) d.worth = rest / open.length;
  else if (Math.abs(rest) > 0.0001) {
    if (known > 0) for (const d of days) d.worth = (d.worth ?? 0) * (Number(l.duty) / known);
    else { const last = [...days].reverse().find((d) => d.code !== "X"); if (last) last.worth = rest; }
  }
  return days;
}

/** The muster of one period: a 21-to-20 sheet takes its days from two calendar months of the old records. */
export function buildOldMuster(lines: OldLine[], start: string, end: string): OldRow[] {
  const rows = new Map<string, OldRow>();
  const seen = new Map<string, number>();
  for (const l of lines) {
    const base = [l.code, l.post, l.shift].join("|");
    const nth = `${base}|${l.y}-${l.m}`;
    const n = (seen.get(nth) ?? 0) + 1;
    seen.set(nth, n);
    const days = lineDays(l).filter((d) => d.date >= start && d.date <= end);
    if (!days.some((d) => d.code !== "X")) continue;
    const key = `${base}|${n}`;
    const row = rows.get(key) ?? { key, code: l.code ?? "", name: l.name ?? "", post: l.post ?? "", doj: l.doj, cells: {}, p: 0, wo: 0, ph: 0, ed: 0, total: 0 };
    for (const d of days) {
      if (d.code === "X" && !d.ed) continue;
      const code = SHOW[d.code] ?? d.code;
      const worth = d.worth ?? 0;
      row.cells[d.date] = { code: code || (worth > 0 ? String(r4(worth)) : ""), ed: d.ed };
      if (code === "WO") row.wo += 1;
      else if (code === "PH") row.ph += worth;
      else row.p += worth;
      row.ed += d.ed;
      row.total += worth + d.ed;
    }
    rows.set(key, row);
  }
  return [...rows.values()].map((r) => ({ ...r, p: r4(r.p), ph: r4(r.ph), ed: r4(r.ed), total: r4(r.total) })).sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
}
