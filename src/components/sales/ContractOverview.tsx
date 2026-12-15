// Approver overview (owner 15-Dec): a sales deal, a rate revision or a contract edit request opens with the WHOLE
// picture in one view — client, contract, figures (people, billing, cost, margin) and the billing-vs-salary table
// per role — the same ClientView the Sales Clients pop-up uses, read-only ("review" mode). A deal with several
// sites shows one tab per site.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ClientView } from "@/components/sales/ClientView";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

const db = supabase as unknown as { from: (t: string) => any };

type C = { id: string; unit_id: string; prospect_code: string | null; contract_code: string | null; units: { name: string | null; code: string | null } | null };

/** Resolve the contracts an approval is about: explicit ids, or a rate revision's / edit request's contract. */
export function approvalContractIds(r: { workflow_key: string; entity_id: string | null; payload?: Record<string, unknown> | null }): { ids: string[]; revisionId?: string } {
  const p = (r.payload ?? {}) as { contracts?: { id?: string }[]; contract_id?: string };
  if (r.workflow_key === "sales_deal_approval") return { ids: (p.contracts ?? []).map((c) => c.id ?? "").filter(Boolean) };
  if (r.workflow_key === "contract_edit_access") return { ids: [p.contract_id ?? r.entity_id ?? ""].filter(Boolean) };
  return { ids: p.contract_id ? [p.contract_id] : [], revisionId: r.entity_id ?? undefined };
}

export function ContractOverview({ ids, revisionId, showDraft }: { ids: string[]; revisionId?: string; showDraft?: boolean }) {
  const session = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["approval-contract-overview", ids.join(","), revisionId ?? ""],
    enabled: session && (ids.length > 0 || !!revisionId),
    queryFn: async (): Promise<C[]> => {
      let list = ids;
      if (!list.length && revisionId) {
        const { data } = await db.from("crm_rate_revisions").select("contract_id").eq("id", revisionId).maybeSingle();
        list = data?.contract_id ? [String(data.contract_id)] : [];
      }
      if (!list.length) return [];
      const { data, error } = await db.from("client_contracts").select("id, unit_id, prospect_code, contract_code, units(name, code)").in("id", list);
      if (error) throw new Error(error.message);
      return (data ?? []) as C[];
    },
  });
  const [pick, setPick] = useState(0);
  const rows = q.data ?? [];
  if (q.isLoading) return <div className="h-40 animate-pulse rounded-[var(--r-card)] bg-muted/40" />;
  if (!rows.length) return null;
  const c = rows[Math.min(pick, rows.length - 1)];
  return (
    <div className="space-y-3">
      {rows.length > 1 ? (
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Sites">
          {rows.map((x, i) => (
            <button key={x.id} type="button" role="tab" aria-selected={i === pick} onClick={() => setPick(i)}
              className={cn("rounded-full border px-4 py-1.5 text-sm font-medium", i === pick ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
              {x.units?.name ?? x.prospect_code ?? "Site"}
            </button>
          ))}
        </div>
      ) : null}
      <ClientView key={c.id} unitId={c.unit_id} initialName={c.units?.name ?? undefined} initialContractId={c.id} mode="review" showDraft={showDraft} />
    </div>
  );
}
