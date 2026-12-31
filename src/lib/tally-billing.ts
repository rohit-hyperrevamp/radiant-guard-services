import type { CellObject } from "xlsx-js-style";
import { isIntraStateSupply } from "@/lib/gst-tax";
import { misBranchName } from "@/lib/guard-mis";
import { saveWorkbook } from "@/lib/save-file";

// Shared Tally billing-file export. Used by the per-invoice export on the
// invoice detail page and the combined multi-invoice export on the invoice
// charter. Tally needs a strict column set — do not reorder or rename.

export const TALLY_BILLING_HEADERS = [
  "Vch No.", "Vch Type", "Date", "GST Registration", "Bill to Place", "Ship to Place", "Reference No.",
  "Delivery Note No", "Delivery Note Date", "Order No", "Order Date", "Party Name", "Ledger Group",
  "Registration Type", "GSTIN No", "Country", "State", "Pincode", "Address 1", "Address 2", "Address 3",
  "Cost Center", "Cost Center Amt", "Sales Ledger", "Item Name", "Stock Group", "Unit", "Maintain Batches",
  "Applicable From", "HSN Description", "HSN", "IGST Rate", "CGST Rate", "SGST Rate", "CESS Rate",
  "Tracking No", "Order No ", "Order Due Date", "Godown", "Batch", "Qty ", "Incluse", "Rate", "Amt",
  "Additional Ledger", "Amount", "CGST Ledger", "CGST Amt", "SGST Ledger", "SGST Amt", "IGST Ledger",
  "IGST Amt", "CESS Ledger", "CESS Amt", "Total", "Narration", "TALLYIMPORTSTATUS",
] as const;

export type TallyBillingParty = {
  code?: string | null;
  name?: string | null;
  /** Set once the site carries the client's real invoice name: Tally then uses that name alone. */
  real_name_source?: string | null;
  customer_name?: string | null;
  gstin?: string | null;
  billing_state?: string | null;
  billing_address1?: string | null;
  billing_address2?: string | null;
  billing_city?: string | null;
  billing_district?: string | null;
  billing_pincode?: string | null;
  billing_country?: string | null;
  customer?: {
    billing_state?: string | null;
    billing_address1?: string | null;
    billing_address2?: string | null;
    billing_city?: string | null;
    billing_district?: string | null;
    billing_pincode?: string | null;
    billing_country?: string | null;
  } | null;
};

export type TallyBillingLine = {
  /** Billable quantity (days/duties, or 1 for lumpsum). */
  qty: number;
  /** Per-quantity rate. */
  rate: number;
  /** Taxable amount for the line. */
  amount: number;
  /** Contracted monthly rate behind the line (for the item name). */
  monthly: number;
  /** Item name override (configured extra charges print their own description). */
  itemName?: string;
  /** Role line: prints "Branch_ Security Guard (12 Hours Duty, Head Count-01)", one row per branch and role. */
  branch?: string;
  designation?: string;
  shiftHours?: number | null;
  /** People on the contract for this role and duty length. */
  headCount?: number | null;
  /** The invoice line kind ("P Days", "Extra Duty" …) and its billing unit ("Duty" / "hrs"). */
  kind?: string;
  unitLabel?: string;
};

export type TallyExtraCharge = { description: string; amount: number };

/** Radiant's own ledger names in Tally, state by state (from the accounts team's billing file, Dec 2026). */
const STATE_LEDGERS: Record<string, { short: string; cgst: string; sgst: string }> = {
  gujarat: { short: "Guj", cgst: "GUJARAT CGST @ 9%", sgst: "GUJARAT SGST @ 9%" },
  karnataka: { short: "Kart", cgst: "Karnataka CGST @ 9%", sgst: "Karnataka SGST @ 9%" },
};
const IGST_LEDGER = "Integrated GST @ 18%";

const two = (n: number) => String(n).padStart(2, "0");
/** "Akola Parivar Colony GL_ Security Guard (12 Hours Duty, Head Count-01)" */
export function tallyItemName(line: Pick<TallyBillingLine, "branch" | "designation" | "shiftHours" | "headCount" | "kind">, ot = false): string {
  const extra = ot || /extra|double|\bot\b/i.test(line.kind ?? "");
  const facts = [
    line.shiftHours ? `${two(line.shiftHours)} Hours Duty` : "",
    !extra && line.headCount ? `Head Count-${two(line.headCount)}` : "",
  ].filter(Boolean).join(", ");
  return `${line.branch ? `${line.branch}_ ` : ""}${line.designation}${extra ? " OT" : ""}${facts ? ` (${facts})` : ""}`;
}

/** Guards of one branch on the same role and rate are one Tally row; quantities and amounts are added up exactly. */
function mergeRoleLines(lines: TallyBillingLine[], ot: boolean): TallyBillingLine[] {
  const out: TallyBillingLine[] = [];
  const at = new Map<string, TallyBillingLine>();
  for (const l of lines) {
    if (!l.designation || l.itemName) { out.push(l); continue; }
    const itemName = tallyItemName(l, ot);
    const key = `${itemName}|${l.unitLabel ?? ""}|${l.rate.toFixed(4)}`;
    const have = at.get(key);
    if (have) { have.qty = Math.round((have.qty + l.qty) * 1e4) / 1e4; have.amount = r2(have.amount + r2(l.amount)); continue; }
    const row = { ...l, itemName, amount: r2(l.amount) };
    at.set(key, row); out.push(row);
  }
  return out;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

const MONTH_ABBR = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

function fmtPretty(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${String(d).padStart(2, "0")} ${months[m - 1].slice(0, 3)} ${y}`;
}

export function tallyVoucherNo(unitCode: string, periodStart: string) {
  const [ys, ms] = periodStart.split("-").map(Number);
  const fyStart = ms >= 4 ? ys : ys - 1;
  const fyEnd = fyStart + 1;
  return `${MONTH_ABBR[ms - 1]}${String(fyStart).slice(2)}-${String(fyEnd).slice(2)}${(unitCode || "").toUpperCase()}`;
}

export function buildTallyVoucherRows(args: {
  unit: TallyBillingParty;
  companyState: string;
  periodStart: string;
  periodEnd: string;
  serviceTypeName: string;
  lines: TallyBillingLine[];
  gstOption?: string | null;
  /** The invoice's own CGST/SGST-vs-IGST decision; when omitted it is derived
   *  exactly as the invoice page does (site billing_state vs company state, normalised). */
  intraState?: boolean;
  /** Enabled configured extra charges printed on the invoice (billed as their own lines). */
  extraCharges?: TallyExtraCharge[];
  /** Printed (rounded) grand total. When given, a "Round Off" additional ledger
   *  on the last row brings the voucher total to exactly this amount. */
  grandTotal?: number;
  /** Round the voucher to whole rupees (like the printed grand total) when the
   *  exact printed total isn't at hand. */
  roundToRupee?: boolean;
  /** One voucher for several sites (invoice bundle): the final invoice number and the party as invoiced. */
  voucherNo?: string;
  partyName?: string;
  /** Invoice date once issued; else the period end. */
  voucherDate?: string | null;
  /** Separate OT invoice: item names say OT. */
  ot?: boolean;
  /** "Regular" / "Additional" / "OT" in front of the narration. */
  narrationPrefix?: string;
}): Record<string, unknown>[] {
  const { unit, companyState, periodStart, periodEnd } = args;
  // The accounts team books guards under "Security": Sale Security Charges …, Security Services.
  const serviceTypeName = /^security guards?$/i.test(args.serviceTypeName.trim()) ? "Security" : args.serviceTypeName;
  const lines: TallyBillingLine[] = [
    ...mergeRoleLines(args.lines, !!args.ot),
    ...(args.extraCharges ?? [])
      .filter((c) => (Number(c.amount) || 0) !== 0)
      .map((c) => ({ qty: 1, rate: c.amount, amount: c.amount, monthly: 0, itemName: c.description })),
  ];
  const COMPANY_STATE = companyState;
  const ledgers = STATE_LEDGERS[companyState.trim().toLowerCase()] ?? { short: companyState.slice(0, 4), cgst: `${companyState} CGST`, sgst: `${companyState} SGST` };
  const COMPANY_STATE_SHORT = ledgers.short;

  const billingState = unit.billing_state || unit.customer?.billing_state || "";
  // Same rule as the invoice detail page: the site's own billing_state, normalised
  // ("Tamil Nadu" = "TamilNadu"), against the supplier state.
  const isIntraState = args.intraState ?? isIntraStateSupply(unit.billing_state, COMPANY_STATE, args.gstOption);
  const gstEnabled = args.gstOption !== "none";
  const gstRate = gstEnabled ? 18 : 0;
  const cgstRate = gstEnabled && isIntraState ? 9 : 0;
  const sgstRate = gstEnabled && isIntraState ? 9 : 0;
  const igstRate = gstEnabled && !isIntraState ? gstRate : 0;
  const salesLedger = !gstEnabled
    ? `Sale ${serviceTypeName} Charges ${COMPANY_STATE_SHORT} No GST`
    : isIntraState
    ? `Sale ${serviceTypeName} Charges ${COMPANY_STATE_SHORT} SGST/CGST ${gstRate}%`
    : `Sale ${serviceTypeName} Charges ${COMPANY_STATE_SHORT} IGST ${gstRate}%`;

  const vchNo = args.voucherNo || tallyVoucherNo(unit.code ?? "", periodStart);
  const vchDate = args.voucherDate || periodEnd;
  const partyName = args.partyName || (unit.real_name_source && unit.name ? unit.name : `${unit.customer_name || ""}, ${unit.name || unit.code || ""}`.trim());

  const addr1 = unit.billing_address1 || unit.customer?.billing_address1 || "";
  const addr2 = unit.billing_address2 || unit.customer?.billing_address2 || "";
  const addr3Parts = [
    unit.billing_city || unit.customer?.billing_city,
    unit.billing_district || unit.customer?.billing_district,
    unit.billing_pincode || unit.customer?.billing_pincode,
  ].filter((x): x is string => !!x);
  // The city line of an invoice address may already end in the pincode.
  const addr3 = addr3Parts.filter((x, i) => i === 0 || !addr3Parts[0].includes(x)).join(", ");
  const pincode = unit.billing_pincode || unit.customer?.billing_pincode || "";
  const country = unit.billing_country || unit.customer?.billing_country || "India";

  const rows = lines.map((line) => {
    const amt = Math.round(line.amount * 100) / 100;
    const cgstAmt = Math.round(amt * (cgstRate / 100) * 100) / 100;
    const sgstAmt = Math.round(amt * (sgstRate / 100) * 100) / 100;
    const igstAmt = Math.round(amt * (igstRate / 100) * 100) / 100;
    const total = Math.round((amt + cgstAmt + sgstAmt + igstAmt) * 100) / 100;
    return {
      "Vch No.": vchNo,
      "Vch Type": `Sales ${COMPANY_STATE}`,
      "Date": vchDate,
      "GST Registration": `${COMPANY_STATE} Registration`,
      "Bill to Place": "",
      "Ship to Place": "",
      "Reference No.": vchNo,
      "Delivery Note No": "",
      "Delivery Note Date": "",
      "Order No": "",
      "Order Date": "",
      "Party Name": partyName,
      "Ledger Group": "Sundry Debtors",
      "Registration Type": "Regular",
      "GSTIN No": unit.gstin || "",
      "Country": country,
      "State": billingState,
      "Pincode": pincode,
      "Address 1": addr1,
      "Address 2": addr2,
      "Address 3": addr3,
      "Cost Center": COMPANY_STATE,
      "Cost Center Amt": "",
      "Sales Ledger": salesLedger,
      "Item Name": line.itemName || `${serviceTypeName} @${line.monthly.toFixed(2)} Per Month`,
      "Stock Group": "Primary",
      "Unit": /^h/i.test(line.unitLabel ?? "") ? "Hrs" : "Duty",
      "Maintain Batches": "Yes",
      "Applicable From": "01-Jul-2017",
      "HSN Description": `${serviceTypeName} Services`,
      "HSN": 998525,
      "IGST Rate": igstRate,
      "CGST Rate": cgstRate,
      "SGST Rate": sgstRate,
      "CESS Rate": "",
      "Tracking No": "",
      "Order No ": "",
      "Order Due Date": "",
      "Godown": "",
      "Batch": "",
      "Qty ": line.qty,
      "Incluse": "",
      "Rate": Math.round(line.rate * 1000000) / 1000000,
      "Amt": amt,
      "Additional Ledger": "",
      "Amount": "",
      "CGST Ledger": gstEnabled && isIntraState ? ledgers.cgst : "",
      "CGST Amt": gstEnabled && isIntraState ? cgstAmt : "",
      "SGST Ledger": gstEnabled && isIntraState ? ledgers.sgst : "",
      "SGST Amt": gstEnabled && isIntraState ? sgstAmt : "",
      "IGST Ledger": gstEnabled && !isIntraState ? IGST_LEDGER : "",
      "IGST Amt": gstEnabled && !isIntraState ? igstAmt : "",
      "CESS Ledger": "",
      "CESS Amt": "",
      "Total": total,
      "Narration": `${args.narrationPrefix ? `${args.narrationPrefix} ` : ""}${fmtPretty(periodStart)} To ${fmtPretty(periodEnd)} Invoice`,
      "TALLYIMPORTSTATUS": "",
    } satisfies Record<string, unknown>;
  });
  if ((args.grandTotal != null || args.roundToRupee) && rows.length > 0) {
    const voucherTotal = r2(rows.reduce((sum, row) => sum + (Number(row["Total"]) || 0), 0));
    let roundOff = r2((args.grandTotal ?? Math.round(voucherTotal)) - voucherTotal);
    // Never hide a real pricing difference inside round-off: beyond ₹1 fall back
    // to plain rupee rounding of the voucher itself.
    if (Math.abs(roundOff) > 1) roundOff = r2(Math.round(voucherTotal) - voucherTotal);
    if (roundOff !== 0) {
      const last = rows[rows.length - 1] as Record<string, unknown>;
      last["Additional Ledger"] = "Round Off";
      last["Amount"] = roundOff;
      last["Total"] = r2((Number(last["Total"]) || 0) + roundOff);
    }
  }
  return rows;
}

/** Column widths, header colours and number formats of the accounts team's Tally billing file. */
const WIDTHS = [20.3, 17.4, 11.6, 24, 13, 14, 21, 18.3, 20.1, 10.3, 12.1, 35.6, 15.1, 19.3, 19.1, 9.3, 12.3, 9.3, 17, 12.9, 15.7, 12.6, 17.1, 40.4, 82, 13.6, 5.4, 18.6, 18, 17.9, 7.9, 10.9, 11.4, 11.3, 11, 13.6, 10.3, 16.7, 9.6, 6.9, 10.1, 8.4, 9.4, 14.4, 19.4, 9.1, 21.4, 11, 21.1, 10.9, 21.6, 13.7, 13.6, 10.6, 15.1, 44.7, 24.3];
const BLUE = "00B0F0", YELLOW = "FFFF00", PEACH = "F4B183";
const HEAD_FILL: Record<string, string> = {
  "Vch No.": PEACH, "Vch Type": PEACH, "Sales Ledger": PEACH, "Additional Ledger": PEACH,
  "Bill to Place": YELLOW, "Ship to Place": YELLOW, "Cost Center": YELLOW, "Cost Center Amt": YELLOW, "Incluse": YELLOW,
};
const CELL_FILL: Record<string, string> = { "Party Name": "7CEB99", "Qty ": "92D050" };
const CENTERED = new Set(["Pincode", "IGST Rate", "CGST Rate", "SGST Rate", "Qty ", "Incluse"]);
const MONEY = new Set(["Rate", "Amt", "Amount", "CGST Amt", "SGST Amt", "IGST Amt", "Total"]);
const TAX_RATES = new Set(["IGST Rate", "CGST Rate", "SGST Rate"]);
const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

/** The "Sales" sheet in the accounts team's layout. An empty row object prints a blank line between vouchers. */
export function tallyBillingSheet(rows: Record<string, unknown>[]): Record<string, unknown> {
  const L = Object.fromEntries(TALLY_BILLING_HEADERS.map((h, i) => [h, colName(i)])) as Record<string, string>;
  const line = { style: "thin", color: { rgb: "000000" } };
  const border = { left: line, right: line, top: line, bottom: line };
  const ws: Record<string, unknown> = {};
  TALLY_BILLING_HEADERS.forEach((h, i) => {
    ws[`${colName(i)}1`] = { t: "s", v: h === "Order No " ? "Order No" : h, s: {
      font: { name: "Cambria", sz: 11, bold: true, color: { rgb: "171616" } }, alignment: { horizontal: "center", vertical: "center" },
      border, fill: { patternType: "solid", fgColor: { rgb: HEAD_FILL[h] ?? BLUE } },
    } };
  });
  rows.forEach((row, n) => {
    const r = n + 2;
    const blank = !Object.keys(row).length;
    const num = (k: string) => Number(row[k]) || 0;
    // Working formulas like the accounts file; a formula is written only when it gives exactly the invoice's amount.
    const formula: Record<string, string> = {};
    if (!blank) {
      if (Math.abs(r2(num("Rate") * num("Qty ")) - num("Amt")) < 0.001) formula["Amt"] = `ROUND(${L["Rate"]}${r}*${L["Qty "]}${r},2)`;
      for (const t of ["CGST", "SGST", "IGST"]) if (num(`${t} Amt`)) formula[`${t} Amt`] = `ROUND(${L["Amt"]}${r}*${num(`${t} Rate`)}%,2)`;
      formula["Total"] = ["Amt", "Amount", "CGST Amt", "SGST Amt", "IGST Amt"].filter((k) => num(k)).map((k) => `${L[k]}${r}`).join("+");
    }
    TALLY_BILLING_HEADERS.forEach((h, i) => {
      let v = row[h] ?? "";
      if (TAX_RATES.has(h) && !v) v = "";
      if (h === "Pincode" && /^\d{6}$/.test(String(v))) v = Number(v);
      const cell: CellObject = typeof v === "number" ? { t: "n", v } : { t: "s", v: String(v) };
      const iso = h === "Date" ? /^(\d{4})-(\d\d)-(\d\d)/.exec(String(v)) : null;
      if (iso) { cell.t = "n"; cell.v = Date.UTC(+iso[1], +iso[2] - 1, +iso[3]) / 86400000 + 25569; cell.z = "dd/mm/yyyy"; }
      if (MONEY.has(h) && cell.t === "n") cell.z = "0.00";
      if (formula[h] && cell.t === "n") cell.f = formula[h];
      const fill = blank ? undefined : CELL_FILL[h];
      cell.s = {
        font: { name: "Cambria", sz: 11, bold: h === "Total", color: { rgb: "171616" } },
        alignment: { vertical: "center", ...(CENTERED.has(h) ? { horizontal: "center" } : h === "Amt" ? { horizontal: "right" } : {}) },
        border, ...(fill ? { fill: { patternType: "solid", fgColor: { rgb: fill } } } : {}),
      };
      ws[`${colName(i)}${r}`] = cell;
    });
  });
  ws["!ref"] = `A1:${colName(TALLY_BILLING_HEADERS.length - 1)}${rows.length + 1}`;
  ws["!cols"] = WIDTHS.map((wch) => ({ wch }));
  ws["!rows"] = [{ hpt: 27 }, ...rows.map(() => ({ hpt: 15.75 }))];
  return ws;
}

export async function writeTallyBillingXlsx(filename: string, rows: Record<string, unknown>[]) {
  const XLSX = await import("xlsx-js-style");
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, tallyBillingSheet(rows) as never, "Sales");
  await saveWorkbook(XLSX, wb, `${filename.replace(/[\\/:*?"<>|]+/g, "-")}.xlsx`);
}

/** Branch as written on Tally item names: the site name without the client's name in front. */
export const tallyBranchName = (siteName: string, client: string) => misBranchName(siteName, client);
