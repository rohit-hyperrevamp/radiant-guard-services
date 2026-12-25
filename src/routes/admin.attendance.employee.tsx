import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight, UserRound } from "lucide-react";
import { AttendanceViewSwitch } from "@/components/attendance/AttendanceViewSwitch";
import { EmployeeDutySheet } from "@/components/attendance/EmployeeDutySheet";
import { MonthYearPicker } from "@/components/MonthYearPicker";
import { PageHeader } from "@/components/PageHeader";
import { ListSkeleton } from "@/components/Skeletons";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { searchCandidates } from "@/lib/employee-search";
import { useOperationsFocus, OPS_PEOPLE_ROLE_KEYS } from "@/lib/ops-scope";
import { useOperationalUnitScope } from "@/lib/use-manager-scope";

export const Route = createFileRoute("/admin/attendance/employee")({
  // Opened from a name on a client's sheet: that person and month at once.
  validateSearch: (s: Record<string, unknown>): { employee?: string; month?: string } => ({
    ...(typeof s.employee === "string" && /^[0-9a-f-]{36}$/i.test(s.employee) ? { employee: s.employee } : {}),
    ...(typeof s.month === "string" && /^\d{4}-\d{2}$/.test(s.month) ? { month: s.month } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Employee Attendance | Radiant Guard Services" },
      { name: "description", content: "Search employees and review attendance across assigned clients." },
      { property: "og:title", content: "Employee Attendance | Radiant Guard Services" },
      { property: "og:description", content: "Search employees and review attendance across assigned clients." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: EmployeeAttendanceLookupPage,
});

const PERSON_COLS = "id, full_name, employee_code, mobile, status, is_enabled";
type Person = { id: string; full_name: string | null; employee_code: string | null; mobile: string | null; status: string | null; is_enabled: boolean | null };
const working = (p: Person) => !!p.is_enabled && (p.status === "active" || p.status === "approved");

/** Attendance "By employee": one person, all sites, one sheet. Person and month live in the address, so Back and refresh keep them. */
function EmployeeAttendanceLookupPage() {
  const link = Route.useSearch();
  const navigate = useNavigate();
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const [thisMonth] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7));
  const month = link.month ?? thisMonth;
  const foScope = useOperationalUnitScope();
  const opsFocus = useOperationsFocus();
  const open = (next: { employee?: string; month?: string }) => void navigate({ to: "/admin/attendance/employee", search: { employee: link.employee, month, ...next }, replace: true });

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(term.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [term]);

  const searchQ = useQuery({
    queryKey: ["attendance-employee-search", search, opsFocus],
    enabled: search.length >= 2,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => searchCandidates<Person>({
      term: search, select: PERSON_COLS, limit: 25, groupOf: (p) => (working(p) ? 0 : 1),
      // Operations leaders only look up field officers and the managers they report to, never the guard roster.
      apply: (q) => (opsFocus ? q.in("role_key", Array.from(OPS_PEOPLE_ROLE_KEYS)) : q).abortSignal(signal),
    }),
  });
  const personQ = useQuery({
    queryKey: ["attendance-employee-linked", link.employee],
    enabled: !!link.employee,
    queryFn: async (): Promise<Person | null> => {
      const { data, error } = await supabase.from("candidates").select(PERSON_COLS).eq("id", link.employee!).maybeSingle();
      if (error) throw error;
      return data as Person | null;
    },
  });
  const person = link.employee ? personQ.data : null;
  const hits = searchQ.data ?? [];
  const typing = term.trim().length >= 2;

  return (
    <div className="page-shell space-y-4">
      <PageHeader
        title="Attendance by employee"
        eyebrow="Attendance"
        icon={UserRound}
        description="One person, all sites, one sheet: regular and OT duties."
        crumbs={[{ label: "Attendance", to: "/admin/attendance" }, { label: "By employee" }]}
      />
      <AttendanceViewSwitch active="employee" month={month} />

      <div className="rounded-xl border border-border/70 bg-card p-2.5 shadow-sm sm:rounded-3xl sm:p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search name, employee ID or mobile" aria-label="Search employees" className="h-11 flex-1 rounded-xl px-4" />
          <MonthYearPicker className="rounded-full" value={month} onChange={(m) => open({ month: m })} />
        </div>
        {typing && (
          <div className="mt-3 max-h-72 overflow-y-auto rounded-2xl border border-border/60" aria-busy={searchQ.isFetching}>
            {searchQ.isError ? (
              <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">Search did not load. Check the internet and try again.</p>
            ) : searchQ.isPending ? (
              <div className="p-3"><ListSkeleton rows={3} /></div>
            ) : hits.length === 0 ? (
              <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">{searchQ.isFetching || search !== term.trim() ? "Searching…" : `Nobody found for “${search}”.`}</p>
            ) : (
              <ul className="divide-y divide-border/60">
                {hits.map((h) => (
                  <li key={h.id}>
                    <button type="button" data-panel onClick={() => { open({ employee: h.id }); setTerm(""); }}
                      className={`flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/60 ${link.employee === h.id ? "bg-muted/70" : ""}`}>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-foreground">{h.full_name}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">{[h.employee_code, h.mobile, working(h) ? "" : "not working now"].filter(Boolean).join(" · ")}</span>
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {!link.employee ? (
        <div className="rounded-3xl border border-dashed border-border/70 bg-card/60 px-6 py-14 text-center">
          <UserRound className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-semibold text-foreground">Search for an employee</p>
          <p className="mt-1 text-xs text-muted-foreground">You see every site this person worked at in one sheet, with regular and OT duties.</p>
        </div>
      ) : personQ.isPending ? <ListSkeleton rows={4} /> : !person ? (
        <p role="status" className="rounded-2xl border border-border/70 bg-card px-5 py-10 text-center text-sm text-muted-foreground">
          {personQ.isError ? "This person could not be loaded. Check the internet and try again." : "This person is not shown to you."}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-border/70 bg-card px-3 py-2.5 shadow-sm sm:rounded-3xl sm:px-5 sm:py-3">
            <p className="truncate font-display text-base font-bold tracking-tight text-foreground">{person.full_name}</p>
            <p className="truncate text-[11px] text-muted-foreground">{[person.employee_code, person.mobile, working(person) ? "" : "not working now"].filter(Boolean).join(" · ")}</p>
          </div>
          <EmployeeDutySheet key={`${person.id}|${month}`} candidateId={person.id} name={`${person.employee_code ?? ""} ${person.full_name ?? ""}`.trim()} month={month} onlyUnits={foScope.isScoped ? foScope.unitIds : null} />
        </div>
      )}
    </div>
  );
}
