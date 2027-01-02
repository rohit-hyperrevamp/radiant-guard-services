import { supabase } from "@/integrations/supabase/client";
import { contractResourceToRow, type ContractResource } from "@/lib/contract-lines";

/**
 * A change on a contract role must reach the rate that bills now (owner 28-Dec). About a third of the roles run on a
 * dated rate, which payroll and invoices read instead of the role. When bills are already made with that rate, the
 * person chooses: from the next invoice, or the existing bills too.
 */
export type RoleChangeEffect = {
  resource_id: string; rate_from: string | null; same_as_rate: boolean; closed: boolean; first_open: string | null;
  invoices: { start: string; end: string }[]; next_rate: string | null; draft_open: boolean;
};
export type RoleRateChange = { resourceId: string; designationId: string; patch: Record<string, unknown>; effect: RoleChangeEffect };
export type RoleChangeWhen = "current" | "next";

const LINES = ["components", "benefits", "deductions", "employer_contributions", "salary_structure"] as const;
const DAYS = ["payroll_day_base_id", "billing_day_base_id", "shift_hours", "round_off_final", "billing_wo_paid", "salary_wo_paid"] as const;
const OT = ["ot_basis", "ot_multiplier", "ot_formula", "ot_hourly_rate", "ot_hourly_esic", "ot_esi"] as const;

const stable = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(stable).join()}]`
    : v && typeof v === "object" ? `{${Object.entries(v).filter(([, x]) => x !== undefined && x !== null).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => `${k}:${stable(x)}`).join()}}`
      : JSON.stringify(v ?? null);

/** The OT columns of a revised rate: saved on it only when they differ from the role's (or the rate already has its own). */
export function datedOtColumns(r: ContractResource, role: ContractResource, own: { ot?: boolean; formula?: boolean; round?: boolean }): Record<string, unknown> {
  const a = contractResourceToRow(role) as Record<string, unknown>;
  const b = contractResourceToRow(r) as Record<string, unknown>;
  return {
    ...(own.ot || OT.some((k) => stable(a[k]) !== stable(b[k])) ? Object.fromEntries(OT.map((k) => [k, b[k]])) : {}),
    ...(own.formula || stable(a.invoice_ed_rate_formula) !== stable(b.invoice_ed_rate_formula)
      ? { invoice_ed_rate_formula: b.ot_basis === "hourly" ? "" : b.invoice_ed_rate_formula ?? "" } : {}),
    ...(own.round || stable(a.round_off_final) !== stable(b.round_off_final) ? { round_off_final: b.round_off_final === true } : {}),
  };
}

/** Only the parts of the rate that were really changed; null when nothing about money changed. */
export function rolePatch(before: ContractResource, after: ContractResource): Record<string, unknown> | null {
  const a = contractResourceToRow(before) as Record<string, unknown>;
  const b = contractResourceToRow(after) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const k of [...LINES, ...DAYS]) if (k in b && stable(a[k]) !== stable(b[k])) patch[k] = b[k];
  if ("components" in patch) patch.gross = b.gross;
  if (OT.some((k) => stable(a[k]) !== stable(b[k]))) for (const k of OT) patch[k] = b[k];
  // The invoice's OT formula is dated too ('' = billed without one; a per-hour rate wins over it).
  if (stable(a.invoice_ed_rate_formula) !== stable(b.invoice_ed_rate_formula)) patch.invoice_ed_rate_formula = b.ot_basis === "hourly" ? "" : b.invoice_ed_rate_formula ?? "";
  return Object.keys(patch).length ? patch : null;
}

/** "From the next invoice": the role is saved with the rate it had; everything else that was edited stays. */
export function keepOldRate(before: ContractResource, after: ContractResource): ContractResource {
  return {
    ...after,
    components: before.components, benefits: before.benefits, deductions: before.deductions, employerContributions: before.employerContributions,
    salaryStructure: before.salaryStructure, payrollDayBaseId: before.payrollDayBaseId, billingDayBaseId: before.billingDayBaseId, shiftHours: before.shiftHours,
    billingWoPaid: before.billingWoPaid, salaryWoPaid: before.salaryWoPaid,
    roundOffFinal: before.roundOffFinal, otBasis: before.otBasis, otMultiplier: before.otMultiplier, otFormula: before.otFormula,
    otHourlyRate: before.otHourlyRate, otHourlyEsic: before.otHourlyEsic, otEsi: before.otEsi,
    invoiceEdRateFormula: before.invoiceEdRateFormula,
  };
}

export async function findRoleRateChanges(contractId: string, before: ContractResource[], after: ContractResource[]): Promise<RoleRateChange[]> {
  const old = new Map(before.filter((r) => r.id).map((r) => [String(r.id), r]));
  const changed = after.flatMap((r) => {
    const b = r.id ? old.get(String(r.id)) : undefined;
    const patch = b ? rolePatch(b, r) : null;
    return patch ? [{ resourceId: String(r.id), designationId: r.designationId, patch }] : [];
  });
  if (!changed.length) return [];
  const { data, error } = await supabase.rpc("contract_role_change_effect" as never, { _contract: contractId } as never);
  if (error) throw error;
  const effects = new Map(((data ?? []) as unknown as RoleChangeEffect[]).map((e) => [e.resource_id, e]));
  return changed.flatMap((c) => { const effect = effects.get(c.resourceId); return effect ? [{ ...c, effect }] : []; });
}

/** The role shows other amounts than the rate that bills: the change belongs in that rate, not here. */
export const onWrongRate = (c: RoleRateChange) => !!c.effect.rate_from && !c.effect.same_as_rate;
/** Bills or payrolls exist that this change would alter: ask when it starts. */
export const needsStartChoice = (c: RoleRateChange) => c.effect.closed;

export async function applyRoleRateChange(c: RoleRateChange, when: RoleChangeWhen): Promise<string> {
  const { data, error } = await supabase.rpc("contract_role_change_apply" as never, { _resource: c.resourceId, _mode: when, _patch: c.patch } as never);
  if (error) throw error;
  return String(data ?? "");
}
