/**
 * Compliance › Monthly Challan and Monthly Compliances (owner 29-Dec): what each government file is, where a
 * client's guards sit on a PF / ESIC return, and the month's PF / ESIC / PT summaries. Pure logic, no reads.
 *
 * Amounts are the saved payslip deductions and keep their paise.
 */
import type { RegisterDoc } from "@/lib/compliance-registers";
import { EPF_EE_RATE, EPS_RATE, ESIC_EE_RATE, ESIC_ER_RATE, epsStopped, epsWageCeiling, headAmount, type SnapshotLine } from "@/lib/compliance-filing";
import type { RegisterPayRow } from "@/lib/site-registers";

export type Head = "pf" | "esic" | "pt" | "gst";
export type FileKind = "pf_challan" | "pf_trrn" | "pf_ecr" | "esic_challan" | "esic_ecr" | "pt_challan" | "pt_return" | "gst_challan" | "gst_return";

export const HEADS: { key: Head; label: string; full: string; summary: string; files: FileKind[]; scopeLabel: string }[] = [
  { key: "pf", label: "PF", full: "Provident Fund", summary: "EPF summary", files: ["pf_challan", "pf_trrn", "pf_ecr"], scopeLabel: "" },
  { key: "esic", label: "ESIC", full: "Employees' State Insurance", summary: "ESIC summary", files: ["esic_challan", "esic_ecr"], scopeLabel: "ESIC branch code" },
  { key: "pt", label: "PT", full: "Professional Tax", summary: "PT summary", files: ["pt_challan", "pt_return"], scopeLabel: "State" },
  { key: "gst", label: "GST", full: "Goods and Services Tax", summary: "GST summary", files: ["gst_return", "gst_challan"], scopeLabel: "State" },
];
export const headOf = (key: Head) => HEADS.find((h) => h.key === key)!;
export const KIND_LABEL: Record<FileKind, string> = {
  pf_challan: "PF Challan", pf_trrn: "PF TRRN", pf_ecr: "PF ECR",
  esic_challan: "ESIC Challan", esic_ecr: "ESIC ECR",
  pt_challan: "PT Challan", pt_return: "PT Return",
  gst_return: "GST Return", gst_challan: "GST Challan",
};

/** A client's own papers, uploaded per client and month. */
export type PaperKind = "client_payment" | "client_joiners" | "client_other";
export const PAPER_LABEL: Record<PaperKind, string> = { client_payment: "Payment Proof", client_joiners: "New Joiner Forms", client_other: "Other Papers" };
/** What a client can be given; the common pack of the three samples is ticked until someone changes it. */
export type ClientDoc = "pf" | "esic" | "pt" | "gst" | "payslips" | "payment_proof" | "joiners" | "other" | RegisterDoc;
export type DocGroup = "Government files" | "Wages and attendance" | "Registers" | "Client's own papers";
export const CLIENT_DOCS: { key: ClientDoc; label: string; hint: string; group: DocGroup; paper?: PaperKind }[] = [
  { key: "pf", label: "PF report", hint: "Challan, TRRN and this client's ECR pages", group: "Government files" },
  { key: "esic", label: "ESIC report", hint: "Challan and this client's ECR pages", group: "Government files" },
  { key: "pt", label: "PT report", hint: "PT challan and return", group: "Government files" },
  { key: "gst", label: "GST return", hint: "GST return and challan", group: "Government files" },
  { key: "muster_roll", label: "Muster Roll", hint: "Attendance of every guard, day by day", group: "Wages and attendance" },
  { key: "wage_register", label: "Wage Register", hint: "Wages and deductions of every guard, PDF and Excel", group: "Wages and attendance" },
  { key: "muster_wage", label: "Muster Cum Wage Register", hint: "Attendance and wages together", group: "Wages and attendance" },
  { key: "payslips", label: "Payslips", hint: "One payslip per guard", group: "Wages and attendance" },
  { key: "overtime", label: "Register of Overtime", hint: "Nil when nobody has overtime", group: "Registers" },
  { key: "fines", label: "Register of Fines", hint: "Nil unless there is a fine", group: "Registers" },
  { key: "damage", label: "Register of Deductions for Damage or Loss", hint: "Nil unless there is a deduction", group: "Registers" },
  { key: "advances", label: "Register of Advances", hint: "Nil unless an advance is given", group: "Registers" },
  { key: "maternity", label: "Maternity Benefit Register", hint: "Form 10. Nil unless filled", group: "Registers" },
  { key: "accident", label: "Accident Book (ESIC)", hint: "Form 11. Nil unless filled", group: "Registers" },
  { key: "workmen", label: "Register of Workmen", hint: "Every guard with address and joining date", group: "Registers" },
  { key: "bonus", label: "Bonus Register", hint: "Form C, from the bonus on the payslips", group: "Registers" },
  { key: "leave", label: "Leave Register", hint: "Form O, one page per guard", group: "Registers" },
  { key: "maternity_a", label: "Maternity Muster Roll", hint: "Form A. Nil unless filled", group: "Registers" },
  { key: "absenteeism", label: "Absenteeism Summary", hint: "Approved and actual duties per post", group: "Registers" },
  { key: "undertaking", label: "Undertaking Letter", hint: "Letter that all dues are paid", group: "Registers" },
  { key: "payment_proof", label: "Payment Proof", hint: "Bank statement of the salaries", group: "Client's own papers", paper: "client_payment" },
  { key: "joiners", label: "New Joiner Forms", hint: "Signed PF, ESIC and nomination forms", group: "Client's own papers", paper: "client_joiners" },
  { key: "other", label: "Other Papers", hint: "Licence, levy challan or anything else the client asks for", group: "Client's own papers", paper: "client_other" },
];
export const DEFAULT_DOCS: ClientDoc[] = ["pf", "esic", "pt", "gst", "muster_roll", "wage_register", "muster_wage", "payslips", "overtime", "fines", "damage", "advances", "maternity", "accident", "payment_proof"];

const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ymOf = (mon: string | undefined, year: string | undefined) => {
  const i = MON.indexOf(String(mon ?? "").slice(0, 3).toLowerCase());
  return i < 0 || !year ? null : `${year}-${String(i + 1).padStart(2, "0")}`;
};
const amount = (v: string | undefined) => (v ? Number(v.replace(/,/g, "")) || null : null);

/** Radiant's spelling of a state, whatever was typed ("Gujrat", "MAHARASHTRA "). */
export function stateName(raw: string | null | undefined): string {
  const s = String(raw ?? "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
  if (!s) return "";
  if (/^guj/.test(s)) return "Gujarat";
  if (/^maha/.test(s)) return "Maharashtra";
  if (/^tel[ae]ng/.test(s)) return "Telangana";
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}
const GST_STATE: Record<string, string> = { "08": "Rajasthan", "09": "Uttar Pradesh", "06": "Haryana", "07": "Delhi", "23": "Madhya Pradesh", "24": "Gujarat", "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "33": "Tamil Nadu", "36": "Telangana", "37": "Andhra Pradesh" };

export type FileFacts = { kind: FileKind | null; month: string | null; scope: string; trrn?: string; amount?: number | null; members?: number };

/** Recognises a government PDF from its own words; a scan without text gives kind null. */
export function readFileFacts(text: string): FileFacts {
  const t = text.replace(/\s+/g, " ");
  const none: FileFacts = { kind: null, month: null, scope: "" };
  const esic = t.match(/Contribution History Of\s*(\d{17})\s*for\s*([A-Za-z]{3})[a-z]*\s*(\d{4})/i);
  if (esic) return { kind: "esic_ecr", scope: esic[1], month: ymOf(esic[2], esic[3]) };
  if (/Employer'?s Code No/i.test(t) && /Challan Period/i.test(t)) {
    const m = t.match(/Challan Period:?\s*([A-Za-z]{3})[a-z]*-?\s*(\d{4})/i);
    return { kind: "esic_challan", scope: t.match(/Employer'?s Code No:?\s*(\d{17})/i)?.[1] ?? t.match(/\b\d{17}\b/)?.[0] ?? "", month: ymOf(m?.[1], m?.[2]), amount: amount(t.match(/Amount Paid:?\s*([\d,.]+)/i)?.[1]) };
  }
  if (/RETURN STATEMENT/i.test(t) && /PROVIDENT/i.test(t)) {
    const m = t.match(/RETURN STATEMENT[^:]*:\s*([A-Za-z]{3})[a-z]*\s*(\d{4})/i);
    return { kind: "pf_ecr", scope: "", month: ymOf(m?.[1], m?.[2]) };
  }
  // Before the receipt: the challan's own note says "not a payment confirmation receipt".
  if (/CHALLAN FOR WAGE MONTH/i.test(t)) {
    const m = t.match(/CHALLAN FOR WAGE MONTH\s*:?\s*([A-Za-z]{3})[a-z]*\s*(\d{4})/i);
    return { kind: "pf_challan", scope: "", month: ymOf(m?.[1], m?.[2]), trrn: t.match(/\b\d{13}\b/)?.[0] };
  }
  if (/Payment Confirmation Receipt/i.test(t) && /TRRN/i.test(t)) {
    const m = t.match(/Wage Month\s*:?\s*([A-Za-z]{3})[a-z]*-?\s*(\d{4})/i);
    return { kind: "pf_trrn", scope: "", month: ymOf(m?.[1], m?.[2]), trrn: t.match(/TRRN\s*:?\s*(\d{13})/i)?.[1], amount: amount(t.match(/Total Amount \(Rs\)\s*:?\s*([\d,.]+)/i)?.[1]) };
  }
  if (/Profession(al)?s? ?_?Tax|Tax on Professions/i.test(t)) {
    const state = /Maharashtra/i.test(t) ? "Maharashtra" : /tgct|Telangana/i.test(t) ? "Telangana" : /Gujarat/i.test(t) ? "Gujarat" : /Karnataka/i.test(t) ? "Karnataka" : "";
    const m = t.match(/Tax Period\s*:?\s*([A-Za-z]{3})[a-z]*-?\s*(\d{4})/i);
    // The Maharashtra return names the month the salary was PAID, not the wage month, so it gives no month here.
    return { kind: /Electronic Return|FORM III/i.test(t) ? "pt_return" : "pt_challan", scope: state, month: ymOf(m?.[1], m?.[2]) };
  }
  const gstin = t.match(/\b(\d{2})[A-Z]{5}\d{4}[A-Z]\d[A-Z][A-Z\d]\b/);
  if (/GSTR-?\s?(3B|1)\b/i.test(t)) return { kind: "gst_return", scope: GST_STATE[gstin?.[1] ?? ""] ?? "", month: null };
  if (/GOODS AND SERVICES TAX/i.test(t) && /CPIN/i.test(t)) return { kind: "gst_challan", scope: GST_STATE[gstin?.[1] ?? ""] ?? "", month: null, amount: amount(t.match(/Total Amount\s+([\d,.]+)/i)?.[1]) };
  return none;
}

/** Why a file must not be stored in this box, or null. */
export function fileProblem(facts: FileFacts, head: Head, kind: FileKind, ym: string): string | null {
  if (facts.kind && facts.kind !== kind) {
    return `This is a ${KIND_LABEL[facts.kind]}, not a ${KIND_LABEL[kind]}.${facts.kind.startsWith(head) ? "" : " Upload it in its own section."}`;
  }
  if (facts.month && facts.month !== ym) return `This ${KIND_LABEL[kind]} is for ${monthTitle(facts.month)}, not ${monthTitle(ym)}.`;
  if (!facts.kind && kind.endsWith("_ecr")) return `This does not look like a ${KIND_LABEL[kind]} from the government site, so guards cannot be found on it. Upload the PDF exactly as downloaded, not a scan.`;
  return null;
}
export const monthTitle = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });

/* ------------------------------------------------------------------ guards on a return */

export type PageText = { page: number; rotate: number; items: { s: string; x: number; y: number; w: number }[] };
/** A page's words line by line as the eye reads them, then as stored: many government PDFs store labels and values apart. */
export function readingText(p: PageText): string {
  const at = (i: PageText["items"][number]) => (p.rotate % 180 ? { row: i.x, col: i.y } : { row: -i.y, col: i.x });
  const sorted = [...p.items].sort((a, b) => at(a).row - at(b).row);
  const rows: PageText["items"][] = [];
  let last = -Infinity;
  for (const i of sorted) {
    if (at(i).row - last > 4) { rows.push([]); last = at(i).row; }
    rows[rows.length - 1].push(i);
  }
  return `${rows.map((r) => r.sort((a, b) => at(a).col - at(b).col).map((i) => i.s).join(" ")).join(" \n ")} \n ${p.items.map((i) => i.s).join(" ")}`;
}
/** [UAN / IP number, page, x, y, width, height] of the member's whole line, in the PDF page's own coordinates. */
export type MemberLine = [string, number, number, number, number, number];

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
export const cleanUan = (v: unknown) => { const d = digits(v); return d.length === 12 ? d : ""; };
export const cleanIp = (v: unknown) => { const d = digits(v); return d.length === 10 ? d : ""; };

/**
 * Every member line of a PF ECR (12-digit UAN, page turned sideways) or an ESIC history (10-digit IP number).
 * The number column is the one where most such numbers end, so an amount or phone number is never taken for one.
 */
export function memberLines(kind: "pf_ecr" | "esic_ecr", pages: PageText[]): MemberLine[] {
  // From serial 1000 the return prints serial and number as one text ("1673 100000000001").
  const re = kind === "pf_ecr" ? /^(?:\d{1,6}\s+)?(\d{12})$/ : /^(?:\d{1,6}\s+)?(\d{10})$/;
  const idOf = (i: PageText["items"][number]) => re.exec(i.s.trim())?.[1];
  // `along` runs with the text (its column), `across` steps from line to line.
  const at = (p: PageText, i: PageText["items"][number]) => (p.rotate % 180 ? { along: i.y, across: i.x - 3 } : { along: i.x, across: i.y + 3 });
  const columns = new Map<number, number>();
  for (const p of pages) for (const i of p.items) if (idOf(i)) { const c = Math.round((at(p, i).along + i.w) / 4); columns.set(c, (columns.get(c) ?? 0) + 1); }
  const column = [...columns].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (column === undefined) return [];
  const out: MemberLine[] = [];
  for (const p of pages) {
    const ids = p.items.filter((i) => idOf(i) && Math.abs((at(p, i).along + i.w) / 4 - column) <= 2).map((i) => ({ id: idOf(i)!, c: at(p, i).across })).sort((a, b) => a.c - b.c);
    ids.forEach((m, k) => {
      const gaps = [k ? m.c - ids[k - 1].c : 26, k < ids.length - 1 ? ids[k + 1].c - m.c : 26];
      const half = Math.min(...gaps, 28) / 2 - 0.5;
      const line = p.items.filter((i) => Math.abs(at(p, i).across - m.c) <= half);
      const from = Math.min(...line.map((i) => at(p, i).along)) - 3;
      const to = Math.max(...line.map((i) => at(p, i).along + i.w)) + 3;
      const r = (n: number) => Math.round(n * 10) / 10;
      out.push(p.rotate % 180 ? [m.id, p.page, r(m.c - half), r(from), r(2 * half), r(to - from)] : [m.id, p.page, r(from), r(m.c - half), r(to - from), r(2 * half)]);
    });
  }
  return out;
}

export type Cut = { pages: number[]; marks: MemberLine[]; found: Set<string> };
/** First page always, then only the pages that hold one of these numbers. */
export function cutFor(lines: MemberLine[], ids: Iterable<string>): Cut {
  const want = new Set(ids);
  const marks = lines.filter((l) => want.has(l[0]));
  return { marks, found: new Set(marks.map((m) => m[0])), pages: [...new Set([1, ...marks.map((m) => m[1])])].sort((a, b) => a - b) };
}

/* ------------------------------------------------------------------ summaries */

export type SlipSource = "processed" | "archive";
/** One guard's payslip at one client for the month. */
export type MonthSlip = {
  unitId: string;
  clientCode: string;
  clientName: string;
  state: string;
  start: string;
  end: string;
  source: SlipSource;
  uan: string;
  ip: string;
  gender: string;
  /** Columns of the old payroll's summaries. */
  branchCode?: string;
  branchName?: string;
  site?: string;
  esicCode?: string;
  pfNumber?: string;
  dob?: string;
  epsOff?: boolean;
  pay: RegisterPayRow;
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const lines = (l: RegisterPayRow["deductions"] | undefined) => (l ?? []) as SnapshotLine[];

const wageMonthOf = (s: MonthSlip) => s.end.slice(0, 7);
const personMonth = (s: MonthSlip) => `${s.pay.candidateId || s.pay.employeeCode}|${wageMonthOf(s)}`;
/** Regular duties (Extra Duty is not counted), as the old payroll's "PF Duties" / "ESI Duties". */
const dutiesOf = (s: MonthSlip) => Math.max(0, Math.round((s.pay.paidDays - s.pay.edDays) * 10000) / 10000);
/** Days of the payroll period without a regular duty. */
const ncpOf = (s: MonthSlip) => (s.start ? Math.max(0, Math.round(((Date.parse(s.end) - Date.parse(s.start)) / 86400000 + 1 - dutiesOf(s)) * 10000) / 10000) : 0);

export type PfRow = { slip: MonthSlip; epfWages: number; epsWages: number; edliWages: number; ee: number; eps: number; er: number; edli: number; admin: number; employer: number; total: number };
/** One line per guard and client. The month's pension / EDLI limit is per guard, shared over all his clients. */
export function pfRows(slips: MonthSlip[]): PfRow[] {
  const left = new Map<string, number>();
  const out: PfRow[] = [];
  for (const slip of slips) {
    const ee = headAmount(lines(slip.pay.deductions), "epf");
    if (ee <= 0) continue;
    const ym = wageMonthOf(slip), key = personMonth(slip);
    const epfWages = r2(ee / EPF_EE_RATE);
    const room = left.get(key) ?? epsWageCeiling(ym);
    const edliWages = r2(Math.min(epfWages, room));
    left.set(key, r2(room - edliWages));
    const epsWages = epsStopped(ym, slip) ? 0 : edliWages;
    const eps = r2(epsWages * EPS_RATE), er = r2(ee - eps), edli = r2(edliWages * 0.005), admin = r2(epfWages * 0.005);
    const employer = r2(er + eps + edli + admin);
    out.push({ slip, epfWages, epsWages, edliWages, ee, eps, er, edli, admin, employer, total: r2(ee + employer) });
  }
  return out;
}

export type EsicSummaryRow = { slip: MonthSlip; wages: number; ee: number; er: number; total: number };
export function esicRows(slips: MonthSlip[]): EsicSummaryRow[] {
  const out: EsicSummaryRow[] = [];
  for (const slip of slips) {
    const ee = headAmount(lines(slip.pay.deductions), "esic");
    const saved = headAmount(lines(slip.pay.employer), "esic");
    if (ee <= 0 && saved <= 0) continue;
    // An old payslip has no employer line: wages are read back from the guard's own 0.75%.
    const wages = r2(saved > 0 ? saved / ESIC_ER_RATE : ee / ESIC_EE_RATE);
    const er = saved > 0 ? saved : r2(wages * ESIC_ER_RATE);
    out.push({ slip, wages, ee, er, total: r2(ee + er) });
  }
  return out;
}

export type PtRow = { slip: MonthSlip; gross: number; tax: number };
export const ptRows = (slips: MonthSlip[]): PtRow[] =>
  slips.map((slip) => ({ slip, gross: slip.pay.gross, tax: headAmount(lines(slip.pay.deductions), "pt") })).filter((r) => r.tax > 0);

export type SummaryCell = string | number;
export type SummaryTable = { name: string; heads: string[]; rows: SummaryCell[][]; totals: SummaryCell[]; /** Column numbers holding money. */ money: number[]; /** What a sheet lists; "total" is a two-column sheet without a heading row. */ kind?: "lines" | "none" | "clients" | "people" | "states" | "total" };
const COUNT_HEAD = /duties|ncp days/i;
const money2 = (rows: SummaryCell[][], heads: string[], money: number[]): SummaryCell[] =>
  heads.map((h, i) => (i === 0 ? "Total" : money.includes(i) || COUNT_HEAD.test(h) ? r2(rows.reduce((s, r) => s + (Number(r[i]) || 0), 0)) : ""));
const table = (name: string, heads: string[], rows: SummaryCell[][], money: number[], kind?: SummaryTable["kind"]): SummaryTable => ({ name, heads, rows, money, totals: money2(rows, heads, money), kind });

function grouped<T extends { slip: MonthSlip }>(rows: T[], key: (r: T) => string) {
  const m = new Map<string, T[]>();
  for (const r of rows) { const k = key(r), l = m.get(k); if (l) l.push(r); else m.set(k, [r]); }
  return [...m];
}
const people = (rows: { slip: MonthSlip }[]) => new Set(rows.map((r) => r.slip.pay.candidateId || r.slip.pay.employeeCode)).size;
const monthCell = (s: MonthSlip) => `${s.end.slice(5, 7)}-${s.end.slice(0, 4)}`;
const CLIENT = ["Client ID", "Client Name", "Site Name"], PERSON = ["Client Employee ID", "Employee ID", "Employee Name"];
const START = ["SI NO", "Month", "Agency Branch ID", "Agency Branch Name", ...CLIENT, ...PERSON];
const clientCells = (s: MonthSlip): SummaryCell[] => [s.clientCode, s.clientName, s.site || s.clientName];
/** "Client Employee ID" and "Is Physically Disabled?" stay blank: Radiant does not hold them, the columns keep their place. */
const personCells = (s: MonthSlip): SummaryCell[] => ["", s.pay.employeeCode, s.pay.name];
const startCells = (s: MonthSlip): SummaryCell[] => [monthCell(s), s.branchCode ?? "", s.branchName ?? "", ...clientCells(s), ...personCells(s)];

/** The month's summary in the old payroll's own sheets: guard by guard, who has none, client-wise, employee-wise, totals. */
export function summaryTables(head: "pf" | "esic" | "pt", slips: MonthSlip[], hide: (field: "uan" | "esic_number", v: string) => string): SummaryTable[] {
  type R = { slip: MonthSlip };
  const make = <T extends R>(o: { short: string; rows: T[]; ids: string[]; idCells: (s: MonthSlip) => SummaryCell[]; lineIds?: string[]; lineCells?: (s: MonthSlip) => SummaryCell[]; tail?: [string, (s: MonthSlip) => SummaryCell]; sums: [string, (r: T) => number][] }): SummaryTable[] => {
    const heads = o.sums.map((x) => x[0]), lineIds = o.lineIds ?? o.ids, lineCells = o.lineCells ?? o.idCells;
    const add = (l: T[]) => o.sums.map(([, f]) => Math.round(l.reduce((s, r) => s + f(r), 0) * 10000) / 10000);
    const cash = (offset: number) => heads.flatMap((h, i) => (COUNT_HEAD.test(h) ? [] : [offset + i]));
    const listed = new Set(o.rows.map((r) => r.slip)), rest = slips.filter((s) => !listed.has(s));
    const total: SummaryCell[][] = [["Total Employee", people(o.rows)], ["Total Client", new Set(o.rows.map((r) => r.slip.unitId)).size], ...heads.map((h, i) => [h, r2(add(o.rows)[i])] as SummaryCell[])];
    return [
      table(`${o.short} Summary`, [...START, ...lineIds, ...heads, ...(o.tail ? [o.tail[0]] : [])], o.rows.map((r, i) => [i + 1, ...startCells(r.slip), ...lineCells(r.slip), ...add([r]), ...(o.tail ? [o.tail[1](r.slip)] : [])]), cash(START.length + lineIds.length), "lines"),
      table(`Non ${o.short} Summary`, [...START, ...lineIds, ...(head === "pt" ? ["Gross Wages"] : []), "Reason"], rest.map((s, i) => [i + 1, ...startCells(s), ...lineCells(s), ...(head === "pt" ? [s.pay.gross] : []), `${o.short} Amount Zero`]), head === "pt" ? [START.length + lineIds.length] : [], "none"),
      table(`${o.short} Client Wise Summary`, ["SI NO", "Month", ...CLIENT, ...heads], grouped(o.rows, (r) => `${wageMonthOf(r.slip)}|${r.slip.unitId}`).map(([, l], i) => [i + 1, monthCell(l[0].slip), ...clientCells(l[0].slip), ...add(l)]), cash(5), "clients"),
      table(`${o.short} Employee Wise Summary`, ["SI NO", "Month", ...PERSON, ...o.ids, ...heads], grouped(o.rows, (r) => personMonth(r.slip)).map(([, l], i) => [i + 1, monthCell(l[0].slip), ...personCells(l[0].slip), ...o.idCells(l[0].slip), ...add(l)]), cash(2 + PERSON.length + o.ids.length), "people"),
      { name: `${o.short} Total Summary`, heads: ["", ""], rows: total, totals: [], money: [1], kind: "total" },
    ];
  };
  if (head === "pf") {
    return make<PfRow>({
      short: "EPF", rows: pfRows(slips), ids: ["UAN No", "PF No"], idCells: (s) => [hide("uan", s.uan), s.pfNumber ?? ""],
      sums: [["PF Duties", (r) => dutiesOf(r.slip)], ["NCP Days", (r) => ncpOf(r.slip)], ["Gross Wages", (r) => r.slip.pay.gross], ["EPF Wages", (r) => r.epfWages], ["EPS Wages", (r) => r.epsWages], ["EDLI Wages", (r) => r.edliWages],
        ["Employee PF Contribution", (r) => r.ee], ["EPF", (r) => r.er], ["EPS", (r) => r.eps], ["EDLI", (r) => r.edli], ["Admin Charges", (r) => r.admin], ["Employer PF Contribution", (r) => r.employer], ["Total Contribution", (r) => r.total]],
    });
  }
  if (head === "esic") {
    return make<EsicSummaryRow>({
      short: "ESIC", rows: esicRows(slips), ids: [], idCells: () => [], lineIds: ["ESI Sub Code", "ESI No"], lineCells: (s) => [s.esicCode ?? "", hide("esic_number", s.ip)],
      sums: [["ESI Wages", (r) => r.wages], ["ESI Duties", (r) => dutiesOf(r.slip)], ["Employee Contribution", (r) => r.ee], ["Employer Contribution", (r) => r.er], ["Total Contribution", (r) => r.total]],
    });
  }
  const rows = ptRows(slips);
  const sheets = make<PtRow>({ short: "PT", rows, ids: ["Gender", "Is Physically Disabled?"], idCells: (s) => [s.gender, ""], tail: ["State", (s) => s.state], sums: [["Gross Wages", (r) => r.gross], ["Professional Tax Amount", (r) => r.tax]] });
  // PT is paid state by state, so its totals are also given by state.
  const states = grouped(rows, (r) => r.slip.state || "State not set");
  sheets.splice(4, 0, table("PT State Wise Summary", ["SI NO", "State", "Employees", "Gross Wages", "Professional Tax Amount"], states.map(([s, l], i) => [i + 1, s, people(l), r2(l.reduce((t, r) => t + r.gross, 0)), r2(l.reduce((t, r) => t + r.tax, 0))]), [3, 4], "states"));
  return sheets;
}

export type GstInvoice = { number: string; date: string; party: string; state: string; registration: string; taxable: number; cgst: number; sgst: number; igst: number; total: number; units: string[] };
/** An invoice billing several clients counts when any of them is picked; a reopened one bills nobody until it is issued again. */
export const gstFor = (list: GstInvoice[], picked: string[]) => list.filter((i) => i.units.length && (!picked.length || i.units.some((u) => picked.includes(u))));
export function gstTables(list: GstInvoice[]): SummaryTable[] {
  const f = (r: GstInvoice) => [r.taxable, r.cgst, r.sgst, r.igst, r.total];
  const h = ["Taxable Value", "CGST", "SGST", "IGST", "Invoice Value"];
  const by = new Map<string, GstInvoice[]>();
  for (const r of list) by.set(r.registration, [...(by.get(r.registration) ?? []), r]);
  return [
    table("GST Summary", ["Sl No", "Invoice No", "Invoice Date", "Party", "Place of Supply", "Radiant GST State", ...h], list.map((r, i) => [i + 1, r.number, r.date, r.party, r.state, r.registration, ...f(r)]), [6, 7, 8, 9, 10]),
    table("Registration-wise", ["Sl No", "Radiant GST State", "Invoices", ...h], [...by].map(([s, l], i) => [i + 1, s, l.length, ...h.map((_, k) => r2(l.reduce((a, r) => a + f(r)[k], 0)))]), [2, 3, 4, 5, 6, 7]),
  ];
}

/* ------------------------------------------------------------------ a client's files */

export type StoredFile = { id: string; kind: FileKind; scope: string; file_name: string };
/** PT / GST files of the client's own state; a file with no state goes to every client. */
export const filesForState = <T extends StoredFile>(files: T[], kinds: FileKind[], state: string): T[] =>
  files.filter((f) => kinds.includes(f.kind) && (!f.scope || stateName(f.scope) === stateName(state)));

/** ESIC challans that belong with the returns this client's guards were found on; else the client's own branch. */
export function esicChallans<T extends StoredFile>(files: T[], foundCodes: string[], branchCode: string): T[] {
  const codes = foundCodes.length ? foundCodes : [branchCode];
  return files.filter((f) => f.kind === "esic_challan" && (!f.scope || codes.includes(f.scope)));
}
