import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

const db = supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A temporary employee ID ("temp …") — given when a card names someone not yet onboarded. */
export const isTempEmployeeCode = (code: string | null | undefined) => /^\s*temp\b/i.test(code ?? "");

/**
 * Small notice on the attendance, payroll and invoice pages when anyone with a temporary ID has
 * attendance at this site in this period, so the ID gets replaced with the real employee ID.
 * Two small reads: the few temp-ID people, then whether they have entries here — never the whole sheet.
 */
export function TempIdNotice({ unitId, periodStart, periodEnd }: { unitId: string; periodStart: string; periodEnd: string }) {
  const session = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["temp-id-notice", unitId, periodStart, periodEnd],
    enabled: session && !!unitId && !!periodStart && !!periodEnd,
    staleTime: 60_000,
    queryFn: async () => {
      const { data: temps, error } = await db
        .from("candidates")
        .select("id, employee_code, full_name")
        .ilike("employee_code", "temp%")
        .limit(200);
      if (error || !temps?.length) return [] as { id: string; employee_code: string; full_name: string }[];
      const { data: rows } = await db
        .from("attendance_entries")
        .select("candidate_id")
        .eq("unit_id", unitId)
        .gte("entry_date", periodStart)
        .lte("entry_date", periodEnd)
        .in("candidate_id", temps.map((t: { id: string }) => t.id))
        .limit(1000);
      const here = new Set((rows ?? []).map((r: { candidate_id: string }) => r.candidate_id));
      return (temps as { id: string; employee_code: string; full_name: string }[]).filter((t) => here.has(t.id));
    },
  });
  const people = q.data ?? [];
  if (!people.length) return null;
  return (
    <div role="note" className="flex items-start gap-2 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200 print:hidden">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div>
        <span className="font-semibold">Temporary ID on this sheet:</span>{" "}
        {people.map((p) => `${p.full_name} (${p.employee_code})`).join(", ")}. Replace with the real employee ID once onboarded.
      </div>
    </div>
  );
}
