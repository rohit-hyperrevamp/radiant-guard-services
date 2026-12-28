import { ageAtMonthEnd, contextualAutofillFacts, employeeAutofillFacts, payrollAutofillFacts, type AutofillFacts } from './compliance-autofill';
import { withoutHiddenDetails } from './sensitive';
import { payslipEarnings, type RegisterLine } from './site-registers';

/**
 * Forms that are one copy per employee, so they can be generated for everyone at the chosen sites.
 * Site registers (muster roll, wage register, fines…) are many people on one sheet: those come from
 * "Monthly registers", not from here. Event forms (accident, gratuity claim, petitions) stay manual.
 * `women`: only female employees get one. `pay`: filled from the month's processed payslip.
 */
export const BULK_FORMS: Record<string, { women?: boolean; pay?: boolean }> = {
  'compliance-02': {}, // Form 23 leave register (one page per worker)
  'compliance-03': { women: true }, // Form A maternity muster
  'compliance-08': {}, // Form III identity card
  'compliance-09': {}, // Form X employment card
  'compliance-14': { pay: true }, // Form XV wage slip (Maharashtra)
  'compliance-16': { women: true }, // Form L night-shift consent
  'compliance-17': {}, // Form O leave book
  'compliance-22': {}, // Form I employee register (Code on Wages)
  'compliance-25': { pay: true }, // Form V wage slip (Code on Wages)
  'compliance-26': {}, // Form VII nomination
  'compliance-27': {}, // Form XIII employee register (OSH Code)
  'compliance-30': { pay: true }, // Form XVI wage slip (OSH Code)
  'compliance-31': {}, // Form III nomination (Social Security Code)
  'compliance-34': { women: true }, // Register of women employees
  'compliance-35': {}, // Form F gratuity nomination
  'compliance-36': {}, // Character & antecedent certificate
  'compliance-37': {}, // ID card format
  'compliance-38': {}, // Form XV service certificate
  'compliance-40': {}, // EPF Form 11 declaration (hand-built)
  'compliance-41': {}, // ESIC Form 37 (hand-built)
  'compliance-42': {}, // Form Q appointment order
  'compliance-44': {}, // Form XXVI appointment letter (Telangana)
  'compliance-45': {}, // PF Form 2 nomination (hand-built)
};
export const isBulkForm = (id: string) => id in BULK_FORMS;

export type BulkUnit = { id: string; name: string; code: string; shipping_address1?: string | null; shipping_address2?: string | null };
export type BulkRun = { id: string; unit_id: string; period_start: string; period_end: string; payroll_status: string | null };
export type BulkSnapshot = { payroll_run_id: string; candidate_id: string; version: number; paid_days: number | null; ed_days: number | null; gross: number | null; net_pay: number | null; earnings: unknown; additions?: unknown; deductions: unknown };

/** The site's payroll period ending in the month (its own cycle, e.g. 21st–20th), else the calendar month. */
export function bulkPeriod(runs: BulkRun[], unitId: string, ym: string): { start: string; end: string; run: BulkRun | null } {
  const run = runs.filter(r => r.unit_id === unitId && r.period_end.startsWith(`${ym}-`)).sort((a, b) => b.period_end.localeCompare(a.period_end))[0] ?? null;
  if (run) return { start: run.period_start, end: run.period_end, run };
  const [y, m] = ym.split('-').map(Number);
  return { start: `${ym}-01`, end: `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`, run: null };
}

/** Latest saved version of each person's payslip per run (amendments add versions). */
export function latestSnapshots(rows: BulkSnapshot[]): Map<string, BulkSnapshot> {
  const out = new Map<string, BulkSnapshot>();
  for (const r of rows) {
    const key = `${r.payroll_run_id}:${r.candidate_id}`;
    const prev = out.get(key);
    if (!prev || r.version > prev.version) out.set(key, r);
  }
  return out;
}

const lines = (v: unknown): RegisterLine[] => Array.isArray(v) ? v.map(x => ({ name: String((x as { name?: unknown })?.name ?? ''), amount: Number((x as { amount?: unknown })?.amount) || 0 })) : [];

/** Everything one employee's copy of a form needs: profile, site, month and (when processed) payslip. */
export function bulkEmployeeFacts(input: {
  person: Record<string, unknown>; designation: string; employer: Record<string, unknown>; unit: BulkUnit; month: string;
  serial: number; snapshot: BulkSnapshot | null; canViewHidden: boolean;
}): AutofillFacts {
  // Hidden details (Aadhaar, PAN, bank, UAN, ESIC no., DOB) fill only for people allowed to see them.
  const source = input.canViewHidden ? input.person : withoutHiddenDetails(input.person);
  const address = [input.unit.shipping_address1, input.unit.shipping_address2].filter(Boolean).join(', ');
  return {
    ...employeeAutofillFacts({ ...source, designation: input.designation }, input.employer),
    ...contextualAutofillFacts(input.month, { name: input.unit.name, code: input.unit.code, address }, [], [], String(input.person.id ?? ''), input.unit.id),
    serial: String(input.serial),
    age: ageAtMonthEnd(source.date_of_birth, input.month),
    ...(input.snapshot ? payrollAutofillFacts({ paidDays: Number(input.snapshot.paid_days) || 0, edDays: Number(input.snapshot.ed_days) || 0, gross: Number(input.snapshot.gross) || 0, netPay: Number(input.snapshot.net_pay) || 0, earnings: payslipEarnings(lines(input.snapshot.earnings), lines(input.snapshot.additions)), deductions: lines(input.snapshot.deductions) }) : {}),
  };
}

export const isFemale = (gender: unknown) => /^f/i.test(String(gender ?? '').trim());
