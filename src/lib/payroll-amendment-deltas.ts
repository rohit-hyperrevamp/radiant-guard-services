import { cleanLedgerName, type PayrollUnitRow } from "@/lib/payroll-engine";
import { isBillingAddOn, legacyAddOnTotal } from "@/lib/contract-billing-addons";
import { isStatutoryOnlyChange } from "@/lib/payroll-statutory-correction";
import type { AmendmentDelta, fetchRunSnapshots, ProcessableRow } from "@/lib/payroll-process";
import { keepPaidPayslips } from "@/lib/attendance-correction";

/**
 * The payslips an amendment saves. Only the people it adjusts get new figures; everyone else repeats the payslip
 * they were paid on. Otherwise a uniform charge or a rate entered after the payroll would show as taken (or paid)
 * on the new version although no money moved, and it would never be recovered.
 */
export function amendmentPayslips<R extends ProcessableRow>(
  rows: R[],
  paid: Parameters<typeof keepPaidPayslips>[1],
  adjusted: Set<string>,
): (R | ProcessableRow)[] {
  const before = new Set(paid.map((p) => p.candidate_id));
  const keep = new Set([...before].filter((id) => !adjusted.has(id)));
  // Never paid here and not adjusted now: no payslip, because nothing is paid to them by this amendment.
  return keepPaidPayslips(rows.filter((r) => adjusted.has(r.candidateId) || before.has(r.candidateId) || Math.abs(r.netPay ?? 0) < 0.005), paid, keep);
}

// Employees whose money moved between the last paid snapshot and now.
// An employee can hold several register rows (one per unit designation), so
// the live figures are aggregated per candidate first — comparing a single
// designation row against the whole paid snapshot would flag people whose
// attendance was never touched.
export function amendmentDeltasFor(input: {
  amendmentPending: boolean;
  lastSnapshotVersion: number;
  snapshots: Awaited<ReturnType<typeof fetchRunSnapshots>>;
  rows: Pick<PayrollUnitRow, "id" | "employeeCode" | "name" | "totals" | "wages">[];
  /** People whose attendance cells moved; null = not known (every changed person counts). */
  amendedCandidateIds: Set<string> | null | undefined;
  guardChoices: Record<string, string> | null | undefined;
  leaveIds: Set<string>;
}): AmendmentDelta[] {
  const { amendmentPending, lastSnapshotVersion, snapshots, rows, amendedCandidateIds, guardChoices, leaveIds } = input;
  if (!amendmentPending || lastSnapshotVersion === 0) return [];
  const prev = new Map(
    snapshots.filter((s) => s.version === lastSnapshotVersion).map((s) => [s.candidate_id, s]),
  );
  // Additions (incentive …) are part of the pay but not of `components`: they are compared too, so one entered
  // after the payroll was processed is paid with the difference instead of only appearing on the new payslip.
  const additionsOf = (list: { name: string; amount: number }[] | null | undefined) =>
    (list ?? []).map((a) => ({ name: cleanLedgerName(a.name) || a.name, amount: Number(a.amount) || 0 }));
  type LiveAgg = {
    code: string;
    name: string;
    after: AmendmentDelta["after"];
    earnings: { name: string; amount: number }[];
    additions: { name: string; amount: number }[];
    deductions: { name: string; amount: number }[];
    employer: { name: string; amount: number }[];
  };
  const live = new Map<string, LiveAgg>();
  const nothingNow = (p: { employee_code: string; full_name: string }): LiveAgg => ({
    code: p.employee_code, name: p.full_name,
    after: { paidDays: 0, edDays: 0, gross: 0, totalDeductions: 0, totalEmployer: 0, netPay: 0 },
    earnings: [], additions: [], deductions: [], employer: [],
  });
  for (const r of rows) {
    if (!r.wages) continue;
    const prevAgg = live.get(r.id);
    const cur = prevAgg?.after ?? {
      paidDays: 0, edDays: 0, gross: 0, totalDeductions: 0, totalEmployer: 0, netPay: 0,
    };
    live.set(r.id, {
      code: r.employeeCode,
      name: r.name,
      after: {
        paidDays: cur.paidDays + (Number(r.totals?.tDays) || 0),
        edDays: cur.edDays + (Number(r.totals?.otDays) || 0),
        gross: cur.gross + (Number(r.wages.earnedGross) || 0),
        totalDeductions: cur.totalDeductions + (Number(r.wages.totalDeductions) || 0),
        totalEmployer: cur.totalEmployer + (Number(r.wages.totalEmployerContributions) || 0),
        netPay: cur.netPay + (Number(r.wages.netPay) || 0),
      },
      earnings: [
        ...(prevAgg?.earnings ?? []),
        ...(r.wages.components ?? []).map((c) => ({ name: c.name, amount: Number(c.amount) || 0 })),
      ],
      additions: [
        ...(prevAgg?.additions ?? []),
        ...additionsOf((r.wages as { additions?: { name: string; amount: number }[] }).additions),
      ],
      deductions: [
        ...(prevAgg?.deductions ?? []),
        ...(r.wages.deductions ?? []).map((x) => ({ name: cleanLedgerName(x.name) || x.name, amount: Number(x.amount) || 0 })),
      ],
      employer: [
        ...(prevAgg?.employer ?? []),
        ...(r.wages.employerContributions ?? []).map((x) => ({ name: x.name, amount: Number(x.amount) || 0 })),
      ],
    });
  }
  const out: AmendmentDelta[] = [];
  // Taken off the sheet by a client correction with "take it back": his whole payslip here is the difference.
  for (const [candidateId, choice] of Object.entries(guardChoices ?? {})) {
    const p = prev.get(candidateId);
    if (choice === "recover" && p && !live.has(candidateId))
      live.set(candidateId, nothingNow(p));
  }
  // An ordinary amendment that moved all his days to someone else (or removed them): he was paid here and now has no
  // line at all, so what he was paid is listed too. Without this the month would be paid twice.
  if (!guardChoices) for (const candidateId of amendedCandidateIds ?? []) {
    const p = prev.get(candidateId);
    if (p && !live.has(candidateId)) live.set(candidateId, nothingNow(p));
  }
  for (const [candidateId, l] of live) {
    if (leaveIds.has(candidateId)) continue;
    const p = prev.get(candidateId);
    // Untouched people join only for a statutory-only correction (PF/ESIC/PT/LWF fixed
    // after the run was paid, wages exactly as processed) or an addition entered since — never for a wage change.
    if (
      amendedCandidateIds &&
      !amendedCandidateIds.has(candidateId) &&
      !(p && isStatutoryOnlyChange({
        paidDaysBefore: Number(p.paid_days) || 0,
        paidDaysAfter: l.after.paidDays,
        earningsBefore: (p.earnings ?? []) as { name: string; amount: number }[],
        earningsAfter: l.earnings,
        additionsBefore: additionsOf(p.additions),
        additionsAfter: l.additions,
        deductionsBefore: ((p.deductions ?? []) as { name: string; amount: number }[]).map((x) => ({ name: cleanLedgerName(x.name) || x.name, amount: Number(x.amount) || 0 })),
        deductionsAfter: l.deductions,
        employerBefore: ((p.employer_contributions ?? []) as { name: string; amount: number }[]).filter((x) => !isBillingAddOn(x)),
        employerAfter: l.employer.filter((x) => !isBillingAddOn(x)),
      }))
    ) continue;
    const before = {
      paidDays: Number(p?.paid_days) || 0,
      edDays: Number(p?.ed_days) || 0,
      gross: Number(p?.gross) || 0,
      totalDeductions: Number(p?.total_deductions) || 0,
      // Older snapshots counted reliever / management fee inside total_employer; compare without them.
      totalEmployer: Math.round(((Number(p?.total_employer) || 0) - legacyAddOnTotal(p?.employer_contributions)) * 100) / 100,
      netPay: Number(p?.net_pay) || 0,
    };
    const after = l.after;
    if (
      Math.abs(before.netPay - after.netPay) < 0.005 &&
      Math.abs(before.totalEmployer - after.totalEmployer) < 0.005 &&
      Math.abs(before.paidDays - after.paidDays) < 0.005
    ) continue;
    out.push({
      candidateId,
      employeeCode: l.code,
      name: l.name,
      before,
      after,
      earningsBefore: [...((p?.earnings ?? []) as { name: string; amount: number }[]), ...additionsOf(p?.additions)],
      earningsAfter: [...l.earnings, ...l.additions],
      deductionsBefore: (p?.deductions ?? []) as { name: string; amount: number }[],
      deductionsAfter: l.deductions,
      employerBefore: ((p?.employer_contributions ?? []) as { name: string; amount: number }[]).filter((x) => !isBillingAddOn(x)),
      employerAfter: l.employer,
    });
  }
  return out;
}
