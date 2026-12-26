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
 * (inside one period). Rates of the role that start in that window are removed so the new rate wins.
 */
export function withNewRate(revisions: RateRevisionRow[] | null, resourceId: string, rate: ArrearsRate, from: string, to: string): RateRevisionRow[] {
  const others = (revisions ?? []).filter((r) => r.resource_id !== resourceId || !((r.effective_from ?? "") >= from && (r.effective_from ?? "") <= to));
  return [
    ...others,
    {
      ...rate,
      id: `arrears-${resourceId}-${from}`,
      resource_id: resourceId,
      status: "approved",
      effective_from: from,
      effective_to: to,
    } as RateRevisionRow,
  ];
}

type Db = typeof supabase;
export type GrantedRate = { from: string; to: string; rate: ArrearsRate };

/**
 * Rates already given for closed days: each earlier backdated change left its arrears for those days and its rate
 * from the first open day after them. A second change over the same days is only the difference to that rate.
 */
export function grantedFrom(arrears: { request_id: string | null; period_start: string; period_end: string }[], rates: (ArrearsRate & { effective_from?: string | null; status?: string | null })[]): GrantedRate[] {
  const byRequest = new Map<string, { from: string; to: string }>();
  for (const a of arrears) {
    if (!a.request_id) continue;
    const g = byRequest.get(a.request_id);
    byRequest.set(a.request_id, g ? { from: a.period_start < g.from ? a.period_start : g.from, to: a.period_end > g.to ? a.period_end : g.to } : { from: a.period_start, to: a.period_end });
  }
  const out: GrantedRate[] = [];
  for (const g of byRequest.values()) {
    const next = new Date(Date.parse(`${g.to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const rate = rates.find((r) => r.effective_from === next && (r.status === "approved" || r.status === "expired"));
    if (!rate) throw new Error("Arrears were already given for these days, but the rate they were worked out with was not found. Ask leadership to check.");
    out.push({ ...g, rate });
  }
  return out.sort((a, b) => a.to.localeCompare(b.to));
}
async function fetchGranted(resourceId: string, db: Db): Promise<GrantedRate[]> {
  const cols = "request_id,period_start,period_end";
  const [client, staff, rates] = await Promise.all([
    db.from("contract_rate_arrears" as never).select(cols).eq("resource_id", resourceId).is("correction_id" as never, null),
    db.from("employee_pay_arrears" as never).select(cols).eq("resource_id", resourceId),
    db.from("contract_rate_revisions" as never).select("*").eq("resource_id", resourceId),
  ]);
  const failed = client.error ?? staff.error ?? rates.error;
  if (failed) throw failed;
  return grantedFrom([...(client.data ?? []), ...(staff.data ?? [])] as never, (rates.data ?? []) as never);
}
/** The rates in force for a closed period, with every earlier backdated change counted in. */
function withGranted(revisions: RateRevisionRow[] | null, resourceId: string, granted: GrantedRate[], start: string, end: string): RateRevisionRow[] | null {
  let out = revisions;
  for (const g of granted) {
    const from = g.from > start ? g.from : start, to = g.to < end ? g.to : end;
    if (from <= to) out = withNewRate(out, resourceId, g.rate, from, to);
  }
  return out;
}

/** Arrears per closed period, for the part of the period from `from` to `to`. */
export async function computeRateArrears(args: {
  unitId: string;
  resourceId: string;
  rate: ArrearsRate;
  from: string;
  to: string;
  periods: { start: string; end: string }[];
}, db: Db = supabase): Promise<ArrearsLine[]> {
  const [globals, granted] = await Promise.all([loadInvoiceGlobals([], null, loadAllFormulaMasters(), db), fetchGranted(args.resourceId, db)]);
  const out: ArrearsLine[] = [];
  for (const p of args.periods) {
    const bulk = await loadInvoiceUnitsBulk(new Map([[args.unitId, { start: p.start, end: p.end }]]), db);
    const unit = bulk.units.get(args.unitId);
    if (!unit) continue;
    const ctx = { unitId: args.unitId, unitCode: unit.data.unitCode, customerName: unit.customerName, invoiceSplit: unit.invoiceSplit, exactDayRate: unit.data.exactDayRate };
    const present = withGranted(unit.data.revisions, args.resourceId, granted, p.start, p.end);
    const before = invoiceUnitTaxable(computeInvoiceUnit({ ...unit.data, revisions: present }, globals), ctx, unit.extras).taxable;
    const winFrom = args.from > p.start ? args.from : p.start;
    const winTo = args.to < p.end ? args.to : p.end;
    const data = { ...unit.data, revisions: withNewRate(present, args.resourceId, args.rate, winFrom, winTo) };
    const after = invoiceUnitTaxable(computeInvoiceUnit(data, globals), ctx, unit.extras).taxable;
    // Label the days the difference is for (e.g. 15–30 Sep), not the whole invoice period (22-Dec).
    out.push({ period_start: winFrom, period_end: winTo, old_amount: r2(before), new_amount: r2(after), amount: r2(after - before) });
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
  arrears_invoice_id?: string | null;
  deferrals: { invoice_period_end: string; reason: string; at: string }[];
  /** Set when the difference comes from corrected attendance, not from a rate change. */
  correction_id?: string | null;
};

/** Arrears that belong on this invoice period: pending ones from earlier months, and ones already added to it. */
export function arrearsForInvoice(rows: ArrearsRow[], start: string, end: string) {
  const pending = rows.filter((r) => r.status === "pending" && r.period_end < start);
  const added = rows.filter((r) => r.status === "added" && r.billed_period_start === start && r.billed_period_end === end);
  return { pending, added, pendingTotal: r2(pending.reduce((s, r) => s + Number(r.amount), 0)) };
}

/* ── Guard pay arrears ─────────────────────────────────────────────────────────────────────────
 * A closed month that was already PAID keeps its payslips. The staff arrears are the payroll
 * engine's own result with the new rate minus the result as it stands, per person (gross,
 * deductions, net and employer contributions), so EPF / ESIC on the arrears follow the contract
 * exactly as payroll would have. A lower rate never recovers anything from staff.
 */
export type PayArrearsLine = {
  candidate_id: string;
  employee_code: string;
  full_name: string;
  period_start: string;
  period_end: string;
  old_gross: number;
  new_gross: number;
  amount: number;
  deductions: number;
  net: number;
  employer: number;
  /** Per deduction / employer head: the difference (EE EPF, EE ESIC, ER EPF …). */
  heads: { name: string; side: "deduction" | "employer"; amount: number }[];
};

type PersonPay = { code: string; name: string; gross: number; ded: number; net: number; er: number; heads: Map<string, { side: "deduction" | "employer"; amount: number }> };
export type WageRowLike = {
  id: string;
  name?: string;
  employeeCode?: string | null;
  wages: null | {
    earnedGross: number; totalDeductions: number; netPay: number; totalEmployerContributions: number;
    deductions?: { name: string; amount: number }[]; employerContributions?: { name: string; amount: number }[];
  };
};

export function payByPerson(rows: WageRowLike[]): Map<string, PersonPay> {
  const out = new Map<string, PersonPay>();
  for (const r of rows) {
    if (!r.wages) continue;
    const p = out.get(r.id) ?? { code: r.employeeCode ?? "", name: r.name ?? "", gross: 0, ded: 0, net: 0, er: 0, heads: new Map() };
    p.gross += Number(r.wages.earnedGross) || 0;
    p.ded += Number(r.wages.totalDeductions) || 0;
    p.net += Number(r.wages.netPay) || 0;
    p.er += Number(r.wages.totalEmployerContributions) || 0;
    const add = (side: "deduction" | "employer", list?: { name: string; amount: number }[]) => {
      for (const l of list ?? []) {
        const k = `${side}|${l.name}`;
        const h = p.heads.get(k) ?? { side, amount: 0 };
        h.amount += Number(l.amount) || 0;
        p.heads.set(k, h);
      }
    };
    add("deduction", r.wages.deductions);
    add("employer", r.wages.employerContributions);
    out.set(r.id, p);
  }
  return out;
}

/** Per person: payroll with the new rate minus payroll as it stands (only people who gain). */
export function payArrearsFromRows(oldRows: WageRowLike[], newRows: WageRowLike[], period: { start: string; end: string }): PayArrearsLine[] {
  const before = payByPerson(oldRows);
  const after = payByPerson(newRows);
  const out: PayArrearsLine[] = [];
  for (const [id, n] of after) {
    const o = before.get(id) ?? { code: n.code, name: n.name, gross: 0, ded: 0, net: 0, er: 0, heads: new Map() };
    const amount = r2(n.gross - o.gross);
    if (amount < 0.01) continue;
    const keys = new Set([...n.heads.keys(), ...o.heads.keys()]);
    const heads = [...keys].map((k) => {
      const side = (n.heads.get(k) ?? o.heads.get(k))!.side;
      return { name: k.slice(k.indexOf("|") + 1), side, amount: r2((n.heads.get(k)?.amount ?? 0) - (o.heads.get(k)?.amount ?? 0)) };
    }).filter((h) => Math.abs(h.amount) >= 0.01);
    out.push({
      candidate_id: id, employee_code: n.code || o.code, full_name: n.name || o.name,
      period_start: period.start, period_end: period.end,
      old_gross: r2(o.gross), new_gross: r2(n.gross), amount,
      deductions: r2(n.ded - o.ded), net: r2(n.net - o.net), employer: r2(n.er - o.er), heads,
    });
  }
  return out.sort((a, b) => (a.employee_code || a.full_name).localeCompare(b.employee_code || b.full_name));
}

/**
 * Staff arrears for every closed period, worked out by the payroll engine itself. A period that is
 * invoiced but not yet paid is included too: its payroll keeps the old rate (the new rate starts on
 * the first open day), so the difference is owed to staff all the same.
 */
export async function computePayArrears(args: {
  unitId: string;
  resourceId: string;
  rate: ArrearsRate;
  from: string;
  to: string;
  periods: { start: string; end: string; paid?: boolean }[];
}, db: Db = supabase): Promise<PayArrearsLine[]> {
  const granted = await fetchGranted(args.resourceId, db);
  const { computePayrollUnitsTotals } = await import("@/lib/payroll-engine");
  const out: PayArrearsLine[] = [];
  for (const p of args.periods) {
    const winFrom = args.from > p.start ? args.from : p.start;
    const winTo = args.to < p.end ? args.to : p.end;
    const run = async (mapRevisions?: (r: RateRevisionRow[]) => RateRevisionRow[]) => {
      let rows: WageRowLike[] = [];
      let blocked: string | null = null;
      await computePayrollUnitsTotals(new Map([[args.unitId, { start: p.start, end: p.end }]]), db, null, undefined, {
        mapRevisions,
        onRows: (_u, r, b) => { rows = r as unknown as WageRowLike[]; blocked = b; },
      });
      if (blocked) throw new Error(`Payroll for ${p.start} – ${p.end} cannot be worked out: ${blocked}`);
      return rows;
    };
    const present = (revs: RateRevisionRow[]) => withGranted(revs, args.resourceId, granted, p.start, p.end) ?? [];
    const before = await run(present);
    if (!before.length) {
      // Nobody found: true only when nobody worked. Otherwise this person may not see the staff, and ₹0 would lose the money.
      const { count, error } = await db.from("attendance_entries").select("id", { count: "exact", head: true }).eq("unit_id", args.unitId).gte("entry_date", winFrom).lte("entry_date", winTo);
      if (error) throw error;
      if (count) throw new Error("You cannot see the staff of this site, so the arrears cannot be worked out. Ask Payroll or leadership to send it.");
    }
    const after = await run((revs) => withNewRate(present(revs), args.resourceId, args.rate, winFrom, winTo));
    out.push(...payArrearsFromRows(before, after, { start: winFrom, end: winTo }));
  }
  return out;
}

export type PayArrearsRow = PayArrearsLine & {
  id: string;
  request_id: string | null;
  unit_id: string;
  contract_id: string;
  resource_id: string;
  role_label: string;
  reason: string;
  status: "pending" | "paid" | "added";
  paid_on: string | null;
  addition_id?: string | null;
  added_period_start?: string | null;
  added_period_end?: string | null;
  paid_note: string;
  paid_in_period_end: string | null;
};
