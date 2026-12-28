// "Client sent a correction": what changed between the approved muster and the client's corrected list, and what
// that does to the bill and to each guard's pay. Pure: the amounts come from the invoice and payroll engines.
import { weeklyOffPaidOn, type WeeklyOffRule } from "@/lib/weekly-off-paid";
import { computeAttendanceTotals, type AttendanceCodeLike } from "./payroll-calc";
import type { DutyFeed } from "./guard-duty-count";
import type { PeriodInputs } from "./invoice-engine-bulk";
import type { ProcessableRow } from "./payroll-process";

export type MusterEntry = {
  candidate_id: string;
  designation_id: string | null;
  shift_hours: number;
  is_reliever: boolean;
  entry_date: string;
  code: string;
  ot_hours: number;
  ed_from_cap?: boolean | null;
  rule_applied?: boolean | null;
  rule_orig_code?: string | null;
  rule_orig_ot?: number | null;
};
export type ChangedDay = {
  candidate_id: string;
  designation_id: string | null;
  shift_hours: number;
  is_reliever: boolean;
  date: string;
  before_code: string;
  before_ed: number;
  code: string;
  ed: number;
};
export type MusterLine = Pick<ChangedDay, "candidate_id" | "designation_id" | "shift_hours" | "is_reliever">;

const r2 = (n: number) => Math.round(n * 100) / 100;
export const lineKey = (l: MusterLine) => `${l.candidate_id}|${l.designation_id ?? ""}|${Number(l.shift_hours) || 0}|${l.is_reliever ? 1 : 0}`;
const dayKey = (l: MusterLine, date: string) => `${lineKey(l)}|${date}`;

/** The changed days after one more edit. A day put back to what was approved is no longer a change. */
export function withChange(changes: ChangedDay[], saved: MusterEntry[], line: MusterLine, date: string, to: { code?: string; ed?: number }): ChangedDay[] {
  const key = dayKey(line, date);
  const was = saved.find((e) => dayKey(e, e.entry_date) === key);
  const now = changes.find((c) => dayKey(c, c.date) === key);
  const before_code = was?.code ?? "", before_ed = Number(was?.ot_hours) || 0;
  const code = to.code ?? now?.code ?? before_code, ed = to.ed ?? now?.ed ?? before_ed;
  const rest = changes.filter((c) => c !== now);
  if (code === before_code && Math.abs(ed - before_ed) < 1e-9) return rest;
  return [...rest, { candidate_id: line.candidate_id, designation_id: line.designation_id, shift_hours: line.shift_hours, is_reliever: line.is_reliever, date, before_code, before_ed, code, ed }];
}

/** The approved muster with the changed days on it (days left empty disappear). */
export function applyChanges(saved: MusterEntry[], changes: ChangedDay[]): MusterEntry[] {
  const to = new Map(changes.map((c) => [dayKey(c, c.date), c]));
  const out: MusterEntry[] = [];
  for (const e of saved) {
    const k = dayKey(e, e.entry_date), c = to.get(k);
    if (!c) { out.push(e); continue; }
    to.delete(k);
    if (c.code || c.ed) out.push({ ...e, code: c.code, ot_hours: c.ed });
  }
  for (const c of to.values()) if (c.code || c.ed) out.push({ candidate_id: c.candidate_id, designation_id: c.designation_id, shift_hours: c.shift_hours, is_reliever: c.is_reliever, entry_date: c.date, code: c.code, ot_hours: c.ed });
  return out;
}

export type DutyRules = {
  dates: string[];
  codes: AttendanceCodeLike[];
  ph: { dates: string[]; multiplier: number } | null;
  phDayValue: number | null;
  phExcluded: string[];
  /** "<employee>|<date>": the holiday credit is switched off for that person that day. */
  phExcludedDays: string[];
  woAsPresent: boolean;
  /** Roles whose weekly off is paid in salary (role switch), by day. */
  woRules?: WeeklyOffRule[];
  roleName?: (id: string) => string | undefined;
};
export type LineTotals = { line: MusterLine; present: number; ed: number; ph: number; total: number };

/** Duties per muster line, by the one shared formula (payroll, invoice and the sheet use it too). */
export function lineTotals(entries: MusterEntry[], rules: DutyRules): Map<string, LineTotals> {
  const by = new Map<string, MusterEntry[]>();
  for (const e of entries) by.set(lineKey(e), [...(by.get(lineKey(e)) ?? []), e]);
  const out = new Map<string, LineTotals>();
  for (const [k, list] of by) {
    const line = list[0];
    const credit = rules.ph && !line.is_reliever && !rules.phExcluded.includes(line.candidate_id)
      ? { ...rules.ph, dates: rules.ph.dates.filter((d) => !rules.phExcludedDays.includes(`${line.candidate_id}|${d}`)) } : null;
    const t = computeAttendanceTotals(line.candidate_id, rules.dates, list, rules.codes, credit, null, rules.phDayValue,
      rules.woAsPresent || ((date) => weeklyOffPaidOn(rules.woRules ?? [], line.designation_id, line.shift_hours, date, rules.roleName)));
    out.set(k, { line, present: t.pDays, ed: t.otDays, ph: t.phDays, total: t.tDays });
  }
  return out;
}

export type GuardDuties = { candidate_id: string; before: number; after: number; diff: number };
/** Duties per guard before and after; only guards with a changed day. */
export function guardDuties(before: MusterEntry[], after: MusterEntry[], changed: { candidate_id: string }[], rules: DutyRules): GuardDuties[] {
  const sum = (entries: MusterEntry[]) => {
    const m = new Map<string, number>();
    for (const t of lineTotals(entries, rules).values()) m.set(t.line.candidate_id, (m.get(t.line.candidate_id) ?? 0) + t.total);
    return m;
  };
  const b = sum(before), a = sum(after);
  return [...new Set(changed.map((c) => c.candidate_id))].map((id) => {
    const x = r2(b.get(id) ?? 0), y = r2(a.get(id) ?? 0);
    return { candidate_id: id, before: x, after: y, diff: r2(y - x) };
  });
}

export type BillDiff = { before: number; after: number; diff: number };
export const billDiff = (before: number, after: number): BillDiff => ({ before: r2(before), after: r2(after), diff: r2(r2(after) - r2(before)) });

export type PayAmount = { gross: number; ded: number; net: number; er: number };
export type PayLine = { candidate_id: string; before: number; after: number; gross: number; deductions: number; net: number; employer: number };
export type PayDiff = { lines: PayLine[]; net: number; employer: number };
/** Take-home before and after for the guards whose days changed, up AND down. A guard missing on one side counts 0 there. */
export function payDiff(before: Map<string, PayAmount>, after: Map<string, PayAmount>, ids: string[]): PayDiff {
  const zero: PayAmount = { gross: 0, ded: 0, net: 0, er: 0 };
  const lines = [...new Set(ids)].map((id) => {
    const b = before.get(id) ?? zero, a = after.get(id) ?? zero;
    return { candidate_id: id, before: r2(b.net), after: r2(a.net), gross: r2(a.gross - b.gross), deductions: r2(a.ded - b.ded), net: r2(r2(a.net) - r2(b.net)), employer: r2(a.er - b.er) };
  }).filter((l) => l.net !== 0 || l.gross !== 0 || l.deductions !== 0 || l.employer !== 0);
  return { lines, net: r2(lines.reduce((s, l) => s + l.net, 0)), employer: r2(lines.reduce((s, l) => s + l.employer, 0)) };
}

export type ClientChoice = "regenerate" | "next_invoice" | "not_billed";
export type GuardChoice = "recover" | "leave";
/** What a person must still decide (the database checks the same before it approves). */
export function openChoices(s: { invoiceNo: string | null; paid: boolean; bill: BillDiff | null; pay: PayDiff | null; clientChoice: ClientChoice | null; guardChoices: Record<string, GuardChoice> }): string[] {
  const out: string[] = [];
  if (s.invoiceNo) {
    if (!s.bill) out.push("The invoice difference is not worked out yet");
    else if (s.bill.diff !== 0 && !s.clientChoice) out.push("Choose what to do with the invoice difference");
  }
  if (s.paid) {
    if (!s.pay) out.push("The pay difference is not worked out yet");
    else {
      const n = s.pay.lines.filter((l) => l.net < 0 && !s.guardChoices[l.candidate_id]).length;
      if (n) out.push(`Choose for ${n} ${n === 1 ? "guard" : "guards"}: take the money back, or leave it`);
    }
  }
  return out;
}

export type Settled = { status: string; client_choice: ClientChoice | null; invoices: { invoice_no: string }[] | null; invoice_now: string | null; payroll_paid: boolean | null; pay_posted: boolean; arrears: { status: string; start: string | null; end: string | null; invoice_no: string | null } | null };
/** What was done with the money, in plain words, for the history. */
export function settledText(c: Settled, day: (d: string | null) => string): { client: string; guards: string } | null {
  if (c.status !== "approved") return null;
  const nos = (c.invoices ?? []).map((i) => i.invoice_no).join(" + ");
  const client = !nos ? "No invoice was made yet, so it uses the corrected days"
    : c.client_choice === "regenerate" ? (c.invoice_now ? `Invoice ${c.invoice_now} made again with the corrected days` : `Invoice ${nos} is open: generate it again, the number stays the same`)
    : c.client_choice === "next_invoice"
      ? c.arrears?.status === "added" ? `Difference is on ${c.arrears.invoice_no ? `invoice ${c.arrears.invoice_no}` : "the next invoice"} (${day(c.arrears.start)} – ${day(c.arrears.end)})`
        : c.arrears?.status === "separate" ? "Difference billed on a separate arrears invoice"
        : "Difference waits for the next invoice (Pending arrears on the invoice page)"
    : c.client_choice === "not_billed" ? `Invoice ${nos} stays as it is; the difference is not billed`
    : `Invoice ${nos}: no change in the amount`;
  const guards = !c.payroll_paid ? "Payroll was not processed yet, so it uses the corrected days"
    : c.pay_posted ? "Pay difference posted to the next payroll" : "Open Payroll for this period and process the difference";
  return { client, guards };
}

type PaidPayslip = {
  candidate_id: string; employee_code: string; full_name: string; paid_days: number; ed_days: number; gross: number; net_pay: number;
  earnings: ProcessableRow["earnings"]; deductions: ProcessableRow["deductions"]; employer_contributions: ProcessableRow["employerContributions"]; additions: ProcessableRow["additions"];
  deferred?: ProcessableRow["deferred"] | null; recoveries?: ProcessableRow["recoveries"] | null;
};
/**
 * "Leave it" for a guard who was paid too much: the new payslip version repeats what he was paid. So nothing is
 * taken back, and a later correction is measured from the money he really got, never paid a second time.
 */
export function keepPaidPayslips<R extends ProcessableRow>(rows: R[], paid: PaidPayslip[], leave: Set<string>): (R | ProcessableRow)[] {
  if (!leave.size) return rows;
  return [...rows.filter((r) => !leave.has(r.candidateId)), ...paid.filter((p) => leave.has(p.candidate_id)).map((p): ProcessableRow => ({
    candidateId: p.candidate_id, employeeCode: p.employee_code, name: p.full_name,
    earnings: p.earnings ?? [], deductions: p.deductions ?? [], employerContributions: p.employer_contributions ?? [], additions: p.additions ?? [],
    paidDays: Number(p.paid_days) || 0, edDays: Number(p.ed_days) || 0, gross: Number(p.gross) || 0, netPay: Number(p.net_pay) || 0,
    deferred: p.deferred ?? [], recoveries: p.recoveries ?? [],
  }))];
}

export type AppliedChange = ChangedDay & { unit_code: string | null };
/** What the database says the muster will be after approval (every attendance rule included). */
export type Preview = {
  print: string; before: MusterEntry[]; after: MusterEntry[]; changed: AppliedChange[]; side: AppliedChange[];
  links: { candidate_id: string; unit_id: string; shift_hours: number | null }[]; people: Record<string, unknown>[];
};
/** What the engines read, with this site's days replaced by the days as they will be after approval. */
export function withPreview(inputs: PeriodInputs, unitId: string, p: Preview): PeriodInputs {
  inputs.entries.set(unitId, p.after.map((e) => {
    const { ed_from_cap, rule_applied, rule_orig_code, rule_orig_ot, ...row } = e;
    // Same rows fetchExtraDutyOrigins would mark.
    return Number(e.ot_hours) >= 1 && (ed_from_cap || rule_applied) ? { ...row, ed_from_cap, rule_applied, rule_orig_code, rule_orig_ot } : row;
  }));
  for (const x of p.people) if (!inputs.people.has(String(x.id))) inputs.people.set(String(x.id), x);
  const have = new Set(inputs.links.map((l) => `${l.unit_id}|${l.candidate_id}|${l.shift_hours ?? ""}`));
  for (const l of p.links) if (!have.has(`${l.unit_id}|${l.candidate_id}|${l.shift_hours ?? ""}`)) inputs.links.push(l);
  return inputs;
}
export function withPreviewFeed(feed: DutyFeed, unitId: string, p: Preview): DutyFeed {
  const chosen = new Set(feed.rows.filter((r) => r.unitId === unitId && r.chosenOt).map((r) => r.candidateId));
  return {
    ...feed,
    rows: [...feed.rows.filter((r) => r.unitId !== unitId), ...p.after.filter((e) => e.code !== "" || Number(e.ot_hours) > 0).map((e) => ({
      candidateId: e.candidate_id, unitId, date: e.entry_date, designationId: e.designation_id, shift: e.shift_hours, code: e.code, ot: Number(e.ot_hours) || 0, isReliever: e.is_reliever,
      origCode: e.rule_applied ? e.rule_orig_code ?? "" : null, origOt: e.rule_applied ? Number(e.rule_orig_ot) || 0 : null, chosenOt: chosen.has(e.candidate_id),
    }))],
    paid: feed.paid?.map((x) => (x.unitId === unitId ? { ...x, amending: true } : x)),
  };
}
