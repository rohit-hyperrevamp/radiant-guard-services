/**
 * Client's final OT for one invoice period (owner 28-Dec, L&T): the client checks the month and sends back the OT
 * duties it accepts per site. Kept on the period contract in `client_contracts.invoice_client_ot`
 * ({"<period start>": {"duties": 22, "source": "…"}}) and applied to the INVOICE only: the saved attendance and the
 * guards' pay never change. No entry for the period = the invoice bills our own OT count.
 */
export type ClientFinalOt = { duties: number; source: string | null };
export type OtEntry = { candidate_id: string; entry_date: string; code?: string | null; ot_hours?: number | string | null };

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const otOf = (e: OtEntry) => Number(e.ot_hours) || 0;

export function clientFinalOtFor(value: unknown, periodStart: string | null | undefined): ClientFinalOt | null {
  if (!value || typeof value !== "object" || !periodStart) return null;
  const v = (value as Record<string, unknown>)[periodStart.slice(0, 10)];
  if (!v || typeof v !== "object") return null;
  const raw = (v as Record<string, unknown>).duties;
  const duties = Number(raw);
  if (raw == null || raw === "" || !Number.isFinite(duties) || duties < 0) return null;
  const source = (v as Record<string, unknown>).source;
  return { duties: r4(duties), source: typeof source === "string" && source.trim() ? source.trim() : null };
}

/**
 * Bring the OT duties (`ot_hours`, in duties) to the client's figure: extra duties come off the latest dates first;
 * missing ones go to the guard who already has the most OT (else the most days here), on his latest day.
 */
export function applyClientFinalOt<E extends OtEntry>(entries: E[], finalDuties: number): { entries: E[]; ours: number; changed: boolean } {
  const ours = r4(entries.reduce((a, e) => a + otOf(e), 0));
  let left = r4(ours - finalDuties);
  if (Math.abs(left) < 1e-6 || !entries.length) return { entries, ours, changed: false };
  const out = entries.map((e) => ({ ...e }));
  const latest = [...out].sort((a, b) => (a.entry_date < b.entry_date ? 1 : a.entry_date > b.entry_date ? -1 : a.candidate_id < b.candidate_id ? -1 : 1));
  if (left > 0) {
    for (const e of latest) {
      const take = Math.min(otOf(e), left);
      if (take <= 0) continue;
      e.ot_hours = r4(otOf(e) - take);
      left = r4(left - take);
      if (left <= 1e-6) break;
    }
  } else {
    const score = new Map<string, number>();
    for (const e of out) score.set(e.candidate_id, (score.get(e.candidate_id) ?? 0) + otOf(e) * 1000 + (String(e.code ?? "").trim() ? 1 : 0));
    const best = [...score].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
    const e = latest.find((x) => x.candidate_id === best)!;
    e.ot_hours = r4(otOf(e) - left);
  }
  return { entries: out, ours, changed: true };
}
