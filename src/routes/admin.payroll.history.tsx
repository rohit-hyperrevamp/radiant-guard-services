import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState, type ReactNode } from "react";
import { ArrowLeft, Download } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSessionState } from "@/lib/use-session-state";
import { useCurrentPermissions } from "@/lib/rbac";
import { toast } from "sonner";
import { downloadCsv } from "@/lib/csv-export";
import { errorText } from "@/lib/form-copy";
import { archiveSearch, contractRoles, monthName, recordLines, RECORD_KINDS } from "@/lib/pages-archive";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { cn } from "@/lib/utils";
import { openFileInViewer } from "@/components/FileViewer";

export const Route = createFileRoute("/admin/payroll/history")({
  head: () => ({
    meta: [
      { title: "Old records (Pages Payroll) | Radiant" },
      { name: "description", content: "Old payslips, attendance and records copied from Pages Payroll. View only." },
      { property: "og:title", content: "Old records | Radiant" },
      { property: "og:description", content: "Old payslips, attendance and records by client, month and employee." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OldRecords,
});

type Line = { name: string; amount: number };
type Rates = { rates?: Line[]; rate?: number; costs?: Line[]; total_costs?: number };
type Bill = { ctc: number | null; service_charge: number | null; gst: string | null; grand_total: number };
type Payslip = {
  id: string; client_code: string | null; client_name: string | null; employee_code: string | null; employee_name: string | null;
  designation_name: string | null; period_start: string | null; period_end: string | null; duty: number; ot: number; gross: number;
  total_deductions: number; net_pay: number; earnings: Line[]; deductions: Line[]; rates: Rates | null; bill: Bill | null;
};
type Attendance = {
  id: number; client_code: string | null; client_name: string | null; employee_code: string | null; employee_name: string | null;
  designation_name: string | null; shift_name: string | null; days: Record<string, string>; duty: number; ot: number; ot_hours: number; reliever: number; total: number;
};
type OldRecord = {
  id: number; kind: string; employee_code: string | null; client_code: string | null; name: string | null; record_date: string | null;
  title: string | null; amount: number | null; status: string | null; details: Record<string, unknown>; file_path: string | null;
};

const PAGE = 100;
const inr = (n: unknown) => Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: Math.round(Number(n || 0) * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 });
const date = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");
const PERSON = ["client_code", "client_name", "employee_code", "employee_name"];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const table = (name: string) => (supabase.from as any)(name);
/** Every word must be found somewhere in the line. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withSearch(qb: any, q: string, cols: string[]) {
  for (const w of archiveSearch(q).split(" ").filter(Boolean)) qb = qb.or(cols.map((c) => `${c}.ilike.%${w}%`).join(","));
  return qb;
}

function useMonths(what: "payslips" | "attendance", enabled: boolean) {
  return useQuery({
    queryKey: ["pages-archive-months", what],
    enabled,
    staleTime: 60 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("pages_archive_months" as never, { _what: what } as never);
      if (error) throw error;
      return ((data ?? []) as unknown as { y: number; m: number }[]).map((r) => `${r.y}-${String(r.m).padStart(2, "0")}`);
    },
  });
}

function OldRecords() {
  const { can, canExplicit, isSuperAdmin, canExport } = useCurrentPermissions();
  const mobile = useMobileApp();
  const payroll = isSuperAdmin || can("payroll");
  const kinds = RECORD_KINDS.filter((k) => isSuperAdmin || (k.module === "inventory_cost" ? canExplicit("inventory", "view_costs") : can(k.module)));
  const [tab, setTab] = useSessionState<"payslips" | "attendance" | "records">("old-records.tab", "payslips");
  const view = payroll ? tab : "records";
  const [month, setMonth] = useSessionState("old-records.month", "");
  const [kindKey, setKind] = useSessionState("old-records.kind", "contract");
  const [q, setQ] = useSessionState("old-records.q", "");
  const [page, setPage] = useSessionState("old-records.page", 0);
  const term = useDeferredValue(q);
  const [open, setOpen] = useState<{ payslip?: Payslip; attendance?: Attendance; record?: OldRecord } | null>(null);
  const kind = kinds.find((k) => k.key === kindKey) ?? kinds[0];
  const months = useMonths(view === "attendance" ? "attendance" : "payslips", view !== "records");
  const list = months.data ?? [];
  const period = list.includes(month) ? month : (list[0] ?? "");
  const [y, m] = period.split("-").map(Number);
  const reset = () => setPage(0);

  const query = (from: number, to: number, count: boolean) => {
    const opt = count ? { count: "exact" as const } : undefined;
    if (view === "records")
      return withSearch(
        table("pages_record_archive").select("id,kind,employee_code,client_code,name,record_date,title,amount,status,details,file_path", opt).eq("kind", kind!.key)
          .order("record_date", { ascending: false, nullsFirst: false }).order("id"),
        term, ["name", "employee_code", "client_code", "title", "status"]).range(from, to);
    const t = view === "attendance"
      ? table("pages_attendance_archive").select("*", opt)
      : table("pages_payslip_archive").select("id,client_code,client_name,employee_code,employee_name,designation_name,period_start,period_end,duty,ot,gross,total_deductions,net_pay,earnings,deductions,rates,bill:pages_payslip_bills(ctc,service_charge,gst,grand_total)", opt);
    return withSearch(t.eq("period_year", y).eq("period_month", m).order("client_code").order("employee_code").order("id"), term, PERSON).range(from, to);
  };
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["pages-archive", view, view === "records" ? kind?.key : period, term, page],
    enabled: view === "records" ? !!kind : !!period,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const r = await query(page * PAGE, page * PAGE + PAGE - 1, true);
      if (r.error) throw r.error;
      return { view, rows: r.data ?? [], count: (r.count ?? 0) as number };
    },
  });
  const fresh = data?.view === view ? data : undefined;
  const count = fresh?.count ?? 0;
  const pages = Math.max(1, Math.ceil(count / PAGE));
  const loading = !fresh && (isLoading || months.isLoading || !error);
  const noun = view === "records" ? "records" : view === "attendance" ? "attendance lines" : "payslips";

  const [exporting, setExporting] = useState(false);
  const exportAll = async () => {
    setExporting(true);
    try {
      const all: Record<string, unknown>[] = [];
      for (let from = 0; from < 20000; from += 1000) {
        const r = await query(from, from + 999, false);
        if (r.error) throw r.error;
        all.push(...(r.data ?? []));
        if ((r.data ?? []).length < 1000) break;
      }
      const name = view === "records" ? `pages-${kind!.key}` : `pages-${view}-${period}`;
      if (view === "attendance") downloadCsv(name, all.map((r) => ({ ...r, ...Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`d${i + 1}`, (r.days as Record<string, string>)[i + 1] ?? ""])) })) as Record<string, unknown>[],
        [["client_code", "Client ID"], ["client_name", "Client"], ["employee_code", "Employee ID"], ["employee_name", "Employee"], ["designation_name", "Designation"], ...Array.from({ length: 31 }, (_, i) => [`d${i + 1}`, String(i + 1)]), ["duty", "Duties"], ["ot", "Overtime"], ["total", "Total"]].map(([key, header]) => ({ key, header })));
      else if (view === "payslips") downloadCsv(name, all.map((r) => ({ ...r, bill_amount: (r.bill as Bill | null)?.grand_total ?? "" })) as Record<string, unknown>[],
        [["client_code", "Client ID"], ["client_name", "Client"], ["employee_code", "Employee ID"], ["employee_name", "Employee"], ["designation_name", "Designation"], ["duty", "Duties"], ["ot", "Extra duties"], ["gross", "Gross"], ["total_deductions", "Deductions"], ["net_pay", "Net pay"], ["bill_amount", "Bill amount with GST"]].map(([key, header]) => ({ key, header })));
      else downloadCsv(name, all, [["record_date", "Date"], ["name", "Name"], ["employee_code", "Employee ID"], ["client_code", "Client ID"], ["title", "Detail"], ["amount", "Amount"], ["status", "Status"]].map(([key, header]) => ({ key, header })));
    } catch (e) {
      toast.error(errorText(e, "The export did not finish. Try again."));
    } finally {
      setExporting(false);
    }
  };

  const rows = fresh?.rows ?? [];
  const sum = (k: string) => rows.reduce((t: number, r: Record<string, unknown>) => t + Number(r[k] || 0), 0);
  const thisPage = pages > 1 ? " · this page" : "";

  const note: ReactNode = loading ? "Loading" : error && !fresh
    ? <>Could not load the old records. <button type="button" className="underline" onClick={() => void refetch()}>Try again</button></>
    : rows.length ? null : term ? "Nothing found. Try another name or ID." : `No ${noun} here.`;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Old records"
        description="Copied from Pages Payroll exactly as they were there. View only."
        crumbs={[{ label: "Payroll", to: "/admin/payroll" }, { label: "Old records" }]}
        kpis={
          <>
            <PageStat label={view === "records" ? (kind?.label ?? "Records") : view === "attendance" ? "Attendance lines" : "Payslips"} value={loading ? "—" : count.toLocaleString("en-IN")} sub={view === "records" ? "from Pages Payroll" : period && monthName(period)} />
            {view === "payslips" && <PageStat label={`Gross${thisPage}`} value={loading ? "—" : `₹${inr(sum("gross"))}`} />}
            {view === "payslips" && <PageStat label={`Net pay${thisPage}`} value={loading ? "—" : `₹${inr(sum("net_pay"))}`} />}
            {view === "payslips" && <PageStat label={`Deductions${thisPage}`} value={loading ? "—" : `₹${inr(sum("total_deductions"))}`} />}
            {view === "attendance" && <PageStat label={`Duties${thisPage}`} value={loading ? "—" : inr(sum("duty"))} />}
            {view === "attendance" && <PageStat label={`Overtime${thisPage}`} value={loading ? "—" : inr(sum("ot"))} />}
            {view === "attendance" && <PageStat label={`Total${thisPage}`} value={loading ? "—" : inr(sum("total"))} />}
          </>
        }
      />
      <RegisterCard
        title={view === "records" ? kind?.label : view === "attendance" ? "Attendance" : "Payslips"}
        subtitle="From Pages Payroll"
        actions={
          <>
            <Button variant="outline" className="h-10 rounded-full" asChild><Link to="/admin/payroll"><ArrowLeft className="h-4 w-4" />Payroll</Link></Button>
            {canExport("payroll") && view !== "records" && <Button variant="outline" className="h-10 rounded-full" disabled={exporting || !count} onClick={() => void exportAll()}><Download className="h-4 w-4" />{exporting ? "Preparing" : "Export"}</Button>}
          </>
        }
        tabs={payroll ? <RegisterTabs label="Kind of old record" value={view} onChange={(v) => { setTab(v as typeof tab); reset(); }} items={[{ value: "payslips", label: "Payslips" }, { value: "attendance", label: "Attendance" }, { value: "records", label: "Other records" }]} /> : undefined}
        filters={
          view === "records" ? (
            <Select value={kind?.key} onValueChange={(v) => { setKind(v); reset(); }}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-72" aria-label="Kind of record"><SelectValue /></SelectTrigger>
              <SelectContent>{kinds.map((k) => <SelectItem key={k.key} value={k.key}>{k.label}</SelectItem>)}</SelectContent>
            </Select>
          ) : (
            <Select value={period} onValueChange={(v) => { setMonth(v); reset(); }}>
              <SelectTrigger className="h-10 w-full rounded-full sm:w-44" aria-label="Month"><SelectValue placeholder="Month" /></SelectTrigger>
              <SelectContent>{list.map((p) => <SelectItem key={p} value={p}>{monthName(p)}</SelectItem>)}</SelectContent>
            </Select>
          )
        }
        search={<RegisterSearch value={q} onChange={(v) => { setQ(v); reset(); }} placeholder="Search name, employee ID or client" />}
        count={loading ? undefined : `${count.toLocaleString("en-IN")} ${noun}`}
      >
        {mobile ? (
          <ul className="divide-y divide-border">
            {note && <li className="p-6 text-center text-sm text-muted-foreground">{note}</li>}
            {view === "payslips" && (rows as Payslip[]).map((r) => (
              <PhoneRow key={r.id} title={r.employee_name} sub={`${r.employee_code} · ${r.client_code} · ${r.client_name}`} right={`₹${inr(r.net_pay)}`} small={`${inr(r.duty)} duties`} onOpen={() => setOpen({ payslip: r })} />
            ))}
            {view === "attendance" && (rows as Attendance[]).map((r) => (
              <PhoneRow key={r.id} title={r.employee_name} sub={`${r.employee_code} · ${r.client_code} · ${r.client_name}`} right={inr(r.total)} small="duties" onOpen={() => setOpen({ attendance: r })} />
            ))}
            {view === "records" && (rows as OldRecord[]).map((r) => (
              <PhoneRow key={r.id} title={r.name || r.title || "No name"} sub={[r.employee_code || r.client_code, r.title].filter(Boolean).join(" · ")} right={r.amount == null ? (r.status ?? "") : `₹${inr(r.amount)}`} small={date(r.record_date)} onOpen={() => setOpen({ record: r })} />
            ))}
          </ul>
        ) : (
        <table className="ios-table w-full text-sm">
          <thead>
            <tr>{(view === "records" ? ["Name", "Detail", "Date", "Amount", "Status"] : view === "attendance" ? ["Employee", "Client", "Designation", "Duties", "Overtime", "Total"] : ["Employee", "Client", "Designation", "Duties", "Extra", "Gross", "Deductions", "Net pay"])
              .map((h) => <th key={h} className={cn(/Duties|Extra|Gross|Deductions|Net pay|Overtime|Total|Amount/.test(h) && "text-right")}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {note && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">{note}</td></tr>}
            {view === "payslips" && (rows as Payslip[]).map((r) => (
              <Row key={r.id} onOpen={() => setOpen({ payslip: r })}>
                <td data-label="Employee"><RegisterNameCell name={r.employee_name ?? ""} secondary={r.employee_code} /></td>
                <td data-label="Client">{r.client_code} · {r.client_name}</td><td data-label="Designation">{r.designation_name}</td>
                <Num l="Duties" v={r.duty} /><Num l="Extra" v={r.ot} /><Num l="Gross" v={r.gross} /><Num l="Deductions" v={r.total_deductions} /><Num l="Net pay" v={r.net_pay} strong />
              </Row>
            ))}
            {view === "attendance" && (rows as Attendance[]).map((r) => (
              <Row key={r.id} onOpen={() => setOpen({ attendance: r })}>
                <td data-label="Employee"><RegisterNameCell name={r.employee_name ?? ""} secondary={r.employee_code} /></td>
                <td data-label="Client">{r.client_code} · {r.client_name}</td><td data-label="Designation">{r.designation_name}</td>
                <Num l="Duties" v={r.duty} /><Num l="Overtime" v={r.ot} /><Num l="Total" v={r.total} strong />
              </Row>
            ))}
            {view === "records" && (rows as OldRecord[]).map((r) => (
              <Row key={r.id} onOpen={() => setOpen({ record: r })}>
                <td data-label="Name"><RegisterNameCell name={r.name || r.title || "No name"} secondary={r.employee_code || r.client_code} /></td>
                <td data-label="Detail">{r.title}</td><td data-label="Date">{date(r.record_date)}</td>
                <td data-label="Amount" className="text-right tabular-nums">{r.amount == null ? "" : inr(r.amount)}</td><td data-label="Status">{r.status}</td>
              </Row>
            ))}
          </tbody>
        </table>
        )}
      </RegisterCard>
      {pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button variant="outline" className="rounded-full" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-sm tabular-nums">Page {page + 1} of {pages.toLocaleString("en-IN")}</span>
          <Button variant="outline" className="rounded-full" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-w-2xl sm:max-w-2xl">
          {open?.payslip && <PayslipView r={open.payslip} month={period} />}
          {open?.attendance && <AttendanceView r={open.attendance} month={period} />}
          {open?.record && (
            <>
              <DialogHeader><DialogTitle>{open.record.name || open.record.title}</DialogTitle><DialogDescription>{kind?.label} · from Pages Payroll</DialogDescription></DialogHeader>
              {open.record.file_path && <OpenFile path={open.record.file_path} name={open.record.title || open.record.name || "Document"} />}
              {contractRoles(open.record.details).map((c, i) => (
                <section key={i} className="rounded-[var(--r-card)] border border-border p-4">
                  <h3 className="mb-3 font-semibold">{c.role}{c.people ? <span className="font-normal text-muted-foreground"> · {c.people} {c.people === 1 ? "person" : "people"}</span> : null}</h3>
                  <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                    <Lines title="Monthly rate" list={c.earnings} total={c.total || undefined} />
                    {c.costs.length ? <Lines title="Employer cost" list={c.costs} /> : null}
                  </div>
                  {c.facts.length ? <p className="mt-3 text-sm text-muted-foreground">{c.facts.map((f) => `${f.label}: ${f.value}`).join(" · ")}</p> : null}
                </section>
              ))}
              <dl className="divide-y divide-border text-sm">
                {recordLines(kind?.key === "contract" ? { ...open.record.details, rate: undefined } : open.record.details).map((l, i) => (
                  <div key={i} className="grid gap-x-4 py-2 sm:grid-cols-[14rem_1fr]"><dt className="text-muted-foreground">{l.label}</dt><dd className="min-w-0 whitespace-pre-line break-words">{l.value}</dd></div>
                ))}
              </dl>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The copied file, opened through a five-minute link. */
function OpenFile({ path, name }: { path: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const show = async () => {
    setBusy(true);
    try {
      const at = path.indexOf("/");
      const { data, error } = await supabase.storage.from(path.slice(0, at)).createSignedUrl(path.slice(at + 1), 300);
      if (error) throw error;
      const file = `${name}.${path.split(".").pop()}`;
      if (!openFileInViewer({ url: data.signedUrl, name: file })) window.open(data.signedUrl, "_blank", "noopener");
    } catch (e) {
      toast.error(errorText(e, "The file did not open. Try again."));
    } finally {
      setBusy(false);
    }
  };
  return <Button className="w-fit rounded-full" disabled={busy} onClick={() => void show()}>{busy ? "Opening" : "View file"}</Button>;
}

function PhoneRow({ title, sub, right, small, onOpen }: { title: string | null; sub: string; right: string; small: string; onOpen: () => void }) {
  return (
    <li>
      <button type="button" data-no-pill onClick={onOpen} className="flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left">
        <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium">{title}</span><span className="block truncate text-[13px] text-muted-foreground">{sub}</span></span>
        <span className="shrink-0 text-right"><span className="block text-[15px] font-medium tabular-nums">{right}</span><span className="block text-[12px] text-muted-foreground">{small}</span></span>
      </button>
    </li>
  );
}
function Row({ children, onOpen }: { children: ReactNode; onOpen: () => void }) {
  return <tr tabIndex={0} className="cursor-pointer" onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}>{children}</tr>;
}
const Num = ({ l, v, strong }: { l: string; v: number; strong?: boolean }) => <td data-label={l} className={cn("text-right tabular-nums", strong && "font-medium")}>{inr(v)}</td>;

function Lines({ title, list, total, totalLabel = "Total" }: { title: string; list: Line[] | null | undefined; total?: number; totalLabel?: string }) {
  const shown = (list ?? []).filter((x) => x.amount);
  if (!shown.length && !total) return null;
  return (
    <div>
      <h3 className="mb-1.5 text-sm font-medium">{title}</h3>
      {shown.map((x, i) => <div key={i} className="flex justify-between gap-3 py-0.5 text-sm"><span className="min-w-0 break-words text-muted-foreground">{x.name}</span><span className="tabular-nums">{inr(x.amount)}</span></div>)}
      {total != null && <div className="mt-1.5 flex justify-between border-t border-border pt-1.5 text-sm font-medium"><span>{totalLabel}</span><span className="tabular-nums">{inr(total)}</span></div>}
    </div>
  );
}

function PayslipView({ r, month }: { r: Payslip; month: string }) {
  const b = r.bill, p = r.rates;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{r.employee_name} ({r.employee_code})</DialogTitle>
        <DialogDescription>{monthName(month)}{r.period_start && r.period_end ? ` (${date(r.period_start)} to ${date(r.period_end)})` : ""} · {r.client_code} · {r.client_name} · {r.designation_name} · {inr(r.duty)} duties{Number(r.ot) ? `, ${inr(r.ot)} extra` : ""}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        <Lines title="Earnings" list={r.earnings} total={r.gross} totalLabel="Gross" />
        <Lines title="Deductions" list={r.deductions} total={r.total_deductions} />
        {p && <Lines title="Monthly salary rate" list={p.rates} total={p.rate || undefined} />}
        {p && <Lines title="Employer cost" list={p.costs} total={p.total_costs || undefined} />}
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-3 font-medium">
        <span>{b?.grand_total ? `Bill amount in Pages (GST ${b.gst || "none"}): ₹${inr(b.grand_total)}` : ""}</span>
        <span>Net pay ₹{inr(r.net_pay)}</span>
      </div>
    </>
  );
}

function AttendanceView({ r, month }: { r: Attendance; month: string }) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate(), blank = new Date(y, m - 1, 1).getDay();
  return (
    <>
      <DialogHeader>
        <DialogTitle>{r.employee_name} ({r.employee_code})</DialogTitle>
        <DialogDescription>{monthName(month)} · {r.client_code} · {r.client_name} · {r.designation_name}{r.shift_name ? ` · ${r.shift_name}` : ""}</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-7 gap-1 text-center text-sm">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d} className="py-1 text-xs text-muted-foreground">{d}</div>)}
        {Array.from({ length: blank }, (_, i) => <div key={`b${i}`} />)}
        {Array.from({ length: last }, (_, i) => (
          <div key={i} className={cn("min-h-12 rounded-lg border border-border px-0.5 py-1", r.days[i + 1] && "bg-muted")}>
            <div className="text-[11px] text-muted-foreground">{i + 1}</div>
            <div className="break-words font-medium leading-tight">{r.days[i + 1] ?? ""}</div>
          </div>
        ))}
      </div>
      <p className="text-sm">{inr(r.duty)} duties · {inr(r.ot)} overtime{Number(r.ot_hours) ? ` · ${inr(r.ot_hours)} overtime hours` : ""}{Number(r.reliever) ? ` · ${inr(r.reliever)} reliever` : ""} · <span className="font-medium">{inr(r.total)} in total</span></p>
    </>
  );
}
