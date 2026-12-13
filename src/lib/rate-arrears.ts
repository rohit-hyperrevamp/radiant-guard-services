import { supabase } from "@/integrations/supabase/client";
import { loadAllFormulaMasters } from "@/lib/contract-hydrate";
import { computeInvoiceUnit, invoiceUnitTaxable, loadInvoiceGlobals } from "@/lib/invoice-engine";
import { loadInvoiceUnitsBulk } from "@/lib/invoice-engine-bulk";
import type { RateRevisionRow } from "@/lib/rate-revisions";

/**
 * Arrears for a rate change that starts in a closed month (invoiced or payroll processed).
 * The closed month keeps the amount already billed; arrears = the same invoice priced with the
 * new rate minus the invoice as it stands. Both use the invoice engine itself (same attendance,
 * extras and rounding), so the arrears always equal what the invoice would have shown.
 */
export type ClosedPeriod = { start: string; end: string; invoiced: boolean; paid: boolean };
export type ClosedInfo = {
  closed: boolean;
  reason?: string;
  first_open: string;
  unit_id?: string;
  contract_id?: string;
  periods: ClosedPeriod[];
};
export type ArrearsLine = { period_start: string; period_end: string; old_amount: number; new_amount: number; amount: number };
export type ArrearsRate = Record<string, unknown> & {
  components?: unknown; benefits?: unknown; deductions?: unknown; employer_contributions?: unknown;
  payroll_day_base_id?: unknown; billing_day_base_id?: unknown; shift_hours?: unknown; gross?: unknown;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export async function fetchClosedInfo(resourceId: string, from: string, to: string | null): Promise<ClosedInfo> {
  const { data, error } = await supabase.rpc("rate_change_closed_info" as never, { _resource_id: resourceId, _from: from, _to: to } as never);
  if (error) throw error;
  return data as unknown as ClosedInfo;
}

/**
 * The revisions list with the new rate in force for this role from `from` to `to`
 * (inside one period). Later rates of the role in that window are removed so the new rate wins.
 */
export function withNewRate(revisions: RateRevisionRow[] | null, resourceId: string, rate: ArrearsRate, from: string, to: string): RateRevisionRow[] {
  const others = (revisions ?? []).filter((r) => r.resource_id !== resourceId || !((r.effective_from ?? "") > from && (r.effective_from ?? "") <= to));
  return [
    ...others,
    {
      ...rate,
      id: `arrears-${resourceId}`,
      resource_id: resourceId,
      status: "approved",
      effective_from: from,
      effective_to: to,
    } as RateRevisionRow,
  ];
}

/** Arrears per closed period, for the part of the period from `from` to `to`. */
export async function computeRateArrears(args: {
  unitId: string;
  resourceId: string;
  rate: ArrearsRate;
  from: string;
  to: string;
  periods: { start: string; end: string }[];
}): Promise<ArrearsLine[]> {
  const globals = await loadInvoiceGlobals([], null, loadAllFormulaMasters());
  const out: ArrearsLine[] = [];
  for (const p of args.periods) {
    const bulk = await loadInvoiceUnitsBulk(new Map([[args.unitId, { start: p.start, end: p.end }]]));
    const unit = bulk.units.get(args.unitId);
    if (!unit) continue;
    const ctx = { unitId: args.unitId, unitCode: unit.data.unitCode, customerName: unit.customerName, invoiceSplit: unit.invoiceSplit, exactDayRate: unit.data.exactDayRate };
    const before = invoiceUnitTaxable(computeInvoiceUnit(unit.data, globals), ctx, unit.extras).taxable;
    const winFrom = args.from > p.start ? args.from : p.start;
    const winTo = args.to < p.end ? args.to : p.end;
    const data = { ...unit.data, revisions: withNewRate(unit.data.revisions, args.resourceId, args.rate, winFrom, winTo) };
    const after = invoiceUnitTaxable(computeInvoiceUnit(data, globals), ctx, unit.extras).taxable;
    out.push({ period_start: p.start, period_end: p.end, old_amount: r2(before), new_amount: r2(after), amount: r2(after - before) });
  }
  return out;
}

export type ArrearsRow = {
  id: string;
  request_id: string | null;
  contract_id: string;
  resource_id: string;
  unit_id: string;
  role_label: string;
  period_start: string;
  period_end: string;
  old_amount: number;
  new_amount: number;
  amount: number;
  reason: string;
  status: "pending" | "added" | "separate";
  extra_charge_id: string | null;
  billed_period_start: string | null;
  billed_period_end: string | null;
  billed_note: string;
  deferrals: { invoice_period_end: string; reason: string; at: string }[];
};

/** Arrears that belong on this invoice period: pending ones from earlier months, and ones already added to it. */
export function arrearsForInvoice(rows: ArrearsRow[], start: string, end: string) {
  const pending = rows.filter((r) => r.status === "pending" && r.period_end < start);
  const added = rows.filter((r) => r.status === "added" && r.billed_period_start === start && r.billed_period_end === end);
  return { pending, added, pendingTotal: r2(pending.reduce((s, r) => s + Number(r.amount), 0)) };
}
