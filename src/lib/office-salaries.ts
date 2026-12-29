/** Radiant's own office people: one line per person from the salary saved on the employee (`employee_wages`). */
type Line = { name?: string | null; amount?: number | string | null; percentage?: number | string | null; capFlatAmount?: number | string | null; capAmount?: number | string | null; calcType?: string | null; formulaExpression?: string | null };
export type OfficeWageRow = { candidate_id: string; unit_id: string | null; payroll_day_base_id: string | null; components: Line[] | null; benefits: Line[] | null; deductions: Line[] | null };
export type OfficePerson = { id: string; employee_code: string | null; full_name: string | null; designation: string; office: string };
export type OfficeSalary = OfficePerson & { saved: boolean; basic: number; hra: number; other: number; otherNames: string; total: number; deductions: string; days: string };

const num = (v: unknown) => Number(v) || 0;
const paise = (n: number) => Math.round(n * 100) / 100;

/** Short names of what is taken from the salary: "PF · ESIC · PT". */
export function deductionNames(lines: Line[] | null | undefined): string {
  const names = (lines ?? []).map((l) => {
    const n = String(l.name ?? "");
    if (/\besic?\b/i.test(n)) return "ESIC";
    if (/\be?pf\b|provident/i.test(n)) return "PF";
    if (/professional|\bpt\b/i.test(n)) return "PT";
    if (/\blwf\b|labou?r\s*welfare/i.test(n)) return "LWF";
    return n.trim();
  });
  return Array.from(new Set(names.filter(Boolean))).join(" · ");
}

export function officeSalary(person: OfficePerson, wages: OfficeWageRow[], dayNames: Map<string, string>): OfficeSalary {
  const w = wages.find((x) => (x.components ?? []).length > 0) ?? wages[0];
  const lines = [...(w?.components ?? []), ...(w?.benefits ?? [])].filter((l) => num(l.amount) !== 0);
  const of = (re: RegExp) => paise(lines.filter((l) => re.test(String(l.name ?? "").trim())).reduce((t, l) => t + num(l.amount), 0));
  const rest = lines.filter((l) => !/^(basic|hra)$/i.test(String(l.name ?? "").trim()));
  const total = paise(lines.reduce((t, l) => t + num(l.amount), 0));
  return {
    ...person, saved: total > 0, basic: of(/^basic$/i), hra: of(/^hra$/i),
    other: paise(rest.reduce((t, l) => t + num(l.amount), 0)), otherNames: rest.map((l) => String(l.name)).join(", "),
    total, deductions: deductionNames(w?.deductions), days: (w?.payroll_day_base_id && dayNames.get(w.payroll_day_base_id)) || "",
  };
}

type DayTotals = { pDays: number; otHours: number; otDays: number; phDays: number; otherPaidDays: number; tDays: number };
/**
 * Paid days of an own-office person (owner 30-Dec): Present, half days, paid holidays and paid leave (CL/SL/EL).
 * Absent days, unmarked days and Sundays (WO) are unpaid. Overtime stays noted on the attendance sheet, never paid.
 */
export function officePaidDays<T extends DayTotals>(totals: T, entries: { entry_date: string; code?: string | null }[], codes: { code: string; counts_as_present?: boolean | null; is_paid?: boolean | null; day_value?: number | string | null }[]): T {
  const leaveCodes = new Map(codes.filter((c) => c.is_paid && !c.counts_as_present && !/^(WO?|PH.*)$/.test(c.code)).map((c) => [c.code, c.day_value == null ? 1 : num(c.day_value)]));
  const byDay = new Map(entries.filter((e) => leaveCodes.has(e.code ?? "")).map((e) => [e.entry_date, leaveCodes.get(e.code ?? "")!]));
  const leave = Math.min(totals.otherPaidDays, paise([...byDay.values()].reduce((t, n) => t + n, 0)));
  const pDays = paise(totals.pDays + leave);
  return { ...totals, pDays, otHours: 0, otDays: 0, otherPaidDays: paise(totals.otherPaidDays - leave), tDays: paise(pDays + totals.phDays) };
}
