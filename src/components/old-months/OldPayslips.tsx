import { useDeferredValue, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { PageSkeleton } from "@/components/Skeletons";
import { RegisterCard, RegisterNameCell, RegisterSearch } from "@/components/RegisterCard";
import { MONTHS, money, num, OldMonthBar, prettyDate } from "@/components/old-months/OldMonthBar";
import { useOldPayslips, type OldMonth, type OldPayLine, type OldPayslip } from "@/lib/old-months";
import { downloadCsv } from "@/lib/csv-export";
import { matchesSearch } from "@/lib/search-match";
import { useCurrentPermissions } from "@/lib/rbac";
import { errorText } from "@/lib/form-copy";

type Col = { key: keyof OldPayslip; label: string; duty?: boolean };
const DUTY: Col[] = [{ key: "duty", label: "Duties", duty: true }, { key: "ot", label: "Extra duty", duty: true }];
const COLS: Record<"payroll" | "invoice", Col[]> = {
  payroll: [...DUTY, { key: "gross", label: "Gross" }, { key: "ded", label: "Deductions" }, { key: "net", label: "Net pay" }],
  invoice: [...DUTY, { key: "ctc", label: "CTC" }, { key: "fee", label: "Service charge" }, { key: "bill", label: "Bill with GST" }],
};

/** Payroll or Invoice of one client for a month before December 2026: the old figures exactly, view only. */
export function OldPayslips({ client, month, months, what }: { client: string; month: OldMonth; months: OldMonth[]; what: "payroll" | "invoice" }) {
  const navigate = useNavigate();
  const { canExport } = useCurrentPermissions();
  const { data, error, isPending, refetch } = useOldPayslips(client, month.y, month.m, what);
  const [q, setQ] = useState("");
  const term = useDeferredValue(q);
  const [open, setOpen] = useState<OldPayslip | null>(null);
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const shown = useMemo(() => rows.filter((r) => matchesSearch(term, [r.name, r.code, r.post])), [rows, term]);
  const cols = COLS[what].filter((c) => !c.duty || rows.some((r) => Number(r[c.key])));
  const sum = (k: keyof OldPayslip) => rows.reduce((t, r) => t + Number(r[k] || 0), 0);
  const show = (c: Col, v: unknown) => (v == null ? "—" : c.duty ? num(v) : money(v));
  const blank = isPending || (!!error && !data);
  const title = `${MONTHS[month.m - 1]} ${month.y}`;
  const cl = data?.client;
  const stats = cols.filter((c) => !c.duty);
  return (
    <div className="space-y-4" data-old-payslips>
      <PageHeader title={cl?.name || cl?.org || (what === "payroll" ? "Payroll" : "Invoice")} description={`${cl?.code ?? ""} · ${title} (${prettyDate(month.start)} to ${prettyDate(month.end)})`}
        crumbs={[{ label: what === "payroll" ? "Payroll" : "Invoice", to: `/admin/${what}` }, { label: title }]}
        kpis={<><PageStat label="Employees" value={blank ? "—" : new Set(rows.map((r) => r.code)).size.toLocaleString("en-IN")} sub={title} />{stats.map((c) => <PageStat key={c.key} label={c.label} value={blank ? "—" : `₹${money(sum(c.key))}`} />)}</>} />
      <OldMonthBar page={what} client={client} year={month.y} monthIdx={month.m - 1} months={months}
        onMonth={(y, m) => {
          const at = months.find((x) => x.y === y && x.m === m + 1);
          if (at) void navigate({ to: `/admin/${what}/$unitId` as "/admin/payroll/$unitId", params: { unitId: client }, search: { start: at.start, end: at.end }, replace: true });
          // A month of Radiant's own sheets: its dates come from the client's contract, which the attendance sheet knows.
          else void navigate({ to: "/admin/attendance/$unitId", params: { unitId: client }, search: { year: y, month: m } as never });
        }} />
      <RegisterCard title={what === "payroll" ? "Salary sheet" : "Invoice working"} subtitle={title}
        actions={canExport(what) ? <Button variant="outline" size="sm" disabled={!rows.length} onClick={() => downloadCsv(`${what === "payroll" ? "Payroll" : "Invoice"}_${cl?.code}_${title.replace(" ", "_")}`, rows as unknown as Record<string, unknown>[], [{ key: "code", header: "Emp ID" }, { key: "name", header: "Employee" }, { key: "post", header: "Designation" }, ...cols.map((c) => ({ key: c.key, header: c.label }))])}><Download className="mr-1.5 h-4 w-4" />Export</Button> : undefined}
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search name or employee ID" />} count={isPending ? undefined : `${shown.length} ${shown.length === 1 ? "line" : "lines"}`}>
        {isPending ? <PageSkeleton /> : error ? <div role="alert" className="p-6 text-sm">{errorText(error, "This month did not load.")} <button type="button" className="underline" onClick={() => void refetch()}>Try again</button></div> : (
          <table className="ios-table w-full text-sm">
            <thead><tr><th>Employee</th><th>Designation</th>{cols.map((c) => <th key={c.key} className="text-right">{c.label}</th>)}</tr></thead>
            <tbody>
              {shown.length === 0 && <tr><td colSpan={2 + cols.length} className="p-6 text-center text-muted-foreground">{rows.length ? "Nothing found. Try another name or ID." : "No payslips in this month."}</td></tr>}
              {shown.map((r) => (
                <tr key={r.id} tabIndex={0} className="cursor-pointer" onClick={() => setOpen(r)} onKeyDown={(e) => { if (e.key === "Enter") setOpen(r); }}>
                  <td data-label="Employee"><RegisterNameCell name={r.name ?? ""} secondary={r.code} /></td>
                  <td data-label="Designation">{r.post}</td>
                  {cols.map((c) => <td key={c.key} data-label={c.label} className="text-right tabular-nums">{show(c, r[c.key])}</td>)}
                </tr>
              ))}
              {rows.length > 1 && shown.length === rows.length && <tr className="font-semibold"><td data-label="Employee">Total</td><td data-label="Designation" />{cols.map((c) => <td key={c.key} data-label={c.label} className="text-right tabular-nums">{show(c, sum(c.key))}</td>)}</tr>}
            </tbody>
          </table>
        )}
      </RegisterCard>
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-w-2xl sm:max-w-2xl">{open && <Slip r={open} title={title} client={[cl?.code, cl?.name].filter(Boolean).join(" · ")} />}</DialogContent>
      </Dialog>
    </div>
  );
}

function Lines({ title, list, total, totalLabel = "Total" }: { title: string; list?: OldPayLine[] | null; total?: number; totalLabel?: string }) {
  const shown = (list ?? []).filter((x) => x.amount);
  if (!shown.length && !total) return null;
  return (
    <div>
      <h3 className="mb-1.5 text-sm font-medium">{title}</h3>
      {shown.map((x, i) => <div key={i} className="flex justify-between gap-3 py-0.5 text-sm"><span className="min-w-0 break-words text-muted-foreground">{x.name}</span><span className="tabular-nums">{money(x.amount)}</span></div>)}
      {total != null && <div className="mt-1.5 flex justify-between border-t border-border pt-1.5 text-sm font-medium"><span>{totalLabel}</span><span className="tabular-nums">{money(total)}</span></div>}
    </div>
  );
}

function Slip({ r, title, client }: { r: OldPayslip; title: string; client: string }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{r.name} ({r.code})</DialogTitle>
        <DialogDescription>{title} · {client} · {r.post}{Number(r.duty) ? ` · ${num(r.duty)} duties` : ""}{Number(r.ot) ? `, ${num(r.ot)} extra` : ""}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        <Lines title="Earnings" list={r.earnings} total={r.gross} totalLabel="Gross" />
        <Lines title="Deductions" list={r.deductions} total={r.ded} />
        {r.rates && <Lines title="Monthly salary rate" list={r.rates.rates} total={r.rates.rate || undefined} />}
        {r.rates && <Lines title="Employer cost" list={r.rates.costs} total={r.rates.total_costs || undefined} />}
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-3 font-medium">
        <span>{r.bill ? `Bill amount (GST ${r.gst || "none"}): ₹${money(r.bill)}` : ""}</span>
        {r.net != null && <span>Net pay ₹{money(r.net)}</span>}
      </div>
    </>
  );
}
