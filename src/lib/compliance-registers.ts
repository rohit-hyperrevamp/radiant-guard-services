/**
 * The registers of a client's monthly pack (owner 30-Dec, laid out like the three sample packs of Nov-2026).
 *
 * One description per register: heading fields, columns and rows. The PDF, the Excel file and the editor are all
 * drawn from it, so what is edited is exactly what the client gets. Wages, attendance, PF / ESIC and bank details
 * come from payroll and the attendance sheet and stay locked here; a register without entries prints its Nil line.
 */
import { amountOf, dmy, longDate, type LayoutRow, type PayLayoutData } from "@/lib/pay-layouts";
import { deductionKind, REGISTER_FORMS, ruleSetForState, type RegisterKind } from "@/lib/site-registers";

export type RegisterDoc =
  | "muster_roll" | "wage_register" | "muster_wage" | "workmen" | "overtime" | "fines" | "damage" | "advances"
  | "maternity" | "maternity_a" | "accident" | "bonus" | "leave" | "undertaking" | "absenteeism";
export const REGISTER_DOCS: RegisterDoc[] = ["muster_roll", "wage_register", "muster_wage", "overtime", "fines", "damage", "advances", "maternity", "accident", "workmen", "bonus", "leave", "maternity_a", "undertaking", "absenteeism"];
/** These do not need the month's payroll. */
export const NEEDS_NO_PAYROLL: RegisterDoc[] = ["maternity", "maternity_a", "accident", "undertaking"];

export type Field = { key: string; label: string; value: string; edit: boolean; long?: boolean };
export type Col = { key: string; label: string; w?: number; align?: "left" | "center" | "right"; edit?: boolean; vertical?: boolean; group?: string; /** 2 = printed as a second table below / on the next page. */ part?: 2 };
export type Row = { id: string; cells: Record<string, string>; added?: boolean; bold?: boolean };
export type Register = {
  doc: RegisterDoc;
  /** Leave register: one sheet per guard. */
  sheet?: { id: string; label: string };
  fields: Field[];
  cols: Col[];
  rows: Row[];
  /** Printed when there are no rows. */
  nil: string;
  canAdd: boolean;
  wide: "a4" | "a3" | null;
  /** The second table starts on its own page. */
  split?: boolean;
  numbered?: boolean;
  /** Under the table. */
  foot?: string;
  /** Why some cells cannot be typed in. */
  locked?: string;
};
export type RegisterEdits = { head?: Record<string, string>; cells?: Record<string, Record<string, string>>; added?: { id: string; cells: Record<string, string> }[] };

export type RegisterPerson = { address: string; localAddress: string; exitDate: string; exitReason: string };
/** One guard's month in the leave register: duties worked, leave taken and leave pay already given with wages. */
export type LeaveMonth = { days: number | null; taken: number; paid: number };
export type RoleStrength = { designation: string; people: number };
export type RegisterInput = {
  data: PayLayoutData;
  state: string;
  people: Map<string, RegisterPerson>;
  leave?: Map<string, LeaveMonth[]>;
  strength?: RoleStrength[];
};

const paise = (n: number) => Math.round(n * 100) / 100;
export const money = (n: number) => (n ? n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "0");
const qty = (n: number) => String(Math.round(n * 10000) / 10000);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Nov-26": how the samples write the month. */
export const monthShort = (end: string) => `${MON[Number(end.slice(5, 7)) - 1]}-${end.slice(2, 4)}`;

const LOCKED_PAY = "Attendance, wages, PF, ESIC and bank details come from the attendance sheet, payroll and the employee record. Correct them there and they change here.";

type Pay = RegisterKind;
function heading(doc: RegisterDoc, input: RegisterInput): { form: string; rule: string; title: string } {
  const set = ruleSetForState(input.state), mh = set === "maharashtra";
  const pay = (k: Pay) => REGISTER_FORMS[set][k];
  switch (doc) {
    case "muster_roll": return mh ? { form: "FORM II", rule: "[See Rule 27(5)]", title: "MUSTER ROLL" } : pay("muster");
    case "wage_register": return mh ? { form: "FORM II", rule: "[See Rule 27(1)]", title: "REGISTER OF WAGES" } : pay("wages");
    case "muster_wage": return mh ? { form: "FORM II", rule: "[See Rule 27(1)]", title: "REGISTER OF WAGES-CUM-MUSTER ROLL" } : { form: "FORM XVIII", rule: "[See rule 78(1)(a)(i)]", title: "REGISTER OF WAGES-CUM-MUSTER ROLL" };
    case "overtime": return pay("overtime");
    case "fines": return pay("fines");
    case "damage": return pay("damage");
    case "advances": return pay("advances");
    case "workmen": return mh ? { form: "FORM IX", rule: "[See Rule 75]", title: "REGISTER OF WORKMEN EMPLOYED BY CONTRACTOR" } : { form: "FORM XIII", rule: "[See rule 75]", title: "REGISTER OF WORKMEN EMPLOYED BY CONTRACTOR" };
    case "maternity": return { form: "FORM 10", rule: "(See Rule 12(1))", title: "MATERNITY BENEFIT REGISTER" };
    case "maternity_a": return { form: "FORM A", rule: "(See rule 3)", title: "MATERNITY MUSTER-ROLL" };
    case "accident": return { form: "EMPLOYEES' STATE INSURANCE CORPORATION - REG. FORM 11", rule: "(Regulation 66)", title: "ACCIDENT BOOK" };
    case "bonus": return { form: "FORM C", rule: "[See Rule 4(c)]", title: "BONUS REGISTER" };
    case "leave": return { form: "FORM O", rule: "(See Rule 105)", title: "REGISTER OF LEAVE WITH WAGES" };
    case "undertaking": return { form: "", rule: "", title: "TO WHOMSOEVER IT MAY CONCERN" };
    case "absenteeism": return { form: "", rule: "", title: "ABSENTEEISM SUMMARY" };
  }
}

/** Dates of the period as columns, "26", "27" … "25". */
const dayCols = (d: PayLayoutData): Col[] => d.dates.map((iso, i) => ({ key: `d${i}`, label: String(Number(iso.slice(8))), w: 13, align: "center" }));
const dayCells = (r: LayoutRow) => Object.fromEntries(r.codes.map((c, i) => [`d${i}`, c === "WO" ? "W" : c]));
const LEGEND = "P = present, A = absent, W = weekly off, HD = half day, PH = paid holiday, L = leave. PT = duties, OT = extra duties.";

const who: Col[] = [
  { key: "code", label: "Emp ID", w: 30, align: "center" },
  { key: "name", label: "Name of the employee", w: 78 },
];
const personCols: Col[] = [
  { key: "post", label: "Designation", w: 52 },
  { key: "doj", label: "Date of joining", w: 42, align: "center" },
  { key: "dob", label: "Date of birth", w: 42, align: "center" },
  { key: "sex", label: "Gender", w: 30, align: "center" },
  { key: "ip", label: "ESIC No.", w: 46, align: "center" },
  { key: "uan", label: "UAN No.", w: 52, align: "center" },
  { key: "bank", label: "Bank account No.", w: 62, align: "center" },
];
const personCells = (r: LayoutRow) => ({ code: r.code, name: r.name, post: r.designation, father: r.person.father, doj: dmy(r.person.joining) || r.person.joining, dob: dmy(r.person.dob) || r.person.dob, sex: r.person.gender.toUpperCase(), ip: r.person.esi, uan: r.person.uan, bank: r.person.account });
const dutyCols: Col[] = [{ key: "pt", label: "PT", w: 24, align: "right", group: "No. of duties" }, { key: "ot", label: "OT", w: 22, align: "right", group: "No. of duties" }, { key: "duty", label: "Total payable duties", w: 32, align: "right" }];
const extra = (r: LayoutRow) => r.otDays + r.relieverDays;
const dutyCells = (r: LayoutRow) => ({ pt: qty(r.duties), ot: qty(extra(r)), duty: qty(r.duties + extra(r)) });

function payCols(d: PayLayoutData): { cols: Col[]; cells: (r: LayoutRow) => Record<string, string>; total: () => Record<string, string> } {
  const earn = d.earnCols.filter((c) => d.rows.some((r) => amountOf(r.earned, c))), ded = d.dedCols;
  const ot = d.rows.some((r) => r.overtime);
  const parts: [Col, (r: LayoutRow) => number][] = [
    ...earn.map((c, i): [Col, (r: LayoutRow) => number] => [{ key: `e${i}`, label: c.label, w: 40, align: "right" }, (r) => amountOf(r.earned, c)]),
    ...(ot ? [[{ key: "otamt", label: "Overtime amount", w: 40, align: "right" }, (r: LayoutRow) => r.overtime] as [Col, (r: LayoutRow) => number]] : []),
    [{ key: "gross", label: "Gross salary", w: 46, align: "right" }, (r) => r.gross],
    ...ded.map((c, i): [Col, (r: LayoutRow) => number] => [{ key: `x${i}`, label: c.label, w: 38, align: "right" }, (r) => amountOf(r.ded, c)]),
    [{ key: "ded", label: "Total deductions", w: 42, align: "right" }, (r) => r.totalDed],
    [{ key: "net", label: "Net pay", w: 46, align: "right" }, (r) => r.net],
  ];
  return {
    cols: parts.map((p) => p[0]),
    cells: (r) => Object.fromEntries(parts.map(([c, f]) => [c.key, money(f(r))])),
    total: () => Object.fromEntries(parts.map(([c, f]) => [c.key, money(paise(d.rows.reduce((s, r) => s + f(r), 0)))])),
  };
}
const dutyTotal = (d: PayLayoutData) => ({ pt: qty(d.rows.reduce((s, r) => s + r.duties, 0)), ot: qty(d.rows.reduce((s, r) => s + extra(r), 0)), duty: qty(d.rows.reduce((s, r) => s + r.duties + extra(r), 0)) });
/** (Basic + DA) of the month: the wage the bonus is worked on, and the base of the normal daily rate. */
const basicDa = (r: LayoutRow) => paise([...r.earned.values()].filter((l) => /^\s*(basic|d\.?\s*a\.?\b|dearness|vda)/i.test(l.label)).reduce((s, l) => s + l.amount, 0));
const bonusOf = (r: LayoutRow) => paise([...r.earned.values()].filter((l) => /bonus|ex-?\s*gratia/i.test(l.label)).reduce((s, l) => s + l.amount, 0));

const NAMES = { name: { key: "name", label: "Name", w: 90, edit: true }, father: { key: "father", label: "Father's / Husband's name", w: 80, edit: true }, post: { key: "post", label: "Designation / nature of work", w: 58, edit: true } } satisfies Record<string, Col>;
const SIGN: Col = { key: "sign", label: "Signature or thumb impression", w: 52 };

const MATERNITY_A = [
  "Serial number", "Name of woman and her father's (or, if married, husband's) name", "Date of appointment", "Nature of work", "Dates with month and year in which she is employed, laid off and not employed",
  "Date on which the woman gives notice under section 6", "Date of discharge / dismissal, if any", "Date of production of proof of pregnancy under section 6", "Date of birth of child",
  "Date of production of proof of delivery / miscarriage / medical termination of pregnancy / tubectomy operation / death", "Date of production of proof of illness referred to in section 10",
  "Date with the amount of maternity benefit paid in advance of expected delivery", "Date with the amount of subsequent payment of maternity benefit", "Date with the amount of bonus, if paid, under section 8",
  "Date with the amount of wages paid on account of leave under section 9", "Date with the amount of wages paid on account of leave under section 9A", "Date with the amount of wages paid on account of leave under section 10 and period of leave granted",
  "Name of the person nominated by the woman under section 6", "If the woman dies, the date of her death, the name of the person to whom maternity benefit and/or other amount was paid, the amount thereof, and the date of payment",
  "If the woman dies and the child survives, the name of the person to whom the amount of maternity benefit was paid on behalf of the child and the period for which it was paid",
  "Signature of the employer authenticating the entries in the muster-roll", "Remarks column for the use of the Inspector",
];
const NO_A = (i: number) => (i < 15 ? String(i + 1) : i === 15 ? "15A" : String(i));

/** One earned day of leave for every 20 duties; leave pay given with the wages is not carried forward. */
export function leaveBook(months: LeaveMonth[]): { opening: number; earned: number; total: number; taken: number; paid: number; closing: number }[] {
  let balance = 0;
  return months.map((m) => {
    const opening = balance, earned = (m.days ?? 0) / 20;
    const total = opening + earned;
    const paid = m.paid > 0 ? earned : 0;
    balance = Math.max(0, total - m.taken - paid);
    return { opening, earned, total, taken: m.taken, paid, closing: balance };
  });
}
const day2 = (n: number) => String(Math.round(n * 100) / 100);

/** The month's registers of one document, before the team's own edits. */
export function buildRegister(doc: RegisterDoc, input: RegisterInput): Register[] {
  const { data: d } = input;
  const s = d.site, h = heading(doc, input), month = monthShort(d.end);
  const contractor = [s.company, s.companyAddress].filter(Boolean).join("\n");
  const site = [s.siteName, s.siteAddress].filter(Boolean).join("\n");
  const principal = [s.principalName, s.principalAddress || s.siteAddress].filter(Boolean).join("\n");
  const top: Field[] = [
    { key: "form", label: "Form", value: h.form, edit: true },
    { key: "rule", label: "Rule", value: h.rule, edit: true },
    { key: "title", label: "Title", value: h.title, edit: true },
  ];
  const standard: Field[] = [
    ...top,
    { key: "contractor", label: "Name and address of contractor", value: contractor, edit: true, long: true },
    { key: "site", label: "Name and address of establishment in / under which contract is carried on", value: site, edit: true, long: true },
    { key: "work", label: "Nature and location of work", value: ["Security services", s.siteAddress].filter(Boolean).join(", "), edit: true, long: true },
    { key: "principal", label: "Name and address of principal employer", value: principal, edit: true, long: true },
    { key: "month", label: "Month", value: `${month}  (${dmy(d.start)} to ${dmy(d.end)})`, edit: false },
  ];
  const paidOn: Field = { key: "paid_on", label: "Date of payment", value: "", edit: true };
  const base = { doc, fields: standard, nil: "NIL", canAdd: false, wide: "a4" as const, numbered: true };
  const fatherOf = (r: LayoutRow) => r.person.father;

  switch (doc) {
    case "muster_roll":
      return [{ ...base, wide: "a3", cols: [...who, ...personCols, ...dayCols(d), ...dutyCols], rows: [...d.rows.map((r) => ({ id: r.id, cells: { ...personCells(r), ...dayCells(r), ...dutyCells(r) } })), { id: "total", bold: true, cells: { name: "Total", ...dutyTotal(d) } }], foot: LEGEND, locked: LOCKED_PAY }];
    case "wage_register": {
      const p = payCols(d);
      return [{ ...base, wide: "a3", cols: [...who, ...personCols, ...dutyCols, ...p.cols, { ...SIGN, w: 56 }], rows: [...d.rows.map((r) => ({ id: r.id, cells: { ...personCells(r), ...dutyCells(r), ...p.cells(r) } })), { id: "total", bold: true, cells: { name: "Total", ...dutyTotal(d), ...p.total() } }], locked: LOCKED_PAY }];
    }
    case "muster_wage": {
      const p = payCols(d);
      const second = (c: Col): Col => ({ ...c, part: 2 });
      return [{
        ...base, wide: "a3", split: true,
        cols: [...who, ...personCols, { key: "hours", label: "Working hours", w: 40, edit: true }, { key: "rest", label: "Interval for rest or meal", w: 40, edit: true }, ...dayCols(d), ...dutyCols, ...[{ key: "code2", label: "Emp ID", w: 34, align: "center" as const }, { key: "name2", label: "Name of the employee", w: 96 }, ...dutyCols.map((c) => ({ ...c, key: `${c.key}2` })), ...p.cols, { ...SIGN, w: 64 }].map(second)],
        rows: [...d.rows.map((r) => { const c = dutyCells(r); return { id: r.id, cells: { ...personCells(r), hours: "As per shift", rest: "As per shift", ...dayCells(r), ...c, code2: r.code, name2: r.name, pt2: c.pt, ot2: c.ot, duty2: c.duty, ...p.cells(r) } }; }), (() => { const c = dutyTotal(d); return { id: "total", bold: true, cells: { name: "Total", ...c, name2: "Total", pt2: c.pt, ot2: c.ot, duty2: c.duty, ...p.total() } }; })()],
        foot: LEGEND, locked: LOCKED_PAY,
      }];
    }
    case "workmen":
      return [{
        ...base, wide: "a3", canAdd: true,
        cols: [{ ...who[0], w: 34, edit: false }, { ...NAMES.name, label: "Name and surname of workman", edit: false }, { key: "dob", label: "Date of birth", w: 50, align: "center" }, { key: "sex", label: "Gender", w: 38, align: "center" }, NAMES.father, { ...NAMES.post, label: "Nature of employment / designation" },
          { key: "address", label: "Permanent home address (village, taluka, district)", w: 150, edit: true }, { key: "local", label: "Local / present address", w: 150, edit: true }, { key: "doj", label: "Date of commencement of employment", w: 58, align: "center" }, SIGN,
          { key: "left", label: "Date of termination of employment", w: 56, align: "center", edit: true }, { key: "why", label: "Reasons for termination", w: 60, edit: true }, { key: "remarks", label: "Remarks", w: 56, edit: true }],
        rows: d.rows.map((r) => { const p = input.people.get(r.id); return { id: r.id, cells: { ...personCells(r), father: fatherOf(r), address: p?.address ?? "", local: p?.localAddress ?? "", left: p?.exitDate && p.exitDate <= d.end ? dmy(p.exitDate) : "", why: p?.exitDate && p.exitDate <= d.end ? p.exitReason : "", remarks: "" } }; }),
      }];
    case "overtime": {
      const list = d.rows.filter((r) => extra(r) > 0 || r.overtime);
      return [{
        ...base, canAdd: true, nil: `No overtime during the month: ${month}`, fields: [...standard, paidOn], locked: LOCKED_PAY,
        cols: [{ ...NAMES.name, edit: false }, NAMES.father, { key: "sex", label: "Sex", w: 34, align: "center" }, { ...NAMES.post, edit: false }, { key: "dates", label: "Date on which overtime worked", w: 110, edit: true }, { key: "ot", label: "Total overtime worked (duties)", w: 50, align: "right" }, { key: "rate", label: "Normal rate of wages (a day)", w: 54, align: "right" }, { key: "otrate", label: "Overtime rate of wages (a duty)", w: 54, align: "right" }, { key: "amount", label: "Overtime earnings", w: 56, align: "right" }, { key: "paid_on", label: "Date on which overtime wages paid", w: 56, align: "center", edit: true }, { key: "remarks", label: "Remarks", w: 54, edit: true }],
        rows: list.map((r) => ({ id: r.id, cells: { name: `${r.name} (${r.code})`, father: fatherOf(r), sex: r.person.gender.toUpperCase(), post: r.designation, dates: otDates(d, r), ot: qty(extra(r)), rate: r.duties ? money(paise(basicDa(r) / r.duties)) : "", otrate: extra(r) ? money(paise(r.overtime / extra(r))) : "", amount: money(r.overtime), paid_on: "", remarks: "" } })),
      }];
    }
    case "fines": case "damage": case "advances": {
      const list = d.rows.flatMap((r) => [...r.ded.values()].filter((l) => l.amount > 0 && deductionKind(l.label) === doc).map((l, i) => ({ r, l, i })));
      const cols: Record<typeof doc, Col[]> = {
        fines: [NAMES.name, NAMES.father, NAMES.post, { key: "what", label: "Act / omission for which fine imposed", w: 96, edit: true }, { key: "date", label: "Date of offence", w: 52, align: "center", edit: true }, { key: "cause", label: "Whether workman showed cause against fine", w: 62, edit: true }, { key: "heard", label: "Name of person in whose presence explanation was heard", w: 74, edit: true }, { key: "wages", label: "Wage period and wages payable", w: 70, edit: true }, { key: "amount", label: "Amount of fine imposed", w: 52, align: "right" }, { key: "realised", label: "Date on which fine realised", w: 54, align: "center", edit: true }, { key: "remarks", label: "Remarks", w: 50, edit: true }],
        damage: [NAMES.name, NAMES.father, NAMES.post, { key: "what", label: "Particulars of damage / loss", w: 110, edit: true }, { key: "date", label: "Date of damage or loss", w: 52, align: "center", edit: true }, { key: "cause", label: "Whether workman showed cause against deductions", w: 62, edit: true }, { key: "heard", label: "Name of person in whose presence explanation was heard", w: 74, edit: true }, { key: "amount", label: "Amount of deductions", w: 54, align: "right" }, { key: "parts", label: "No. of instalments", w: 46, align: "center", edit: true }, { key: "first", label: "First instalment", w: 50, align: "center", edit: true, group: "Date of recovery of" }, { key: "last", label: "Last instalment", w: 50, align: "center", edit: true, group: "Date of recovery of" }],
        advances: [NAMES.name, NAMES.father, { ...NAMES.post, label: "Nature of employment" }, { key: "wages", label: "Earnings during the wage period", w: 60, edit: true }, { key: "date", label: "Date and amount of advance given", w: 80, edit: true }, { key: "what", label: "Purpose(s) for which advance made", w: 80, edit: true }, { key: "parts", label: "No. of instalments by which advance to be repaid", w: 58, align: "center", edit: true }, { key: "amount", label: "Amount of instalment repaid (with date of postponement granted)", w: 72, align: "right" }, { key: "last", label: "Date on which last instalment was repaid", w: 58, align: "center", edit: true }, SIGN],
      };
      const nil = { fines: `No fines during the month: ${month}`, damage: `No deductions for damage or loss during the month: ${month}`, advances: `No advance during the month: ${month}` }[doc];
      return [{
        ...base, canAdd: true, nil, cols: cols[doc], locked: "The amounts already deducted come from payroll. Add a line for anything payroll does not have.",
        rows: list.map(({ r, l, i }) => ({ id: `${r.id}:${i}`, cells: { name: `${r.name} (${r.code})`, father: fatherOf(r), post: r.designation, what: doc === "advances" ? "" : l.label, date: "", cause: "", heard: "", wages: doc === "advances" ? money(r.gross) : `${month} ${money(r.gross)}`, amount: money(l.amount), realised: "", parts: "", first: "", last: "", remarks: "" } })),
      }];
    }
    case "maternity": {
      const label = ["Name of woman", "Date of appointment", "Department in which employed", "Nature of work", "Dates (with month and year) on which she is laid off and not employed", "Total days employed", "Date on which woman gives notice under section 6 of the Maternity Benefit Act, 1961", "Date of birth of child", "Date of production of proof of pregnancy under section 6 of the Maternity Benefit Act", "Date of production of proof of delivery / miscarriage / death", "Where the maternity benefit is paid in advance before delivery, the date on which it is paid and amount thereof", "Date on which subsequent payment of maternity benefit is made and amount thereof", "Whether the medical bonus is paid, the date on which it is paid and the amount thereof", "Date on which wages on account of leave are paid and amount thereof", "Name of person nominated by the woman", "If the woman dies, the date of her death, the name of the person to whom maternity benefit and/or other amount was paid, the amount thereof and date of payment", "If the woman dies and the child survives, the name of the person to whom maternity benefit was paid on behalf of the child and the period for which it was paid"];
      return [{ ...base, numbered: false, canAdd: true, nil: "Nil", rows: [], cols: label.map((l, i): Col => ({ key: `c${i + 1}`, label: l, w: i ? 42 : 90, vertical: true, edit: true })) }];
    }
    case "maternity_a":
      return [{ ...base, wide: null, numbered: false, cols: [{ key: "no", label: "No.", w: 28, align: "center" }, { key: "what", label: "Particulars", w: 340 }, { key: "value", label: "Entry", w: 130, edit: true }], rows: MATERNITY_A.map((what, i) => ({ id: `a${i + 1}`, cells: { no: NO_A(i), what, value: "Nil" } })) }];
    case "accident":
      return [{
        ...base, canAdd: true, nil: `No accident occurred during the month: ${month}`, rows: [],
        cols: [{ key: "notice", label: "Date of notice", w: 48, align: "center", edit: true }, { key: "time", label: "Time of notice", w: 42, align: "center", edit: true }, { key: "name", label: "Name and address of injured person", w: 110, edit: true }, { key: "sex", label: "Sex", w: 32, align: "center", edit: true }, { key: "age", label: "Age", w: 28, align: "center", edit: true }, { key: "ip", label: "Insurance No.", w: 58, align: "center", edit: true }, { key: "post", label: "Shift, department and occupation of the employee", w: 84, edit: true },
          ...(["Cause", "Nature", "Date", "Time", "Place"].map((l) => ({ key: `i_${l.toLowerCase()}`, label: l, w: 54, edit: true, group: "Details of injury" }))),
          ...([["doing", "What exactly was the injured person doing at the time of accident"], ["giver", "Name, occupation, address and signature or thumb impression of the person(s) giving notice"], ["maker", "Signature and designation of the person who makes the entry in the Accident Book"], ["witness", "Name, address and occupation of two witnesses"], ["remarks", "Remarks, if any"]].map(([key, l]): Col => ({ key, label: l, w: 140, edit: true, part: 2 })))],
      }];
    case "bonus": {
      const list = d.rows.filter((r) => bonusOf(r) > 0);
      const zero = "0.00";
      return [{
        ...base, wide: "a3", nil: `No bonus paid with the wages of ${month}`, fields: [...standard, paidOn], locked: LOCKED_PAY,
        cols: [who[0], { ...who[1], w: 96 }, { ...NAMES.father }, { key: "fifteen", label: "Whether he has completed 15 years of age at the beginning of the accounting year", w: 62, align: "center", edit: true }, { ...NAMES.post, label: "Designation", edit: false }, { key: "days", label: "No. of days worked", w: 40, align: "right" }, { key: "wage", label: "Total salary or wage (Basic + DA)", w: 58, align: "right" }, { key: "bonus", label: "Amount of bonus payable under section 10 or section 11, as the case may be", w: 66, align: "right" },
          { key: "puja", label: "Puja or other customary bonus paid during the accounting year", w: 62, align: "right", edit: true, group: "Deductions" }, { key: "interim", label: "Interim bonus or bonus paid in advance", w: 56, align: "right", edit: true, group: "Deductions" }, { key: "tax", label: "Amount of income tax deducted", w: 52, align: "right", edit: true, group: "Deductions" }, { key: "loss", label: "Deduction on account of financial loss, if any, caused by misconduct", w: 64, align: "right", edit: true, group: "Deductions" },
          { key: "paid", label: "Amount actually paid", w: 54, align: "right" }, { key: "paid_on", label: "Date on which paid", w: 54, align: "center", edit: true }, { ...SIGN, w: 66 }],
        rows: [...list.map((r) => ({ id: r.id, cells: { code: r.code, name: r.name, father: fatherOf(r), fifteen: adultAt(r.person.dob, d.end), post: r.designation, days: qty(r.duties), wage: money(basicDa(r)), bonus: money(bonusOf(r)), puja: zero, interim: zero, tax: zero, loss: zero, paid: money(bonusOf(r)), paid_on: "" } })), ...(list.length ? [{ id: "total", bold: true, cells: { name: "Total", days: qty(list.reduce((a, r) => a + r.duties, 0)), wage: money(paise(list.reduce((a, r) => a + basicDa(r), 0))), bonus: money(paise(list.reduce((a, r) => a + bonusOf(r), 0))), paid: money(paise(list.reduce((a, r) => a + bonusOf(r), 0))) } }] : [])],
      }];
    }
    case "leave": {
      const year = d.end.slice(0, 4), last = Number(d.end.slice(5, 7));
      return d.rows.map((r): Register => {
        const months = input.leave?.get(r.id) ?? [];
        const book = leaveBook(months);
        const rows: Row[] = months.map((m, i) => {
          const b = book[i], future = i >= last;
          const day = (n: number) => (future ? "" : day2(n));
          return { id: `${r.id}:${i + 1}`, cells: { year, month: `${MON[i]}`, days: future ? "" : m.days === null ? "-" : day2(m.days), layoff: day(0), mat: day(0), taken: day(m.taken), total: future ? "" : m.days === null ? "-" : day2(m.days + m.taken), opening: day(b.opening), earned: day(b.earned), credit: day(b.total), refused: day(0), notwant: day(0), from: "", to: "", cash: day(b.paid), balance: day(b.closing), rate: "", remarks: "" } };
        });
        const sum = (f: (b: ReturnType<typeof leaveBook>[number]) => number) => day2(book.slice(0, last).reduce((a, b) => a + f(b), 0));
        const worked = months.slice(0, last).reduce((a, m) => a + (m.days ?? 0), 0);
        rows.push({ id: "total", bold: true, cells: { month: "Total", days: day2(worked), taken: sum((b) => b.taken), total: day2(worked + months.slice(0, last).reduce((a, m) => a + m.taken, 0)), earned: sum((b) => b.earned), cash: sum((b) => b.paid), balance: day2(book[last - 1]?.closing ?? 0) } });
        return {
          doc, sheet: { id: r.id, label: `${r.code} ${r.name}` }, numbered: false, nil: "NIL", canAdd: false, wide: "a4",
          fields: [...top, { key: "worker", label: "Name of worker", value: r.name, edit: false }, { key: "ticket", label: "Ticket No.", value: r.code, edit: false }, { key: "site", label: "Name of the factory / establishment", value: site, edit: true, long: true }, { key: "occupation", label: "Occupation", value: r.designation, edit: false }, { key: "department", label: "Department", value: "Security", edit: true }, { key: "entry", label: "Date of entry into service", value: dmy(r.person.joining), edit: false }, { key: "wage_rate", label: "Normal rate of wages", value: "As per wage register", edit: true }, { key: "discharged", label: "Discharged worker: date and amount paid in lieu of leave", value: "", edit: true }],
          cols: [{ key: "year", label: "Year", w: 30, align: "center" }, { key: "month", label: "Month", w: 34 },
            ...([["days", "No. of days work performed"], ["layoff", "No. of days of lay off"], ["mat", "No. of days of maternity leave"], ["taken", "No. of days leave with wages enjoyed"], ["total", "Total"]].map(([key, l]): Col => ({ key, label: l, w: 44, align: "right", edit: key === "layoff" || key === "mat", group: "No. of days worked during the calendar year" }))),
            ...([["opening", "Balance of leave from preceding month"], ["earned", "Leave earned (1 for 20 days)"], ["credit", "Total"]].map(([key, l]): Col => ({ key, label: l, w: 46, align: "right", group: "Leave with wages to credit" }))),
            { key: "refused", label: "Whether leave refused", w: 42, align: "right", edit: true }, { key: "notwant", label: "Whether leave not desired", w: 42, align: "right", edit: true },
            { key: "from", label: "From", w: 44, align: "center", edit: true, group: "Leave with wages enjoyed" }, { key: "to", label: "To", w: 44, align: "center", edit: true, group: "Leave with wages enjoyed" },
            { key: "cash", label: "Leave paid with wages (days)", w: 46, align: "right" }, { key: "balance", label: "Balance to credit", w: 44, align: "right" }, { key: "remarks", label: "Remarks", w: 50, edit: true }],
          rows, foot: months.slice(0, last).some((m) => m.days === null) ? "\"-\" = no attendance or payslip of that month in the system." : undefined, locked: LOCKED_PAY,
        };
      });
    }
    case "undertaking":
      return [{
        ...base, wide: null, numbered: false, cols: [], rows: [], nil: "",
        fields: [{ key: "title", label: "Title", value: h.title, edit: true }, { key: "date", label: "Date", value: "", edit: true }, { key: "subject", label: "Subject", value: "Undertaking", edit: true },
          { key: "body", label: "Text", long: true, edit: true, value: `We hereby confirm that ${s.company} has complied with the statutory liabilities for the month of ${longDate(d.end).replace(/^\d+ /, "")} with regard to the manpower deployed at ${s.siteName}.\n\nThe statement listing the employees with the payments made towards ESIC, PF, overtime, Professional Tax and GST is attached. We declare that the said liability is included and paid with the single challan.\n\nThe copy of the paid challan is attached.` },
          { key: "sign", label: "Signed for", value: `For ${s.company}\n\n\nAuthorised Signatory`, edit: true, long: true }],
      }];
    case "absenteeism": {
      const days = d.dates.length, done = new Map<string, number>();
      for (const r of d.rows) done.set(r.designation, (done.get(r.designation) ?? 0) + r.duties + extra(r));
      const wanted = new Map<string, number>();
      for (const x of input.strength ?? []) wanted.set(x.designation, (wanted.get(x.designation) ?? 0) + x.people);
      const names = [...new Set([...wanted.keys(), ...done.keys()])];
      return [{
        ...base, canAdd: true,
        cols: [{ key: "place", label: "Location", w: 150, edit: true }, { key: "agency", label: "Agency name", w: 130, edit: true }, { key: "post", label: "Designation", w: 100 }, { key: "strength", label: "Daily approved strength", w: 70, align: "right", edit: true }, { key: "plan", label: "Approved monthly deployment", w: 76, align: "right", edit: true }, { key: "actual", label: "Actual monthly deployment", w: 76, align: "right" }, { key: "vacant", label: "Vacant posts", w: 60, align: "right", edit: true }, { key: "pct", label: "Vacant %", w: 54, align: "right", edit: true }],
        rows: names.map((n) => { const people = wanted.get(n) ?? 0, plan = people * days, actual = done.get(n) ?? 0, gap = Math.max(0, plan - actual); return { id: `r:${n}`, cells: { place: s.siteName, agency: s.company, post: n, strength: people ? qty(people) : "", plan: people ? qty(plan) : "", actual: qty(actual), vacant: people ? qty(gap) : "", pct: plan ? day2((gap / plan) * 100) : "" } }; }),
        foot: `Approved monthly deployment = people on the contract x ${days} days.`, locked: "Actual deployment comes from payroll duties.",
      }];
    }
  }
}

/** "3, 4, 9(0.5)": the dates with extra duty, when the attendance sheet has them. */
function otDates(d: PayLayoutData, r: LayoutRow): string {
  return d.dates.flatMap((iso, i) => (r.ed[i] > 0 ? [`${Number(iso.slice(8))}${r.ed[i] === 1 ? "" : `(${qty(r.ed[i])})`}`] : [])).join(", ");
}
/** Bonus register column 4: over 15 at the start of the financial year. Unknown or masked birth date = blank. */
function adultAt(dob: string, end: string): string {
  const y = Number(end.slice(0, 4)) - (Number(end.slice(5, 7)) < 4 ? 1 : 0);
  return /^\d{4}-\d{2}-\d{2}/.test(dob) ? (`${Number(dob.slice(0, 4)) + 15}${dob.slice(4, 10)}` <= `${y}-04-01` ? "Yes" : "No") : "";
}

/* ------------------------------------------------------------------ the team's edits */

const HEAD_CARRY = new Set(["form", "rule", "title", "contractor", "site", "work", "principal", "department", "wage_rate"]);
/** Headings typed in an earlier month stay for the next ones; dates and entries do not. */
export function carriedHead(earlier: RegisterEdits[]): Record<string, string> {
  return Object.assign({}, ...earlier.map((e) => Object.fromEntries(Object.entries(e.head ?? {}).filter(([k]) => HEAD_CARRY.has(k)))));
}

/** Puts the typed values on the register. A value typed for a locked cell is ignored. */
export function applyEdits(reg: Register, edits: RegisterEdits, carried: Record<string, string> = {}): Register {
  const head = { ...carried, ...edits.head };
  const fields = reg.fields.map((f) => (f.edit && head[f.key] !== undefined ? { ...f, value: head[f.key] } : f));
  const paid = fields.find((f) => f.key === "paid_on")?.value ?? "";
  const may = new Set(reg.cols.filter((c) => c.edit).map((c) => c.key));
  const rows = reg.rows.map((r): Row => {
    const typed = edits.cells?.[r.id];
    const cells: Record<string, string> = { ...r.cells, ...(paid && !r.bold && "paid_on" in r.cells ? { paid_on: paid } : {}) };
    for (const [k, v] of Object.entries(typed ?? {})) if (may.has(k)) cells[k] = v;
    return { ...r, cells };
  });
  const added = reg.canAdd ? (edits.added ?? []).filter((r) => Object.values(r.cells).some((v) => v.trim())).map((r): Row => ({ id: r.id, cells: { ...(paid ? { paid_on: paid } : {}), ...r.cells }, added: true })) : [];
  return { ...reg, fields, rows: [...rows, ...added] };
}
/** Typed values that differ from what the system has: nothing is stored for the rest. */
export function trimEdits(regs: Register[], edits: RegisterEdits, carried: Record<string, string> = {}): RegisterEdits {
  const fields = new Map(regs.flatMap((r) => r.fields.map((f) => [f.key, carried[f.key] ?? f.value] as const)));
  const rows = new Map(regs.flatMap((r) => r.rows.map((x) => [x.id, x.cells] as const)));
  const head = Object.fromEntries(Object.entries(edits.head ?? {}).filter(([k, v]) => fields.has(k) && fields.get(k) !== v));
  const cells = Object.fromEntries(Object.entries(edits.cells ?? {}).flatMap(([id, c]) => {
    const own = rows.get(id);
    if (!own) return [];
    const left = Object.entries(c).filter(([k, v]) => (own[k] ?? "") !== v);
    return left.length ? [[id, Object.fromEntries(left)]] : [];
  }));
  const added = (edits.added ?? []).filter((r) => Object.values(r.cells).some((v) => v.trim()));
  return { ...(Object.keys(head).length ? { head } : {}), ...(Object.keys(cells).length ? { cells } : {}), ...(added.length ? { added } : {}) };
}
export const editCount = (e: RegisterEdits | undefined) => Object.keys(e?.head ?? {}).length + Object.values(e?.cells ?? {}).reduce((s, c) => s + Object.keys(c).length, 0) + (e?.added?.length ?? 0);
/** The registers sign off these figures; other figures later = not checked any more. */
export const figuresOf = (d: PayLayoutData) => `${d.rows.length}|${paise(d.rows.reduce((s, r) => s + r.gross, 0))}|${paise(d.rows.reduce((s, r) => s + r.net, 0))}|${qty(d.rows.reduce((s, r) => s + r.duties + extra(r), 0))}`;
