import { useDeferredValue, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageSkeleton } from "@/components/Skeletons";
import { RegisterSearch } from "@/components/RegisterCard";
import { MONTHS, num, OldMonthBar, prettyDate } from "@/components/old-months/OldMonthBar";
import { buildOldMuster, datesBetween, useOldLines, type OldMonth } from "@/lib/old-months";
import { MUSTER_LEGEND, WEEKDAYS } from "@/lib/muster-prefill";
import { requestExport } from "@/lib/csv-export";
import { pageElementHtml, printDocument } from "@/lib/print-document";
import { matchesSearch } from "@/lib/search-match";
import { useCurrentPermissions } from "@/lib/rbac";
import { errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";

const box = "border border-slate-400 align-middle";
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

/** The muster roll of a month before December 2026: the same sheet as today's, filled from the old records, view only. */
export function OldMuster({ client, month, months }: { client: string; month: OldMonth; months: OldMonth[] }) {
  const navigate = useNavigate();
  const { canExport } = useCurrentPermissions();
  const { data, error, isPending, refetch } = useOldLines(client, month.start, month.end);
  const [q, setQ] = useState("");
  const term = useDeferredValue(q);
  const dates = useMemo(() => datesBetween(month.start, month.end), [month.start, month.end]);
  const rows = useMemo(() => buildOldMuster(data?.lines ?? [], month.start, month.end), [data, month.start, month.end]);
  const shown = useMemo(() => rows.filter((r) => matchesSearch(term, [r.name, r.code, r.post])), [rows, term]);
  const sum = (k: "p" | "wo" | "ed" | "ph" | "total") => rows.reduce((t, r) => t + r[k], 0);
  const monthIdx = month.m - 1;
  const title = `${MONTHS[monthIdx]} ${month.y}`;
  const c = data?.client;

  const exportSheet = () => {
    const out: Record<string, unknown>[] = [];
    rows.forEach((r, i) => {
      const reg: Record<string, unknown> = { sl: i + 1, emp_id: r.code, name: r.name, post: r.post, row: "Regular duty", p: r.p, wo: r.wo, ed: r.ed, ph: r.ph, total: r.total };
      const ed: Record<string, unknown> = { emp_id: r.code, name: r.name, post: r.post, row: "OT / ED (duties)" };
      for (const d of dates) { reg[d] = r.cells[d]?.code ?? ""; ed[d] = r.cells[d]?.ed || ""; }
      out.push(reg);
      if (r.ed) out.push(ed);
    });
    requestExport({
      filename: `Attendance_${c?.code ?? "site"}_${MONTHS[monthIdx]}_${month.y}`, rows: out,
      columns: [["sl", "Sl. No."], ["emp_id", "Emp ID"], ["name", "Employee Name"], ["post", "Designation"], ["row", "Row"], ...dates.map((d) => [d, `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}`]), ["p", "P Days"], ["wo", "WO Days"], ["ed", "ED Days"], ["ph", "PH Days"], ["total", "Total Paid Days"]].map(([key, header]) => ({ key, header })),
      extraOptions: [{ key: "print", title: "Print", desc: "Print this muster page", placement: "end", icon: "print", run: () => {
        const sheet = document.getElementById("old-muster-print");
        if (sheet) void printDocument("Muster roll", () => pageElementHtml(sheet, `Muster roll ${c?.code ?? ""} ${month.start} to ${month.end}`, "A4 landscape"));
      } }],
    });
  };

  return (
    <div className="space-y-3 px-0 py-2 sm:space-y-4 sm:px-6 sm:py-6" data-old-muster>
      <OldMonthBar page="attendance" client={client} year={month.y} monthIdx={monthIdx} months={months}
        onMonth={(y, m) => void navigate({ to: "/admin/attendance/$unitId", params: { unitId: client }, search: { year: y, month: m } as never, replace: true })}>
        {canExport("attendance") && <Button variant="outline" className="h-10 rounded-xl" disabled={!rows.length} onClick={exportSheet}><Download className="h-4 w-4" /><span className="max-sm:hidden">Export</span></Button>}
      </OldMonthBar>
      {isPending ? <PageSkeleton /> : error ? (
        <div role="alert" className="rounded-xl bg-card p-6 text-sm">{errorText(error, "This sheet did not load.")} <button type="button" className="underline" onClick={() => void refetch()}>Try again</button></div>
      ) : (
        <>
          <RegisterSearch value={q} onChange={setQ} placeholder="Search employees" className="print:hidden" />
          <div id="old-muster-print" className="paper-light rounded-xl border border-border/60 bg-white p-3 text-[11px] text-slate-900 shadow-sm sm:p-6">
            <div className="text-center">
              <div className="text-base font-bold">Form XVI</div>
              <div className="text-[10px] italic">[ See Rule 78 (1) (a) (i) ]</div>
              <div className="mt-1 text-sm font-bold tracking-wide">MUSTER ROLL</div>
            </div>
            <div className="mt-3 grid border border-slate-400 sm:grid-cols-2">
              <div className="border-b border-slate-400 p-2 sm:border-b-0 sm:border-r">
                <div className="font-semibold">Name And Address Of Service Provider :</div>
                <div className="mt-1 font-bold">Radiant Guard Services Pvt. Ltd.</div>
                <div className="text-slate-700">Office No. 818, 8th Floor, Clover Hills Plaza, NIBM Road, Pune. 411048</div>
              </div>
              <div className="p-2">
                <div className="font-semibold">Name and Address of Principal Employer :</div>
                <div className="mt-1 font-bold">{[c?.name ?? c?.org, c?.code].filter(Boolean).join(" - ")}</div>
                {c?.address && <div className="text-slate-700">{c.address}</div>}
                <div className="mt-3 font-semibold">For the month of {title}</div>
                <div className="text-slate-700">Period: {prettyDate(month.start)} – {prettyDate(month.end)}</div>
              </div>
            </div>
            <div className="mt-2 min-w-0 w-full overflow-x-auto overscroll-x-contain">
              <table className="w-full min-w-[900px] border-collapse border border-slate-400 text-center text-[10px]">
                <thead className="bg-slate-100">
                  <tr>
                    {["Sl. No.", "Emp ID", "Employee Name", "Designation", "DOJ", "Line"].map((h) => <th key={h} className={cn(box, "p-1", /Name|Desig/.test(h) && "text-left")}>{h}</th>)}
                    {dates.map((d, i) => (
                      <th key={d} className={cn(box, "p-0.5 text-[9px] font-medium", (i === 0 || d.endsWith("-01")) && "border-l-2 border-l-slate-600")} style={{ minWidth: 18 }} title={d}>
                        {(i === 0 || d.endsWith("-01")) && <div className="text-[7px] font-bold uppercase leading-none text-slate-600">{MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}</div>}
                        {Number(d.slice(8))}
                        <div className={cn("text-[7px] leading-none", weekday(d) === 0 && "font-bold text-slate-900")}>{WEEKDAYS[weekday(d)].slice(0, 2)}</div>
                      </th>
                    ))}
                    {["P Days", "WO Days", "ED Days", "PH Days", "Total Paid Days"].map((h) => <th key={h} className={cn(box, "p-1")}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {shown.length === 0 && <tr><td colSpan={11 + dates.length} className="p-6 text-slate-500">{rows.length ? "Nobody by that name or ID on this sheet." : "No attendance was entered for this month."}</td></tr>}
                  {shown.flatMap((r, i) => [
                    <tr key={r.key}>
                      <td className={cn(box, "p-1 font-medium")} rowSpan={2}>{i + 1}</td>
                      <td className={cn(box, "p-1")} rowSpan={2}>{r.code}</td>
                      <td className={cn(box, "p-1 text-left font-medium")} rowSpan={2}>{r.name}</td>
                      <td className={cn(box, "p-1 text-left")} rowSpan={2}>{r.post}</td>
                      <td className={cn(box, "whitespace-nowrap p-1")} rowSpan={2}>{r.doj ? r.doj.split("-").reverse().join("/") : ""}</td>
                      <td className={cn(box, "whitespace-nowrap px-0.5 text-[8px] text-slate-600")}>Regular</td>
                      {dates.map((d) => { const code = r.cells[d]?.code ?? ""; return <td key={d} className={cn(box, "p-0.5 text-[10px] font-semibold", code === "A" && "bg-rose-100 text-rose-800", code === "WO" && "bg-slate-200 text-slate-700", code === "HD" && "bg-amber-100 text-amber-800", code === "PH" && "bg-violet-100 text-violet-800")}>{code}</td>; })}
                      <td className={cn(box, "p-1 font-semibold")} rowSpan={2}>{num(r.p)}</td>
                      <td className={cn(box, "p-1 font-semibold")} rowSpan={2}>{num(r.wo)}</td>
                      <td className={cn(box, "p-1 font-semibold")} rowSpan={2}>{num(r.ed)}</td>
                      <td className={cn(box, "p-1 font-semibold")} rowSpan={2}>{num(r.ph)}</td>
                      <td className={cn(box, "p-1 font-semibold")} rowSpan={2}>{num(r.total)}</td>
                    </tr>,
                    <tr key={`${r.key}-ed`}>
                      <td className={cn(box, "whitespace-nowrap px-0.5 text-[8px] text-slate-600")}>OT/ED</td>
                      {dates.map((d) => <td key={d} className={cn(box, "p-0.5 text-[9px] font-semibold text-amber-700")}>{r.cells[d]?.ed ? num(r.cells[d].ed) : ""}</td>)}
                    </tr>,
                  ])}
                  {rows.length > 0 && shown.length === rows.length && (
                    <tr className="bg-slate-100 font-bold">
                      <td className={cn(box, "p-1 text-right")} colSpan={6 + dates.length}>Total</td>
                      {(["p", "wo", "ed", "ph", "total"] as const).map((k) => <td key={k} className={cn(box, "p-1")}>{num(sum(k))}</td>)}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-3 text-[10px] leading-relaxed text-slate-700">
              <div className="font-semibold">{MUSTER_LEGEND.join("  |  ")}</div>
              <div>The OT/ED line is in duties: 1 = one extra duty, 0.5 = half a duty.</div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
