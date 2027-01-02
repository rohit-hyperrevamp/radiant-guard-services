/**
 * Monthly statutory filing helpers — one place for "what is due, by when, and what file to upload".
 *
 * Source of every amount: the payroll snapshot posted when a site's payroll is Processed
 * (payroll_run_snapshots). Nothing here recalculates pay; wage bases are read back from the
 * posted contribution (EPF 12%, ESIC 0.75% / 3.25%) so the file always matches what was deducted.
 */
import { isPreviousPeriodLine, statutoryHead } from "@/lib/statutory-heads";

/** Statutory rates and ceilings used only to read wage bases back from posted amounts. */
export const EPF_EE_RATE = 0.12;
export const EPS_RATE = 0.0833;
/** Highest monthly wage pension (EPS) and EDLI are counted on: ₹15,000, raised to ₹25,000 from 17-Sep-2026 (S.O. 5109(E)). */
export const epsWageCeiling = (ym: string) => (ym >= "2026-09" ? 25000 : 15000);
/** No pension share once a member is 58 (the whole employer share then goes to PF), or when EPS is switched off for him. */
export function epsStopped(ym: string, p: { dob?: string | null; epsOff?: boolean } | null | undefined): boolean {
  if (p?.epsOff) return true;
  if (!/^\d{4}-\d\d-\d\d/.test(p?.dob ?? "")) return false;
  const dob = p!.dob!;
  return `${Number(dob.slice(0, 4)) + 58}${dob.slice(4, 10)}` <= `${ym}-${String(daysInMonth(ym)).padStart(2, "0")}`;
}
export const ESIC_EE_RATE = 0.0075;
export const ESIC_ER_RATE = 0.0325;

export type FilingHead = "epf" | "esic" | "pt" | "lwf" | "levy";

/** Months (1-12) in which Maharashtra LWF is deducted (June and December wages). */
export const LWF_DEDUCTION_MONTHS_MH = [6, 12];

function nextMonth(ym: string): { y: number; m: number } {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 };
}
const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export function daysInMonth(ym: string): number {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * Due date (ISO) for paying a month's contribution, or null when it depends on the state.
 * EPF and ESIC: 15th of the following month (EPF Scheme para 38, ESI (Central) Regulations 31).
 * LWF (Maharashtra): June wages by 15 July, December wages by 15 January; other months nothing is due.
 */
export function filingDueDate(head: FilingHead, ym: string): string | null {
  const n = nextMonth(ym);
  if (head === "epf" || head === "esic") return iso(n.y, n.m, 15);
  if (head === "lwf") {
    const m = Number(ym.slice(5, 7));
    return LWF_DEDUCTION_MONTHS_MH.includes(m) ? iso(n.y, n.m, 15) : null;
  }
  return null;
}

export type SnapshotLine = { name?: string | null; amount?: number | string | null };
export type FilingSnapshot = {
  /** Payroll run and payslip version: an amended payroll saves a new version beside the old one. */
  payroll_run_id?: string;
  version?: number | null;
  candidate_id: string;
  paid_days: number | null;
  /** Extra Duty inside paid_days: not a worked day for the ECR's non-contributing (NCP) days. */
  ed_days?: number | null;
  gross: number | null;
  deductions: SnapshotLine[] | null;
  employer_contributions: SnapshotLine[] | null;
};
export type FilingPerson = {
  id: string;
  full_name: string | null;
  employee_code: string | null;
  uan: string | null;
  esic_number: string | null;
  /** Date of birth and the profile's EPS switch decide whether a pension share is due. */
  dob?: string | null;
  epsOff?: boolean;
};

/** Only the latest version of each payslip counts, or an amended month is filed twice. */
export function latestPayslips<T extends FilingSnapshot>(snaps: T[]): T[] {
  const last = new Map<string, T>();
  snaps.forEach((s, i) => {
    const key = s.payroll_run_id ? `${s.payroll_run_id}:${s.candidate_id}` : `row:${i}`;
    const prev = last.get(key);
    if (!prev || (s.version ?? 0) > (prev.version ?? 0)) last.set(key, s);
  });
  return [...last.values()];
}

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Sum of lines that are this head's statutory contribution (admin/EDLI charges excluded for EPF). */
export function headAmount(lines: SnapshotLine[] | null | undefined, head: FilingHead): number {
  let total = 0;
  for (const l of lines ?? []) {
    const name = String(l.name ?? "");
    if (statutoryHead(name) !== head || isPreviousPeriodLine(name)) continue;
    if (head === "epf" && /\badmin|\bedli\b|\beps\b/i.test(name)) continue;
    total += num(l.amount);
  }
  return Math.round(total * 100) / 100;
}

export type EcrRow = {
  candidateId: string;
  uan: string;
  name: string;
  employeeCode: string;
  grossWages: number;
  epfWages: number;
  epsWages: number;
  edliWages: number;
  eeShare: number;
  epsShare: number;
  erShare: number;
  ncpDays: number;
  problems: string[];
};

/**
 * One ECR line per person (several sites in the month are added together, as the EPFO portal
 * expects one row per UAN). EPF wages = posted employee share ÷ 12%; EPS wages up to that month's limit, none from age 58;
 * EPS 8.33% and employer difference = employee share − EPS. Amounts exact to the paisa (owner 20-Dec: no automatic rounding).
 */
/** A rehired person has a new employee ID but the same UAN / IP number: one line for both. */
const samePerson = (people: Map<string, FilingPerson>, field: "uan" | "esic_number") => {
  const first = new Map<string, string>();
  return (id: string) => {
    const no = String(people.get(id)?.[field] ?? "").replace(/\D/g, "");
    if (no.length < 10) return id;
    const other = first.get(no);
    if (!other) {
      first.set(no, id);
      return id;
    }
    // Two different people typed with one number stay two lines, so the mistake is seen.
    const a = people.get(id)!, b = people.get(other)!;
    const name = (p: FilingPerson) => (p.full_name ?? "").toLowerCase().replace(/[^a-z]/g, "");
    return name(a) === name(b) || (!!a.dob && a.dob === b.dob) ? other : id;
  };
};
const paise = (n: number) => Math.round(n * 100) / 100;

export function buildEcrRows(ym: string, snaps: FilingSnapshot[], people: Map<string, FilingPerson>): EcrRow[] {
  const byPerson = new Map<string, { gross: number; ee: number; days: number }>();
  const keyOf = samePerson(people, "uan");
  for (const s of latestPayslips(snaps)) {
    const key = keyOf(s.candidate_id);
    const ee = headAmount(s.deductions, "epf");
    if (ee <= 0) continue;
    const cur = byPerson.get(key) ?? { gross: 0, ee: 0, days: 0 };
    cur.gross += num(s.gross);
    cur.ee += ee;
    cur.days += Math.max(0, num(s.paid_days) - num(s.ed_days));
    byPerson.set(key, cur);
  }
  const month = daysInMonth(ym);
  const rows: EcrRow[] = [];
  for (const [id, v] of byPerson) {
    const p = people.get(id);
    const eeShare = paise(v.ee);
    const epfWages = paise(v.ee / EPF_EE_RATE);
    const edliWages = Math.min(epfWages, epsWageCeiling(ym));
    const epsWages = epsStopped(ym, p) ? 0 : edliWages;
    const epsShare = paise(epsWages * EPS_RATE);
    const problems: string[] = [];
    const uan = (p?.uan ?? "").replace(/\D/g, "");
    if (!uan) problems.push("UAN missing");
    else if (uan.length !== 12) problems.push("UAN is not 12 digits");
    rows.push({
      candidateId: id,
      uan,
      name: (p?.full_name ?? "").trim().toUpperCase(),
      employeeCode: p?.employee_code ?? "",
      grossWages: paise(Math.max(v.gross, epfWages)),
      epfWages,
      epsWages,
      edliWages,
      eeShare,
      epsShare,
      erShare: Math.max(0, paise(eeShare - epsShare)),
      ncpDays: Math.max(0, Math.round(month - Math.min(month, v.days))),
      problems,
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Whole rupees for the EPFO upload (owner 27-Dec: on by default, switch beside the ECR button).
 * Only this file is rounded; payslips, ledgers and totals stay exact. The employer difference is
 * taken from the rounded shares, so the two employer parts still add up to the employee share.
 */
export function roundEcrRows(rows: EcrRow[]): EcrRow[] {
  // Clear float dust first, so 1249.4999999 (really 1249.50) goes up like the portal expects.
  const rupee = (n: number) => Math.round(paise(n));
  return rows.map((r) => {
    const eeShare = rupee(r.eeShare);
    const epsShare = rupee(r.epsShare);
    return {
      ...r,
      grossWages: rupee(r.grossWages),
      epfWages: rupee(r.epfWages),
      epsWages: rupee(r.epsWages),
      edliWages: rupee(r.edliWages),
      eeShare,
      epsShare,
      erShare: Math.max(0, eeShare - epsShare),
    };
  });
}

/** EPFO ECR 2.0 text: fields joined by #~#, one member per line, no header. */
export function ecrText(rows: EcrRow[]): string {
  return rows
    .filter((r) => r.problems.length === 0)
    .map((r) =>
      [r.uan, r.name, r.grossWages, r.epfWages, r.epsWages, r.edliWages, r.eeShare, r.epsShare, r.erShare, r.ncpDays, 0].join("#~#"),
    )
    .join("\n");
}

export type EsicRow = {
  candidateId: string;
  ipNumber: string;
  name: string;
  employeeCode: string;
  days: number;
  wages: number;
  eeShare: number;
  erShare: number;
  problems: string[];
};

/**
 * ESIC monthly contribution rows (the portal's upload: IP number, IP name, days, wages).
 * Wages are read back from the posted employer share (3.25%), which exists even when the
 * employee share is exempt for low daily wages.
 */
export function buildEsicRows(snaps: FilingSnapshot[], people: Map<string, FilingPerson>): EsicRow[] {
  const byPerson = new Map<string, { ee: number; er: number; days: number }>();
  const keyOf = samePerson(people, "esic_number");
  for (const s of latestPayslips(snaps)) {
    const key = keyOf(s.candidate_id);
    const ee = headAmount(s.deductions, "esic");
    const er = headAmount(s.employer_contributions, "esic");
    if (ee <= 0 && er <= 0) continue;
    const cur = byPerson.get(key) ?? { ee: 0, er: 0, days: 0 };
    cur.ee += ee;
    cur.er += er;
    // Days on duty, without Extra Duty (as in the PF file): a person never has more days than the month.
    cur.days += Math.max(0, num(s.paid_days) - num(s.ed_days));
    byPerson.set(key, cur);
  }
  const rows: EsicRow[] = [];
  for (const [id, v] of byPerson) {
    const p = people.get(id);
    const ip = (p?.esic_number ?? "").replace(/\D/g, "");
    const problems: string[] = [];
    if (!ip) problems.push("ESIC IP number missing");
    else if (ip.length !== 10) problems.push("IP number is not 10 digits");
    const wages = v.er > 0 ? v.er / ESIC_ER_RATE : v.ee / ESIC_EE_RATE;
    rows.push({
      candidateId: id,
      ipNumber: ip,
      name: (p?.full_name ?? "").trim().toUpperCase(),
      employeeCode: p?.employee_code ?? "",
      days: Math.min(31, Math.round(v.days)),
      wages: paise(wages),
      eeShare: Math.round(v.ee * 100) / 100,
      erShare: Math.round(v.er * 100) / 100,
      problems,
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
