/**
 * Monthly statutory registers for one site (Contract Labour rules): muster roll, register of
 * wages, wage slips, overtime, and the fines / deductions-for-damage / advances registers.
 *
 * Figures are never recalculated here: people's earnings, deductions, paid days and ED come from
 * the payroll rows (processed snapshot, or the live payroll page as a DRAFT) and day marks from
 * the saved attendance. Muster cells show only real saved codes; Extra Duty sits on its own row.
 */
export type RegisterLine = { name: string; amount: number };
export type RegisterPayRow = {
  candidateId: string;
  employeeCode: string;
  name: string;
  paidDays: number;
  edDays: number;
  gross: number;
  netPay: number;
  earnings: RegisterLine[];
  deductions: RegisterLine[];
  designation?: string | null;
  /** Employer PF / ESIC… lines (billing add-ons left out). Only the payslip / wage-register layouts read these. */
  employer?: RegisterLine[];
  /** The post's standard monthly lines and total ("Payrate"), its fixed duties and duty length. */
  rateLines?: RegisterLine[];
  employerRates?: RegisterLine[];
  rate?: number;
  fixedDuties?: number;
  shiftHours?: number | null;
  /** Extra Duty days worked as a reliever (part of edDays). */
  relieverDays?: number;
};
export type RegisterProfile = {
  father?: string | null;
  gender?: string | null;
  designation?: string | null;
  joining?: string | null;
};
export type AttendanceMark = {
  candidate_id: string;
  entry_date: string;
  code: string | null;
  ot_hours: number | string | null;
};

export type RuleSet = "central" | "maharashtra";
export type RegisterKind = "muster" | "wages" | "slip" | "overtime" | "fines" | "damage" | "advances";

/** Form number and rule reference per register, as printed on the statutory form. */
export const REGISTER_FORMS: Record<RuleSet, Record<RegisterKind, { form: string; rule: string; title: string }>> = {
  central: {
    muster: { form: "FORM XVI", rule: "[See rule 78(1)(a)(i)]", title: "MUSTER ROLL" },
    wages: { form: "FORM XVII", rule: "[See rule 78(1)(a)(i)]", title: "REGISTER OF WAGES" },
    slip: { form: "FORM XIX", rule: "[See rule 78(1)(b)]", title: "WAGE SLIP" },
    damage: { form: "FORM XX", rule: "[See rule 78(1)(a)(ii)]", title: "REGISTER OF DEDUCTIONS FOR DAMAGE OR LOSS" },
    fines: { form: "FORM XXI", rule: "[See rule 78(1)(a)(ii)]", title: "REGISTER OF FINES" },
    advances: { form: "FORM XXII", rule: "[See rule 78(1)(a)(ii)]", title: "REGISTER OF ADVANCES" },
    overtime: { form: "FORM XXIII", rule: "[See rule 78(1)(a)(iii)]", title: "REGISTER OF OVERTIME" },
  },
  maharashtra: {
    muster: { form: "FORM XII", rule: "[See rule 77(2)(a)]", title: "MUSTER ROLL" },
    wages: { form: "FORM XIII", rule: "[See rule 77(2)(a)]", title: "REGISTER OF WAGES" },
    slip: { form: "FORM XV", rule: "[See rule 77(2)(b)]", title: "WAGE SLIP" },
    damage: { form: "FORM XVI", rule: "[See rule 77(2)(d)]", title: "REGISTER OF DEDUCTIONS FOR DAMAGE OR LOSS" },
    fines: { form: "FORM XVII", rule: "[See rule 77(2)(d)]", title: "REGISTER OF FINES" },
    advances: { form: "FORM XVIII", rule: "[See rule 77(2)(d)]", title: "REGISTER OF ADVANCES" },
    overtime: { form: "FORM XIX", rule: "[See rule 77(2)(a)]", title: "REGISTER OF OVERTIME" },
  },
};

/** Maharashtra sites use the Maharashtra rules' form numbers; every other state the Central set. */
export function ruleSetForState(state: string | null | undefined): RuleSet {
  return /maharash|^mh$/i.test((state ?? "").trim()) ? "maharashtra" : "central";
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Every date (ISO) from start to end inclusive. */
export function periodDays(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(start + "T00:00:00Z");
  const last = new Date(end + "T00:00:00Z");
  while (d <= last && out.length < 62) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** One person, several duty lines (roles/shifts) → one register row. */
export function mergePayRows(rows: RegisterPayRow[]): RegisterPayRow[] {
  const by = new Map<string, RegisterPayRow>();
  const mainDays = new Map<string, number>();
  for (const r of rows) {
    const p = by.get(r.candidateId);
    if (!p) {
      by.set(r.candidateId, { ...r, earnings: [...r.earnings], deductions: [...r.deductions], employer: [...(r.employer ?? [])] });
      mainDays.set(r.candidateId, num(r.paidDays));
      continue;
    }
    // Two posts at one site: the standard rate shown is the post with the most duties.
    if (num(r.paidDays) > (mainDays.get(r.candidateId) ?? 0)) {
      mainDays.set(r.candidateId, num(r.paidDays));
      Object.assign(p, { rateLines: r.rateLines, employerRates: r.employerRates, rate: r.rate, fixedDuties: r.fixedDuties, shiftHours: r.shiftHours });
    }
    p.relieverDays = num(p.relieverDays) + num(r.relieverDays);
    p.employer = [...(p.employer ?? []), ...(r.employer ?? [])];
    p.paidDays += num(r.paidDays);
    p.edDays += num(r.edDays);
    p.gross += num(r.gross);
    p.netPay += num(r.netPay);
    if (r.designation && !(p.designation ?? "").split(" / ").includes(r.designation)) p.designation = p.designation ? `${p.designation} / ${r.designation}` : r.designation;
    p.earnings.push(...r.earnings);
    p.deductions.push(...r.deductions);
  }
  return [...by.values()].sort((a, b) => a.employeeCode.localeCompare(b.employeeCode, undefined, { numeric: true }));
}

/**
 * Muster cells per person: the saved code on each date (several lines that day → the coded one)
 * and, on a second row, Extra Duty days worked that date. No code is invented for ED-only days.
 */
export function musterGrid(dates: string[], marks: AttendanceMark[]) {
  const idx = new Map(dates.map((d, i) => [d, i]));
  const out = new Map<string, { codes: string[]; ed: number[] }>();
  for (const m of marks) {
    const i = idx.get(m.entry_date);
    if (i === undefined) continue;
    const row = out.get(m.candidate_id) ?? { codes: dates.map(() => ""), ed: dates.map(() => 0) };
    const code = String(m.code ?? "").trim().toUpperCase();
    if (code && !row.codes[i]) row.codes[i] = code;
    else if (code && row.codes[i] !== code) row.codes[i] = `${row.codes[i]}/${code}`;
    row.ed[i] = r2(row.ed[i] + num(m.ot_hours));
    out.set(m.candidate_id, row);
  }
  return out;
}

/** Every earning on a payslip: the pay lines plus the one-off additions (incentive, arrears…), which are part of the gross. */
export function payslipEarnings(earnings: unknown, additions: unknown): RegisterLine[] {
  return [...((earnings ?? []) as RegisterLine[]), ...((additions ?? []) as RegisterLine[]).filter((a) => num(a.amount))];
}

const isBasic = (n: string) => /^\s*basic\b/i.test(n);
const isDa = (n: string) => /^\s*(d\.?\s*a\.?|dearness|vda|spl\.?\s*allowance\s*\(da\)|special\s+allowance\s*\(da\))/i.test(n);
const isOvertime = (n: string) => /extra\s*duty|over\s*time|\bot\b|\bed\b/i.test(n);

/** Register-of-wages split of a person's earnings: basic, DA, overtime (ED), other cash payments. */
export function wageSplit(earnings: RegisterLine[]) {
  let basic = 0, da = 0, overtime = 0, other = 0;
  const otherNames = new Map<string, number>();
  for (const e of earnings) {
    const a = num(e.amount);
    if (!a) continue;
    if (isBasic(e.name)) basic += a;
    else if (isDa(e.name)) da += a;
    else if (isOvertime(e.name)) overtime += a;
    else {
      other += a;
      otherNames.set(e.name, (otherNames.get(e.name) ?? 0) + a);
    }
  }
  return {
    basic: r2(basic),
    da: r2(da),
    overtime: r2(overtime),
    other: r2(other),
    otherDetail: [...otherNames].map(([n, a]) => `${n} ${r2(a)}`).join(", "),
  };
}

/** Daily rate actually earned: (basic + DA) ÷ regular paid days (ED days excluded). */
export function dailyRate(row: Pick<RegisterPayRow, "earnings" | "paidDays" | "edDays">): number {
  const s = wageSplit(row.earnings);
  const days = num(row.paidDays) - num(row.edDays);
  return days > 0 ? r2((s.basic + s.da) / days) : 0;
}

export type DeductionKind = "fines" | "damage" | "advances" | "other";
export function deductionKind(name: string): DeductionKind {
  if (/\bfine/i.test(name)) return "fines";
  if (/damage|loss|breakage/i.test(name)) return "damage";
  if (/advance|loan|salary\s*recovery/i.test(name)) return "advances";
  return "other";
}

/** Deduction lines grouped: total and readable "PF 1800, ESIC 115" text. */
export function deductionSummary(deductions: RegisterLine[]) {
  const by = new Map<string, number>();
  for (const d of deductions) {
    const a = num(d.amount);
    if (a) by.set(d.name, (by.get(d.name) ?? 0) + a);
  }
  const total = r2([...by.values()].reduce((s, a) => s + a, 0));
  return { total, detail: [...by].map(([n, a]) => `${n} ${r2(a)}`).join(", ") };
}

/** Rows of one special register (fines / damage / advances); empty → the register reads NIL. */
export function specialDeductions(rows: RegisterPayRow[], kind: Exclude<DeductionKind, "other">) {
  const out: { row: RegisterPayRow; name: string; amount: number }[] = [];
  for (const r of rows) for (const d of r.deductions) if (num(d.amount) > 0 && deductionKind(d.name) === kind) out.push({ row: r, name: d.name, amount: r2(num(d.amount)) });
  return out;
}

export function moneyText(n: number): string {
  return n ? n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—";
}
