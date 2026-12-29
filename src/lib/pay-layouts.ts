/**
 * Payslip and wage-register layouts in the format the payroll team already uses (Form XIX slips,
 * salary registers, Form B, Form T and the Excel registers).
 *
 * Nothing is recalculated: every amount is a saved payslip line (or the live payroll line, printed
 * as DRAFT). Amounts keep their paise; no line is rounded or dropped.
 */
import type { CellObject, WorkBook, WorkSheet } from "xlsx-js-style";
import { payItemKey, standardPayItemName } from "@/lib/pay-item-names";
import { musterGrid, periodDays, type AttendanceMark, type RegisterLine, type RegisterPayRow } from "@/lib/site-registers";

export const PAY_LAYOUTS = [
  { key: "registers", label: "Monthly registers (muster, wages, slips, overtime…)", kind: "print" },
  { key: "payslip", label: "Payslip — Form XIX", kind: "print" },
  { key: "general", label: "General payslip", kind: "print" },
  { key: "compliance", label: "Compliance payslip", kind: "print" },
  { key: "combined", label: "Payslips — two per page", kind: "print" },
  { key: "salary", label: "Salary register", kind: "print" },
  { key: "salaryGeneral", label: "General salary register", kind: "print" },
  { key: "formB", label: "Form B — wage register", kind: "print" },
  { key: "formT", label: "Form T — muster roll cum wages", kind: "print" },
  { key: "wageXlsx", label: "Wage register (Excel)", kind: "excel" },
  { key: "costXlsx", label: "Cost register (Excel)", kind: "excel" },
  { key: "deductionsXlsx", label: "Deductions register (Excel)", kind: "excel" },
  { key: "invoiceXlsx", label: "Invoice register / MIS (Excel)", kind: "excel" },
  { key: "designationXlsx", label: "Designation grouped register (Excel)", kind: "excel" },
] as const;
export type PayLayoutKey = (typeof PAY_LAYOUTS)[number]["key"];
export type ExcelLayoutKey = Extract<PayLayoutKey, `${string}Xlsx`>;

export type PayPerson = {
  father: string;
  gender: string;
  dob: string;
  joining: string;
  lastDay: string;
  active: boolean;
  disabled: boolean | null;
  pf: string;
  esi: string;
  uan: string;
  account: string;
  ifsc: string;
  bank: string;
  bankBranch: string;
  holder: string;
};
export const NO_PERSON: PayPerson = { father: "", gender: "", dob: "", joining: "", lastDay: "", active: true, disabled: null, pf: "", esi: "", uan: "", account: "", ifsc: "", bank: "", bankBranch: "", holder: "" };

export type PaySite = {
  company: string;
  companyAddress: string;
  epfReg: string;
  esiReg: string;
  clientCode: string;
  clientName: string;
  siteName: string;
  siteAddress: string;
  principalName: string;
  principalAddress: string;
  branchCode: string;
  branchName: string;
  /** null = not readable by this person: the GST columns stay blank. */
  gstPercent: number | null;
  approvedDate: string;
  approvalInfo: string;
};

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** Clears binary dust (0.1 + 0.2) only; amounts are already exact to the paisa. */
const paise = (n: number) => Math.round(n * 100) / 100;
const days4 = (n: number) => Math.round(n * 10000) / 10000;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** The wage month is the month the period ends in (21 Nov – 20 Dec → December 2026). */
export const wageMonth = (end: string) => `${MONTHS[Number(end.slice(5, 7)) - 1]} ${end.slice(0, 4)}`;
export const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : "");
export const longDate = (iso: string, short = false) => {
  if (!dmy(iso)) return "";
  const m = MONTHS[Number(iso.slice(5, 7)) - 1];
  return `${iso.slice(8, 10)} ${short ? m.slice(0, 3) : m} ${iso.slice(0, 4)}`;
};

/** "EE EPF 12% (Basic, cap ₹15,000)" → "EPF": the short head printed on slips and registers. */
export function deductionHead(name: string): string {
  const n = name.toLowerCase();
  if (/\be?pf\b|provident/.test(n)) return "EPF";
  if (/\besic?\b/.test(n)) return "ESI";
  if (/professional\s*tax|\bpt\b/.test(n)) return "Professional Tax";
  if (/\bm?lwf\b|labour\s*welfare/.test(n)) return "LWF";
  // The shared list names uniform / leave as allowances; a deduction keeps its own name.
  return name.replace(/\s+/g, " ").replace(/^(EE|ER)\s+/i, "").trim();
}
/** Earning label: the shared standard name, but a line saved as "CCA" prints as CCA. */
export const earningHead = (name: string) => (/^\s*cca\s*$/i.test(name) ? "CCA" : standardPayItemName(name));
export function employerHead(name: string): string {
  const h = deductionHead(name);
  if (h === "EPF" && /admin|edli/i.test(name)) return standardPayItemName(name).replace(/^ER\s+/i, "");
  return ["EPF", "ESI", "LWF"].includes(h) ? `${h} Employer Contribution` : h;
}
export const isOvertimeLine = (n: string) => /extra\s*duty|over\s*time|\bot\b|\bed\b/i.test(n);

type Head = (name: string) => string;
const keyOf = (label: string) => payItemKey(label) || label.toLowerCase();
export function sumBy(lines: readonly RegisterLine[], head: Head): Map<string, { label: string; amount: number }> {
  const out = new Map<string, { label: string; amount: number }>();
  for (const l of lines) {
    const label = head(l.name);
    const k = keyOf(label);
    const e = out.get(k);
    if (e) e.amount = paise(e.amount + num(l.amount));
    else out.set(k, { label, amount: paise(num(l.amount)) });
  }
  return out;
}

export type LayoutRow = {
  id: string;
  code: string;
  name: string;
  designation: string;
  person: PayPerson;
  /** Standard ("Payrate") lines and their total. */
  std: Map<string, { label: string; amount: number }>;
  rate: number;
  fixedDuties: number;
  duties: number;
  otDays: number;
  relieverDays: number;
  otHours: number;
  weekOff: number;
  ph: number;
  leave: number;
  /** Earned lines without overtime, and the overtime amount on its own. */
  earned: Map<string, { label: string; amount: number }>;
  overtime: number;
  gross: number;
  ded: Map<string, { label: string; amount: number }>;
  totalDed: number;
  net: number;
  employer: Map<string, { label: string; amount: number }>;
  employerRate: Map<string, { label: string; amount: number }>;
  totalEmployer: number;
  epfWages: number;
  esiWages: number;
  codes: string[];
  /** Extra duties per date of the period, from the attendance sheet. */
  ed: number[];
};
export type Column = { key: string; label: string };
export type PayLayoutData = {
  site: PaySite;
  start: string;
  end: string;
  dates: string[];
  rows: LayoutRow[];
  earnCols: Column[];
  dedCols: Column[];
  empCols: Column[];
  /** People whose lines do not add up to the saved gross / net — shown on screen, never forced to fit. */
  mismatched: string[];
};

const LEAVE = /^(L|EL|CL|SL|PL|LWP|ML|CO)$/;
const total = (m: Map<string, { amount: number }>) => paise([...m.values()].reduce((s, x) => s + x.amount, 0));

export function buildPayLayoutData(args: { site: PaySite; start: string; end: string; rows: RegisterPayRow[]; people: Map<string, PayPerson>; marks: AttendanceMark[] }): PayLayoutData {
  const dates = periodDays(args.start, args.end);
  const grid = musterGrid(dates, args.marks);
  const mismatched: string[] = [];
  const rows = args.rows.map((r): LayoutRow => {
    const codes = grid.get(r.candidateId)?.codes ?? dates.map(() => ""), extraDuty = grid.get(r.candidateId)?.ed ?? dates.map(() => 0);
    const count = (test: (c: string) => boolean) => codes.filter((c) => c && c.split("/").some(test)).length;
    const earned = sumBy(r.earnings.filter((e) => !isOvertimeLine(e.name)), earningHead);
    const overtime = paise(r.earnings.filter((e) => isOvertimeLine(e.name)).reduce((s, e) => s + num(e.amount), 0));
    const ded = sumBy(r.deductions, deductionHead);
    const employer = sumBy(r.employer ?? [], employerHead);
    const totalDed = total(ded);
    const ed = num(r.edDays);
    const reliever = Math.min(ed, num(r.relieverDays));
    if (Math.abs(total(earned) + overtime - num(r.gross)) > 0.05 || Math.abs(num(r.gross) - totalDed - num(r.netPay)) > 0.05) mismatched.push(r.name);
    return {
      id: r.candidateId,
      code: r.employeeCode,
      name: r.name,
      designation: r.designation ?? "",
      person: args.people.get(r.candidateId) ?? NO_PERSON,
      std: sumBy((r.rateLines ?? []).filter((l) => !isOvertimeLine(l.name)), earningHead),
      rate: paise(num(r.rate)),
      fixedDuties: num(r.fixedDuties),
      duties: days4(num(r.paidDays) - ed),
      otDays: days4(ed - reliever),
      relieverDays: days4(reliever),
      otHours: days4((ed - reliever) * num(r.shiftHours)),
      weekOff: count((c) => c === "WO"),
      ph: count((c) => c === "PH"),
      leave: count((c) => LEAVE.test(c)),
      earned,
      overtime,
      gross: paise(num(r.gross)),
      ded,
      totalDed,
      net: paise(num(r.netPay)),
      employer,
      employerRate: sumBy(r.employerRates ?? [], employerHead),
      totalEmployer: total(employer),
      epfWages: paise((ded.get(keyOf("EPF"))?.amount ?? 0) / 0.12),
      esiWages: paise((employer.get(keyOf("ESI Employer Contribution"))?.amount ?? 0) / 0.0325),
      codes,
      ed: extraDuty,
    };
  });
  const cols = (pick: (r: LayoutRow) => Map<string, { label: string; amount: number }>[], first: string[] = []) => {
    const seen = new Map<string, { label: string; used: boolean }>();
    for (const label of first) seen.set(keyOf(label), { label, used: true });
    for (const r of rows) for (const m of pick(r)) for (const [k, v] of m) {
      const e = seen.get(k);
      if (e) e.used ||= v.amount !== 0;
      else seen.set(k, { label: v.label, used: v.amount !== 0 });
    }
    return [...seen].filter(([, v]) => v.used).map(([key, v]) => ({ key, label: v.label }));
  };
  return {
    site: args.site,
    start: args.start,
    end: args.end,
    dates,
    rows,
    earnCols: cols((r) => [r.std, r.earned]),
    dedCols: cols((r) => [r.ded], ["EPF", "ESI", "Professional Tax"]),
    empCols: cols((r) => [r.employer, r.employerRate]),
    mismatched,
  };
}

export const amountOf = (m: Map<string, { amount: number }>, c: Column) => m.get(c.key)?.amount ?? 0;

/** Form B heads: Basic, DA, HRA, overtime, others | PF, ESIC, income tax, insurance, recoveries, others. */
export function formBSplit(r: LayoutRow) {
  const by = (m: LayoutRow["earned"], re: RegExp) => paise([...m.values()].filter((x) => re.test(x.label)).reduce((s, x) => s + x.amount, 0));
  const basic = by(r.earned, /^basic$/i), da = by(r.earned, /^da$/i), hra = by(r.earned, /^hra$/i);
  const pf = by(r.ded, /^epf$/i), esic = by(r.ded, /^esi$/i);
  const society = by(r.ded, /society/i), tax = by(r.ded, /income\s*tax|\btds\b/i), insurance = by(r.ded, /insurance|gpaip|mediclaim/i);
  const recoveries = by(r.ded, /recover|advance|loan|fine|damage|loss|penalt/i);
  return {
    basic, da, hra, overtime: r.overtime, others: paise(r.gross - basic - da - hra - r.overtime), total: r.gross,
    pf, esic, society, tax, insurance, recoveries,
    dedOthers: paise(r.totalDed - pf - esic - society - tax - insurance - recoveries), dedTotal: r.totalDed,
    employerPf: by(r.employer, /epf employer|lwf employer/i),
  };
}

/** Minimum Basic / DA table on Form B: one column per designation, from its standard rate. */
export function formBRates(rows: LayoutRow[]) {
  const seen = new Map<string, { designation: string; basic: number; da: number }>();
  const basic = keyOf("Basic"), da = keyOf("DA");
  for (const r of rows) if (r.designation && !r.designation.includes(" / ") && !seen.has(r.designation)) seen.set(r.designation, { designation: r.designation, basic: r.std.get(basic)?.amount ?? 0, da: r.std.get(da)?.amount ?? 0 });
  return [...seen.values()];
}

/* ---------------------------------------------------------------- Excel */

type Cell = string | number | null;
type Style = { font: string; size: number; border: boolean; center: boolean; wrap: boolean };
type Sheet = { name: string; aoa: Cell[][]; merges: [number, number, number, number][]; widths: number[]; bold: Set<number>; style: Style; heights?: Record<number, number> };
type Field = { h: string; v: (r: LayoutRow, i: number) => Cell; w: number; sum?: boolean; group?: string };

const f = (h: string, w: number, v: Field["v"], sum = false, group?: string): Field => ({ h, w, v, sum, group });

function fieldSets(d: PayLayoutData) {
  const s = d.site, month = `${d.end.slice(5, 7)}-${d.end.slice(0, 4)}`;
  const width = (label: string) => Math.max(8, label.length + 3);
  const earn = (pick: (r: LayoutRow) => LayoutRow["std"], group: string) => d.earnCols.map((c) => f(c.label, width(c.label), (r) => amountOf(pick(r), c), true, group));
  return {
    month,
    sl: f("SI No", 7, (_r, i) => i + 1),
    monthF: f("Month", 10, () => month),
    branchId: f("Agency Branch ID", 12, () => s.branchCode),
    branch: f("Agency Branch Name", 20, () => s.branchName),
    clientId: f("Client ID", 11, () => s.clientCode),
    client: f("Client Name", 30, () => s.clientName),
    site: f("Site Name", 24, () => s.siteName),
    clientEmp: f("Client Employee ID", 15, () => ""),
    code: f("Employee ID", 13, (r) => r.code),
    name: f("Employee Name", 28, (r) => r.name),
    dob: f("Date Of Birth", 14, (r) => dmy(r.person.dob) || r.person.dob),
    gender: f("Gender", 10, (r) => r.person.gender),
    father: f("Father Name", 25, (r) => r.person.father),
    desig: f("Designation", 28, (r) => r.designation),
    doj: f("Date Of Joining", 16, (r) => dmy(r.person.joining)),
    pf: f("PF No", 24, (r) => r.person.pf),
    esi: f("ESI No", 14, (r) => r.person.esi),
    uan: f("UAN", 16, (r) => r.person.uan),
    status: f("STATUS", 10, (r) => (r.person.active ? "active" : "inactive")),
    disabled: f("Is Physically Disable", 12, (r) => (r.person.disabled == null ? "" : r.person.disabled ? "YES" : "NO")),
    lastDay: f("LAST WORKING DAY", 18, (r) => dmy(r.person.lastDay)),
    fixed: f("Fixed Duties", 13, (r) => r.fixedDuties, true),
    rate: (h: string, group?: string) => f(h, 13, (r) => r.rate, true, group),
    std: (g: string) => earn((r) => r.std, g),
    earned: (g: string) => [...earn((r) => r.earned, g), f("OverTime Amount", 18, (r) => r.overtime, true, g)],
    gross: (g?: string) => f("Gross Salary", 14, (r) => r.gross, true, g),
    ded: (g: string) => d.dedCols.map((c) => f(c.label, width(c.label), (r) => amountOf(r.ded, c), true, g)),
    totalDed: (g?: string) => f("Total Deductions", 17, (r) => r.totalDed, true, g),
    net: f("Net Pay", 12, (r) => r.net, true),
    bank: (g?: string): Field[] => [
      f("Bank Acc No", 21, (r) => r.person.account),
      f("Bank IFSC", 15, (r) => r.person.ifsc, false, g),
      f("Bank Name", 30, (r) => r.person.bank, false, g),
      f("Bank Branch Name", 28, (r) => r.person.bankBranch, false, g),
      f("Bank Account Holder Name", 30, (r) => r.person.holder, false, g),
    ],
    work: (weekOffLabel: string): Field[] => [
      f("Duties", 9, (r) => r.duties, true, "Duty Summary"),
      f("Over Time Duties", 17, (r) => r.otDays, true, "Duty Summary"),
      f("Over Time Hours", 16, (r) => r.otHours, true, "Duty Summary"),
      f("Reliever", 10, (r) => r.relieverDays, true, "Duty Summary"),
      f("Leave", 8, (r) => r.leave, true, "Duty Summary"),
      f(weekOffLabel, 10, (r) => r.weekOff, true, "Duty Summary"),
      f("Paid Holiday", 13, (r) => r.ph, true, "Duty Summary"),
    ],
  };
}

const col = (i: number): string => (i >= 26 ? col(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

/** Rows of a field list with its total row (label in the first cell, sums under number columns). */
const bodyOf = (fields: Field[], rows: LayoutRow[]) => rows.map((r, i) => fields.map((x) => x.v(r, i)));
const totalOf = (fields: Field[], rows: LayoutRow[], label = "Total", at = 0): Cell[] =>
  fields.map((x, i) => (i === at ? label : x.sum ? days4(rows.reduce((s, r, j) => s + num(x.v(r, j)), 0)) : null));

/** Two heading rows: grouped columns share a merged group title, the others run down both rows when `tall`. */
function headings(fields: Field[], top: number, tall: boolean) {
  const a: Cell[] = fields.map((x) => x.group ?? (tall ? x.h : null));
  const b: Cell[] = fields.map((x) => (x.group || !tall ? x.h : null));
  const merges: Sheet["merges"] = [];
  for (let i = 0; i < fields.length; i++) {
    const g = fields[i].group;
    if (!g) { if (tall) merges.push([top, i, top + 1, i]); continue; }
    let j = i;
    while (fields[j + 1]?.group === g) { j++; a[j] = null; }
    if (j > i) merges.push([top, i, top, j]);
    i = j;
  }
  return { a, b, merges };
}

const PLAIN: Style = { font: "Calibri", size: 11, border: false, center: false, wrap: false };
const GRID: Style = { font: "Calibri", size: 11, border: true, center: true, wrap: true };

export function payLayoutSheets(key: ExcelLayoutKey, d: PayLayoutData): Sheet[] {
  const x = fieldSets(d), title = wageMonth(d.end), n = d.rows.length;
  const labelSpan = (fields: Field[]) => Math.max(0, fields.findIndex((q) => q.sum) - 1);
  if (key === "wageXlsx") {
    const fields = [x.sl, x.monthF, x.branch, x.clientId, x.client, x.site, x.code, x.name, x.desig, x.doj, x.pf, x.esi, x.uan, ...x.std("Payrate"), x.rate("Rate", "Payrate"),
      { ...x.fixed, group: "Duty" }, f("Duties", 9, (r) => r.duties, true, "Duty"), f("Over Time Duties", 18, (r) => r.otDays, true, "Duty"), f("Reliever Duties", 17, (r) => r.relieverDays, true, "Duty"),
      ...x.earned("Earnings"), x.gross("Earnings"), ...x.ded("Deductions"), x.totalDed("Deductions"), x.net, ...x.bank("Bank Details"),
      f("Approved Date", 16, () => d.site.approvedDate), f("Approval Info", 24, () => d.site.approvalInfo), f("Remarks", 12, () => "")];
    const h = headings(fields, 2, false);
    return [{ name: "Wage Register", aoa: [[d.site.company], [`WAGE REGISTER STATEMENT FOR ${title}`], h.a, h.b, ...bodyOf(fields, d.rows), totalOf(fields, d.rows)],
      merges: [...h.merges, [4 + n, 0, 4 + n, labelSpan(fields)]], widths: fields.map((q) => q.w), bold: new Set([0, 1, 2, 3, 4 + n]), style: PLAIN }];
  }
  if (key === "costXlsx") {
    const empRates = d.empCols.map((c) => f(c.label, 14, (r) => amountOf(r.employerRate, c), true, "Fixed Cost Rates"));
    const costs = d.empCols.map((c) => f(c.label, 15, (r) => amountOf(r.employer, c), true, "Fixed Costs"));
    const rateTotal = (r: LayoutRow) => total(r.employerRate);
    const fields = [x.sl, x.monthF, x.branchId, x.branch, x.clientId, x.client, x.site, x.clientEmp, x.code, x.name, x.dob, x.gender, x.father, x.doj, x.desig, x.disabled,
      ...x.std("Fixed Earning Rates"), x.rate("Fixed Gross"), ...empRates, f("Total Fixed Cost Rate", 13, rateTotal, true), f("Fixed CTC Rate", 13, (r) => paise(r.rate + rateTotal(r)), true), x.fixed,
      f("Duties", 10, (r) => r.duties, true, "Work Information"), f("Overtime", 10, (r) => r.otDays, true, "Work Information"), f("Reliever", 10, (r) => r.relieverDays, true, "Work Information"),
      ...x.earned("Earnings"), x.gross(), ...x.ded("Deductions"), x.totalDed(), x.net, ...costs, f("Total Fixed Costs", 13, (r) => r.totalEmployer, true), f("Cost To Company", 14, (r) => paise(r.gross + r.totalEmployer), true)];
    const h = headings(fields, 2, true), last = fields.length - 1;
    return [{ name: "Cost Register", aoa: [[d.site.company], [`Wage Consolidated Cost Report for ${title}`], h.a, h.b, ...bodyOf(fields, d.rows), totalOf(fields, d.rows)],
      merges: [[0, 0, 0, last], [1, 0, 1, last], ...h.merges, [4 + n, 0, 4 + n, labelSpan(fields)]], widths: fields.map((q) => q.w), bold: new Set([0, 1, 2, 3, 4 + n]), style: GRID }];
  }
  if (key === "deductionsXlsx") {
    const fields = [x.sl, x.monthF, x.branch, x.clientId, x.client, x.code, x.name, x.desig, x.doj, { ...x.fixed, group: "Duty" }, f("Duties", 10, (r) => days4(r.duties + r.otDays + r.relieverDays), true, "Duty"), x.gross(), ...x.ded("Deductions"), x.totalDed("Deductions"), x.net];
    const h = headings(fields, 1, false), last = fields.length - 1;
    return [{ name: "Wage Register", aoa: [[`${d.site.company}\nWAGE REGISTER STATEMENT FOR ${title}`], h.a, h.b, ...bodyOf(fields, d.rows), totalOf(fields, d.rows)],
      merges: [[0, 0, 0, last], ...h.merges, [3 + n, 0, 3 + n, labelSpan(fields)]], widths: fields.map((q) => q.w), bold: new Set([0, 1, 2, 3 + n]), style: { font: "Times New Roman", size: 11, border: true, center: false, wrap: true }, heights: { 0: 40 } }];
  }
  if (key === "invoiceXlsx") {
    const gst = d.site.gstPercent, cost = (r: LayoutRow) => paise(r.gross + r.totalEmployer);
    const costs = d.empCols.map((c) => f(c.label, 14, (r) => amountOf(r.employer, c), true, "Costs"));
    const fields = [x.sl, x.monthF, x.branchId, x.branch, x.clientId, x.client, x.site, x.clientEmp, x.code, x.name, x.dob, x.gender, x.father, x.desig, x.doj, x.pf, x.esi, x.uan, x.status, x.disabled, x.lastDay,
      ...x.std("Fixed Earning Rates"), x.rate("Rate"), x.fixed, ...x.work("Week Off"), ...x.earned("Earnings"), x.gross(), ...x.ded("Deductions"), x.totalDed(), x.net, ...costs, f("Total Costs", 13, (r) => r.totalEmployer, true), f("Total", 13, cost, true),
      f("CTC", 13, cost, true, "Invoice (pay cost + GST)"), f("GST", 8, () => (gst == null ? "" : `${gst}%`), false, "Invoice (pay cost + GST)"),
      f("Grand Total", 14, (r) => (gst == null ? null : paise(cost(r) * (1 + gst / 100))), gst != null, "Invoice (pay cost + GST)")];
    const h = headings(fields, 1, true), last = fields.length - 1;
    return [{ name: "Paysheet Invoice Register", aoa: [[`MIS for the Month ${title}`], h.a, h.b, ...bodyOf(fields, d.rows), totalOf(fields, d.rows), ["Grand Total here is pay cost plus GST. The tax invoice is billed on the contract rate — see the invoice."]],
      merges: [[0, 0, 0, last], ...h.merges, [3 + n, 0, 3 + n, labelSpan(fields)], [4 + n, 0, 4 + n, 12]], widths: fields.map((q) => q.w), bold: new Set([0, 1, 2, 3 + n]), style: GRID }];
  }
  const amounts = [...x.std(""), x.rate("Rate"), x.fixed, ...x.work("Week Off"), ...x.earned(""), x.gross(), f("EPF Wages", 13, (r) => r.epfWages, true), f("ESI Wages", 13, (r) => r.esiWages, true), ...x.ded(""), x.totalDed(), x.net];
  const fields = [x.sl, x.monthF, x.branchId, x.branch, x.clientId, x.client, x.site, x.clientEmp, x.code, x.name, x.dob, x.gender, x.father, x.desig, x.doj, x.pf, x.esi, x.uan, x.status, { ...x.lastDay, w: 34 },
    ...amounts, ...x.bank(), f("Approved Date", 20, () => d.site.approvedDate), f("Approval Info", 26, () => d.site.approvalInfo), f("Remarks", 10, () => "")];
  const labelAt = 19;
  const groups = new Map<string, LayoutRow[]>();
  for (const r of d.rows) groups.set(r.designation, [...(groups.get(r.designation) ?? []), r]);
  const aoa: Cell[][] = [fields.map((q) => q.h)], bold = new Set([0]);
  let sl = 0;
  for (const [g, list] of groups) {
    for (const r of list) aoa.push(fields.map((q) => q.v(r, sl))), sl++;
    bold.add(aoa.length);
    aoa.push(totalOf(fields, list, `${g || "No designation"} Total`, labelAt), []);
  }
  bold.add(aoa.length);
  aoa.push(totalOf(fields, d.rows, "Grand Total", labelAt));
  const two = [f("Designation", 32, (r) => r.designation), ...amounts];
  const second: Cell[][] = [two.map((q) => q.h), ...[...groups].map(([g, list]) => totalOf(two, list, g || "No designation")), totalOf(two, d.rows, "Grand Total")];
  return [
    { name: "Designation Grouped Register", aoa, merges: [], widths: fields.map((q) => q.w), bold, style: PLAIN },
    { name: "Designation Consolidated", aoa: second, merges: [], widths: two.map((q) => q.w), bold: new Set([0, second.length - 1]), style: PLAIN },
  ];
}

export function payLayoutWorkbook(XLSX: typeof import("xlsx-js-style"), key: ExcelLayoutKey, d: PayLayoutData): WorkBook {
  const wb = XLSX.utils.book_new();
  for (const s of payLayoutSheets(key, d)) {
    const ws: WorkSheet = XLSX.utils.aoa_to_sheet(s.aoa);
    const wide = Math.max(...s.aoa.map((r) => r.length));
    const line = { style: "thin", color: { rgb: "000000" } };
    s.aoa.forEach((r, ri) => {
      for (let ci = 0; ci < wide; ci++) {
        const ref = `${col(ci)}${ri + 1}`;
        const boxed = s.style.border && r.length === wide;
        const value = r[ci] ?? null;
        if (value === null && !boxed) continue;
        const c = (ws[ref] ??= { t: "s", v: "" }) as CellObject;
        const heading = s.bold.has(ri);
        c.s = {
          font: { name: s.style.font, sz: ri === 0 && s.style.font !== "Calibri" ? 13 : s.style.size, bold: heading },
          alignment: { vertical: "center", wrapText: s.style.wrap && heading, ...(s.style.center || (heading && s.style.border) ? { horizontal: "center" } : {}) },
          ...(boxed ? { border: { top: line, bottom: line, left: line, right: line } } : {}),
        };
        if (typeof value === "number" && !Number.isInteger(value)) c.z = "0.00##";
      }
    });
    ws["!merges"] = s.merges.map(([r1, c1, r2, c2]) => ({ s: { r: r1, c: c1 }, e: { r: r2, c: c2 } }));
    ws["!cols"] = s.widths.map((wch) => ({ wch }));
    if (s.heights) ws["!rows"] = Object.entries(s.heights).reduce<{ hpt?: number }[]>((a, [i, hpt]) => ((a[Number(i)] = { hpt }), a), []);
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  return wb;
}
