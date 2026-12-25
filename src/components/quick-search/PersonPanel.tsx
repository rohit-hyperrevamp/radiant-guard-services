// One person inside the search window: where they work, this month's duties per site and in total, what documents are
// missing, and the buttons to call, open the record or see the full attendance. Read-only; no hidden details.
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CalendarDays, Phone } from "lucide-react";
import { EmployeeAvatar } from "@/components/EmployeeAvatar";
import { Button } from "@/components/ui/button";
import { DETAIL_TYPES, DOCUMENT_TYPES } from "@/lib/document-followup";
import { dutiesDenied, employeeDutySheetQuery } from "@/lib/employee-duty-sheet-query";
import { fetchPayrollWindowsByUnit, payrollAnchorForDate } from "@/lib/payroll-period";
import { personSites, type QuickAccess } from "@/lib/quick-search";
import { fetchPerson, isWorking, loadPersonMissing, loadPersonPostings } from "@/lib/quick-search-data";
import { useOperationalUnitScope } from "@/lib/use-manager-scope";
import { cn } from "@/lib/utils";
import { day, MonthStep, num, PanelHead, Ready } from "./parts";
import type { PanelSite, PersonLevel, SiteLevel } from "./QuickSearchWindow";

export function PersonPanel({ level, access, onBack, onChange, onGo, onSite }: {
  level: PersonLevel; access: QuickAccess; onBack: () => void;
  onChange: (patch: Partial<SiteLevel> & Partial<PersonLevel>) => void; onGo: (href: string) => void; onSite?: (s: PanelSite) => void;
}) {
  const { person } = level;
  const id = person.id;
  const scope = useOperationalUnitScope();
  const canDuties = access.can("attendance");
  const personQ = useQuery({ queryKey: ["quick-search", "person", id], staleTime: 60_000, queryFn: () => fetchPerson(id) });
  const home = personQ.data?.unit_id ?? null;
  // Opened from a site: the same month. Otherwise the salary month of the person's own site today.
  const nowQ = useQuery({
    queryKey: ["quick-search", "person-month", home], enabled: !level.month && personQ.isSuccess, staleTime: 5 * 60_000,
    queryFn: async () => payrollAnchorForDate((home ? (await fetchPayrollWindowsByUnit([home])).get(home) : null) ?? { windowStartDay: 1, windowEndDay: 31 }),
  });
  const month = level.month ?? nowQ.data ?? null;
  const ym = month ? `${month.year}-${String(month.monthIdx + 1).padStart(2, "0")}` : "";
  const dutyQ = useQuery({ ...employeeDutySheetQuery(id, ym), enabled: canDuties && !!ym, retry: (n, e) => n < 2 && !dutiesDenied(e) });
  const postsQ = useQuery({ queryKey: ["quick-search", "postings", id, home], enabled: personQ.isSuccess, staleTime: 60_000, queryFn: () => loadPersonPostings(id, home) });
  const missingQ = useQuery({ queryKey: ["quick-search", "missing", id], staleTime: 60_000, retry: 1, queryFn: () => loadPersonMissing(id) });

  const x = personQ.data;
  const denied = dutiesDenied(dutyQ.error);
  const worked = new Map<string, { unitId: string; code: string; name: string; duties: number; regular: number; overtime: number }>();
  for (const s of dutyQ.data?.sheets.flatMap((sh) => sh.sites) ?? []) {
    const w = worked.get(s.unitId);
    worked.set(s.unitId, { unitId: s.unitId, code: s.code, name: s.name, duties: (w?.duties ?? 0) + s.duties, regular: (w?.regular ?? 0) + s.regular, overtime: (w?.overtime ?? 0) + s.overtime });
  }
  const sites = personSites([...worked.values()], postsQ.data ?? []);
  const total = sites.reduce((n, s) => ({ duties: n.duties + (s.duties ?? 0), regular: n.regular + s.regular, ot: n.ot + s.ot }), { duties: 0, regular: 0, ot: 0 });
  const missing = missingQ.data;
  const missingNames = missing ? [...missing.documents.map((k) => DOCUMENT_TYPES[k] ?? k), ...missing.details.map((k) => DETAIL_TYPES[k] ?? k)] : [];
  const phone = (x?.mobile ?? "").replace(/[^\d+]/g, "");

  return (
    <div>
      <PanelHead title={person.name} note={[person.code, x && !isWorking(x) ? "Not working now" : ""].filter(Boolean).join(" · ")} onBack={onBack}>
        <EmployeeAvatar id={id} photoUrl={null} thumbUrl={x?.photo_thumb_url ?? null} />
      </PanelHead>
      <div className="qs-scroll space-y-4 px-5 py-4">
        {canDuties && (
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 text-sm text-muted-foreground">Duties by site</p>
            <MonthStep month={month} onChange={(m) => onChange({ month: m })} />
          </div>
        )}
        <Ready of={[personQ, postsQ, ...(canDuties && !denied ? [...(level.month ? [] : [nowQ]), dutyQ] : [])]}>{() => (
          <>
            {denied && <p className="text-sm text-muted-foreground">This person does not work at any of your sites, so their duties are not shown to you.</p>}
            {sites.length === 0 ? <p className="text-sm text-muted-foreground">Not posted at any site, and no attendance this month.</p> : (
              <ul className="divide-y divide-border/60">
                {sites.map((s) => {
                  const mine = !!onSite && (!scope.isScoped || scope.unitIds.has(s.unitId));
                  const body = (
                    <>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{s.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{s.code}{s.posted ? "" : " · not posted here"}</span>
                      </span>
                      {canDuties && !denied && (
                        <span className="shrink-0 text-right text-sm tabular-nums">
                          {s.duties == null ? <span className="text-xs text-muted-foreground">None marked</span>
                            : <><span className="block font-semibold">{num(s.duties)}</span><span className="block text-xs text-muted-foreground">{num(s.regular)} regular + {num(s.ot)} OT</span></>}
                        </span>
                      )}
                    </>
                  );
                  const cls = "flex min-h-14 w-full items-center gap-3 rounded-lg px-1 py-2 text-left";
                  return <li key={s.unitId}>{mine ? <button type="button" data-panel className={cn(cls, "hover:bg-muted/60")} onClick={() => onSite!({ id: s.unitId, code: s.code, name: s.name })}>{body}</button> : <div className={cls}>{body}</div>}</li>;
                })}
                {canDuties && !denied && worked.size > 0 && (
                  <li className="flex min-h-12 items-center justify-between gap-3 px-1 py-2 text-sm font-semibold tabular-nums">
                    <span>All sites</span><span>{num(total.duties)} duties · {num(total.regular)} regular + {num(total.ot)} OT</span>
                  </li>
                )}
              </ul>
            )}
          </>
        )}</Ready>
        {missing && (
          <p className="border-t border-border/60 pt-3 text-sm">
            <span className="text-muted-foreground">Documents: </span>
            {missingNames.length === 0 ? "nothing missing" : <><span className={missing.overdue ? "text-destructive" : ""}>{missingNames.join(", ")} missing</span>{missing.due ? <span className="text-muted-foreground"> · due {day(missing.due)}</span> : null}</>}
          </p>
        )}
      </div>
      <footer className="flex flex-wrap gap-2 border-t border-border/60 px-5 py-3 max-sm:[&>*]:flex-1">
        {access.can("employees") && <Button type="button" className="h-11 gap-1.5" onClick={() => onGo(`/admin/candidates/${id}/details`)}>Open record <ArrowUpRight className="h-4 w-4" /></Button>}
        {canDuties && <Button type="button" variant={access.can("employees") ? "outline" : "default"} className="h-11 gap-1.5" onClick={() => onGo(`/admin/attendance/employee?employee=${id}${ym ? `&month=${ym}` : ""}`)}><CalendarDays className="h-4 w-4" /> Attendance</Button>}
        {phone && <Button asChild variant="outline" className="h-11 gap-1.5"><a href={`tel:${phone}`}><Phone className="h-4 w-4" /> Call</a></Button>}
      </footer>
    </div>
  );
}
