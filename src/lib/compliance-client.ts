import { isPreviousPeriodLine, statutoryHead } from "./statutory-heads";

/**
 * Client-wise compliance for one month: which documents a client's sites need, worked out from
 * the processed payroll (who was paid, PF/ESIC deducted), new joiners, exits and women employees.
 * The contractor (Radiant) keeps these for every client under the contract-labour rules / labour
 * codes; the client asks for them at audit. Required ones are highlighted; everything else that can
 * be generated stays listed below.
 */
export type ClientMonthFacts = {
  people: number;
  female: number;
  joiners: number;
  exits: number;
  epfPeople: number;
  esicPeople: number;
};

export type ClientDoc = {
  key: string;
  title: string;
  why: string;
  required: boolean;
  /** registers = per-site monthly registers; statement = PF/ESIC/PT/LWF sheet; form = per-employee form. */
  kind: "registers" | "statement" | "form";
  formId?: string;
  /** For per-employee forms: who should get a copy (everyone at the sites unless narrowed). */
  people?: "all" | "joiners" | "exits" | "women";
};

const FORM_TITLES: Record<string, string> = {
  "compliance-02": "Form 23 — Leave with wages register",
  "compliance-03": "Form A — Maternity muster roll",
  "compliance-08": "Form III — Identity card",
  "compliance-09": "Form X — Employment card",
  "compliance-14": "Form XV — Wage slip (Maharashtra)",
  "compliance-16": "Form L — Women night-shift consent",
  "compliance-17": "Form O — Leave book",
  "compliance-22": "Form I — Employee register (Code on Wages)",
  "compliance-25": "Form V — Wage slip (Code on Wages)",
  "compliance-26": "Form VII — Nomination (Code on Wages)",
  "compliance-27": "Form XIII — Employee register (OSH Code)",
  "compliance-30": "Form XVI — Wage slip (OSH Code)",
  "compliance-31": "Form III — Nomination (Social Security Code)",
  "compliance-34": "Register of women employees",
  "compliance-35": "Form F — Gratuity nomination",
  "compliance-36": "Character & antecedent certificate",
  "compliance-37": "Employee ID card",
  "compliance-38": "Form XV — Service certificate",
  "compliance-40": "EPF Form 11 — Declaration",
  "compliance-41": "ESIC Form 37",
  "compliance-42": "Form Q — Appointment letter",
  "compliance-44": "Form XXVI — Appointment letter (Telangana)",
  "compliance-45": "PF Form 2 — Nomination",
};
export const clientFormTitle = (id: string) => FORM_TITLES[id] ?? id;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

export function clientComplianceDocs(f: ClientMonthFacts): ClientDoc[] {
  const out: ClientDoc[] = [];
  const req = new Set<string>();
  const form = (formId: string, why: string, required: boolean, people: ClientDoc["people"]) => {
    if (required) req.add(formId);
    out.push({ key: formId, formId, title: clientFormTitle(formId), why, required, kind: "form", people });
  };

  if (f.people > 0) {
    out.push({
      key: "registers", kind: "registers", required: true,
      title: "Monthly registers — muster roll, register of wages, wage slips, overtime, fines, deductions, advances",
      why: `Every site, every month: ${plural(f.people, "person", "people")} paid. Form numbers follow each site's state.`,
    });
  }
  if (f.epfPeople > 0 || f.esicPeople > 0) {
    out.push({
      key: "statement", kind: "statement", required: true,
      title: "PF / ESIC / PT / LWF statement for the client",
      why: `Per-person contributions from the processed payslips (PF ${f.epfPeople}, ESIC ${f.esicPeople}) — the proof clients ask for each month.`,
    });
  }
  if (f.joiners > 0) {
    const j = plural(f.joiners, "new joiner");
    form("compliance-09", `${j} this month — an employment card is due within 3 days of joining.`, true, "joiners");
    form("compliance-08", `${j} this month — identity card for the site.`, true, "joiners");
    if (f.epfPeople > 0) {
      form("compliance-40", `${j} and PF is deducted at these sites — PF declaration on joining.`, true, "joiners");
      form("compliance-45", `${j} and PF is deducted — PF nomination on joining.`, true, "joiners");
    }
  }
  if (f.exits > 0) form("compliance-38", `${plural(f.exits, "person", "people")} left this month — service certificate on leaving.`, true, "exits");
  if (f.female > 0) {
    const w = plural(f.female, "woman", "women");
    form("compliance-34", `${w} employed at these sites.`, true, "women");
    form("compliance-03", `${w} employed — maternity muster is kept wherever women work.`, true, "women");
  }

  // Everything else that can be generated per employee, for anyone who wants it.
  const others: [string, string, ClientDoc["people"]][] = [
    ["compliance-25", "Wage slip in the Code on Wages format (the monthly registers already include the state's wage slip).", "all"],
    ["compliance-30", "Wage slip in the OSH Code format.", "all"],
    ["compliance-14", "Maharashtra wage slip format.", "all"],
    ["compliance-22", "Employee register (Code on Wages).", "all"],
    ["compliance-27", "Employee register (OSH Code).", "all"],
    ["compliance-09", "Employment card for everyone at the sites.", "all"],
    ["compliance-08", "Identity card for everyone at the sites.", "all"],
    ["compliance-37", "Photo ID card format.", "all"],
    ["compliance-42", "Appointment letter (Form Q).", "all"],
    ["compliance-44", "Appointment letter — Telangana format.", "all"],
    ["compliance-40", "PF declaration.", "all"],
    ["compliance-45", "PF nomination.", "all"],
    ["compliance-41", "ESIC Form 37.", "all"],
    ["compliance-26", "Nomination (Code on Wages).", "all"],
    ["compliance-31", "Nomination (Social Security Code).", "all"],
    ["compliance-35", "Gratuity nomination.", "all"],
    ["compliance-02", "Leave with wages register.", "all"],
    ["compliance-17", "Leave book.", "all"],
    ["compliance-36", "Character & antecedent certificate.", "all"],
    ["compliance-38", "Service certificate.", "all"],
    ["compliance-16", "Only if women work night shifts.", "women"],
    ["compliance-34", "Register of women employees.", "women"],
    ["compliance-03", "Maternity muster roll.", "women"],
  ];
  const listed = new Set<string>();
  for (const [id, why, people] of others) {
    if (req.has(id) || listed.has(id)) continue;
    listed.add(id);
    out.push({ key: `other:${id}`, formId: id, title: clientFormTitle(id), why, required: false, kind: "form", people });
  }
  return out;
}

type Line = { name?: unknown; amount?: unknown };
const lines = (v: unknown): Line[] => (Array.isArray(v) ? (v as Line[]) : []);

/** One person's statutory amounts from a processed payslip (employee side = deductions, employer side = contributions). */
export function snapshotStatutory(snap: { deductions?: unknown; employer_contributions?: unknown }) {
  const t = { epfEe: 0, epfEr: 0, esicEe: 0, esicEr: 0, pt: 0, lwfEe: 0, lwfEr: 0 };
  for (const l of lines(snap.deductions)) {
    const a = Number(l.amount) || 0;
    const h = isPreviousPeriodLine(l.name) ? null : statutoryHead(String(l.name ?? ""));
    if (h === "epf") t.epfEe += a;
    else if (h === "esic") t.esicEe += a;
    else if (h === "pt") t.pt += a;
    else if (h === "lwf") t.lwfEe += a;
  }
  for (const l of lines(snap.employer_contributions)) {
    const a = Number(l.amount) || 0;
    const h = isPreviousPeriodLine(l.name) ? null : statutoryHead(String(l.name ?? ""));
    if (h === "epf") t.epfEr += a;
    else if (h === "esic") t.esicEr += a;
    else if (h === "lwf") t.lwfEr += a;
  }
  const r = (n: number) => Math.round(n * 100) / 100;
  return { epfEe: r(t.epfEe), epfEr: r(t.epfEr), esicEe: r(t.esicEe), esicEr: r(t.esicEr), pt: r(t.pt), lwfEe: r(t.lwfEe), lwfEr: r(t.lwfEr) };
}

/** Joined / left inside the payroll period (inclusive), from India calendar dates. */
export function inPeriod(date: string | null | undefined, start: string, end: string): boolean {
  if (!date) return false;
  const d = String(date).slice(0, 10);
  return d >= start && d <= end;
}
