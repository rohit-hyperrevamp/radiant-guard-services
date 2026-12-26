import { statutoryHead } from "@/lib/statutory-heads";

type Line = { name: string; amount: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

function sumBy(lines: Line[], keep: (name: string) => boolean): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) {
    if (!keep(l.name)) continue;
    const k = l.name.trim().toLowerCase();
    out.set(k, round2((out.get(k) ?? 0) + (Number(l.amount) || 0)));
  }
  return out;
}

function sameMaps(a: Map<string, number>, b: Map<string, number>): boolean {
  const keys = new Set([...a.keys(), ...b.keys()]);
  for (const k of keys) if (Math.abs((a.get(k) ?? 0) - (b.get(k) ?? 0)) > 0.005) return false;
  return true;
}

/**
 * A statutory-only correction: the person's pay (paid days, every earning line, every
 * non-statutory deduction and employer line) is exactly what was processed, and only
 * PF / ESIC / PT / LWF / levy amounts move — e.g. a PT slab or ESIC coverage rule fixed
 * after the run was paid. Such people may join an attendance amendment even though their
 * own cells did not change; anyone whose wages would move still needs a real attendance change.
 */
export function isStatutoryOnlyChange(input: {
  paidDaysBefore: number;
  paidDaysAfter: number;
  earningsBefore: Line[];
  earningsAfter: Line[];
  deductionsBefore: Line[];
  deductionsAfter: Line[];
  employerBefore: Line[];
  employerAfter: Line[];
  /** Additions on the paid payslip / now: one entered or changed since is a difference to settle, not a wage change. */
  additionsBefore?: Line[];
  additionsAfter?: Line[];
}): boolean {
  if (Math.abs((input.paidDaysBefore || 0) - (input.paidDaysAfter || 0)) > 0.005) return false;
  const all = () => true;
  const statutory = (n: string) => statutoryHead(n) !== null;
  const other = (n: string) => statutoryHead(n) === null;
  if (!sameMaps(sumBy(input.earningsBefore, all), sumBy(input.earningsAfter, all))) return false;
  if (!sameMaps(sumBy(input.deductionsBefore, other), sumBy(input.deductionsAfter, other))) return false;
  if (!sameMaps(sumBy(input.employerBefore, other), sumBy(input.employerAfter, other))) return false;
  if (!sameMaps(sumBy(input.additionsBefore ?? [], all), sumBy(input.additionsAfter ?? [], all))) return true;
  const statBefore = [...input.deductionsBefore, ...input.employerBefore];
  const statAfter = [...input.deductionsAfter, ...input.employerAfter];
  return !sameMaps(sumBy(statBefore, statutory), sumBy(statAfter, statutory));
}
