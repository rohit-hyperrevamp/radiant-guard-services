// One client site inside the search window: switches for what this person may open, each with today's real figures
// for the site's own salary period and one button to the right page. Read-only; reads in src/lib/quick-search-data.ts.
import { useDeferredValue, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Search } from "lucide-react";
import { EmployeeAvatar } from "@/components/EmployeeAvatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { financeRowIsCurrent } from "@/lib/finance-totals";
import { readSavedFinanceRows } from "@/lib/finance-summary-read";
import { FINAL_INVOICE_QK, loadFinalInvoicesForUnits } from "@/lib/final-invoice";
import { INVOICE_PAYMENTS_QK } from "@/lib/invoice-payments";
import { formatPayrollPeriod } from "@/lib/payroll-period";
import { fetchPeriodStatuses, PERIOD_STATUS_QK } from "@/lib/period-status";
import { periodSteps } from "@/lib/period-steps";
import { SITE_TAB_LABEL, type QuickAccess, type SiteTab } from "@/lib/quick-search";
import { isWorking, loadSiteContract, loadSiteDuties, loadSiteFacts, loadSitePeople, sitePeriod } from "@/lib/quick-search-data";
import { rankBySearch } from "@/lib/search-match";
import { sitePayment } from "@/lib/site-payment";
import { cn } from "@/lib/utils";
import { day, Fact, Facts, MonthStep, num, PanelHead, Ready, rupees } from "./parts";
import type { Month, PanelPerson, PersonLevel, SiteLevel } from "./QuickSearchWindow";

export function SitePanel({ level, tabs, access, onBack, onChange, onGo, onPerson }: {
  level: SiteLevel; tabs: SiteTab[]; access: QuickAccess; onBack: () => void;
  onChange: (patch: Partial<SiteLevel> & Partial<PersonLevel>) => void; onGo: (href: string) => void; onPerson: (p: PanelPerson, month: Month | null) => void;
}) {
  const { site, month } = level;
  const tab = tabs.includes(level.tab) ? level.tab : tabs[0];
  const monthly = tab !== "client" && tab !== "contract";
  const money = tab === "payroll" || tab === "invoice";
  const id = site.id;

  const periodQ = useQuery({ queryKey: ["quick-search", "period", id, month?.year ?? null, month?.monthIdx ?? null], enabled: monthly, staleTime: 60_000, queryFn: () => sitePeriod(id, month) });
  const p = periodQ.data;
  const at = [id, p?.start, p?.end] as const;
  const statusQ = useQuery({ queryKey: [PERIOD_STATUS_QK, "step-bar", ...at], enabled: monthly && !!p, staleTime: 15_000, queryFn: async () => (await fetchPeriodStatuses([id], p!.start, p!.end)).get(id) ?? null });
  const wantsDuties = access.can("attendance") && (tab === "attendance" || tab === "employees");
  const dutiesQ = useQuery({ queryKey: ["quick-search", "duties", ...at], enabled: wantsDuties && !!p, staleTime: 30_000, queryFn: () => loadSiteDuties(id, p!.start, p!.end) });
  const worked = dutiesQ.data ? [...dutiesQ.data.byPerson.keys()].sort() : [];
  const peopleQ = useQuery({
    queryKey: ["quick-search", "people-at", id, worked], enabled: (tab === "attendance" || tab === "employees") && (!wantsDuties || dutiesQ.isSuccess), staleTime: 60_000,
    queryFn: () => loadSitePeople(id, worked),
  });
  const factsQ = useQuery({ queryKey: ["quick-search", "facts", id], enabled: tab === "client", staleTime: 60_000, queryFn: () => loadSiteFacts(id) });
  const contractQ = useQuery({ queryKey: ["quick-search", "contract", id], enabled: tab === "contract", staleTime: 60_000, queryFn: () => loadSiteContract(id) });
  // The saved total the registers use. Row security gives it only to people with both Payroll and Invoice.
  const financeQ = useQuery({
    queryKey: ["quick-search", "finance", ...at], enabled: money && !!p && access.can("payroll") && access.can("invoice"), staleTime: 30_000,
    queryFn: async () => { const row = (await readSavedFinanceRows(new Map([[id, { start: p!.start, end: p!.end }]])))[0]; return row && financeRowIsCurrent(row) ? row.totals : null; },
  });
  const invoicesQ = useQuery({
    queryKey: [FINAL_INVOICE_QK, "quick-search", ...at], enabled: tab === "invoice" && !!p, staleTime: 30_000,
    queryFn: async () => [...(await loadFinalInvoicesForUnits([id], { periodEndFrom: p!.end, periodEndTo: p!.end }))].filter(([key]) => key.startsWith(`${id}|${p!.start}|`)).map(([, inv]) => inv),
  });
  const paidQ = useQuery({ queryKey: [INVOICE_PAYMENTS_QK, "step-bar", ...at], enabled: tab === "invoice" && !!p, staleTime: 15_000, queryFn: () => sitePayment(id, p!.start, p!.end) });

  const step = (key: "attendance" | "payroll" | "invoice" | "payment") => periodSteps(statusQ.data ?? undefined, paidQ.data ?? "none").find((s) => s.key === key)!.note;
  const period = p ? `start=${p.start}&end=${p.end}` : "";
  const sheet = p && access.can("attendance") ? `/admin/attendance/${id}?month=${p.monthIdx}&year=${p.year}&${period}` : null;
  const open: Record<SiteTab, { label: string; href: string | null }> = {
    attendance: { label: "Open attendance", href: sheet },
    employees: sheet || access.can("attendance") ? { label: "Open attendance", href: sheet } : { label: "Open Employees", href: "/admin/employees" },
    client: access.canSub("organizations", "unit_manager") ? { label: "Open client", href: `/admin/customers/unit-manager?client=${id}` } : { label: "Open contract", href: `/admin/contracts/client-contracts?unit=${id}` },
    contract: { label: "Open contract", href: `/admin/contracts/client-contracts?unit=${id}` },
    payroll: { label: "Open payroll", href: p ? `/admin/payroll/${id}?${period}` : null },
    invoice: { label: "Open invoice", href: p ? `/admin/invoice/${id}?${period}` : null },
  };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const move = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "Home" ? -tabs.indexOf(tab) : e.key === "End" ? tabs.length - 1 - tabs.indexOf(tab) : 0;
    if (!move) return;
    e.preventDefault();
    const next = tabs[(tabs.indexOf(tab) + move + tabs.length) % tabs.length];
    onChange({ tab: next });
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
  };

  const people = peopleQ.data ?? [];
  const unmarked = dutiesQ.data ? people.filter((x) => isWorking(x) && !dutiesQ.data.byPerson.has(x.id)).length : 0;

  return (
    <div>
      <PanelHead title={site.name} note={[site.code, site.location].filter(Boolean).join(" · ")} onBack={onBack} />
      <div role="tablist" aria-label="What to see" onKeyDown={onTabKey} className="flex gap-1 overflow-x-auto px-3 pt-3">
        {tabs.map((t) => (
          <button key={t} type="button" role="tab" id={`qs-tab-${t}`} data-tab={t} data-no-pill aria-selected={t === tab} aria-controls="qs-tabpanel" tabIndex={t === tab ? 0 : -1} onClick={() => onChange({ tab: t })}
            className={cn("h-11 shrink-0 rounded-full px-4 text-sm font-medium", t === tab ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted")}>
            {SITE_TAB_LABEL[t]}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="qs-tabpanel" aria-labelledby={`qs-tab-${tab}`} className="qs-scroll space-y-4 px-5 py-4">
        {monthly && (
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 text-sm text-muted-foreground">{p ? formatPayrollPeriod(p) : "Salary period"}</p>
            <MonthStep month={p ?? month} onChange={(m) => onChange({ month: m })} />
          </div>
        )}

        {tab === "attendance" && (
          <Ready of={[periodQ, statusQ, dutiesQ, peopleQ]}>{() => {
            const d = dutiesQ.data!;
            return (
              <>
                <Facts>
                  <Fact label="Status">{step("attendance")}</Fact>
                  <Fact label="Duties marked">{num(d.duties)}</Fact>
                  <Fact label="Present + OT">{num(d.present)} + {num(d.ot)}</Fact>
                  <Fact label="People with attendance">{d.people}</Fact>
                  <Fact label="Posted, nothing marked">{unmarked}</Fact>
                  <Fact label="Marked up to">{d.lastDay ? day(d.lastDay) : "Not started"}</Fact>
                </Facts>
                <p className="text-xs text-muted-foreground">Duties as marked. Holiday and 5th Sunday credit is added on the sheet.</p>
              </>
            );
          }}</Ready>
        )}

        {tab === "employees" && (
          <Ready of={wantsDuties ? [periodQ, dutiesQ, peopleQ] : [peopleQ]}>{() => (
            <SitePeople people={people} find={level.find} onFind={(find) => onChange({ find })} duties={dutiesQ.data?.byPerson ?? null}
              onPick={(x) => onPerson({ id: x.id, name: x.full_name ?? "", code: x.employee_code ?? "" }, p ? { year: p.year, monthIdx: p.monthIdx } : null)} />
          )}</Ready>
        )}

        {tab === "client" && (
          <Ready of={[factsQ]}>{() => factsQ.data ? (
            <Facts>
              {factsQ.data.organisation && <Fact label="Organisation">{factsQ.data.organisation}</Fact>}
              {factsQ.data.alias_name && <Fact label="Nickname">{factsQ.data.alias_name}</Fact>}
              {factsQ.data.client_type && <Fact label="Client type">{factsQ.data.client_type}</Fact>}
              {factsQ.data.people.map((x) => <Fact key={x.role} label={x.role}>{x.name}</Fact>)}
              {factsQ.data.address && <Fact label="Address" wide>{factsQ.data.address}</Fact>}
            </Facts>
          ) : <p className="text-sm text-muted-foreground">This client is not shown to you.</p>}</Ready>
        )}

        {tab === "contract" && (
          <Ready of={[contractQ]}>{() => {
            const c = contractQ.data;
            if (!c) return <p className="text-sm text-muted-foreground">No contract is saved for this site.</p>;
            const ended = c.end_date && c.end_date < new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
            return (
              <>
                <Facts>
                  <Fact label="Contract">{c.contract_code ?? "No number"}</Fact>
                  <Fact label="Status">{c.status !== "active" ? "Expired" : ended ? "Active, end date passed" : "Active"}</Fact>
                  <Fact label="From">{day(c.start_date) || "Not set"}</Fact>
                  <Fact label="To">{day(c.end_date) || "Not set"}</Fact>
                  <Fact label="People">{num(c.roles.reduce((n, r) => n + r.people, 0))}</Fact>
                </Facts>
                {c.roles.length > 0 && (
                  <ul className="divide-y divide-border/60 border-t border-border/60">
                    {c.roles.map((r, i) => (
                      <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
                        <span className="min-w-0 truncate">{r.name}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">{num(r.people)} {r.people === 1 ? "person" : "people"}{r.hours ? ` · ${r.hours} hours` : ""}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            );
          }}</Ready>
        )}

        {tab === "payroll" && (
          <Ready of={[periodQ, statusQ]}>{() => (
            <Facts>
              <Fact label="Status">{step("payroll")}</Fact>
              <Fact label="Attendance">{step("attendance")}</Fact>
              {financeQ.data && <Fact label="Net pay">{rupees(financeQ.data.net_pay)}</Fact>}
              {financeQ.data && <Fact label="Salary cost">{rupees(financeQ.data.payroll_cost)}</Fact>}
              {financeQ.data && <Fact label="People">{num(financeQ.data.actual_strength)}</Fact>}
            </Facts>
          )}</Ready>
        )}

        {tab === "invoice" && (
          <Ready of={[periodQ, statusQ, invoicesQ, paidQ]}>{() => (
            <>
              <Facts>
                <Fact label="Status">{step("invoice")}</Fact>
                <Fact label="Payment">{step("payment")}</Fact>
                {financeQ.data && <Fact label="Amount today, before GST">{rupees(financeQ.data.computed_invoice_amount ?? financeQ.data.invoice_amount)}</Fact>}
                {financeQ.data?.billed_duties != null && <Fact label="Duties billed">{num(financeQ.data.billed_duties)}</Fact>}
              </Facts>
              {invoicesQ.data!.length > 0 && (
                <ul className="divide-y divide-border/60 border-t border-border/60">
                  {invoicesQ.data!.map((i) => (
                    <li key={`${i.id}|${i.part_key ?? ""}`} className="flex flex-wrap items-center justify-between gap-x-3 py-2 text-sm">
                      <span className="font-medium">{i.invoice_no}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {day(i.invoice_date)}{(i.site_count ?? 1) > 1 ? ` · one invoice for ${i.site_count} sites` : i.total_value != null ? ` · ${rupees(i.total_value)} with GST` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}</Ready>
        )}
      </div>

      <footer className="border-t border-border/60 px-5 py-3">
        <Button type="button" className="h-11 w-full gap-1.5 sm:w-auto" disabled={!open[tab].href} onClick={() => open[tab].href && onGo(open[tab].href!)}>
          {open[tab].label} <ArrowUpRight className="h-4 w-4" />
        </Button>
      </footer>
    </div>
  );
}

const SHOWN = 60;
function SitePeople({ people, find, onFind, duties, onPick }: {
  people: Awaited<ReturnType<typeof loadSitePeople>>; find: string; onFind: (v: string) => void;
  duties: Map<string, { present: number; ot: number }> | null; onPick: (p: Awaited<ReturnType<typeof loadSitePeople>>[number]) => void;
}) {
  const [all, setAll] = useState(false);
  const q = useDeferredValue(find);
  const rows = rankBySearch(people, q, (x) => [x.employee_code, x.full_name, x.mobile, x.designation], (x) => (isWorking(x) ? 0 : 1));
  if (!people.length) return <p className="text-sm text-muted-foreground">Nobody is posted at this site.</p>;
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={find} onChange={(e) => onFind(e.target.value)} placeholder={`Search ${people.length} ${people.length === 1 ? "person" : "people"} here`} aria-label="Search people at this site" className="h-11 pl-9" />
      </div>
      <ul className="divide-y divide-border/60">
        {(all ? rows : rows.slice(0, SHOWN)).map((x) => {
          const d = duties?.get(x.id);
          return (
            <li key={x.id}>
              <button type="button" data-panel onClick={() => onPick(x)} className="flex min-h-14 w-full items-center gap-3 rounded-lg px-1 py-2 text-left hover:bg-muted/60">
                <EmployeeAvatar id={x.id} photoUrl={null} thumbUrl={x.photo_thumb_url} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{x.full_name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[x.employee_code, x.designation, isWorking(x) ? "" : "inactive"].filter(Boolean).join(" · ")}</span>
                </span>
                {duties && <span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">{d ? `${num(d.present)}${d.ot ? ` + ${num(d.ot)} OT` : ""}` : "None marked"}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {!rows.length && <p role="status" className="py-4 text-center text-sm text-muted-foreground">Nobody here matches “{q}”.</p>}
      {!all && rows.length > SHOWN && <Button type="button" variant="outline" className="h-11 w-full" onClick={() => setAll(true)}>Show all {rows.length}</Button>}
    </div>
  );
}
