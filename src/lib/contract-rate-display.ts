import { billingRatePerDay, resolveBillingDivisor } from "./mis-billing";
import type { PayrollDayBaseLike } from "./payroll-days";
import { isBillingAddOn, isRelieverLine, isMgmtFeeLine, refreshBillingAddOns, type AddOnLine } from "./contract-billing-addons";

type AmountLine = { name?: unknown; amount?: unknown };

/** Use all saved invoice wage and employer lines, never employee deductions. */
export type ContractBillingInput = {
  components: AmountLine[];
  benefits?: AmountLine[];
  employerContributions?: AmountLine[];
  roundOffFinal?: boolean;
  roundOffTotals?: Record<string, boolean>;
};

/**
 * The one set of contract-role totals: Gross → Total CTC → + reliever = Billing Rate →
 * + management fee = Final Billing Rate, from the saved line amounts with the saved
 * rounding flags. The resource list, the rate editor's summary and breakdown, and
 * invoices all read these, so the figure outside a role can never differ from inside.
 */
export function contractBillingTotals(resource: ContractBillingInput) {
  const sum = (lines: AmountLine[] = []) => lines.reduce((total, line) => total + (Number(line.amount) || 0), 0);
  // Rounded intermediate totals feed later totals, exactly as in the editor.
  // Keep saved line/formula amounts untouched; rounding is a total-level choice.
  const rt = (key: string, value: number) => resource.roundOffTotals?.[key] ? Math.round(value) : value;
  const benefits = resource.benefits ?? [];
  const employer = resource.employerContributions ?? [];
  const addOns = [...benefits, ...employer];
  const gross = rt("gross", sum(resource.components) + sum(benefits.filter((line) => !isBillingAddOn(line))));
  const employerTotal = rt("employer", sum(employer.filter((line) => !isBillingAddOn(line))));
  const ctc = rt("ctc", gross + employerTotal);
  const reliever = sum(addOns.filter(isRelieverLine));
  const billing = rt("billing", ctc + reliever);
  const mgmtFee = sum(addOns.filter(isMgmtFeeLine));
  const finalRaw = billing + mgmtFee;
  const final = resource.roundOffFinal ? Math.round(finalRaw) : Math.round(finalRaw * 100) / 100;
  return { gross, employer: employerTotal, ctc, reliever, billing, mgmtFee, finalRaw, final };
}

export function contractMonthlyBilling(resource: ContractBillingInput): number {
  return contractBillingTotals(resource).final;
}

/** Monthly billing of a saved role with its formula add-ons refreshed — what the resource list shows. */
export function contractRoleBilling(resource: ContractBillingInput): number {
  const refreshed = refreshBillingAddOns({
    components: resource.components as AddOnLine[],
    benefits: (resource.benefits ?? []) as AddOnLine[],
    employerContributions: (resource.employerContributions ?? []) as AddOnLine[],
  });
  return contractMonthlyBilling({
    ...resource,
    components: refreshed.components ?? [],
    benefits: refreshed.benefits,
    employerContributions: refreshed.employerContributions,
  });
}

export function contractDailyBilling(
  monthly: number,
  bases: { billingDayBase?: PayrollDayBaseLike | null; payrollDayBase?: PayrollDayBaseLike | null },
  periodDates: string[],
) {
  return {
    billingDays: resolveBillingDivisor(bases, periodDates),
    perDay: billingRatePerDay(monthly, bases, periodDates),
  };
}
/** Monthly rate printed in an invoice line ("@ Rs 30930.90/-"): exact contract value, paise kept unless whole. */
export function invoiceMonthlyRateLabel(monthly: number): string {
  const value = Math.round((Number(monthly) || 0) * 100) / 100;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}
