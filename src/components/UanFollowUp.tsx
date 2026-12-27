import { CardInfo } from "@/components/WhyHint";
import { pollMs } from "@/lib/device-perf";
import { MiniDotMatrix } from "@/components/charts/MiniViz";
import { TileNumber } from "@/components/TileNumber";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchAllPages } from "@/lib/supabase-batch";
import { cn } from "@/lib/utils";

/** The pop-up lists the newest of them; the number on the tile counts everyone. */
const MAX_SHOWN = 500;

type MissingUan = {
  id: string;
  full_name: string;
  employee_code: string | null;
  candidate_code: string | null;
  unit_id: string | null;
  preferred_joining_date: string | null;
  created_at: string;
  uan_missing_since: string | null;
};

function dayAge(row: MissingUan) {
  const source = String(row.uan_missing_since ?? row.preferred_joining_date ?? row.created_at).slice(
    0,
    10,
  );
  const start = new Date(`${source}T00:00:00`).getTime();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.max(0, Math.floor((today.getTime() - start) / 86400000));
  const due = new Date(start + 7 * 86400000).toISOString().slice(0, 10);
  return { source, due, days };
}

export function UanFollowUp({
  fieldOfficerUserId,
  fieldOfficerCandidateId,
  compact: _compact = false,
  className,
}: {
  fieldOfficerUserId?: string | null;
  fieldOfficerCandidateId?: string | null;
  compact?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const scoped = Boolean(fieldOfficerUserId || fieldOfficerCandidateId);
  const q = useQuery({
    queryKey: ["uan-follow-up", fieldOfficerUserId ?? "hr", fieldOfficerCandidateId ?? "all"],
    // UAN gaps change on profile edits, not minute to minute, so refresh every 5 minutes.
    staleTime: 5 * 60_000,
    refetchInterval: () => pollMs(5 * 60_000),
    queryFn: async () => {
      const filters = [
        fieldOfficerUserId ? `created_by.eq.${fieldOfficerUserId}` : "",
        fieldOfficerCandidateId ? `reports_to.eq.${fieldOfficerCandidateId}` : "",
      ].filter(Boolean);
      // The database picks who has no valid UAN, page by page: one request returns at most 1,000 people, so a single
      // read counted only the newest thousand employees (and downloaded everyone's compliance record to do it).
      const missing = await fetchAllPages<MissingUan>((from, to) => {
        let query = supabase
          .from("candidates")
          .select("id,full_name,employee_code,candidate_code,unit_id,preferred_joining_date,created_at,uan_missing_since:compliance->>uan_missing_since")
          .eq("is_enabled", true)
          .in("status", ["active", "approved"])
          .or('compliance->>uan.is.null,compliance->>uan.not.match."^ *1[0-9]{11} *$"');
        if (scoped && filters.length) query = query.or(filters.join(","));
        return query.order("created_at", { ascending: false }).order("id").range(from, to);
      });
      const unitIds = Array.from(
        new Set(missing.map((r) => r.unit_id).filter(Boolean)),
      ) as string[];
      const names = new Map<string, string>();
      // In parts: hundreds of site ids do not fit in one request address.
      for (let i = 0; i < unitIds.length; i += 150) {
        const { data: units } = await supabase
          .from("units")
          .select("id,name,code")
          .in("id", unitIds.slice(i, i + 150));
        for (const unit of units ?? []) names.set(unit.id, `${unit.name} · ${unit.code}`);
      }
      return missing.map((row) => ({
        ...row,
        unitName: row.unit_id ? (names.get(row.unit_id) ?? "Assigned unit") : "Not posted",
        ...dayAge(row),
      }));
    },
  });
  const rows = q.data ?? [];
  const overdue = useMemo(() => rows.filter((r) => r.days >= 7).length, [rows]);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        onClick={() => setOpen(true)}
        className={cn(
          "dashboard-summary-tile group flex w-full min-w-0 flex-col items-stretch border border-border/50 bg-secondary text-left shadow-sm transition hover:border-primary/35 hover:bg-secondary hover:shadow-md",
          className,
        )}
      >
        <div className="min-w-0">
          <TileNumber variant="label" after={<CardInfo k="uan" />} className="dashboard-tile-title text-foreground">
            UAN follow-up
          </TileNumber>
          <TileNumber variant="label" className="mt-1 text-[11px] text-muted-foreground">
            {overdue ? `${overdue} overdue` : "Seven-day follow-up"}
          </TileNumber>
        </div>
        <div className="mt-3">
              <MiniDotMatrix
            filled={overdue}
            total={Math.max(rows.length, overdue)}
            cols={14}
            rows={2}
            tone="red"
            label={`${overdue} overdue of ${rows.length}`}
          />
            </div>
        <div className="mt-auto flex min-w-0 items-end justify-between gap-3">
              <TileNumber className="display-num text-[28px] sm:text-[38px] xl:text-[42px] text-foreground">
            {q.isLoading || (q.isError && !q.data) ? "—" : rows.length.toLocaleString("en-IN")}
          </TileNumber>
            </div>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>UAN follow-up</DialogTitle>
            <DialogDescription>
              Employees without a valid UAN, tracked from onboarding.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {rows.length > MAX_SHOWN && (
              <p className="text-xs text-muted-foreground">Showing the newest {MAX_SHOWN} of {rows.length.toLocaleString("en-IN")}.</p>
            )}
            {rows.length === 0 ? (q.isError || q.isLoading) ? null : (
              <div className="py-10 text-center text-sm text-muted-foreground">
                All UANs are complete.
              </div>
            ) : (
              rows.slice(0, MAX_SHOWN).map((row) => {
                const tone =
                  row.days >= 7
                    ? "border-destructive/30 bg-destructive/5 text-destructive"
                    : row.days >= 4
                      ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
                return (
                  <div
                    key={row.id}
                    className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-foreground">{row.full_name}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        {row.employee_code || row.candidate_code || "Code pending"} · {row.unitName}
                      </div>
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        Missing since {row.source} · Due {row.due}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 sm:justify-end">
                      <span
                        className={cn(
                          "rounded-full border px-2 py-1 text-[11px] font-semibold",
                          tone,
                        )}
                      >
                        {row.days >= 7 ? `${row.days - 7}d overdue` : `${7 - row.days}d left`}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
          {q.isError && (
            <div className="flex items-center gap-2 text-sm text-destructive">
              <AlertTriangle className="h-4 w-4" />
              Could not load UAN follow-ups.
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
