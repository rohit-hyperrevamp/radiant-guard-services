/**
 * Month-end check rules: turns what attendance, payroll and the invoice say about one client into a short
 * list of differences in plain words. Pure; the duties and amounts come from the engines (month-check-load).
 */
import type { PeriodStatus } from "@/lib/period-status";
import { formatDutyQty } from "@/lib/duty-days";
import { fmtMoney } from "@/lib/contract-finance";
import { INVOICE_SYNC_TOLERANCE } from "@/lib/finance-totals";

/** One person whose paid and billed duties differ. `marked` = duties saved on the sheet, before any contract rule. */
export type PersonGap = { name: string; marked: number; attendance: number; payroll: number };
type Line = { name: string; designation: string; duties: number };
/** `amount` = taxable value as issued; a group invoice covers several `sites`. */
export type IssuedInvoice = { id: string; part: string; invoiceNo: string; amount: number | null; sites: number };

export type SiteMoney = {
  /** Radiant's own contract: paid, never invoiced. */
  internal: boolean;
  /** Duties marked on the sheet, everybody included. */
  markedDuties: number;
  /** Duties the invoice engine counts (marks plus the contract's holiday / Sunday rules). */
  countedDuties: number;
  /** Marks of people not posted at the site, or dated after they left: neither paid nor billed. */
  leftOut: { people: number; duties: number; names: string[] };
  payrollDuties: number;
  payrollBlocked: string | null;
  unpaid: Line[];
  gaps: PersonGap[];
  /** Null when the contract bills a fixed amount instead of duties. */
  billedDuties: number | null;
  otDuties: number;
  /** The client's final OT sheet decides the invoice's OT: duties it accepts, and our own count. */
  clientOt?: { duties: number; ours: number } | null;
  rates: { perDay: number[]; monthly: number[]; ot: number[] };
  unbilled: Line[];
  amount: number;
  parts: { key: string; label: string; amount: number }[];
};

export type CheckSite = {
  id: string;
  code: string;
  name: string;
  customer: string;
  customerId: string;
  /** Not in the registers any more (client switched off, or no live contract for the month). */
  closed: boolean;
  start: string;
  end: string;
  status: PeriodStatus | undefined;
  /** Attendance is marked, whatever its approval. */
  marked: boolean;
  /** undefined = still being worked out, null = no contract to price it with. */
  money: SiteMoney | null | undefined;
  /** Duties on the processed payslips; null = payroll not processed. */
  processedDuties: number | null;
  issued: IssuedInvoice[];
};

export type FixPage = "attendance" | "payroll" | "invoice" | "client" | "employees";
export type DifferenceKind =
  | "closed_not_invoiced" | "no_contract" | "no_rate" | "left_out" | "payroll_blocked"
  | "payroll_duties" | "invoice_duties" | "issued_amount" | "part_not_invoiced";
export type Difference = { kind: DifferenceKind; reason: string; value: number | null; fix: FixPage };
export type PendingStep = "no_attendance" | "not_approved" | "not_processed" | "not_invoiced";

export const DIFFERENCE_LABEL: Record<DifferenceKind, string> = {
  closed_not_invoiced: "Closed client not invoiced",
  no_contract: "No contract for the period",
  no_rate: "No contract rate",
  left_out: "Attendance not counted",
  payroll_blocked: "Payroll can't be worked out",
  payroll_duties: "Payroll duties differ",
  invoice_duties: "Invoice duties differ",
  issued_amount: "Issued amount differs",
  part_not_invoiced: "Part not invoiced",
};
export const PENDING_LABEL: Record<PendingStep, string> = {
  no_attendance: "No attendance",
  not_approved: "Attendance not approved",
  not_processed: "Payroll not processed",
  not_invoiced: "Not invoiced",
};

export type CheckResult = {
  site: CheckSite;
  bucket: "difference" | "pending" | "matching" | "checking";
  differences: Difference[];
  pending: PendingStep[];
  /** Rule-made gaps that are correct as they are (extra Sunday or holiday duty). */
  note: string | null;
  payrollDuties: number | null;
  /** Approved and still to be invoiced; null when nothing is waiting or it can't be priced. */
  toInvoice: number | null;
};

const TOLERANCE = 0.01;
const r2 = (n: number) => Math.round(n * 100) / 100;
const qty = formatDutyQty;
const duties = (n: number) => `${qty(n)} ${Math.abs(n) === 1 ? "duty" : "duties"}`;
const sum = (list: { duties: number }[]) => list.reduce((t, x) => t + x.duties, 0);
export function shortList(names: string[], show = 2): string {
  const list = [...new Set(names.filter(Boolean))];
  return list.length <= show + 1 ? list.join(", ") : `${list.slice(0, show).join(", ")} and ${list.length - show} more`;
}

function pendingSteps(s: CheckSite): PendingStep[] {
  const attendance = s.status?.attendance ?? "none";
  if (attendance === "none" && !s.marked) return ["no_attendance"];
  if (attendance !== "approved") return ["not_approved"];
  const out: PendingStep[] = [];
  if (s.status?.payroll !== "processed") out.push("not_processed");
  if (!s.status?.finalised) out.push("not_invoiced");
  return out;
}

export function checkSite(s: CheckSite): CheckResult {
  const pending = pendingSteps(s);
  const differences: Difference[] = [];
  const m = s.money;
  const hasAttendance = s.marked || (s.status?.attendance ?? "none") !== "none";
  const approved = s.status?.attendance === "approved";
  const internal = !!m?.internal;
  if (internal) pending.splice(0, pending.length, ...pending.filter((p) => p !== "not_invoiced"));
  // A switched-off client's own pages do not open: everything starts at the client's record.
  const push = (d: Difference) => differences.push(s.closed ? { ...d, fix: "client" } : d);
  const payrollDuties = s.processedDuties ?? (m && !m.payrollBlocked ? m.payrollDuties : null);
  let note: string | null = null;

  if (hasAttendance && m === null) {
    push({
      kind: "no_contract", value: null, fix: "client",
      reason: "Attendance is saved but no contract covers this period, so nothing can be paid or billed.",
    });
  }
  if (s.closed && approved && !s.status?.finalised && !internal) {
    push({
      kind: "closed_not_invoiced", value: m ? m.amount : null, fix: "client",
      reason: "The client is closed now, but this month's attendance is approved and was never invoiced. Switch the client on to invoice it.",
    });
  }
  // Duties the invoice drops (or adds) on purpose because the client's final OT sheet is applied.
  const clientCut = m?.clientOt ? r2(m.clientOt.ours - m.clientOt.duties) : 0;
  if (m) {
    if (m.leftOut.duties > 0) {
      const who = shortList(m.leftOut.names);
      push({
        kind: "left_out", value: null, fix: "attendance",
        reason: `${duties(m.leftOut.duties)} of ${m.leftOut.people} ${m.leftOut.people === 1 ? "person" : "people"}${who ? ` (${who})` : ""} not paid or billed: not posted here, or marked after the leaving date.`,
      });
    }
    if (!internal && m.unbilled.length) {
      push({
        kind: "no_rate", value: null, fix: "client",
        reason: `${duties(sum(m.unbilled))} billed at ₹0: the contract has no rate for ${shortList(m.unbilled.map((x) => x.designation)) || "this designation"}.`,
      });
    }
    if (s.processedDuties != null) {
      if (!m.payrollBlocked && Math.abs(s.processedDuties - m.payrollDuties) > TOLERANCE) {
        push({
          kind: "payroll_duties", value: null, fix: "payroll",
          reason: `Payroll was processed with ${duties(s.processedDuties)}; attendance now gives ${qty(m.payrollDuties)}. Attendance changed after processing.`,
        });
      }
    } else if (m.payrollBlocked) {
      push({ kind: "payroll_blocked", value: null, fix: "payroll", reason: `${duties(sum(m.unpaid))} can't be paid. ${m.payrollBlocked.replace(/^Payroll blocked — /, "")}` });
    } else {
      // A marked duty that payroll does not pay. Rule-made extra duties are not marks, so they never count here.
      const lost = m.gaps.filter((g) => g.payroll < Math.min(g.marked, g.attendance) - TOLERANCE);
      if (lost.length) {
        push({
          kind: "payroll_duties", value: null, fix: "payroll",
          reason: `Payroll leaves out ${duties(lost.reduce((t, g) => t + Math.min(g.marked, g.attendance) - g.payroll, 0))} marked for ${shortList(lost.map((g) => g.name))}.`,
        });
      }
    }
    if (!internal) {
      const unpriced = sum(m.unbilled);
      const missing = m.billedDuties == null ? 0 : r2(m.countedDuties - unpriced - m.billedDuties);
      const lost = m.gaps.filter((g) => g.attendance < Math.min(g.marked, g.payroll) - TOLERANCE);
      const lostDuties = lost.reduce((t, g) => t + Math.min(g.marked, g.payroll) - g.attendance, 0);
      if (Math.abs(missing) > TOLERANCE) {
        push({
          kind: "invoice_duties", value: null, fix: "invoice",
          reason: missing > 0
            ? `${duties(missing)} are on the sheet but not on the invoice. Check how the contract splits its invoices.`
            : `The invoice bills ${duties(-missing)} more than the sheet has. Check how the contract splits its invoices.`,
        });
      } else if (lost.length && lostDuties - clientCut > TOLERANCE) {
        push({
          kind: "invoice_duties", value: null, fix: "invoice",
          reason: `The invoice leaves out ${duties(lostDuties)} marked for ${shortList(lost.map((g) => g.name))}.`,
        });
      }
      issuedDifferences(s, m, push);
    }
    const extra = r2(m.countedDuties + clientCut + m.leftOut.duties - m.markedDuties);
    if (clientCut) note = `The client's final sheet has ${duties(m.clientOt!.duties)} of OT; we counted ${qty(m.clientOt!.ours)}. The invoice follows the client.`;
    else if (extra > TOLERANCE) note = `The contract's holiday or Sunday rule (or its paid weekly offs) adds ${duties(extra)} to the invoice.`;
    else if (extra < -TOLERANCE) note = `A day adjustment or a Field Officer line takes ${duties(-extra)} off.`;
  }

  const waiting = m && !internal && approved && !s.status?.finalised ? m.amount : null;
  const working = m === undefined && hasAttendance;
  return {
    site: s,
    differences,
    pending,
    note,
    payrollDuties,
    toInvoice: waiting,
    bucket: differences.length ? "difference" : working ? "checking" : pending.length ? "pending" : "matching",
  };
}

function issuedDifferences(s: CheckSite, m: SiteMoney, push: (d: Difference) => void) {
  if (!s.issued.length) return;
  const single = m.parts.length <= 1;
  const partOf = (key: string) => (single ? m.parts[0] : m.parts.find((p) => p.key === key));
  const own = s.issued.filter((i) => i.sites === 1 && i.amount != null);
  if (single) {
    if (own.length === s.issued.length) compare(own, m.amount);
  } else {
    for (const part of m.parts) {
      const issued = s.issued.filter((i) => i.part === part.key);
      if (issued.length) {
        if (issued.every((i) => i.sites === 1 && i.amount != null)) compare(issued, part.amount);
      } else if (s.status?.finalised && part.amount >= INVOICE_SYNC_TOLERANCE) {
        push({ kind: "part_not_invoiced", value: part.amount, fix: "invoice", reason: `The ${part.label} invoice (${fmtMoney(part.amount)}) is not generated yet.` });
      }
    }
    // An invoice issued for a part the contract no longer has.
    const gone = s.issued.filter((i) => !partOf(i.part) && i.sites === 1 && i.amount != null);
    if (gone.length) compare(gone, 0);
  }
  function compare(issued: IssuedInvoice[], today: number) {
    const was = r2(issued.reduce((t, i) => t + (i.amount ?? 0), 0));
    const gap = r2(today - was);
    if (Math.abs(gap) < INVOICE_SYNC_TOLERANCE) return;
    push({
      kind: "issued_amount", value: gap, fix: "invoice",
      reason: `Invoice ${issued.map((i) => i.invoiceNo).join(", ")} was issued for ${fmtMoney(was)}; today's figure is ${fmtMoney(today)}. Attendance or the rate changed after it was issued.`,
    });
  }
}

/**
 * Invoices covering several clients: the total is compared once, when every client on it is worked out,
 * and shown on the first of them. A share per client is never invented.
 */
export function addGroupInvoiceDifferences(results: CheckResult[]): CheckResult[] {
  const groups = new Map<string, { invoice: IssuedInvoice; members: CheckResult[] }>();
  for (const r of results) for (const i of r.site.issued) {
    if (i.sites <= 1 || i.amount == null) continue;
    const g = groups.get(i.id) ?? { invoice: i, members: [] };
    g.members.push(r);
    groups.set(i.id, g);
  }
  const extra = new Map<string, Difference[]>();
  for (const { invoice, members } of groups.values()) {
    if (members.length !== invoice.sites || members.some((r) => !r.site.money)) continue;
    const today = r2(members.reduce((t, r) => {
      const m = r.site.money!;
      return t + (m.parts.length <= 1 ? m.amount : m.parts.find((p) => p.key === invoice.part)?.amount ?? 0);
    }, 0));
    const gap = r2(today - invoice.amount!);
    if (Math.abs(gap) < INVOICE_SYNC_TOLERANCE) continue;
    const first = [...members].sort((a, b) => a.site.code.localeCompare(b.site.code))[0];
    const list = extra.get(first.site.id) ?? [];
    list.push({
      kind: "issued_amount", value: gap, fix: "invoice",
      reason: `Invoice ${invoice.invoiceNo} covers ${invoice.sites} clients. It was issued for ${fmtMoney(invoice.amount!)}; today's figure is ${fmtMoney(today)}.`,
    });
    extra.set(first.site.id, list);
  }
  if (!extra.size) return results;
  return results.map((r) => {
    const add = extra.get(r.site.id);
    return add ? { ...r, differences: [...r.differences, ...add], bucket: "difference" as const } : r;
  });
}

export type CheckSummary = {
  clients: number;
  checked: number;
  matching: number;
  difference: number;
  pending: number;
  steps: Record<PendingStep, number>;
  /** Rupees of every difference that has an amount, plus and minus added without cancelling out. */
  value: number;
  /** Differences with no amount of their own (duties only). */
  withoutValue: number;
  toInvoice: number;
};

export function summarizeChecks(results: CheckResult[]): CheckSummary {
  const steps: Record<PendingStep, number> = { no_attendance: 0, not_approved: 0, not_processed: 0, not_invoiced: 0 };
  const out: CheckSummary = { clients: results.length, checked: 0, matching: 0, difference: 0, pending: 0, steps, value: 0, withoutValue: 0, toInvoice: 0 };
  for (const r of results) {
    if (!(r.site.money === undefined && r.bucket === "checking")) out.checked += 1;
    if (r.bucket === "matching") out.matching += 1;
    if (r.bucket === "difference") out.difference += 1;
    if (r.bucket === "pending") out.pending += 1;
    for (const p of r.pending) steps[p] += 1;
    for (const d of r.differences) {
      if (d.value == null) out.withoutValue += 1;
      else out.value += Math.abs(d.value);
    }
    // A closed client's open amount is already in `value`.
    if (r.toInvoice != null && !r.site.closed) out.toInvoice += r.toInvoice;
  }
  out.value = r2(out.value);
  out.toInvoice = r2(out.toInvoice);
  return out;
}
