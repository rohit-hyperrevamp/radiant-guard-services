import { useCallback, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { escapeHtml, printDocument } from "@/lib/print-document";
import logo from "@/assets/radiant-logo-v2.png";

export type TaxInvoiceLine = {
  id: string;
  /** e.g. "Security Guard @ Rs. 151.87 Per Hour for 26 Days For 08 Hrs Duty" */
  description: string;
  hsnSac: string;
  quantityLabel: string;
  rate: number;
  per: string;
  amount: number;
  /** Wording of the invoice page on screen, when it differs from the printed document. */
  screen?: { description?: string; quantityLabel?: string };
};

export type TaxInvoiceData = {
  invoiceNumber: string;
  invoiceDate: string;
  periodLabel: string;
  company: {
    name: string;
    registeredAddress: string;
    corporateAddress: string;
    gstin: string;
    stateName: string;
    stateCode: string;
    cin: string;
    pan: string;
    email: string;
    phone: string;
    bankName: string;
    bankAccountNo: string;
    bankBranch: string;
    bankIfsc: string;
    supplierType: string;
    msmeUdyamNo: string;
    pfNumber: string;
    esicNumber: string;
    declaration: string;
    note: string;
  };
  party: {
    name: string;
    addressLines: string[];
    gstin: string;
    stateName: string;
    stateCode: string;
  };
  lines: TaxInvoiceLine[];
  totalQuantityLabel: string;
  taxableValue: number;
  gstEnabled?: boolean;
  cgstRate: number;
  sgstRate: number;
  cgst: number;
  sgst: number;
  igstRate: number;
  igst: number;
  roundingOff: number;
  grandTotal: number;
  /** Radiant's state for the tax line names ("Maharashtra CGST"); the company state when not given. */
  taxStateName?: string;
  /** Printed under "Tax Invoice", highlighted — e.g. "Arrears — rate revision" for a supplementary invoice. */
  banner?: string;
  /** Wording of the invoice page on screen, when it differs from the printed document. */
  screen?: { invoiceDate?: string; totalQuantityLabel?: string };
};

const n2 = (v: number) =>
  v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Indian-numbering words used for "Amount Chargeable (in words)". */
export function inrWords(value: number, withPaise = false): string {
  const neg = value < 0;
  const abs = Math.abs(value);
  const rupees = Math.floor(withPaise ? abs : Math.round(abs));
  const paise = Math.round((abs - Math.floor(abs)) * 100);
  const ones = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
  ];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x: number): string =>
    x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? ` ${ones[x % 10]}` : ""}`;
  const three = (x: number): string =>
    x >= 100 ? `${ones[Math.floor(x / 100)]} Hundred${x % 100 ? ` ${two(x % 100)}` : ""}` : two(x);
  const words = (x: number): string => {
    if (x === 0) return "Zero";
    const parts: string[] = [];
    const crore = Math.floor(x / 10000000);
    const lakh = Math.floor((x % 10000000) / 100000);
    const thousand = Math.floor((x % 100000) / 1000);
    const rest = x % 1000;
    if (crore) parts.push(`${three(crore)} Crore`);
    if (lakh) parts.push(`${three(lakh)} Lakh`);
    if (thousand) parts.push(`${three(thousand)} Thousand`);
    if (rest) parts.push(three(rest));
    return parts.join(" ");
  };
  const tail = withPaise && paise > 0 ? ` and ${two(paise)} paise` : "";
  return `${neg ? "Minus " : ""}INR ${words(rupees)}${tail} Only`;
}

/** The printed page carries its own styles, so the screen and the PDF are always the same picture. */
const FONT = 'Arial, "Liberation Sans", Helvetica, sans-serif';
const LINE = "1px solid #000";
const right: CSSProperties = { textAlign: "right" };
const centre: CSSProperties = { textAlign: "center" };
const bold: CSSProperties = { fontWeight: 700 };
const col = (extra?: CSSProperties): CSSProperties => ({ borderLeft: LINE, padding: "1px 4px", verticalAlign: "top", overflowWrap: "anywhere", ...extra });
const box = (extra?: CSSProperties): CSSProperties => ({ border: LINE, padding: "1px 4px", verticalAlign: "top", ...extra });
/** The registered name in full, as on the GST certificate. */
const legalName = (name: string) => name.replace(/\bpvt\.?\s*ltd\.?\s*$/i, "Private Limited");
/** Stored addresses often repeat the city or carry empty commas: each part once, and no city line when the address already says it. */
export function tidyAddress(lines: string[]): string[] {
  const seen: string[] = [];
  return lines.map((line, i) => line.split(",").map((p) => p.trim()).filter((p) => {
    const k = p.toLowerCase();
    const last = i > 0 && i === lines.length - 1;
    if (!k || seen.includes(k) || (last && seen.some((s) => ` ${s} `.includes(` ${k} `)))) return false;
    seen.push(k);
    return true;
  }).join(", ")).filter(Boolean);
}
/** "(-)0.12" the way the accounts team's invoices print a reduction. */
const signed = (v: number) => (v < 0 ? `(-)${n2(-v)}` : n2(v));
/** Room kept empty under the lines so a short invoice still fills its page. */
const BODY_HEIGHT = 270;
const LINE_HEIGHT = 17;

export const TAX_INVOICE_PRINT_CSS = `*{box-sizing:border-box;}html,body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
table{border-collapse:collapse;}thead{display:table-header-group;}tr,.keep{break-inside:avoid;}@page{size:A4;margin:9mm 10mm;}`;

/** The tax invoice, laid out like the accounts team's own (owner 1-Jan-2027): same order, lines, bold words and totals. */
export function TaxInvoicePage({ data }: { data: TaxInvoiceData }) {
  const gstEnabled = data.gstEnabled ?? true;
  const c = data.company;
  const company = legalName(c.name);
  const igst = data.igst > 0;
  const taxTotal = data.cgst + data.sgst + data.igst;
  const taxState = data.taxStateName || c.stateName;
  const taxLines = !gstEnabled ? [] : igst
    ? [{ label: `Integrated GST @ ${data.igstRate}%`, amount: data.igst }]
    : [{ label: `${taxState} CGST`, amount: data.cgst }, { label: `${taxState} SGST`, amount: data.sgst }];
  const rounding = Math.abs(data.roundingOff) >= 0.005;
  const used = data.lines.reduce((n, l) => n + Math.max(1, Math.ceil(l.description.length / 50)), 0) + taxLines.length + (rounding ? 1 : 0) + 2;
  const filler = Math.max(24, BODY_HEIGHT - used * LINE_HEIGHT);
  const empty = (key: string, height?: number) => (
    <tr key={key}>
      {Array.from({ length: 7 }, (_, i) => <td key={i} style={col({ height, borderLeft: i ? LINE : undefined })} />)}
    </tr>
  );
  const taxRow = (label: string, amount: string, less = false) => (
    <tr key={label} style={bold}>
      <td style={{ padding: "1px 4px" }} />
      <td style={col({ ...right, fontStyle: "italic" })}>
        {less ? <span style={{ float: "left", fontWeight: 400 }}>Less :</span> : null}{label}
      </td>
      <td style={col()} /><td style={col()} /><td style={col()} /><td style={col()} />
      <td style={col(right)}>{amount}</td>
    </tr>
  );
  const pair = (label: string, value: string, width: number) => (
    <div style={{ display: "flex" }}>
      <span style={{ width, flexShrink: 0 }}>{label}</span><span style={{ marginRight: 6 }}>:</span><b style={{ overflowWrap: "anywhere" }}>{value}</b>
    </div>
  );

  return (
    <div style={{ width: 718, background: "#fff", color: "#000", fontFamily: FONT, fontSize: 12, lineHeight: 1.25, fontVariantNumeric: "tabular-nums" }}>
      {/* Number and date */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 24 }}>
        <div>
          <div>Invoice No. <b style={{ marginLeft: 4 }}>{data.invoiceNumber}</b></div>
          <div>Ref. No. <b style={{ marginLeft: 4 }}>{data.invoiceNumber}</b></div>
        </div>
        <div style={{ whiteSpace: "nowrap" }}>Dated <b style={{ marginLeft: 4 }}>{data.invoiceDate}</b></div>
      </div>

      {/* Radiant */}
      <div style={{ display: "flex", alignItems: "center" }}>
        <img src={logo} alt="" style={{ width: 78, height: 84, objectFit: "contain", flexShrink: 0 }} />
        <div style={{ flex: 1, ...centre }}>
          <div style={{ ...bold, fontSize: 13, marginBottom: 6 }}>{company}</div>
          {c.registeredAddress ? <div>{c.registeredAddress}</div> : null}
          {c.corporateAddress ? <div>{c.corporateAddress}</div> : null}
          <div>GSTIN/UIN: {c.gstin || "—"}</div>
          <div>State Name : {c.stateName}, Code : {c.stateCode}</div>
          {c.cin ? <div>CIN: {c.cin}</div> : null}
          {c.email ? <div>E-Mail : {c.email}</div> : null}
          {c.phone ? <div>Phone : {c.phone}</div> : null}
        </div>
        <div style={{ width: 78, flexShrink: 0 }} />
      </div>
      <div style={{ ...centre, marginTop: 10 }}>
        <div style={{ ...bold, fontSize: 16 }}>{gstEnabled ? "Tax Invoice" : "Invoice"}</div>
        <div>{data.periodLabel}</div>
        {data.banner ? (
          <div style={{ display: "inline-block", marginTop: 4, padding: "2px 10px", background: "#fde68a", fontWeight: 700, fontSize: 11 }}>{data.banner}</div>
        ) : null}
      </div>

      {/* Party */}
      <div style={{ margin: "8px 0 10px 122px", maxWidth: 420 }}>
        <div style={{ display: "flex" }}>
          <span style={{ width: 45, flexShrink: 0 }}>Party :</span>
          <div>
            <div style={bold}>{data.party.name}</div>
            {tidyAddress(data.party.addressLines).map((l) => <div key={l}>{l}</div>)}
          </div>
        </div>
        <div style={{ display: "flex" }}><span style={{ width: 88 }}>GSTIN/UIN</span><span>: &nbsp;{data.party.gstin || "—"}</span></div>
        <div style={{ display: "flex" }}><span style={{ width: 88 }}>State Name</span><span>: &nbsp;{data.party.stateName || "—"}, Code : {data.party.stateCode || "—"}</span></div>
      </div>

      {/* Lines: column lines only, one open body, the total at the foot */}
      <table style={{ width: "100%", tableLayout: "fixed", borderCollapse: "collapse", border: LINE }}>
        <colgroup>
          <col style={{ width: 24 }} /><col /><col style={{ width: 66 }} /><col style={{ width: 84 }} /><col style={{ width: 70 }} /><col style={{ width: 40 }} /><col style={{ width: 104 }} />
        </colgroup>
        <thead>
          <tr style={{ borderBottom: LINE }}>
            {["Sl No.", "Description of Goods", "HSN/SAC", "Quantity", "Rate", "per", "Amount"].map((h, i) => (
              <th key={h} style={col({ ...centre, fontWeight: 400, borderLeft: i ? LINE : undefined, padding: i ? "1px 4px" : "1px 2px" })}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.lines.map((l, i) => (
            <tr key={l.id}>
              <td style={{ ...right, padding: "1px 4px", verticalAlign: "top" }}>{i + 1}</td>
              <td style={col(bold)}>{l.description}</td>
              <td style={col()}>{l.hsnSac}</td>
              <td style={col({ ...right, ...bold })}>{l.quantityLabel}</td>
              <td style={col(right)}>{n2(l.rate)}</td>
              <td style={col()}>{l.per}</td>
              <td style={col({ ...right, ...bold })}>{n2(l.amount)}</td>
            </tr>
          ))}
          {data.lines.length > 1 ? (
            <tr>
              <td /><td style={col()} /><td style={col()} /><td style={col()} /><td style={col()} /><td style={col()} />
              <td style={col({ ...right, paddingTop: 6 })}><div style={{ borderTop: LINE, paddingTop: 2 }}>{n2(data.taxableValue)}</div></td>
            </tr>
          ) : null}
          {empty("gap", 10)}
          {taxLines.map((t) => taxRow(t.label, n2(t.amount)))}
          {rounding ? taxRow("Rounding Off", signed(data.roundingOff), data.roundingOff < 0) : null}
          {empty("body", filler)}
          <tr style={{ borderTop: LINE }}>
            <td />
            <td style={col(right)}>Total</td>
            <td style={col()} />
            <td style={col({ ...right, ...bold })}>{data.totalQuantityLabel}</td>
            <td style={col()} /><td style={col()} />
            <td style={col({ ...right, ...bold, fontSize: 13, whiteSpace: "nowrap" })}>₹ {n2(data.grandTotal)}</td>
          </tr>
        </tbody>
      </table>

      <div className="keep" style={{ padding: "1px 3px" }}>
        <div><span>Amount Chargeable (in words)</span><i style={{ float: "right" }}>E. &amp; O.E</i></div>
        <div style={{ ...bold, fontSize: 13, margin: "4px 0 8px" }}>{inrWords(data.grandTotal, true)}</div>
      </div>

      {/* HSN summary */}
      {gstEnabled ? (
        <table className="keep" style={{ width: "100%", borderCollapse: "collapse", border: LINE }}>
          <thead>
            <tr>
              <th rowSpan={2} style={box({ ...centre, fontWeight: 400 })}>HSN/SAC</th>
              <th rowSpan={2} style={box({ ...centre, fontWeight: 400, width: 76 })}>Taxable Value</th>
              <th colSpan={2} style={box({ ...centre, fontWeight: 400 })}>{igst ? "IGST" : "CGST"}</th>
              {igst ? null : <th colSpan={2} style={box({ ...centre, fontWeight: 400 })}>SGST/UTGST</th>}
              <th rowSpan={2} style={box({ ...centre, fontWeight: 400, width: 76 })}>Total Tax Amount</th>
            </tr>
            <tr>
              {(igst ? [0] : [0, 1]).flatMap((k) => [
                <th key={`r${k}`} style={box({ ...centre, fontWeight: 400, width: 46 })}>Rate</th>,
                <th key={`a${k}`} style={box({ ...centre, fontWeight: 400, width: 76 })}>Amount</th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {[false, true].map((total) => (
              <tr key={String(total)} style={total ? bold : undefined}>
                <td style={box(total ? right : undefined)}>{total ? "Total" : data.lines[0]?.hsnSac ?? "—"}</td>
                <td style={box(right)}>{n2(data.taxableValue)}</td>
                <td style={box(right)}>{total ? "" : `${igst ? data.igstRate : data.cgstRate}%`}</td>
                <td style={box(right)}>{n2(igst ? data.igst : data.cgst)}</td>
                {igst ? null : <><td style={box(right)}>{total ? "" : `${data.sgstRate}%`}</td><td style={box(right)}>{n2(data.sgst)}</td></>}
                <td style={box(right)}>{n2(taxTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      <div className="keep" style={{ padding: "6px 3px 0" }}>
        {gstEnabled ? <div>Tax Amount (in words) : <b style={{ marginLeft: 6 }}>{inrWords(taxTotal, true)}</b></div> : null}
        <div style={{ display: "flex", gap: 20 }}>
          <div style={{ width: "50%" }}>
            <i>Remarks:</i>
            <div>Bill Period - {data.periodLabel}</div>
            {c.pan ? <div style={{ marginTop: 2 }}>{pair("Company's PAN", c.pan, 142)}</div> : null}
            <div style={{ marginTop: 12 }}><u>Declaration</u></div>
            {c.declaration ? <div>&quot;{c.declaration}&quot;</div> : null}
            {c.note ? <div>Note: &quot;{c.note}&quot;</div> : null}
            {c.supplierType ? <div>Supplier Type: {c.supplierType}</div> : null}
            {c.msmeUdyamNo ? <div>Udyam Registration No: {c.msmeUdyamNo}</div> : null}
            {c.cin ? <div>CIN No : {c.cin}</div> : null}
            {c.pfNumber ? <div>PF No:{c.pfNumber}</div> : null}
            {c.esicNumber ? <div>ESIC No:{c.esicNumber}</div> : null}
          </div>
          <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
            <div>Company&apos;s Bank Details</div>
            {c.bankName ? pair("Bank Name", `${c.bankName}${c.bankAccountNo ? ` A/C NO. ${c.bankAccountNo}` : ""}`, 104) : null}
            {c.bankAccountNo ? pair("A/c No.", c.bankAccountNo, 104) : null}
            {c.bankBranch || c.bankIfsc ? pair("Branch & IFS Code", [c.bankBranch, c.bankIfsc].filter(Boolean).join(" & "), 104) : null}
            <div style={{ ...right, ...bold, marginTop: 10 }}>for {company}</div>
            <div style={{ ...right, marginTop: "auto", paddingTop: 70 }}>Authorised Signatory</div>
          </div>
        </div>
        <div style={{ ...centre, marginTop: 6 }}><u>This is a Computer Generated Invoice</u></div>
      </div>
    </div>
  );
}

/** Print or save as PDF: always the accounts team's layout. */
export function printTaxInvoice(invoiceNumber: string, html: string | undefined) {
  if (!html) return;
  void printDocument(`Invoice ${invoiceNumber}`, () => `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(invoiceNumber)}</title>
      <style>${TAX_INVOICE_PRINT_CSS}</style></head><body>${html}</body></html>`);
}

/** The document itself, for previews and View windows. */
export function TaxInvoiceSheet({ data }: { data: TaxInvoiceData }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  // Its own shadow root: the app's table and dark-mode styles must never reach the document.
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  const host = useCallback((el: HTMLDivElement | null) => {
    if (el) setRoot(el.shadowRoot ?? el.attachShadow({ mode: "open" }));
  }, []);

  const print = () => printTaxInvoice(data.invoiceNumber, sheetRef.current?.innerHTML);

  return (
    <div className="rounded-3xl border border-border/70 bg-card p-4 shadow-sm sm:p-5">
      <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Tax invoice
        </h2>
        <Button size="sm" variant="outline" onClick={print}>
          <Printer className="mr-1.5 h-4 w-4" /> PDF
        </Button>
      </div>
      {/* White paper in light and dark mode alike: this is the document itself. */}
      <div className="overflow-x-auto rounded-xl border border-border/60 bg-white p-4 sm:p-6">
        <div ref={host} className="mx-auto w-max" />
        {root ? createPortal(<><style>{TAX_INVOICE_PRINT_CSS}</style><div ref={sheetRef}><TaxInvoicePage data={data} /></div></>, root) : null}
      </div>
    </div>
  );
}
