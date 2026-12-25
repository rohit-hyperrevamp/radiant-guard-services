/**
 * The bank's salary upload file (owner 25-Dec), exactly in the bank's own layout: 21 columns, Calibri 11, account
 * numbers and employee IDs as text. Amounts are the net pay of the processed payslip to the paisa, never rounded.
 */
export const BANK_FILE_HEADER = [
  "Debit Ac No", "Beneficiary Ac No", "Beneficiary Name", "Amt", "Pay Mod (I=FT, N=NEFT, R=RTGS)", "Date (DD-MMM-YYYY)", "IFSC",
  "Payable Location", "Print Location", "Bene Mobile No.", "Bene Email ID", "Bene add1", "Bene add2", "Bene add3", "Bene add4",
  "Add Details 1", "Add Details 2", "Add Details 3", "Add Details 4", "Add Details 5", "Remarks",
] as const;
const COL_WIDTHS = [17, 18, 35, 12, 15, 15, 15, 20, 20, 15, 35, 30, 12, 12, 12, 12, 12, 12, 12, 12, 15];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export type PayMode = "I" | "N" | "R";
export const PAY_MODES: { value: PayMode; label: string }[] = [
  { value: "N", label: "NEFT (N)" },
  { value: "I", label: "FT (I)" },
  { value: "R", label: "RTGS (R)" },
];

/** One person on one processed payroll (payroll_bank_file_rows). */
export type BankPerson = {
  run_id: string; unit_id: string; unit_code: string; unit_name: string; period_end: string;
  candidate_id: string; employee_code: string; full_name: string;
  account_holder: string; account_number: string; ifsc: string;
  net_pay: number; held: boolean; file_at: string | null;
};
/** What the person making the file changed; anything missing = as payroll has it. */
export type BankEdit = { include?: boolean; name?: string; amount?: string; mode?: PayMode; remarks?: string; note?: string };

export type BankLine = {
  key: string; person: BankPerson;
  include: boolean;
  /** Why this person can never be in the file (held, no bank details, nothing to pay). */
  blocked: string | null;
  /** Shown but payable: already sent in an earlier file. */
  inFile: string | null;
  name: string; amount: number; amountText: string; mode: PayMode; remarks: string; note: string;
  changedAmount: boolean;
  /** Must be fixed before the file can be made. */
  error: string | null;
};

export const bankLineKey = (p: Pick<BankPerson, "run_id" | "candidate_id">) => `${p.run_id}|${p.candidate_id}`;

export function monthLabel(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  return `${MONTHS[(m || 1) - 1]} ${y}`;
}
/** 2026-12-24 → 24-Dec-2026 (the bank's date format). */
export function bankDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}-${MONTHS[Number(m) - 1].slice(0, 3)}-${y}`;
}

/** A saved moment as its India date, in the bank's format. */
export const bankDay = (at: string): string => bankDate(new Date(new Date(at).getTime() + 330 * 60_000).toISOString().slice(0, 10));

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export function blockedReason(p: BankPerson): string | null {
  if (p.held) return "On hold in payroll";
  if (!(p.net_pay > 0)) return "Nothing to pay (net pay is zero or less)";
  if (!p.account_number && !p.ifsc) return "No bank details";
  if (!p.account_number) return "No bank account number";
  if (!/^[0-9A-Za-z]{6,20}$/.test(p.account_number) || /^0+$/.test(p.account_number)) return "Bank account number looks wrong";
  if (!p.ifsc) return "No IFSC";
  if (!IFSC_RE.test(p.ifsc)) return "IFSC looks wrong";
  return null;
}

/** People with pay due who cannot be paid because their bank details are missing or wrong (held people are not counted). */
export const missingBankDetails = (people: readonly BankPerson[]): number =>
  people.filter((p) => !p.held && p.net_pay > 0 && blockedReason(p) !== null).length;

/** "1,850.50" → 1850.5; anything that is not a plain amount with at most 2 decimals → NaN. */
export function parseAmount(text: string): number {
  const t = text.replace(/[,\s₹]/g, "");
  return /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
}

export function buildBankLines(people: readonly BankPerson[], edits: Readonly<Record<string, BankEdit>>): BankLine[] {
  return people.map((person) => {
    const key = bankLineKey(person);
    const e = edits[key] ?? {};
    const blocked = blockedReason(person);
    const include = !blocked && (e.include ?? !person.file_at);
    const amount = e.amount === undefined ? person.net_pay : parseAmount(e.amount);
    const name = (e.name ?? (person.account_holder.trim() || person.full_name)).toUpperCase();
    const note = e.note ?? "";
    const changedAmount = amount !== person.net_pay;
    let error: string | null = null;
    if (include) {
      if (!(amount > 0)) error = "Write a correct amount";
      else if (!name.trim()) error = "Write the beneficiary name";
      else if (changedAmount && !note.trim()) error = "Write why the amount was changed";
    }
    return {
      key, person, include, blocked, inFile: person.file_at, name, amount, amountText: e.amount ?? String(person.net_pay),
      mode: e.mode ?? "N", remarks: e.remarks ?? `Salary ${monthLabel(person.period_end)}`, note, changedAmount, error,
    };
  });
}

/** One saved line of an approved file (payroll_bank_file_open). */
export type ApprovedRow = {
  file_id: string; file_name: string; pay_date: string; approved_at: string; approved_by_name: string; exported_at: string | null; cancelled_at: string | null;
  run_id: string; unit_id: string; unit_code: string; unit_name: string; period_end: string; candidate_id: string; employee_code: string; full_name: string;
  beneficiary_name: string; account_number: string; ifsc: string; net_pay: number; amount: number; pay_mode: PayMode; remarks: string; note: string | null;
  problem: string | null;
};
/** The approved file's lines exactly as approved — never worked out again from payroll. */
export function approvedLines(rows: readonly ApprovedRow[]): BankLine[] {
  return rows.map((r) => {
    const amount = Number(r.amount) || 0;
    const net_pay = Number(r.net_pay) || 0;
    const person: BankPerson = { ...r, net_pay, account_holder: r.beneficiary_name, held: false, file_at: null };
    return { key: bankLineKey(person), person, include: true, blocked: null, inFile: null, name: r.beneficiary_name, amount, amountText: String(amount),
      mode: r.pay_mode, remarks: r.remarks, note: r.note ?? "", changedAmount: amount !== net_pay, error: null };
  });
}

/** Exact total, added in paise so many lines never drift. */
export function bankTotal(lines: readonly { amount: number }[]): number {
  return lines.reduce((s, l) => s + (Number.isFinite(l.amount) ? Math.round(l.amount * 100) : 0), 0) / 100;
}

/** People whose account number is also used by a different person in the same file. */
export function sharedAccounts(lines: readonly BankLine[]): Set<string> {
  const owner = new Map<string, Set<string>>();
  for (const l of lines) if (l.include) {
    const s = owner.get(l.person.account_number) ?? new Set<string>();
    s.add(l.person.candidate_id);
    owner.set(l.person.account_number, s);
  }
  return new Set(lines.filter((l) => l.include && (owner.get(l.person.account_number)?.size ?? 0) > 1).map((l) => l.key));
}

export function bankFileAoa(lines: readonly BankLine[], debitAccount: string, payDate: string): (string | number)[][] {
  return [
    [...BANK_FILE_HEADER],
    ...lines.filter((l) => l.include).map((l) => [
      debitAccount, l.person.account_number, l.name.trim(), l.amount, l.mode, bankDate(payDate), l.person.ifsc, "", "", "", "",
      l.person.unit_name.toUpperCase().trim(), l.person.employee_code, "", "", "", "", "", "", "", l.remarks.trim(),
    ]),
  ];
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** One client: RADGUSPL_RADGUSPLUPLD_24122026_CLI4568_NAME_NOVEMBER_2026.xlsx · several: …_12_CLIENTS_NOVEMBER_2026.xlsx */
export function bankFileName(lines: readonly BankLine[], madeOn: string, month: string): string {
  const [y, m, d] = madeOn.split("-");
  const sites = new Map(lines.filter((l) => l.include).map((l) => [l.person.unit_id, l.person]));
  const one = sites.size === 1 ? [...sites.values()][0] : null;
  const who = one ? `${one.unit_code}_${safe(one.unit_name.toUpperCase())}` : `${sites.size}_CLIENTS`;
  return `RADGUSPL_RADGUSPLUPLD_${d}${m}${y}_${who}_${monthLabel(month).toUpperCase().replace(" ", "_")}.xlsx`;
}

type Cell = { t?: string; v?: unknown; z?: string; s?: unknown };
type Xlsx = {
  utils: {
    aoa_to_sheet: (a: unknown[][]) => Record<string, unknown>;
    book_new: () => unknown;
    book_append_sheet: (wb: never, ws: never, name: string) => void;
    encode_cell: (c: { r: number; c: number }) => string;
  };
};

export function bankWorkbook(XLSX: Xlsx, aoa: (string | number)[][], month: string): unknown {
  // Unused columns stay really empty, like the bank's own file.
  const ws = XLSX.utils.aoa_to_sheet(aoa.map((r) => r.map((v) => (v === "" ? null : v))));
  const font = { font: { name: "Calibri", sz: 11 } };
  aoa.forEach((row, r) => row.forEach((v, c) => {
    const cell = ws[XLSX.utils.encode_cell({ r, c })] as Cell | undefined;
    if (!cell) return;
    cell.s = font;
    if (typeof v === "number") cell.z = Number.isInteger(v) ? "0" : "0.00";
    else { cell.t = "s"; cell.v = v; cell.z = "@"; }
  }));
  ws["!cols"] = COL_WIDTHS.map((wch) => ({ wch, width: wch }));
  const wb = XLSX.utils.book_new();
  const [name, year] = monthLabel(month).split(" ");
  XLSX.utils.book_append_sheet(wb as never, ws as never, `Bank Statement${name} - ${year}`.slice(0, 31));
  return wb;
}
