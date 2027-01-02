import { OldRecordsButton } from "@/components/OldRecordsButton";
import { useDeferredValue, useEffect, useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageInsights, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterSearch } from "@/components/RegisterCard";
import { LabeledMultiSelectFilter } from "@/components/MultiSelectFilter";
import { CharterPagination } from "@/components/CharterPagination";
import { MONTHS, money, num, prettyDate } from "@/components/old-months/OldMonthBar";
import { useOldSites } from "@/lib/old-months";
import { downloadCsv } from "@/lib/csv-export";
import { rankBySearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { useCurrentPermissions } from "@/lib/rbac";
import { errorText } from "@/lib/form-copy";

const PAGE = 50;
const initials = (s: string) => s.split(/\s+/).filter((w) => /[a-z]/i.test(w[0] ?? "")).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "—";

/** The client list of a month before December 2026, on the normal Attendance / Payroll / Invoice page. */
export function OldRegister({ what, year, monthIdx, startDay }: { what: "attendance" | "payroll" | "invoice"; year: number; monthIdx: number; /** First day of the chosen payroll window; empty = all windows. */ startDay?: number }) {
  const { canExport } = useCurrentPermissions();
  const { data, error, isPending, refetch } = useOldSites(year, monthIdx, what);
  const [q, setQ] = useSessionState(`old-${what}:q`, "");
  const [org, setOrg] = useSessionState<string[]>(`old-${what}:org`, []);
  const [state, setState] = useSessionState<string[]>(`old-${what}:state`, []);
  const [page, setPage] = useSessionState(`old-${what}:page`, 0);
  const term = useDeferredValue(q);
  const sites = useMemo(() => (data ?? []).filter((s) => !startDay || Number(s.start.slice(8)) === startDay), [data, startDay]);
  const orgs = useMemo(() => [...new Set(sites.map((s) => s.org).filter(Boolean) as string[])].sort(), [sites]);
  const states = useMemo(() => [...new Set(sites.map((s) => s.state).filter(Boolean) as string[])].sort(), [sites]);
  const list = useMemo(() => rankBySearch(sites.filter((s) => (!org.length || org.includes(s.org ?? "")) && (!state.length || state.includes(s.state ?? ""))), term, (s) => [s.code, s.name, s.alias, s.org]), [sites, org, state, term]);
  useEffect(() => setPage(0), [term, org, state, year, monthIdx, startDay, setPage]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const at = Math.min(page, pages - 1);
  const sum = (k: "people" | "duties" | "gross" | "net" | "bill") => list.reduce((t, s) => t + Number(s[k] || 0), 0);
  const title = `${MONTHS[monthIdx]} ${year}`;
  const v = (x: string) => (isPending || (error && !data) ? "—" : x);
  const cash = what === "payroll" ? ([["gross", "Gross"], ["net", "Net pay"]] as const) : what === "invoice" ? ([["bill", "Bill with GST"]] as const) : ([] as const);
  const grid = what === "payroll" ? "sm:grid-cols-[minmax(0,1fr)_180px_80px_90px_130px_130px]" : what === "invoice" ? "sm:grid-cols-[minmax(0,1fr)_180px_80px_90px_150px]" : "sm:grid-cols-[minmax(0,1fr)_200px_100px_110px]";
  return (
    <div className="space-y-4" data-old-register>
      <PageInsights className="!mb-3">
        <PageStat label={what === "attendance" ? "Attendance" : what === "payroll" ? "Payroll" : "Invoice"} value={v(list.length.toLocaleString("en-IN"))} sub={`clients · ${title}`} />
        <PageStat label="People" value={v(num(sum("people")))} />
        {sum("duties") > 0 && <PageStat label="Duties" value={v(num(sum("duties")))} />}
        {cash.map(([k, l]) => <PageStat key={k} label={l} value={v(`₹${money(sum(k))}`)} />)}
      </PageInsights>
      <RegisterCard title={what === "attendance" ? "Attendance Charter" : what === "payroll" ? "Payroll Charter" : "Invoice Charter"} subtitle={isPending ? "Loading clients…" : `${list.length.toLocaleString("en-IN")} clients · ${title}`}
        actions={<>
          <OldRecordsButton month={`${year}-${String(monthIdx + 1).padStart(2, "0")}`} label={what === "attendance" ? "Duty approvals" : what === "payroll" ? "Registers and sheets" : "Old invoices"}
            kinds={what === "attendance" ? ["duty_approval", "duty_agreed"] : what === "payroll" ? ["register_file", "deduction_recovery", "challan", "extra_duty", "salary_payment"] : ["invoice"]} />
          {canExport(what) ? <Button variant="outline" size="sm" disabled={!list.length} onClick={() => downloadCsv(`${what}_${title.replace(" ", "_")}`, list as unknown as Record<string, unknown>[], [["code", "Client ID"], ["name", "Client"], ["org", "Organisation"], ["state", "State"], ["start", "From"], ["end", "To"], ["people", "People"], ["duties", "Duties"], ...cash].map(([key, header]) => ({ key, header })))}><Download className="mr-1.5 h-4 w-4" />Export</Button> : null}
        </>}
        filters={<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <LabeledMultiSelectFilter label="Organization" selected={org} onChange={setOrg} options={orgs.map((o) => ({ value: o, label: o }))} allLabel={`All organizations (${orgs.length})`} />
          <LabeledMultiSelectFilter label="State" selected={state} onChange={setState} options={states.map((o) => ({ value: o, label: o }))} allLabel={`All states (${states.length})`} />
        </div>}
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search site or client" />} count={isPending ? undefined : `${list.length.toLocaleString("en-IN")} ${list.length === 1 ? "site" : "sites"}`}>
        <div className={`hidden ${grid} items-center gap-4 border-b border-border px-5 py-3.5 text-[12px] font-medium text-muted-foreground sm:grid`}>
          <span>Site</span><span>Period</span><span className="text-right">People</span><span className="text-right">Duties</span>{cash.map(([k, l]) => <span key={k} className="text-right">{l}</span>)}
        </div>
        {isPending ? <div className="p-8 text-center text-sm text-muted-foreground" role="status">Loading clients…</div>
          : error ? <div role="alert" className="p-8 text-center text-sm">{errorText(error, "This month did not load.")} <button type="button" className="underline" onClick={() => void refetch()}>Try again</button></div>
          : list.length === 0 ? <div className="p-8 text-center text-sm text-muted-foreground">{sites.length ? "No sites match these filters." : "No records in this month."}</div>
          : list.slice(at * PAGE, at * PAGE + PAGE).map((s) => (
            <Link key={s.code} to={`/admin/${what}/$unitId` as "/admin/attendance/$unitId"} params={{ unitId: s.id ?? s.code }} search={(what === "attendance" ? { year, month: monthIdx } : { start: s.start, end: s.end }) as never} preload="intent"
              className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-t border-border px-4 py-3 transition-colors first:border-t-0 hover:bg-secondary/70 ${grid} sm:px-5`}>
              <span className="flex min-w-0 items-center gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-soft text-[11px] font-medium text-accent">{initials(s.org || s.name || s.code)}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-foreground" title={s.name ?? s.code}>{s.name || s.code}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{s.code}{s.org ? ` · ${s.org}` : ""}</span>
                </span>
              </span>
              <span className="hidden truncate text-[13px] tabular-nums sm:block">{prettyDate(s.start).slice(0, 6)} – {prettyDate(s.end).slice(0, 6)}</span>
              <span className="text-right text-sm tabular-nums">{s.people == null ? "—" : num(s.people)}<span className="text-muted-foreground sm:hidden"> people</span></span>
              <span className="hidden text-right text-sm tabular-nums sm:block">{Number(s.duties) ? num(s.duties) : "—"}</span>
              {cash.map(([k]) => <span key={k} className="hidden text-right text-sm tabular-nums sm:block">{s[k] == null ? "—" : money(s[k])}</span>)}
            </Link>
          ))}
      </RegisterCard>
      {list.length > PAGE && <CharterPagination page={at} pageCount={pages} total={list.length} pageSize={PAGE} onPageChange={setPage} noun="sites" />}
    </div>
  );
}
