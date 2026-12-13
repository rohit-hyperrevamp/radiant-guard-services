// One master item per calculation: a new Cost Component / Allowance whose formula gives exactly the
// same amounts as an existing item of the same side (employee / employer) is a duplicate — the
// copies split compliance heads and confuse people picking a line. Used before every create.

import { evaluateExpression, expressionVariables, parseFormulaConfig } from "@/lib/formula-engine";
import { configToExpression } from "@/lib/formula-recipe";

export type FormulaMaster = {
  id?: string;
  name: string;
  formula_mode: string | null;
  formula_expression: string | null;
  party?: string | null;
  state?: string | null;
};

function exprOf(m: FormulaMaster): string {
  if (!m.formula_expression || !m.formula_expression.trim()) return "";
  try {
    return configToExpression(parseFormulaConfig(m.formula_mode, m.formula_expression)).trim();
  } catch {
    return "";
  }
}

/** Same amounts on many independent made-up pay sheets (wide spread so caps and limits are crossed). */
export function sameFormulaAmounts(a: string, b: string): boolean {
  let vars: string[];
  try {
    vars = [...new Set([...expressionVariables(a), ...expressionVariables(b)])];
  } catch {
    return false;
  }
  let seed = 7;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 40; i++) {
    const ctx: Record<string, number> = {};
    for (const v of vars) ctx[v] = Math.round(rnd() * (i % 3 === 0 ? 120000 : 30000) * 100) / 100;
    try {
      if (Math.abs(evaluateExpression(a, { ...ctx }) - evaluateExpression(b, { ...ctx })) > 0.0001) return false;
    } catch {
      return false;
    }
  }
  return true;
}

const sameSide = (a?: string | null, b?: string | null) => !a || !b || a === "both" || b === "both" || a === b;
const sameState = (a?: string | null, b?: string | null) => (a || "N/A") === (b || "N/A");

/** The existing item that already calculates exactly like `candidate`, if any. */
export function findSameFormula(candidate: FormulaMaster, existing: FormulaMaster[], excludeId?: string | null): FormulaMaster | null {
  const mine = exprOf(candidate);
  if (!mine) return null;
  for (const m of existing) {
    if (excludeId && m.id === excludeId) continue;
    if (!sameSide(candidate.party, m.party) || !sameState(candidate.state, m.state)) continue;
    const theirs = exprOf(m);
    if (theirs && sameFormulaAmounts(mine, theirs)) return m;
  }
  return null;
}

export function duplicateFormulaMessage(m: FormulaMaster): string {
  return `This works out exactly like “${m.name}” (same amounts). Use “${m.name}” instead — or change the formula if this one is really different.`;
}
