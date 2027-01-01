import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, MapPin } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { DutySheet } from "@/lib/employee-duty-sheet";

type SiteRow = {
  unit_id: string;
  unit_code: string | null;
  unit_name: string | null;
  period_start: string;
  period_end: string;
  present_days: number;
  ed_days: number;
  working_days: number;
  is_regular: boolean;
  is_pinned: boolean;
};

const fmtDays = (n: number) => {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(4)));
};
const fmtDate = (d: string) =>
  new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });

/**
 * Click an employee's name on the attendance sheet to see every site where
 * attendance is entered for him this month, and which site is his regular one.
 * Counts come from `attendance_employee_site_summary` (counts only, access-checked).
 */
export function EmployeeSitesPopover({
  candidateId,
  unitId,
  month,
  fullName,
  sheet,
  children,
}: {
  candidateId: string;
  unitId: string;
  /** First day of the attendance month (YYYY-MM-01, month of the period end). */
  month: string;
  fullName: string;
  /** Counted together over all his clients: days and wording then follow the salary. */
  sheet?: DutySheet;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ["attendance-employee-sites", candidateId, unitId, month],
    enabled: open,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("attendance_employee_site_summary" as never, {
        _cand: candidateId,
        _unit: unitId,
        _month: month,
      } as never);
      if (error) throw error;
      return (data ?? []) as SiteRow[];
    },
  });

  const together = sheet?.together ? sheet : undefined;
  const rows = (data ?? []).map((r) => {
    const s = together?.sites.find((x) => x.unitId === r.unit_id);
    return s ? { ...r, present_days: s.regular, ed_days: s.overtime } : r;
  });
  const regular = rows.find((r) => r.is_regular);
  const monthLabel = new Date(`${month}T00:00:00`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="See where this person's attendance is entered this month"
          className="inline-flex items-center gap-1 rounded text-left underline decoration-dotted underline-offset-2 hover:text-primary print:no-underline"
        >
          {children}
          <MapPin className="h-3 w-3 shrink-0 text-muted-foreground print:hidden" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-3 print:hidden">
        <div className="mb-2">
          <div className="text-sm font-semibold text-foreground">{fullName}</div>
          <div className="text-xs text-muted-foreground">Attendance sites · {monthLabel}</div>
        </div>
        {isLoading ? (
          <div className="py-3 text-xs text-muted-foreground">Loading…</div>
        ) : error ? (
          <div className="py-3 text-xs text-destructive">
            {error instanceof Error && /not allowed/i.test(error.message)
              ? "You don't have access to see this."
              : "Could not load the sites. Try again."}
          </div>
        ) : rows.length === 0 ? (
          <div className="py-3 text-xs text-muted-foreground">No attendance entered for this month yet.</div>
        ) : (
          <>
            <ul className="space-y-1.5">
              {rows.map((r) => {
                const here = r.unit_id === unitId;
                return (
                  <li
                    key={r.unit_id}
                    className={cn(
                      "rounded-md border px-2 py-1.5",
                      r.is_regular ? "border-primary/40 bg-primary/5" : "border-border",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {here ? (
                          <>
                            {r.unit_code ?? "—"}
                            <span className="ml-1 font-normal text-muted-foreground">(this sheet)</span>
                          </>
                        ) : (
                          // Opens that site's sheet on the SAME attendance window — the site's
                          // default view is the current month, which looks blank for an old period.
                          <Link
                            to="/admin/attendance/$unitId"
                            params={{ unitId: r.unit_id }}
                            search={{
                              month: Number(r.period_end.slice(5, 7)) - 1,
                              year: Number(r.period_end.slice(0, 4)),
                              start: r.period_start,
                              end: r.period_end,
                            }}
                            onClick={() => setOpen(false)}
                            className="inline-flex items-center gap-1 text-primary underline underline-offset-2"
                            title={`Open ${r.unit_code ?? "this site"}'s sheet for ${fmtDate(r.period_start)}–${fmtDate(r.period_end)}`}
                          >
                            {r.unit_code ?? "—"}
                            <ExternalLink className="h-3 w-3" />
                          </Link>
                        )}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold",
                          r.is_regular ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                        )}
                      >
                        {r.is_regular ? (r.is_pinned ? "Regular · set by admin" : "Regular") : together ? "Also works here" : "Reliever (R)"}
                      </span>
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground" title={r.unit_name ?? ""}>
                      {r.unit_name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-foreground">
                      <span>
                        <b>{r.working_days}</b> days worked
                      </span>
                      <span>P {fmtDays(r.present_days)}</span>
                      <span>ED {fmtDays(r.ed_days)}</span>
                      <span className="text-muted-foreground">
                        {fmtDate(r.period_start)}–{fmtDate(r.period_end)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
              {regular
                ? together
                  ? `${regular.unit_code} has the most days. Duties at all these clients count together: regular until ${together.base == null ? "the month's number" : fmtDays(together.base)} is full, then OT.`
                  : regular.is_pinned
                  ? `${regular.unit_code} was chosen as the regular site by a Super Admin. Other sites count as reliever (Extra Duty only).`
                  : `The site with the most days worked (${regular.unit_code}) is the regular site. Other sites count as reliever (Extra Duty only).`
                : "No regular site yet — all entries this month are reliever / Extra Duty."}
            </p>
          </>
        )}
        <Link
          to="/admin/attendance/employee"
          search={{ employee: candidateId, month: (rows.find((r) => r.unit_id === unitId)?.period_end ?? month).slice(0, 7) }}
          onClick={() => setOpen(false)}
          className="mt-2 flex items-center justify-center gap-1 rounded-md bg-primary/10 px-2 py-1.5 text-xs font-semibold text-primary hover:bg-primary/15"
        >
          Open all sites in one sheet <ExternalLink className="h-3 w-3" />
        </Link>
      </PopoverContent>
    </Popover>
  );
}
