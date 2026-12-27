import { describe, expect, it } from 'vitest';
import { BULK_FORMS, bulkEmployeeFacts, bulkPeriod, isFemale, latestSnapshots, type BulkSnapshot } from './compliance-bulk';
import { highestEducation, payrollAutofillFacts } from './compliance-autofill';
import { complianceFormCatalog } from './compliance-form-catalog';

const unit = { id: 'u1', name: 'SAMPLE CLIENT - PUNE', code: 'CLI1', shipping_address1: 'Plot 1', shipping_address2: 'MIDC' };

describe('bulk compliance forms', () => {
  it('lists only per-employee forms that exist in the catalog', () => {
    for (const id of Object.keys(BULK_FORMS)) expect(complianceFormCatalog.some(f => f.id === id)).toBe(true);
    // Site registers come from Monthly registers, never one copy per person.
    for (const register of ['compliance-10', 'compliance-11', 'compliance-19', 'compliance-23', 'compliance-39']) expect(BULK_FORMS[register]).toBeUndefined();
  });

  it("uses the site's own payroll period ending in the month, else the calendar month", () => {
    const runs = [{ id: 'r1', unit_id: 'u1', period_start: '2026-08-21', period_end: '2026-09-20', payroll_status: 'processed' }];
    expect(bulkPeriod(runs, 'u1', '2026-09')).toMatchObject({ start: '2026-08-21', end: '2026-09-20' });
    expect(bulkPeriod(runs, 'u2', '2026-09')).toMatchObject({ start: '2026-09-01', end: '2026-09-30', run: null });
    expect(bulkPeriod([], 'u2', '2026-02')).toMatchObject({ end: '2026-02-28' });
  });

  it('keeps the latest payslip version per person and run', () => {
    const base = { payroll_run_id: 'r1', candidate_id: 'c1', paid_days: 1, ed_days: 0, gross: 1, net_pay: 1, earnings: [], deductions: [] };
    const map = latestSnapshots([{ ...base, version: 1 }, { ...base, version: 3, gross: 3 }, { ...base, version: 2 }] as BulkSnapshot[]);
    expect(map.get('r1:c1')?.gross).toBe(3);
  });

  it('counts one-off additions as other cash, so the form lines add up to the gross', () => {
    const snapshot = { payroll_run_id: 'r1', candidate_id: 'c1', version: 1, paid_days: 26, ed_days: 0, gross: 16500, net_pay: 16500,
      earnings: [{ name: 'Basic', amount: 12000 }, { name: 'DA', amount: 3000 }], additions: [{ name: 'Incentive', amount: 1500 }, { name: 'Arrears', amount: 0 }], deductions: [] };
    const f = bulkEmployeeFacts({ person: { id: 'c1' }, designation: 'Guard', employer: {} as never, unit, month: '2026-09', serial: 1, snapshot, canViewHidden: true });
    expect([f.basic, f.da, f.allowances, f.gross]).toEqual(['12000', '3000', '1500', '16500']);
  });

  it('turns a payslip into form figures with the register split', () => {
    const f = payrollAutofillFacts({ paidDays: 27, edDays: 0, gross: 25356, netPay: 22866,
      earnings: [{ name: 'Basic', amount: 11362 }, { name: 'DA', amount: 3900 }, { name: 'HRA', amount: 10094.1 }],
      deductions: [{ name: 'EE EPF 12% (Basic+DA, cap 15000)', amount: 1800 }, { name: 'EE ESI 0.75% (Basic+DA)', amount: 115 }, { name: 'EE Professional Tax', amount: 200 }, { name: 'Fine', amount: 250 }, { name: 'Uniform Allowance', amount: 125 }] });
    expect(f).toMatchObject({ paidDays: '27', basic: '11362', da: '3900', allowances: '10094.10', gross: '25356', net: '22866', employeePf: '1800', employeeEsic: '115', pt: '200', fines: '250', totalDeductions: '2490', deductionsOther: '575', deductionsOtherRegister: '325' });
  });

  it('fills profile, site, serial and age; hides hidden details without the permission', () => {
    const person = { id: 'c1', full_name: 'RAMESH KUMAR', employee_code: '20579', gender: 'male', date_of_birth: '1990-06-15', aadhaar_number: '123412341234', other_info: { father_name: 'SURESH' }, present_city: 'Pune', birthplace: 'Satara', educations: [{ education_name: '10th', year_of_passing: '2006' }, { education_name: '12th', year_of_passing: '2008' }] };
    const open = bulkEmployeeFacts({ person, designation: 'Security Guard', employer: { company_name: 'Radiant' }, unit, month: '2026-09', serial: 4, snapshot: null, canViewHidden: true });
    expect(open).toMatchObject({ name: 'RAMESH KUMAR', father: 'SURESH', gender: 'Male', designation: 'Security Guard', clientName: 'SAMPLE CLIENT - PUNE', clientAddress: 'Plot 1, MIDC', serial: '4', age: '36', dob: '15/06/1990', aadhaar: '123412341234', presentAddress: 'Pune', birthplace: 'Satara', education: '12th', month: 'September 2026' });
    const masked = bulkEmployeeFacts({ person, designation: '', employer: {}, unit, month: '2026-09', serial: 1, snapshot: null, canViewHidden: false });
    expect(masked.aadhaar).toBe('');
    expect(masked.dob).toBe('');
    expect(masked.name).toBe('RAMESH KUMAR');
  });

  it('women-only forms recognise saved gender values', () => {
    expect(isFemale('female')).toBe(true);
    expect(isFemale('Female')).toBe(true);
    expect(isFemale('male')).toBe(false);
    expect(highestEducation(null)).toBe('');
  });
});

describe('blank pages', () => {
  it('skips supplied empty trailing sheets but keeps real pages', async () => {
    const fs = await import('node:fs');
    const { isBlankDigitalPage } = await import('./compliance-digital-render');
    const page = (id: string, i: number) => JSON.parse(fs.readFileSync(`public/compliance-digital/${id}.json`, 'utf8')).pages[i];
    expect(isBlankDigitalPage(page('compliance-14', 1))).toBe(true);
    expect(isBlankDigitalPage(page('compliance-43', 3))).toBe(true);
    expect(isBlankDigitalPage(page('compliance-14', 0))).toBe(false);
  });
});

describe('identifiers that must not be misprinted', () => {
  it('drops a PF number that is really the UAN and login placeholder e-mails', async () => {
    const { personalPfNumber, personalEmail } = await import('./statutory-form-data');
    expect(personalPfNumber('101496240350', '101496240350')).toBe('');
    expect(personalPfNumber('PUPUN0301952000002983', '101573826998')).toBe('PUPUN0301952000002983');
    expect(personalEmail('43984@radiantguards.com')).toBe('');
    expect(personalEmail('ramesh@gmail.com')).toBe('ramesh@gmail.com');
  });
});
