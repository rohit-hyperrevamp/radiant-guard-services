import { useQuery } from "@tanstack/react-query";
import { BriefcaseBusiness } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentPermissions } from "@/lib/rbac";

type OpenPosition = {
  id: string; title: string; designation: string | null; department: string | null; branch: string | null;
  positions: number; salary_min: number; salary_max: number; description: string;
};

const inr = (n: number) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;

/** Open job openings for field officers to refer people (read-only; Recruitment keeps the pipeline). */
export function OpenPositionsCard() {
  const { canWidget } = useCurrentPermissions();
  const q = useQuery({
    queryKey: ["rec", "open-positions"],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("rec_open_positions" as never);
      if (error) return null; // not deployed yet / no access: show nothing
      return (data as unknown as OpenPosition[]) ?? [];
    },
  });
  if (!canWidget("open_positions") || !q.data?.length) return null;
  return (
    <section data-testid="open-positions" className="rounded-3xl border border-border/70 bg-card p-5 shadow-sm">
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
          <BriefcaseBusiness className="h-5 w-5" />
        </span>
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Hiring</div>
          <h2 className="text-base font-bold text-foreground">Open positions</h2>
        </div>
        <span className="ml-auto rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
          {q.data.reduce((s, p) => s + (Number(p.positions) || 0), 0)} openings
        </span>
      </div>
      <ul className="divide-y divide-border/60">
        {q.data.map((p) => (
          <li key={p.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 text-sm">
            <span className="font-semibold text-foreground">{p.title}</span>
            <span className="text-muted-foreground">
              {[p.designation, p.branch].filter(Boolean).join(" · ")}
            </span>
            <span className="ml-auto text-xs text-muted-foreground">
              {p.positions} {p.positions === 1 ? "position" : "positions"}
              {Number(p.salary_max) > 0 ? ` · ${inr(p.salary_min)}–${inr(p.salary_max)}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">Know someone suitable? Add them with “Add new user” and HR will take it forward.</p>
    </section>
  );
}
