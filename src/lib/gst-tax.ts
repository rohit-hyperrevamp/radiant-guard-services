/**
 * Contract GST choice "Always IGST" (owner 24-Dec): the client is invoiced from Radiant's default GST registration
 * with IGST, even where Radiant is registered in the client's own state. The older 'csgst' / 'igst' values are
 * decided by state (imports saved 'igst' on contracts that must charge CGST + SGST).
 */
export const ALWAYS_IGST = "igst_always";

/** GST choice of an invoice covering several sites: "Always IGST" only when every site has it. */
export function sharedGstOption(options: (string | null | undefined)[]): string | null {
  return options.length > 0 && options.every((o) => o === ALWAYS_IGST) ? ALWAYS_IGST : null;
}

/** Contract opt-out leaves the existing state-based GST split unchanged. */
export function taxSplit(taxableValue: number, intraState: boolean, gstOption?: string | null) {
  const enabled = gstOption !== "none";
  if (gstOption === ALWAYS_IGST) intraState = false;
  const round = (value: number) => Math.round(value * 100) / 100;
  const cgst = enabled && intraState ? round(taxableValue * 0.09) : 0;
  const sgst = enabled && intraState ? round(taxableValue * 0.09) : 0;
  const igst = enabled && !intraState ? round(taxableValue * 0.18) : 0;
  return { cgst, sgst, igst, total: round(cgst + sgst + igst) };
}

export function finalInvoiceTax(lines: { taxableValue: number; gstOption?: string | null }[], intraState: boolean) {
  return Math.round(lines.reduce((sum, line) => sum + taxSplit(line.taxableValue, intraState, line.gstOption).total, 0) * 100) / 100;
}

/** State names compared the way the invoice detail page does ("Tamil Nadu" = "TamilNadu"). */
export function normalizeState(value: string | null | undefined) {
  return String(value ?? "").trim().toLowerCase().replace(/[^a-z]/g, "");
}

/**
 * Supplier (company) state for one invoice, exactly as the invoice detail page
 * resolves it: the matched GST billing branch, else org_settings.company_state.
 */
export function invoiceCompanyState(branchStateName: string | null | undefined, orgCompanyState: string | null | undefined) {
  return String(branchStateName || orgCompanyState || "Maharashtra").trim();
}

/** CGST+SGST when the site's billing state is the supplier state, else IGST; a contract on "Always IGST" is never CGST+SGST. */
export function isIntraStateSupply(billingState: string | null | undefined, companyState: string | null | undefined, gstOption?: string | null) {
  if (gstOption === ALWAYS_IGST) return false;
  return normalizeState(billingState) === normalizeState(companyState);
}

/**
 * The payable total of an invoice: a whole rupee, with the paise shown on its own "Rounding Off" line, as the
 * accounts team issues every invoice (owner 1-Jan-2027). Only this last total is rounded: rates, lines, taxable value and GST stay exact.
 */
export function finalInvoiceGrandTotal(taxableValue: number, taxTotal: number) {
  return Math.round(Math.round((taxableValue + taxTotal) * 100) / 100);
}

/** "2026-12-31" → "31-Dec-26", the date style of the printed invoice. */
export function invoiceDateLabel(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1];
  return month && d ? `${d}-${month}-${y.slice(2)}` : iso;
}

/** Today's calendar date in India (IST, UTC+05:30) as YYYY-MM-DD — never the UTC date. */
export function istDateISO(now: Date = new Date()) {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
