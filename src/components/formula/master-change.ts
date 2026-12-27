import { roleQuantity } from "@/lib/role-quantity";
import { normShift } from "@/lib/shift-resources";
// "Apply a Control Center formula change to existing contracts" — the maths.
//
// For one contract role: put the master's formula on the lines linked to that master, then
// recalculate the role exactly as the contract editor does on Save (settleStep* functions).
// Only the effect of THIS change is taken: a linked line gets its new amount, and any other
// line that depends on it (ESI on gross, management fee on CTC, …) moves by exactly the
// difference the change makes. Every other saved amount stays as it is, so nothing unrelated
// to the change can move.

import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { parseFormulaConfig } from "@/lib/formula-engine";
import { configToExpression, describeRecipe, expressionToRecipe } from "@/lib/formula-recipe";
import { normalizeFormulaLineBases } from "@/lib/base-components";
import { contractRoleBilling } from "@/lib/contract-rate-display";
import {
  hasConfiguredFormula,
  settleStepBenefits,
  settleStepComponents,
  settleStepDeductions,
  settleStepEmployer,
  type AllowanceType,
  type BenefitItem,
  type ContractResource,
  type ResourceComponent,
} from "@/lib/contract-lines";

export type MasterKind = "cost" | "allowance";
export type MasterFormula = {
  id: string;
  kind: MasterKind;
  name: string;
  formulaMode: string | null;
  formulaExpression: string | null;
  formulaVersion?: number | null;
};

type Line = { name: string; amount: number | string | null; formulaMode?: string | null; formulaExpression?: string | null; formulaVersion?: number | null; costComponentId?: string; allowanceId?: string | null; contractOverride?: boolean; roundOff?: boolean; calcType?: string | null };

export type RoleUsage = {
  resource: ContractResource;
  contractId: string;
  contractCode: string;
  contractEnd: string | null;
  unitId: string;
  unitCode: string;
  unitName: string;
  designation: string;
  /** Lines linked to the master, by what happens to them. */
  follows: Line[];
  ownVersion: Line[];
};

const sameFormula = (a: Line, m: MasterFormula) =>
  String(a.formulaExpression ?? "").trim() === String(m.formulaExpression ?? "").trim() &&
  (a.formulaMode ?? null) === (m.formulaMode ?? null);

/** Is this saved line linked to the master (and allowed to follow it)? */
function linked(line: Line, m: MasterFormula): boolean {
  return m.kind === "cost" ? line.costComponentId === m.id : line.allowanceId === m.id;
}
/** Lines a change can be applied to: linked, not edited on the contract, and formula-driven. */
function canFollow(line: Line): boolean {
  return line.contractOverride !== true && hasConfiguredFormula(line);
}

function listsOf(r: ContractResource): Line[][] {
  return [r.components as Line[], r.benefits as Line[], r.deductions as Line[], r.employerContributions as Line[]];
}

/** Every active contract role that has a line linked to this master. */
export async function loadMasterUsage(m: MasterFormula): Promise<RoleUsage[]> {
  const key = m.kind === "cost" ? "costComponentId" : "allowanceId";
  const cols = m.kind === "cost" ? ["benefits", "deductions", "employer_contributions"] : ["components", "benefits"];
  const select = "id,contract_id,designation_id,role_key,service_type_id,quantity,shift_hours,components,payroll_day_base_id,billing_day_base_id,benefits,deductions,employer_contributions,round_off_final,round_off_totals";
  const rows = new Map<string, Record<string, unknown>>();
  for (const col of cols) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from("contract_resources" as never)
        .select(select)
        .contains(col, JSON.stringify([{ [key]: m.id }]) as never)
        .order("id")
        .range(from, from + 999);
      if (error) throw error;
      for (const r of (data ?? []) as Record<string, unknown>[]) rows.set(String(r.id), r);
      if ((data ?? []).length < 1000) break;
    }
  }
  if (!rows.size) return [];
  const contractIds = [...new Set([...rows.values()].map((r) => String(r.contract_id)))];
  const contracts: Record<string, unknown>[] = [];
  for (let i = 0; i < contractIds.length; i += 150) {
    const { data, error } = await supabase
      .from("client_contracts" as never)
      .select("id,contract_code,end_date,status,unit_id,units(code,name)")
      .in("id", contractIds.slice(i, i + 150))
      .eq("status", "active");
    if (error) throw error;
    contracts.push(...((data ?? []) as Record<string, unknown>[]));
  }
  const byContract = new Map(contracts.map((c) => [String(c.id), c]));
  const desigIds = [...new Set([...rows.values()].map((r) => String(r.designation_id ?? "")).filter(Boolean))];
  const { data: desigs } = desigIds.length
    ? await supabase.from("designations" as never).select("id,name").in("id", desigIds)
    : { data: [] };
  const dName = new Map(((desigs ?? []) as { id: string; name: string }[]).map((d) => [d.id, d.name]));

  const out: RoleUsage[] = [];
  for (const r of rows.values()) {
    const c = byContract.get(String(r.contract_id));
    if (!c) continue; // only active contracts
    const resource = {
      id: String(r.id),
      designationId: r.designation_id ? String(r.designation_id) : "",
      roleKey: r.role_key ? String(r.role_key) : null,
      serviceTypeId: r.service_type_id ? String(r.service_type_id) : "",
      quantity: roleQuantity(r.quantity),
      shiftHours: normShift(r.shift_hours ?? 8),
      components: Array.isArray(r.components) ? (r.components as ResourceComponent[]) : [],
      payrollDayBaseId: r.payroll_day_base_id ? String(r.payroll_day_base_id) : null,
      billingDayBaseId: r.billing_day_base_id ? String(r.billing_day_base_id) : null,
      benefits: normalizeFormulaLineBases<BenefitItem>(r.benefits),
      deductions: normalizeFormulaLineBases<BenefitItem>(r.deductions),
      employerContributions: normalizeFormulaLineBases<BenefitItem>(r.employer_contributions),
      roundOffFinal: r.round_off_final === true,
      roundOffTotals: (r.round_off_totals ?? {}) as Record<string, boolean>,
    } as unknown as ContractResource;
    const lines = listsOf(resource).flat().filter((l) => linked(l, m));
    const unit = (c.units ?? {}) as { code?: string; name?: string };
    out.push({
      resource,
      contractId: String(c.id),
      contractCode: String(c.contract_code ?? ""),
      contractEnd: (c.end_date as string | null) ?? null,
      unitId: String(c.unit_id),
      unitCode: String(unit.code ?? ""),
      unitName: String(unit.name ?? ""),
      designation: dName.get(String(r.designation_id ?? "")) ?? "—",
      follows: lines.filter(canFollow),
      ownVersion: lines.filter((l) => !canFollow(l)),
    });
  }
  return out.sort((a, b) => a.unitCode.localeCompare(b.unitCode, undefined, { numeric: true }) || a.designation.localeCompare(b.designation));
}

function settleAll(r: ContractResource, allowanceTypes: AllowanceType[]) {
  const components = settleStepComponents(r.components, allowanceTypes);
  const benefits = settleStepBenefits(r.benefits, components, allowanceTypes);
  return {
    components,
    benefits,
    deductions: settleStepDeductions(r.deductions, components, benefits, allowanceTypes),
    employerContributions: settleStepEmployer(r.employerContributions, components, benefits, allowanceTypes),
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export type RoleChange = {
  next: ContractResource;
  /** Lines whose amount changes: name, old, new. */
  lines: { name: string; before: number; after: number }[];
  /** Monthly billing for ONE person on this role (what the contract screen shows). */
  billingBefore: number;
  billingAfter: number;
  /** Already on the new formula — nothing to do. */
  upToDate: boolean;
};

/** The role as it would be saved with the master's formula on its linked lines. */
export function roleWithMaster(u: RoleUsage, m: MasterFormula, allowanceTypes: AllowanceType[]): RoleChange {
  const r = u.resource;
  const billingBefore = contractRoleBilling(r);
  const targets = new Set(u.follows.filter((l) => !sameFormula(l, m)));
  if (!targets.size) return { next: r, lines: [], billingBefore, billingAfter: billingBefore, upToDate: true };

  const put = <T extends Line>(list: T[]) =>
    list.map((l) => (targets.has(l) ? { ...l, formulaMode: m.formulaMode, formulaExpression: m.formulaExpression, formulaVersion: m.formulaVersion ?? null } : l));
  const withMaster = {
    ...r,
    components: put(r.components as Line[]) as unknown as ResourceComponent[],
    benefits: put(r.benefits as Line[]) as unknown as BenefitItem[],
    deductions: put(r.deductions as Line[]) as unknown as BenefitItem[],
    employerContributions: put(r.employerContributions as Line[]) as unknown as BenefitItem[],
  } as ContractResource;

  const base = settleAll(r, allowanceTypes);
  const after = settleAll(withMaster, allowanceTypes);
  const changes: RoleChange["lines"] = [];
  const merge = (saved: Line[], swapped: Line[], b: Line[], a: Line[]) =>
    saved.map((line, i) => {
      const was = Number(line.amount) || 0;
      if (targets.has(line)) {
        const now = Number(a[i]?.amount) || 0;
        if (Math.abs(now - was) >= 0.005) changes.push({ name: line.name, before: was, after: now });
        return { ...swapped[i], amount: now };
      }
      const delta = (Number(a[i]?.amount) || 0) - (Number(b[i]?.amount) || 0);
      if (Math.abs(delta) < 0.005) return line; // untouched by this change: keep the saved amount
      const now = line.roundOff ? Number(a[i]?.amount) || 0 : r2(was + delta);
      changes.push({ name: line.name, before: was, after: now });
      return { ...line, amount: now };
    });
  const next = {
    ...r,
    components: merge(r.components as Line[], withMaster.components as Line[], base.components as Line[], after.components as Line[]),
    benefits: merge(r.benefits as Line[], withMaster.benefits as Line[], base.benefits as Line[], after.benefits as Line[]),
    deductions: merge(r.deductions as Line[], withMaster.deductions as Line[], base.deductions as Line[], after.deductions as Line[]),
    employerContributions: merge(r.employerContributions as Line[], withMaster.employerContributions as Line[], base.employerContributions as Line[], after.employerContributions as Line[]),
  } as unknown as ContractResource;
  return { next, lines: changes, billingBefore, billingAfter: contractRoleBilling(next), upToDate: false };
}

/** Payload for apply_master_formula_change (DB names). */
export function revisionItem(resourceId: string, next: ContractResource) {
  return {
    resource_id: resourceId,
    components: next.components,
    benefits: next.benefits,
    deductions: next.deductions,
    employer_contributions: next.employerContributions,
  };
}

/** Plain words for a saved formula ("12% of (Basic + DA), counting at most ₹15,000"). */
export function formulaInWords(mode: string | null, expression: string | null, payItems: string[] = []): string {
  const expr = configToExpression(parseFormulaConfig(mode, expression));
  if (!expr.trim()) return "No formula";
  const r = expressionToRecipe(expr);
  return r ? describeRecipe(r, payItems) : expr;
}

export function useMasterUsage(master: MasterFormula | null, enabled = true) {
  return useQuery({
    queryKey: ["formula-master-usage", master?.kind, master?.id],
    enabled: !!master && enabled,
    queryFn: () => loadMasterUsage(master!),
    staleTime: 0,
  });
}

