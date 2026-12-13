// Contract lines are the single source of truth for formulas.
//
// A contract role stores every pay line WITH its formula (copied from the Control Center
// master when the line was added). Payroll, invoices, dashboards and the contract editor all
// evaluate that saved formula. Editing a master in Control Center changes only contracts made
// afterwards; existing contracts change only when someone chooses "Apply to existing
// contracts", which writes a dated rate revision (old rate until the day before, new rate from
// the chosen date) — so a master edit can never silently move payroll or invoice numbers,
// including months already issued.
//
// Until 14-Dec-2026 these helpers overlaid the latest master formula at calculation time
// (invoices and internal payroll followed every master edit immediately and retroactively,
// client payroll did not). They are kept as no-ops so every caller has one behaviour.

import { supabase } from "@/integrations/supabase/client";

type LineWithIds = {
  name: string;
  amount: number | string | null;
  calcType?: string | null;
  allowanceId?: string | null;
  costComponentId?: string | null;
  formulaMode?: string | null;
  formulaExpression?: string | null;
  formulaVersion?: number | null;
  [k: string]: unknown;
};

type ResourceShape = {
  components: LineWithIds[];
  benefits?: LineWithIds[];
  deductions?: LineWithIds[];
  employerContributions?: LineWithIds[];
  [k: string]: unknown;
};


export type FormulaMaster = {
  mode: string | null;
  expr: string | null;
  version: number | null;
  fixedCalcMethod?: string | null;
  fixedDutyComponents?: string[] | null;
  fixedDutyDivisor?: string | null;
};

/** Master formula ids referenced by these contract lines. */
export function formulaMasterIds<T extends ResourceShape>(resources: T[]) {
  const allowanceIds = new Set<string>();
  const costIds = new Set<string>();
  for (const r of resources) {
    for (const c of r.components ?? []) {
      if (c.allowanceId) allowanceIds.add(String(c.allowanceId));
    }
    for (const list of [r.benefits ?? [], r.deductions ?? [], r.employerContributions ?? []]) {
      for (const it of list) {
        if (it.allowanceId) allowanceIds.add(String(it.allowanceId));
        if (it.costComponentId && !String(it.costComponentId).startsWith("__")) {
          costIds.add(String(it.costComponentId));
        }
      }
    }
  }
  return { allowanceIds, costIds };
}

/** Kept for callers: masters are no longer overlaid, so nothing is loaded. */
export async function loadAllFormulaMasters(_db: unknown = supabase): Promise<Map<string, FormulaMaster>> {
  return new Map();
}

/** Contract lines as saved — their own formulas are authoritative. */
export async function hydrateFormulasFromMaster<T extends ResourceShape>(resources: T[]): Promise<T[]> {
  return resources;
}

/** Contract lines as saved — their own formulas are authoritative. */
export function hydrateFormulasWith<T extends ResourceShape>(resources: T[], _masterById?: Map<string, FormulaMaster>): T[] {
  return resources;
}
