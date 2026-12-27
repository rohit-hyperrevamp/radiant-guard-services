/**
 * The one profit margin (owner 27-Dec): profit ÷ what we BILL the client, before GST. Real bill and real
 * cost, so a saving raises it and a loss lowers it. The contract's management fee (7% on our cost) is a
 * price, not the margin: the same rupees read 6.54% here. Every screen and export uses this.
 */
export function marginOnBill(invoice: number, profit: number): number | null {
  if (!(invoice > 0)) return null;
  return (profit / invoice) * 100;
}

/** Always two decimals ("6.54%"), so no two screens round it differently; "—" without an invoice. */
export function fmtMargin(pct: number | null | undefined): string {
  if (pct == null || !Number.isFinite(pct)) return "—";
  const s = pct.toFixed(2);
  return `${s === "-0.00" ? "0.00" : s}%`;
}
