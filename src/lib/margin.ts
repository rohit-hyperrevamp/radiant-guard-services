/**
 * The one margin percentage (owner 27-Dec): profit ÷ OUR COST, so it reads like the management fee in
 * the contract (a 7% fee shows 7%), and anything billed but not spent raises it. Cost = invoice − profit
 * (earned pay + employer contributions + reliever). Every screen and export uses this — never profit ÷ invoice.
 */
export function marginOnCost(invoice: number, profit: number): number | null {
  const cost = invoice - profit;
  if (!(invoice > 0) || !(cost > 0)) return null;
  return (profit / cost) * 100;
}

/** "7%", "6.8%", "—": one decimal, none when it is a whole number. */
export function fmtMargin(pct: number | null | undefined): string {
  if (pct == null || !Number.isFinite(pct)) return "—";
  const n = Math.round(pct * 10) / 10;
  return `${n === 0 ? 0 : n}%`;
}
