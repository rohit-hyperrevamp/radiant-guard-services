/**
 * "Check before you approve": says in plain words whether one site's month agrees before payroll is
 * approved or the final invoice is generated. Pure and read-only: it only compares what the attendance,
 * payroll and invoice engines already worked out, and never blocks or changes anything.
 */
import { fmtMoney } from "@/lib/contract-finance";
import { roundDutyDays } from "@/lib/duty-days";
import { INVOICE_SYNC_TOLERANCE } from "@/lib/finance-totals";
import { DOUBLE_SHIFT_LINE_KIND } from "@/lib/invoice-duty-rates";
import type { invoiceLineMath, InvoiceRow } from "@/lib/invoice-engine";
import { checkSite, shortList, type FixPage, type SiteMoney } from "@/lib/month-check";
import { payItemKey } from "@/lib/pay-item-names";
import { esiCeilingDecision, EXTRA_DUTY_COMPONENT_RE, zeroEsiAboveCeiling, type WageComponent } from "@/lib/payroll-calc";
import { isMonthlyFlatPayrollLine, payrollLiabilityKey } from "@/lib/payroll-contract-rules";
import type { PayrollUnitRow } from "@/lib/payroll-engine";
import { lineMonthlyLimit } from "@/lib/payroll-rate-segments";
import type { PeriodStatus } from "@/lib/period-status";
import { isPreviousPeriodLine, statutoryHead } from "@/lib/statutory-heads";

export type CheckPayrollRow = Pick<PayrollUnitRow, "id" | "name" | "designation" | "totals" | "wages" | "resource" | "hasContract" | "calculationBasis" | "calculationIssues" | "rateBreakdown">;
/** One person's line on an invoice about to be generated. `contractRate` null = no rate per duty (fixed amount). */
export type CheckInvoiceLine = { part: string; designation: string; duties: number; amount: number; contractRate: number | null; tolerance: number; billed: number };
export type CheckInvoice = { targets: { part: string; label: string; amount: number; extras: number }[]; lines: CheckInvoiceLine[] };
export type PreCheckItem = { key: string; title: string; reason: string; fix: FixPage };
export type PreCheckInput = {
  stage: "payroll" | "invoice";
  /** Live figures of the site; null = no contract covers the period; undefined = could not be read. */
  money: SiteMoney | null | undefined;
  /** Payroll lines; null when this person may not see payroll. */
  rows: CheckPayrollRow[] | null;
  invoice?: CheckInvoice | null;
  /** Radiant's own office: paid from employee salaries, a client contract is not needed. */
  office?: boolean;
};

const PAISE = 0.05;
const cents = (n: number) => Math.round(n * 100) / 100;
const num = (n: unknown) => Number(n) || 0;
const sum = (list: readonly { amount?: unknown }[] | null | undefined) => cents((list ?? []).reduce((t, x) => t + num(x.amount), 0));
const qty = (n: number) => roundDutyDays(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const duties = (n: number) => `${qty(n)} ${Math.abs(n) === 1 ? "duty" : "duties"}`;
const SIDES = ["deductions", "employerContributions"] as const;
type Side = (typeof SIDES)[number];
const SIDE_WORD: Record<Side, string> = { deductions: "employee", employerContributions: "employer" };
const HEADS = [["epf", "PF"], ["esic", "ESIC"]] as const;
/** Carried over from an earlier month: not this month's PF / ESIC. */
const isCarried = (l: { name: string }) => isPreviousPeriodLine(l.name);
/** First finding in full, the rest as a count, so the card stays short. */
const firstOf = (list: string[]) => (list.length > 1 ? `${list[0]} ${list.length - 1} more like this.` : list[0]);

function noPayReason(r: CheckPayrollRow): string {
  if (r.calculationBasis === "employee_salary") return "no salary is saved for them in Employees";
  if (!r.hasContract) return `the contract has no rate for ${r.designation}`;
  const issue = r.calculationIssues.find((i) => i.blocking);
  if (!issue || /no salary structure/i.test(issue.detail)) return `${r.designation} has no salary structure on the contract`;
  return `${issue.component}: ${issue.detail.replace(/^\d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}: /, "").replace(/\.$/, "")}`;
}

/** The ESIC limit rule on the whole month, from the lines payroll itself used; null = cannot be told for sure. */
function esicDecision(r: CheckPayrollRow) {
  const windows = r.rateBreakdown.flatMap((b) => (b.wages ? [b.wages] : []));
  const isEsic = (l: { name: string }) => payrollLiabilityKey(l.name) === "esic";
  const last = [...windows].reverse().find((w) => SIDES.some((s) => w[s].some(isEsic)));
  if (!last) return null;
  const earned = windows.flatMap((w) => w.components).filter((c) => !EXTRA_DUTY_COMPONENT_RE.test(c.name));
  // The row keeps the monthly rates under one standard name per item: usable only if no two lines were
  // joined and they are the rates of this very window.
  const items = last.components.filter((c) => !EXTRA_DUTY_COMPONENT_RE.test(c.name));
  const line = [...last.deductions, ...last.employerContributions].find(isEsic) as { esiLimitOn?: unknown[]; esiLimitBasis?: string };
  if (line.esiLimitOn?.length && line.esiLimitBasis !== "earnings"
    && (new Set(items.map((c) => payItemKey(c.name))).size !== items.length || Math.abs(sum(r.resource?.components) - last.contractGross) > PAISE)) return null;
  const rate = new Map((r.resource?.components ?? []).map((c) => [payItemKey(c.name), num(c.amount)]));
  return esiCeilingDecision({
    deductions: last.deductions,
    employerContributions: last.employerContributions,
    rateComponents: items.map((c) => ({ name: c.name, amount: rate.get(payItemKey(c.name)) ?? 0 })),
    earnedComponents: earned,
    earnedGrossExcludingEd: sum(earned),
    savedContractOnly: true,
  });
}

/** PF and ESIC on every line against the rule's own result, and both sides present. */
function statutoryItems(rows: CheckPayrollRow[]): PreCheckItem[] {
  const over: string[] = [], differs: string[] = [], oneSided: string[] = [];
  const people = new Map<string, CheckPayrollRow[]>();
  for (const r of rows) if (r.wages) people.set(r.id, [...(people.get(r.id) ?? []), r]);
  for (const mine of people.values()) {
    const who = mine[0].name;
    for (const [head, label] of HEADS) {
      const total = (side: Side) => sum(mine.flatMap((r) => r.wages![side]).filter((l) => statutoryHead(l.name) === head && !isCarried(l)));
      const employee = total("deductions"), employer = total("employerContributions");
      if ((employee > 0) !== (employer > 0)) {
        const [has, none] = employee > 0 ? ["employee", "employer"] : ["employer", "employee"];
        oneSided.push(`${who}: ${label} ${has} share is ${fmtMoney(Math.max(employee, employer))}, the ${none} share is ${fmtMoney(0)}.`);
      }
      for (const side of SIDES) {
        let paid = 0, limit = 0, unlimited = false;
        for (const r of mine) {
          const windows = r.rateBreakdown.flatMap((b) => (b.wages ? [b.wages] : []));
          const lines = windows.flatMap((w) => w[side]).filter((l) => payrollLiabilityKey(l.name) === head);
          if (!lines.length) continue;
          const names = new Set(lines.map((l) => payItemKey(l.name)));
          const actual = sum(r.wages![side].filter((l) => names.has(payItemKey(l.name)) && !isCarried(l)));
          const lineLimit = Math.max(0, ...lines.map((l) => lineMonthlyLimit(l)));
          if (actual > 0) {
            paid = cents(paid + actual);
            limit = Math.max(limit, lineLimit);
            unlimited ||= !lineLimit;
          }
          const esic = head === "esic" ? esicDecision(r) : null;
          if (esic?.above) {
            const allowed = sum(zeroEsiAboveCeiling(lines as WageComponent[]));
            if (actual > allowed + PAISE) over.push(`${who}: ESIC ${SIDE_WORD[side]} share is ${fmtMoney(actual)}, but ${fmtMoney(esic.tested)} is above the ESIC limit of ${fmtMoney(esic.ceiling)}, so it should be ${fmtMoney(allowed)}.`);
            continue;
          }
          // Allowances add their own PF / ESIC, and a flat monthly charge is shared over the rate windows.
          if ((r.wages as { additions?: unknown[] }).additions?.length || (head === "esic" && !esic) || (windows.length > 1 && lines.some(isMonthlyFlatPayrollLine))) continue;
          const rule = windows.length > 1 && lineLimit > 0 ? Math.min(sum(lines), lineLimit) : sum(lines);
          // Payroll lowers a line only with a note (month limit shared over sites or duty lines).
          const lowered = r.calculationIssues.some((i) => i.kind === "monthly_cap" || i.kind === "exact_duplicate");
          if (actual > rule + PAISE ? !(head === "epf" && lineLimit > 0 && actual > lineLimit + PAISE) : actual < rule - PAISE && !lowered)
            differs.push(`${who}: ${label} ${SIDE_WORD[side]} share is ${fmtMoney(actual)}, the contract's rule gives ${fmtMoney(rule)}.`);
        }
        if (head === "epf" && limit > 0 && !unlimited && paid > limit + PAISE)
          over.push(`${who}: PF ${SIDE_WORD[side]} share is ${fmtMoney(paid)}, the limit for one month is ${fmtMoney(limit)}.`);
      }
    }
  }
  const out: PreCheckItem[] = [];
  if (over.length) out.push({ key: "limit", title: "PF or ESIC above the limit", reason: firstOf(over), fix: "client" });
  if (differs.length) out.push({ key: "statutory", title: "PF or ESIC differs from the rule", reason: firstOf(differs), fix: "client" });
  if (oneSided.length) out.push({ key: "one_side", title: "PF or ESIC on one side only", reason: firstOf(oneSided), fix: "client" });
  return out;
}

/** Payslip lines against the gross, deductions and net pay shown for them. */
function payTotalItem(rows: CheckPayrollRow[]): PreCheckItem | null {
  const wrong: string[] = [];
  for (const r of rows) {
    const w = r.wages;
    if (!w) continue;
    const roundsGross = r.calculationBasis !== "contract" || !!(r.resource as { roundOffTotals?: Record<string, boolean> | null } | null)?.roundOffTotals?.gross;
    const gross = cents(sum(w.components) + sum((w as { additions?: { amount: number }[] }).additions));
    const off = sum(w.deductions);
    const say = (what: string, lines: number, shown: number) => wrong.push(`${r.name}: the ${what} lines add up to ${fmtMoney(lines)}, the total says ${fmtMoney(shown)}.`);
    if (Math.abs(gross - w.earnedGross) > PAISE + (roundsGross ? 0.5 : 0)) say("earning", gross, w.earnedGross);
    else if (Math.abs(off - w.totalDeductions) > PAISE) say("deduction", off, w.totalDeductions);
    else if (Math.abs(Math.max(0, w.earnedGross - w.totalDeductions) - w.netPay) > PAISE) say("pay", Math.max(0, cents(w.earnedGross - w.totalDeductions)), w.netPay);
  }
  return wrong.length ? { key: "pay_total", title: "Pay lines don't add up", reason: firstOf(wrong), fix: "payroll" } : null;
}

function invoiceItems(invoice: CheckInvoice, money: SiteMoney | null | undefined): PreCheckItem[] {
  const out: PreCheckItem[] = [];
  const rates = new Map<string, string>();
  for (const l of invoice.lines) {
    if (l.contractRate == null || !(l.duties > 0)) continue;
    if (!(l.contractRate > 0)) rates.set(l.designation, `${l.designation}: the contract rate is ${fmtMoney(0)}, so these duties bill nothing.`);
    else if (Math.abs(l.amount - l.contractRate * l.duties) > l.tolerance)
      rates.set(l.designation, `${l.designation}: billed ${fmtMoney(l.amount / l.duties)} a duty, the contract rate is ${fmtMoney(l.contractRate)}.`);
  }
  if (rates.size) out.push({ key: "rate", title: "Billed rate differs from the contract", reason: firstOf([...rates.values()]), fix: "client" });
  const totals: string[] = [], stale: string[] = [];
  for (const t of invoice.targets) {
    const name = t.label || "Invoice";
    const lines = cents(invoice.lines.filter((l) => l.part === t.part).reduce((n, l) => n + l.billed, 0) + t.extras);
    if (Math.abs(lines - t.amount) > PAISE) totals.push(`${name}: the lines add up to ${fmtMoney(lines)}, the total says ${fmtMoney(t.amount)}.`);
    const now = money && (money.parts.length === 1 ? money.parts[0] : money.parts.find((p) => p.key === t.part));
    if (now && Math.abs(now.amount - t.amount) >= INVOICE_SYNC_TOLERANCE) stale.push(`${name}: this page says ${fmtMoney(t.amount)}, worked out again it is ${fmtMoney(now.amount)}. Refresh the page first.`);
  }
  if (totals.length) out.push({ key: "invoice_total", title: "Invoice lines don't add up", reason: firstOf(totals), fix: "invoice" });
  if (stale.length) out.push({ key: "stale", title: "The amount has changed", reason: firstOf(stale), fix: "invoice" });
  return out;
}

const TITLE: Record<string, string> = {
  no_contract: "No contract for the period",
  no_rate: "No contract rate",
  left_out: "Attendance left out",
  payroll_blocked: "Payroll can't be worked out",
  payroll_duties: "Payroll duties differ",
  invoice_duties: "Invoice duties differ",
};

export function preApprovalCheck({ stage, money, rows, invoice, office }: PreCheckInput): { items: PreCheckItem[]; summary: string; note: string | null } {
  const items: PreCheckItem[] = [];
  const worked = (rows ?? []).filter((r) => (r.totals.tDays ?? 0) > 0);
  const unpaid = worked.filter((r) => !r.wages);
  const paidDuties = rows ? roundDutyDays(worked.filter((r) => r.wages).reduce((t, r) => t + r.totals.tDays, 0)) : null;

  if (unpaid.length) {
    const n = new Set(unpaid.map((r) => r.id)).size;
    items.push({
      key: "no_salary", title: "No salary to pay from",
      reason: `${n} ${n === 1 ? "person" : "people"} (${shortList(unpaid.map((r) => r.name))}): ${duties(unpaid.reduce((t, r) => t + r.totals.tDays, 0))} on the sheet, 0 paid, because ${shortList(unpaid.map(noPayReason))}.`,
      fix: unpaid.every((r) => r.calculationBasis === "employee_salary") ? "employees" : "client",
    });
  }

  let site: ReturnType<typeof checkSite> | null = null;
  if (money || (money === null && !office)) {
    // People already named above are not listed a second time as a duty gap.
    const named = new Set(unpaid.map((r) => r.name));
    site = checkSite({
      id: "", code: "", name: "", customer: "", customerId: "", closed: false, start: "", end: "",
      status: { attendance: "approved", payroll: "ready", finalised: false } as PeriodStatus,
      marked: true, processedDuties: null, issued: [],
      money: money && rows ? { ...money, payrollBlocked: null, gaps: money.gaps.filter((g) => !named.has(g.name)) } : money,
    });
    // Both numbers beside each reason.
    const sheet = money ? `Sheet ${qty(money.markedDuties)}` : "";
    const both: Record<string, string> = money ? {
      left_out: ` ${sheet}, counted ${qty(money.markedDuties - money.leftOut.duties)}.`,
      payroll_duties: ` ${sheet}, payroll ${qty(paidDuties ?? money.payrollDuties)}.`,
      invoice_duties: money.billedDuties == null ? "" : ` ${sheet}, invoice ${qty(money.billedDuties)}.`,
    } : {};
    items.push(...site.differences.map((d) => ({ key: d.kind, title: TITLE[d.kind] ?? "Difference", reason: `${d.reason.replace(/\.00(?= dut)/g, "")}${both[d.kind] ?? ""}`, fix: d.fix })));
  }
  if (stage === "payroll" && money && paidDuties != null && Math.abs(paidDuties - money.payrollDuties) > 0.01) {
    items.push({ key: "stale", title: "The duties have changed", reason: `This page pays ${duties(paidDuties)}, worked out again it is ${qty(money.payrollDuties)}. Press Recalculate first.`, fix: "payroll" });
  }
  if (rows) {
    items.push(...statutoryItems(rows));
    const total = payTotalItem(rows);
    if (total) items.push(total);
  }
  if (invoice) items.push(...invoiceItems(invoice, money));

  // "312 duties on the sheet, in payroll and on the invoice."
  const payroll = paidDuties ?? money?.payrollDuties ?? null;
  const counts: [number, string][] = [];
  if (money) counts.push([money.markedDuties, "on the sheet"]);
  if (payroll != null) counts.push([payroll, "in payroll"]);
  if (money && !money.internal && money.billedDuties != null) counts.push([money.billedDuties, "on the invoice"]);
  const same = counts.every(([n]) => Math.abs(n - counts[0][0]) <= 0.01);
  const words = counts.map(([n, where], i) => (i === 0 ? `${duties(n)} ${where}` : same ? where : `${qty(n)} ${where}`));
  const counted = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0] ?? "";
  // Office salaries carry no saved PF / ESIC rule to compare with: only both sides and the totals are checked.
  const agreed = !rows ? "The invoice total agrees." : rows.some((r) => r.rateBreakdown.length) ? "PF, ESIC and totals agree." : "Both sides of PF and ESIC, and the totals, agree.";
  const credit = money && payroll != null ? roundDutyDays(payroll + money.leftOut.duties - money.markedDuties) : 0;
  return {
    items,
    summary: `Checked: ${counted}. ${agreed}`,
    note: site?.note ?? (credit > 0.01 ? `The contract's holiday or Sunday rule adds ${duties(credit)} to payroll.` : null),
  };
}

/** Lines of the invoices about to be generated, exactly as the page priced them. */
export function checkInvoiceLines(rows: InvoiceRow[], part: string, mathFor: (r: InvoiceRow) => ReturnType<typeof invoiceLineMath>, fixedAmount: boolean): CheckInvoiceLine[] {
  return rows.filter((r) => r.wages && r.resource).map((r) => {
    const m = mathFor(r);
    const split = m.dutySplit;
    const doubled = m.billingLines.filter((l) => l.kind === DOUBLE_SHIFT_LINE_KIND).reduce((n, l) => n + l.amount, 0);
    const days = split ? split.regularDays : m.unitLabel === "hrs" ? m.unitQuantity / m.shiftHours : m.unitQuantity;
    return {
      part, designation: r.designation, duties: days,
      amount: split ? split.regularAmount : cents(m.actual - doubled),
      contractRate: fixedAmount || !(m.billingDays > 0) ? null : m.contracted / m.billingDays,
      // The printed rate is in whole paise, per duty or per hour.
      tolerance: PAISE + 0.005 * days * (m.unitLabel === "hrs" ? m.shiftHours : 1),
      billed: cents(m.billingLines.reduce((n, l) => n + l.amount, 0)),
    };
  });
}
