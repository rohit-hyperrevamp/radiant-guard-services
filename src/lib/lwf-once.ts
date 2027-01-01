// Labour Welfare Fund is paid once per person per month, however many clients he works at (owner, 1-Jan-2027).
// The database names the one client that takes each share (`lwf_month_sites`); every other client charges none.
import { supabase } from "@/integrations/supabase/client";
import { isPreviousPeriodLine } from "./statutory-heads";
import type { WageComputation } from "./payroll-calc";

export const LWF_LINE_RE = /\blwf\b|labou?r\s*welfare/i;

/** The client that takes the staff share and the client that takes Radiant's share (null = no client charges it). */
export type LwfSites = { employee: string | null; employer: string | null };

/** People with duties at two or more clients this month; anyone not in the map is charged as usual. Throws; never guesses. */
export async function fetchLwfSites(candidateIds: string[], periodEnd: string, db: typeof supabase = supabase): Promise<Map<string, LwfSites>> {
  const ids = Array.from(new Set(candidateIds.filter(Boolean)));
  const chunks: string[][] = [];
  // One answer row per person: 900 stays under the API's 1,000-row page.
  for (let i = 0; i < ids.length; i += 900) chunks.push(ids.slice(i, i + 900));
  const out = new Map<string, LwfSites>();
  for (const chunk of chunks) {
    const { data, error } = await db.rpc("lwf_month_sites" as never, { _cands: chunk, _month: `${periodEnd.slice(0, 7)}-01` } as never);
    if (error) throw new Error(`Labour Welfare Fund at other clients could not be read: ${error.message}`);
    for (const r of (data ?? []) as unknown as { candidate_id: string; ee_unit: string | null; er_unit: string | null }[])
      out.set(r.candidate_id, { employee: r.ee_unit, employer: r.er_unit });
  }
  return out;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** Takes LWF off a payslip when another client takes it this month. Arrears of an earlier month stay. */
export function keepLwfOnce(wages: WageComputation, sites: LwfSites | undefined, unitId: string): { wages: WageComputation; notes: string[] } {
  if (!sites) return { wages, notes: [] };
  const notes: string[] = [];
  const strip = <T extends { name: string; amount: number }>(lines: T[], site: string | null): T[] =>
    !site || site === unitId ? lines : lines.map((l) => {
      if (!(l.amount > 0) || !LWF_LINE_RE.test(l.name) || isPreviousPeriodLine(l.name)) return l;
      notes.push(`${l.name}: taken once a month, at the other client.`);
      return { ...l, amount: 0 };
    });
  const deductions = strip(wages.deductions, sites.employee);
  const employerContributions = strip(wages.employerContributions, sites.employer);
  if (!notes.length) return { wages, notes };
  const totalDeductions = cents(deductions.reduce((n, l) => n + (Number(l.amount) || 0), 0));
  const totalEmployerContributions = cents(employerContributions.reduce((n, l) => n + (Number(l.amount) || 0), 0));
  return {
    notes,
    wages: {
      ...wages, deductions, employerContributions, totalDeductions, totalEmployerContributions,
      netPay: Math.max(0, cents(wages.earnedGross - totalDeductions)),
      employerCost: cents(wages.earnedGross + totalEmployerContributions),
    },
  };
}
