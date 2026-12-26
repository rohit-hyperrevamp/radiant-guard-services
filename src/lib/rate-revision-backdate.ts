// Rate revision › Send to leadership: when the agreed start date falls in a month already invoiced or
// paid, the closed days become arrears. They are worked out here with the invoice engine (client) and
// the payroll engine (staff) — the same maths as the existing closed-month route — and frozen on the
// revision, so leadership approves exact amounts (owner 22-Dec).
import {
  computePayArrears,
  computeRateArrears,
  fetchClosedInfo,
  type ArrearsLine,
  type ArrearsRate,
  type PayArrearsLine,
} from "@/lib/rate-arrears";

export type DraftRole = { resource_id: string; label: string; rate: ArrearsRate };
export type RoleArrears = {
  resource_id: string;
  label: string;
  first_open: string;
  lines: ArrearsLine[];
  pay_lines: PayArrearsLine[];
};
export type RevisionArrears = {
  closed: boolean;
  /** e.g. "invoice generated up to 30 Sep 2026 and payroll processed up to 30 Sep 2026" */
  reason: string;
  firstOpen: string | null;
  roles: RoleArrears[];
};
export type ArrearsSummary = {
  clientTotal: number;
  staffTotal: number;
  staffNet: number;
  staffPeople: number;
  months: { start: string; end: string; client: number; staff: number }[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Totals for the confirmation screen and leadership: client arrears, staff gains only (never recovered). */
export function summariseArrears(roles: RoleArrears[]): ArrearsSummary {
  const months = new Map<string, { start: string; end: string; client: number; staff: number }>();
  const people = new Set<string>();
  let clientTotal = 0;
  let staffTotal = 0;
  let staffNet = 0;
  const month = (start: string, end: string) => {
    const m = months.get(start) ?? { start, end, client: 0, staff: 0 };
    months.set(start, m);
    return m;
  };
  for (const r of roles) {
    for (const l of r.lines) {
      clientTotal += l.amount;
      month(l.period_start, l.period_end).client += l.amount;
    }
    for (const p of r.pay_lines) {
      if (p.amount <= 0) continue;
      staffTotal += p.amount;
      staffNet += p.net;
      people.add(p.candidate_id);
      month(p.period_start, p.period_end).staff += p.amount;
    }
  }
  return {
    clientTotal: r2(clientTotal),
    staffTotal: r2(staffTotal),
    staffNet: r2(staffNet),
    staffPeople: people.size,
    months: [...months.values()]
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((m) => ({ ...m, client: r2(m.client), staff: r2(m.staff) })),
  };
}

/** Closed-month check for every drafted role; arrears worked out only for roles whose start is closed. */
export async function computeRevisionArrears(args: {
  effectiveFrom: string;
  contractEnd: string | null;
  drafts: DraftRole[];
}, db?: Parameters<typeof computeRateArrears>[1], closedInfo: typeof fetchClosedInfo = fetchClosedInfo): Promise<RevisionArrears> {
  const out: RevisionArrears = { closed: false, reason: "", firstOpen: null, roles: [] };
  for (const d of args.drafts) {
    const info = await closedInfo(d.resource_id, args.effectiveFrom, args.contractEnd);
    if (!info.closed || !info.unit_id) continue;
    out.closed = true;
    out.reason = (info.reason ?? "").replace(/^Closed month: /, "");
    out.firstOpen = info.first_open;
    const to =
      args.contractEnd && args.contractEnd < info.first_open
        ? args.contractEnd
        : addDays(info.first_open, -1);
    const calc = {
      unitId: info.unit_id,
      resourceId: d.resource_id,
      rate: d.rate,
      from: args.effectiveFrom,
      to,
      periods: info.periods,
    };
    const [lines, payLines] = await Promise.all([
      computeRateArrears(calc, db),
      computePayArrears(calc, db),
    ]);
    out.roles.push({
      resource_id: d.resource_id,
      label: d.label,
      first_open: info.first_open,
      lines,
      pay_lines: payLines,
    });
  }
  return out;
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
