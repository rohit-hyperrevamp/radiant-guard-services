import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, MapPinned, Search, UserRound, X } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { useOperationalUnitScope } from "@/lib/use-manager-scope";
import { ListSkeleton } from "@/components/Skeletons";
import { EmployeeDutySheet } from "@/components/attendance/EmployeeDutySheet";
import { useOperationsFocus, OPS_PEOPLE_ROLE_KEYS } from "@/lib/ops-scope";
import { useSessionState } from "@/lib/use-session-state";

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

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const pad = (n: number) => String(n).padStart(2, "0");

type CandidateHit = {
  id: string;
  full_name: string;
  employee_code: string | null;
  candidate_code: string | null;
  mobile: string | null;
  status: string | null;
  is_enabled: boolean | null;
  unit_id: string | null;
};

function EmployeeAttendanceLookupPage() {
  const link = Route.useSearch();
  const now = link.month ? new Date(`${link.month}-01T00:00:00`) : new Date();
  const [term, setTerm] = useSessionState("admin.attendance.employee:term", "");
  const [debouncedTerm, setDebouncedTerm] = useState("");
  const [selected, setSelected] = useState<CandidateHit | null>(null);
  const [monthIdx, setMonthIdx] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());
  const foScope = useOperationalUnitScope();
  const opsFocus = useOperationsFocus();

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedTerm(term.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [term]);
  const search = debouncedTerm;

  const searchQ = useQuery({
    queryKey: ["attendance-employee-search", search, opsFocus],
    enabled: search.length >= 2,
    staleTime: 15_000,
    queryFn: async (): Promise<CandidateHit[]> => {
      const like = `%${search}%`;
      let qb = supabase
        .from("candidates")
        .select("id, full_name, employee_code, candidate_code, mobile, status, is_enabled, unit_id")
        .or(
          `full_name.ilike.${like},employee_code.ilike.${like},candidate_code.ilike.${like},mobile.ilike.${like}`,
        );
      // Operations leaders only look up field officers and the managers they
      // report to — never the guard roster.
      if (opsFocus) qb = qb.in("role_key", Array.from(OPS_PEOPLE_ROLE_KEYS));
      const { data, error } = await qb.order("full_name").limit(25);
      if (error) throw error;
      return (data ?? []) as CandidateHit[];
    },
  });

  const linked = useQuery({
    queryKey: ["attendance-employee-linked", link.employee],
    enabled: !!link.employee,
    queryFn: async (): Promise<CandidateHit | null> => {
      const { data, error } = await supabase.from("candidates").select("id, full_name, employee_code, candidate_code, mobile, status, is_enabled, unit_id").eq("id", link.employee!).maybeSingle();
      if (error) throw error;
      return data as CandidateHit | null;
    },
  });
  useEffect(() => { if (linked.data) setSelected(linked.data); }, [linked.data]);
  const month = `${year}-${pad(monthIdx + 1)}`;

  const hits = searchQ.data ?? [];

  return (
    <div className="page-shell space-y-4">
      <PageHeader
        title="Employee attendance lookup"
        eyebrow="Attendance"
        icon={UserRound}
        description="One person, all sites, one sheet: regular and OT duties."
        crumbs={[{ label: "Attendance", to: "/admin/attendance" }, { label: "Employee lookup" }]}
        actions={
          <Button asChild variant="outline" size="sm" className="h-10 gap-1.5 text-xs">
            <Link to="/admin/attendance">
              <MapPinned className="h-3.5 w-3.5" /> Client view
            </Link>
          </Button>
        }
      />

      <div className="rounded-xl border border-border/70 bg-card p-2.5 shadow-sm sm:rounded-3xl sm:p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Search employees…"
              className="h-10 rounded-xl pl-10 pr-11 sm:h-12"
            />
            {term && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setTerm("")}
                className="absolute right-1 top-1/2 h-10 w-10 -translate-y-1/2 rounded-full text-muted-foreground"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          <div className="grid grid-cols-[minmax(0,1.45fr)_1px_minmax(0,1fr)] items-center gap-1 rounded-xl border border-border/70 bg-background/60 p-1 sm:flex sm:rounded-2xl sm:p-1.5">
            <Select value={String(monthIdx)} onValueChange={(v) => setMonthIdx(Number(v))}>
              <SelectTrigger className="h-10 w-full rounded-xl border-0 bg-transparent shadow-none focus:ring-0 sm:w-auto sm:min-w-[128px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONTH_NAMES.map((m, i) => (
                  <SelectItem key={m} value={String(i)}>{m}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="h-5 w-px bg-border/70" />
            <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
              <SelectTrigger className="h-10 w-full rounded-xl border-0 bg-transparent shadow-none focus:ring-0 sm:w-[92px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[year - 2, year - 1, year, year + 1].map((y) => (
                  <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {search.length >= 2 && (
          <div className="mt-3 max-h-72 overflow-y-auto rounded-2xl border border-border/60">
            {searchQ.isLoading ? (
              <div className="p-3"><ListSkeleton rows={3} /></div>
            ) : hits.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">No employee matched “{search}”.</p>
            ) : (
              <ul className="divide-y divide-border/60">
                {hits.map((h) => (
                  <li key={h.id}>
                    <button
                      type="button"
                      onClick={() => { setSelected(h); setTerm(""); }}
                      className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/60 ${
                        selected?.id === h.id ? "bg-muted/70" : ""
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-foreground">{h.full_name}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {[h.employee_code || h.candidate_code, h.mobile, h.status].filter(Boolean).join(" · ")}
                        </span>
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

      {!selected ? (
        <div className="rounded-3xl border border-dashed border-border/70 bg-card/60 px-6 py-14 text-center">
          <UserRound className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-semibold text-foreground">Search for an employee</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Type at least two characters. You see all the sites this person worked at in one sheet, with regular and OT.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
        <div className="grid grid-cols-1 gap-2 rounded-xl border border-border/70 bg-card px-3 py-2.5 shadow-sm sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:rounded-3xl sm:px-5 sm:py-3">
            <div className="min-w-0">
              <p className="truncate font-display text-base font-bold tracking-tight text-foreground">
                {selected.full_name}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {[selected.employee_code || selected.candidate_code, selected.mobile].filter(Boolean).join(" · ")} ·{" "}
                {MONTH_NAMES[monthIdx]} {year}
              </p>
            </div>
          </div>

          <EmployeeDutySheet key={`${selected.id}|${month}`} candidateId={selected.id} name={`${selected.employee_code || selected.candidate_code || ""} ${selected.full_name}`.trim()} month={month} onlyUnits={foScope.isScoped ? foScope.unitIds : null} />
        </div>
      )}
    </div>
  );
}
