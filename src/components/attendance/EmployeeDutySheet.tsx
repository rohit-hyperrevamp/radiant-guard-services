import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Download, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ListSkeleton } from "@/components/Skeletons";
import { WhyHint } from "@/components/WhyHint";
import { DUTY_COUNT_HELP } from "@/components/contracts/DutyCountSection";
import { getReference } from "@/lib/reference-data";
import { fetchDutyFeed, type DutyCode } from "@/lib/guard-duty-count";
import { buildDutySheets, type DutySheet } from "@/lib/employee-duty-sheet";
import { requestExport } from "@/lib/csv-export";
import { cn } from "@/lib/utils";

type Code = DutyCode & { label?: string | null; color?: string | null; enabled?: boolean };
/** Whole month on one screen: cell sizes are set on the cell itself, over the app's general table padding. */
const DAY = { padding: "4px 0", minWidth: 29, letterSpacing: 0 };
const TOTAL = { padding: "8px 8px" };
const num = (n: number) => String(Math.round(n * 10000) / 10000);
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
const isSun = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;

/** Counter "24 of 26": amber near the end, red once the next duty is OT. */
export function DutyCounter({ regular, base, overtime, className }: { regular: number; base: number | null; overtime: number; className?: string }) {
  const full = base != null && regular >= base - 1e-9;
  const near = base != null && !full && regular >= base - 2;
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums", full ? "bg-red-500/15 text-red-700 dark:text-red-300" : near ? "bg-amber-500/20 text-amber-800 dark:text-amber-300" : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", className)}>
      {num(regular)}{base != null ? ` of ${num(base)}` : ""} regular{overtime > 0 ? ` · ${num(overtime)} OT` : ""}
    </span>
  );
}

function exportSheet(s: DutySheet, person: string) {
  const col = (d: string) => `d_${d}`;
  const rows = s.sites.map((x) => ({
    site: x.code, name: x.name, designation: x.designation,
    ...Object.fromEntries(s.dates.map((d) => { const c = x.cells.get(d); return [col(d), c ? [c.code, c.ot ? `+${num(c.ot)} OT` : ""].filter(Boolean).join(" ") : ""]; })),
    duties: x.duties, regular: x.regular, ot: x.overtime,
  }));
  requestExport({
    filename: `${person} - all sites ${s.start} to ${s.end}`,
    rows: [...rows, { site: "TOTAL", name: "", designation: "", duties: s.duties, regular: s.regular, ot: s.overtime }] as Record<string, unknown>[],
    columns: [
      { key: "site", header: "Site" }, { key: "name", header: "Client" }, { key: "designation", header: "Designation" },
      ...s.dates.map((d) => ({ key: col(d), header: short(d) })),
      { key: "duties", header: "Duties" }, { key: "regular", header: "Regular" }, { key: "ot", header: "OT" },
    ],
  });
}

/** One guard, one month, every site in one sheet: dates across, then duties, regular and OT. Read-only. */
export function EmployeeDutySheet({ candidateId, name, month, onlyUnits }: { candidateId: string; name: string; month: string; onlyUnits?: Set<string> | null }) {
  const q = useQuery({
    queryKey: ["employee-duty-sheet", candidateId, month],
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const [feed, codes] = await Promise.all([fetchDutyFeed([candidateId], `${month}-01`), getReference<Code>("attendanceCodes")]);
      return { sheets: buildDutySheets(feed, candidateId, codes.filter((c) => c.enabled !== false)), codes };
    },
  });
  if (q.isLoading) return <ListSkeleton rows={4} />;
  if (q.error) {
    const denied = /not allowed/i.test(q.error instanceof Error ? q.error.message : "");
    return <p className="rounded-2xl border border-border/70 bg-card px-5 py-10 text-center text-sm text-muted-foreground">{denied ? "This person does not work at any of your sites, so their duties are not shown to you." : "The duties could not be loaded. Check the internet and open the page again."}</p>;
  }
  return <DutySheetView sheets={q.data?.sheets ?? []} codes={q.data?.codes ?? []} name={name} onlyUnits={onlyUnits} />;
}

export function DutySheetView({ sheets, codes, name, onlyUnits }: { sheets: DutySheet[]; codes: Code[]; name: string; onlyUnits?: Set<string> | null }) {
  const meta = new Map(codes.map((c) => [c.code, c]));
  if (!sheets.length) return <p className="rounded-2xl border border-dashed border-border/70 bg-card/60 px-5 py-12 text-center text-sm text-muted-foreground">No attendance is marked for this month yet.</p>;
  return (
    <div className="space-y-4">
      {sheets.map((s) => (
        <section key={`${s.start}|${s.end}`} className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm" aria-label={`Duties ${short(s.start)} to ${short(s.end)}`}>
          <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/60 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                {short(s.start)} to {short(s.end)} · {s.sites.length} site{s.sites.length === 1 ? "" : "s"} · {num(s.duties)} duties
                <DutyCounter regular={s.regular} base={s.base} overtime={s.overtime} />
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {s.together ? (s.sites.length > 1 ? "Salary counts all these sites together." : "One site this month, counted up to the number chosen on the contract.") : s.sites.length > 1 ? "Salary counts each site on its own today." : "One site this month."}
                {s.preview ? <> If counted together: <b className="text-foreground">{num(s.preview.regular)} regular + {num(s.preview.overtime)} OT</b>.</> : null}
                {s.sundays.length ? <> 5th Sunday paid as P: {s.sundays.map(short).join(", ")}.</> : null}
                {s.usedElsewhere ? <> {num(s.usedElsewhere)} regular duties at a site that does not count together are taken from his number first.</> : null}
                <WhyHint why={DUTY_COUNT_HELP.guard} glyph="i" />
              </p>
            </div>
            <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5 text-xs" onClick={() => exportSheet(s, name)}><Download className="h-3.5 w-3.5" /> Download</Button>
          </header>
          {s.doubleDays.length ? (
            <p className="border-b border-border/60 bg-red-500/10 px-4 py-2 text-xs text-red-700 dark:text-red-300">
              Two duties on the same day: {s.doubleDays.map((d) => `${short(d.date)} (${d.sites.join(" + ")})`).join(", ")}. Check that both are right.
            </p>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-max min-w-full border-separate border-spacing-0 text-xs">
              <thead>
                <tr className="text-muted-foreground">
                  <th scope="col" className="sticky left-0 z-10 min-w-[9.5rem] border-b border-border/60 bg-card px-3 py-2 text-left font-medium sm:min-w-[15rem]">Site</th>
                  {["Duties", "Regular", "OT"].map((h) => <th key={h} scope="col" style={TOTAL} className="border-b border-border/60 py-2 text-right font-semibold text-foreground">{h}</th>)}
                  {s.dates.map((d) => (
                    <th key={d} scope="col" style={DAY} className={cn("border-b border-border/60 text-center font-medium tabular-nums", isSun(d) && "text-teal-700 dark:text-teal-300")} title={short(d)}>
                      <span className="block text-[9px] leading-none">{new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "narrow", timeZone: "UTC" })}</span>{Number(d.slice(8))}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.sites.map((x) => {
                  const link = !onlyUnits || onlyUnits.has(x.unitId);
                  return (
                    <tr key={x.unitId}>
                      <th scope="row" className="sticky left-0 z-10 max-w-[9.5rem] border-b border-border/40 bg-card px-3 py-2 text-left font-normal sm:max-w-[13rem]">
                        <span className="flex items-center gap-1.5">
                          {link ? (
                            <Link to="/admin/attendance/$unitId" params={{ unitId: x.unitId }} search={{ month: Number(s.end.slice(5, 7)) - 1, year: Number(s.end.slice(0, 4)), start: s.start, end: s.end }} className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-2 hover:underline" title="Open this client's sheet">
                              {x.code}<ExternalLink className="h-3 w-3" />
                            </Link>
                          ) : <span className="font-semibold">{x.code}</span>}
                          {x.isMain && s.sites.length > 1 ? <span className="rounded-full bg-emerald-500/15 px-1.5 py-px text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">Main</span> : null}
                        </span>
                        <span className="block truncate text-[11px] text-muted-foreground" title={`${x.name}${x.designation ? ` · ${x.designation}` : ""}`}>{x.name}</span>
                      </th>
                      <td style={TOTAL} className="border-b border-border/40 text-right font-semibold tabular-nums">{num(x.duties)}</td>
                      <td style={TOTAL} className="border-b border-border/40 text-right tabular-nums text-emerald-700 dark:text-emerald-300">{num(x.regular)}</td>
                      <td style={TOTAL} className="border-b border-border/40 text-right tabular-nums text-violet-700 dark:text-violet-300">{num(x.overtime)}</td>
                      {s.dates.map((d) => {
                        const c = x.cells.get(d);
                        const color = c ? meta.get(c.code)?.color : null;
                        return (
                          <td key={d} style={DAY} className={cn("border-b border-border/40 text-center", isSun(d) && "bg-teal-500/5")}>
                            {c ? (
                              <span className={cn("inline-flex flex-col items-center justify-center rounded-md text-[10px] font-bold leading-none", c.double && "ring-2 ring-red-500")} style={{ width: 25, height: 27, ...(color ? { backgroundColor: `${color}1f`, color } : {}) }}
                                title={`${short(d)}: ${c.code ? meta.get(c.code)?.label ?? c.code : "Extra duty only"}${c.ot ? ` + ${num(c.ot)} OT` : ""}${c.double ? " · also on duty at another site" : ""}`}>
                                {c.code || ""}{c.ot ? <span className="text-[9px] font-semibold text-violet-700 dark:text-violet-300">+{num(c.ot)}</span> : null}
                              </span>
                            ) : <span className="text-muted-foreground/40">·</span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="font-bold text-foreground">
                  <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-2.5 text-left">All sites</th>
                  <td style={TOTAL} className="text-right tabular-nums">{num(s.duties)}</td>
                  <td style={TOTAL} className="text-right tabular-nums">{num(s.regular)}</td>
                  <td style={TOTAL} className="text-right tabular-nums">{num(s.overtime)}</td>
                  <td colSpan={s.dates.length} />
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
