import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { ArrearsSummary } from "@/lib/rate-revision-backdate";

/** What the person sending it sees: totals only, never each guard's pay. */
export type RevisionArrearsPreview = { closed: boolean; reason: string; firstOpen: string | null; summary: ArrearsSummary | null };
type Reply = Promise<{ data: unknown; error: { message: string } | null }>;
type Reader = { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => Reply } } }; rpc: (fn: string, a: Record<string, unknown>) => Reply };

/**
 * Arrears for the closed days are worked out here with full sight of attendance and staff: a salesperson sees neither,
 * and their browser found nobody and ₹0. Who may send is still decided by the database as that person.
 */
async function arrearsOf(user: Reader, revisionId: string) {
  const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
  const { computeRevisionArrears } = await import("@/lib/rate-revision-backdate");
  const own = await user.from("crm_rate_revisions").select("id,contract_id,effective_from").eq("id", revisionId).maybeSingle();
  if (own.error) throw new Error(own.error.message);
  const rev = own.data as { contract_id: string; effective_from: string | null } | null;
  if (!rev) throw new Error("Rate revision not found");
  if (!rev.effective_from) throw new Error("Send the revised rates to the client first");
  const [contract, drafts] = await Promise.all([
    supabaseAdmin.from("client_contracts").select("end_date").eq("id", rev.contract_id).maybeSingle(),
    supabaseAdmin.from("contract_rate_revisions" as never).select("*, contract_resources!inner(designation_id)").eq("contract_id", rev.contract_id).eq("status", "new_rate"),
  ]);
  const failed = contract.error ?? drafts.error;
  if (failed) throw new Error(failed.message);
  type Draft = { resource_id: string; contract_resources?: { designation_id: string | null } | null };
  const rows = (drafts.data ?? []) as unknown as Draft[];
  // designation_id has no foreign key on contract_resources (only the experience pair does), so an embedded
  // designations(name) reads the pair and came back empty: arrears had no role name on the approval and invoice.
  const ids = [...new Set(rows.map((r) => r.contract_resources?.designation_id).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data, error } = await supabaseAdmin.from("designations").select("id,name").in("id", ids);
    if (error) throw new Error(error.message);
    for (const d of data ?? []) names.set(d.id, d.name);
  }
  return computeRevisionArrears({
    effectiveFrom: rev.effective_from,
    contractEnd: contract.data?.end_date ?? null,
    drafts: rows.map(({ contract_resources: role, ...rate }) => ({ resource_id: rate.resource_id, label: names.get(role?.designation_id ?? "") ?? "", rate })),
  }, supabaseAdmin as never, async (resource, from, to) => {
    const { data, error } = await user.rpc("rate_change_closed_info", { _resource_id: resource, _from: from, _to: to });
    if (error) throw new Error(error.message);
    return data as never;
  });
}

export const previewRevisionArrears = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ revisionId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<RevisionArrearsPreview> => {
    const { summariseArrears } = await import("@/lib/rate-revision-backdate");
    const r = await arrearsOf(context.supabase as unknown as Reader, data.revisionId);
    return { closed: r.closed, reason: r.reason, firstOpen: r.firstOpen, summary: r.closed ? summariseArrears(r.roles) : null };
  });

export const submitRateRevision = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ revisionId: z.string().uuid(), compare: z.array(z.record(z.string(), z.unknown())).max(200) }).parse(d))
  .handler(async ({ data, context }) => {
    const user = context.supabase as unknown as Reader;
    const r = await arrearsOf(user, data.revisionId);
    const { error } = await user.rpc("crm_rate_revision_submit", { _id: data.revisionId, _arrears: r.closed ? r.roles : null, _compare: data.compare });
    if (error) throw new Error(error.message);
    return { ok: true };
  });
