import { useRef, useState } from "react";
import { Eye, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FittedDocument } from "@/components/FittedDocument";
import { inrWords, printTaxInvoice, TaxInvoicePage, TaxInvoiceSheet, type TaxInvoiceData } from "@/components/TaxInvoiceSheet";
import logo from "@/assets/radiant-logo-v2.png";

const n2 = (v: number) =>
  v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The invoice as it shows on the invoice page (owner 2-Jan-2027). View and PDF give the document: TaxInvoiceSheet. */
export function TaxInvoiceScreen({ data }: { data: TaxInvoiceData }) {
  const docRef = useRef<HTMLDivElement>(null);
  const [viewing, setViewing] = useState(false);
  const gstEnabled = data.gstEnabled ?? true;
  const c = data.company;

  return (
    <div className="rounded-3xl border border-border/70 bg-card p-4 shadow-sm sm:p-5">
      <div className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Tax invoice
        </h2>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setViewing(true)}>
            <Eye className="mr-1.5 h-4 w-4" /> View invoice
          </Button>
          <Button size="sm" variant="outline" onClick={() => printTaxInvoice(data.invoiceNumber, docRef.current?.innerHTML)}>
            <Printer className="mr-1.5 h-4 w-4" /> PDF
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="mx-auto min-w-[720px] bg-background p-4 text-[11px] leading-snug text-foreground">
          {/* Header */}
          <table className="w-full border border-border">
            <tbody>
              <tr>
                <td className="w-[58%] border border-border p-2 align-top">
                  <div className="flex items-start gap-3">
                    <img src={logo} alt={c.name} className="h-12 w-12 object-contain" />
                    <div>
                      <div className="text-[13px] font-bold">{c.name}</div>
                      {c.registeredAddress && <div className="muted text-muted-foreground">{c.registeredAddress}</div>}
                      {c.corporateAddress && <div className="muted text-muted-foreground">{c.corporateAddress}</div>}
                      <div>GSTIN/UIN: {c.gstin || "—"}</div>
                      <div>State Name : {c.stateName}, Code : {c.stateCode}</div>
                      {c.cin && <div>CIN: {c.cin}</div>}
                      {c.email && <div>E-Mail : {c.email}</div>}
                      {c.phone && <div>Phone : {c.phone}</div>}
                    </div>
                  </div>
                </td>
                <td className="border border-border p-2 align-top">
                  <div className="grid grid-cols-2 gap-y-1">
                    <div className="text-muted-foreground">Invoice No.</div>
                    <div className="font-semibold">{data.invoiceNumber}</div>
                    <div className="text-muted-foreground">Dated</div>
                    <div className="font-semibold">{data.screen?.invoiceDate ?? data.invoiceDate}</div>
                    <div className="text-muted-foreground">Bill Period</div>
                    <div className="font-semibold">{data.periodLabel}</div>
                  </div>
                  <div className="mt-2 text-center text-[13px] font-bold uppercase tracking-[0.14em]">
                    {gstEnabled ? "Tax Invoice" : "Invoice"}
                  </div>
                  {data.banner ? (
                    <div className="b center mt-1 rounded bg-amber-200 px-2 py-0.5 text-center text-[11px] font-bold uppercase tracking-wide text-amber-950" style={{ background: "#fde68a" }}>
                      {data.banner}
                    </div>
                  ) : null}
                </td>
              </tr>
              <tr>
                <td className="border border-border p-2 align-top" colSpan={2}>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Party
                  </div>
                  <div className="font-semibold">{data.party.name}</div>
                  {data.party.addressLines.filter(Boolean).map((l) => (
                    <div key={l} className="muted text-muted-foreground">{l}</div>
                  ))}
                  <div>GSTIN/UIN : {data.party.gstin || "—"}</div>
                  <div>State Name : {data.party.stateName || "—"}, Code : {data.party.stateCode || "—"}</div>
                </td>
              </tr>
            </tbody>
          </table>

          {/* Lines */}
          <table className="mt-2 w-full border border-border">
            <thead>
              <tr className="bg-secondary/50 text-[10px] uppercase tracking-wider">
                <th className="border border-border px-2 py-1 text-left">Sl No.</th>
                <th className="border border-border px-2 py-1 text-left">Description of Services</th>
                <th className="border border-border px-2 py-1 text-left">HSN/SAC</th>
                <th className="border border-border px-2 py-1 text-right">Quantity</th>
                <th className="border border-border px-2 py-1 text-right">Rate</th>
                <th className="border border-border px-2 py-1 text-left">per</th>
                <th className="border border-border px-2 py-1 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.lines.map((l, i) => (
                <tr key={l.id}>
                  <td className="border border-border px-2 py-1">{i + 1}</td>
                  <td className="border border-border px-2 py-1">{l.screen?.description ?? l.description}</td>
                  <td className="border border-border px-2 py-1">{l.hsnSac}</td>
                  <td className="border border-border px-2 py-1 text-right tabular-nums">{l.screen?.quantityLabel ?? l.quantityLabel}</td>
                  <td className="border border-border px-2 py-1 text-right tabular-nums">{n2(l.rate)}</td>
                  <td className="border border-border px-2 py-1">{l.per}</td>
                  <td className="border border-border px-2 py-1 text-right tabular-nums">{n2(l.amount)}</td>
                </tr>
              ))}
              {gstEnabled && (data.igst > 0 ? (
                <tr>
                  <td className="border border-border px-2 py-1" />
                  <td className="border border-border px-2 py-1">IGST @ {data.igstRate}%</td>
                  <td className="border border-border px-2 py-1" colSpan={4} />
                  <td className="border border-border px-2 py-1 text-right tabular-nums">{n2(data.igst)}</td>
                </tr>
              ) : <>
                <tr>
                  <td className="border border-border px-2 py-1" />
                  <td className="border border-border px-2 py-1">CGST @ {data.cgstRate}%</td>
                  <td className="border border-border px-2 py-1" colSpan={4} />
                  <td className="border border-border px-2 py-1 text-right tabular-nums">{n2(data.cgst)}</td>
                </tr>
                <tr>
                  <td className="border border-border px-2 py-1" />
                  <td className="border border-border px-2 py-1">SGST @ {data.sgstRate}%</td>
                  <td className="border border-border px-2 py-1" colSpan={4} />
                  <td className="border border-border px-2 py-1 text-right tabular-nums">{n2(data.sgst)}</td>
                </tr>
              </>)}
              {Math.abs(data.roundingOff) >= 0.005 && (
                <tr>
                  <td className="border border-border px-2 py-1" />
                  <td className="border border-border px-2 py-1">Rounding Off</td>
                  <td className="border border-border px-2 py-1" colSpan={4} />
                  <td className="border border-border px-2 py-1 text-right tabular-nums">{n2(data.roundingOff)}</td>
                </tr>
              )}
              <tr className="font-semibold">
                <td className="border border-border px-2 py-1" />
                <td className="border border-border px-2 py-1">Total</td>
                <td className="border border-border px-2 py-1" />
                <td className="border border-border px-2 py-1 text-right tabular-nums">{data.screen?.totalQuantityLabel ?? data.totalQuantityLabel}</td>
                <td className="border border-border px-2 py-1" colSpan={2} />
                <td className="border border-border px-2 py-1 text-right tabular-nums">₹ {n2(data.grandTotal)}</td>
              </tr>
            </tbody>
          </table>

          <div className="mt-2 border border-border p-2">
            <span className="text-muted-foreground">Amount Chargeable (in words): </span>
            <span className="font-semibold">{inrWords(data.grandTotal, true)}</span>
            <span className="float-right text-muted-foreground">E. &amp; O.E</span>
          </div>

          {/* HSN summary */}
          {gstEnabled && <table className="mt-2 w-full border border-border">
            <thead>
              <tr className="bg-secondary/50 text-[10px] uppercase tracking-wider">
                <th className="border border-border px-2 py-1 text-left">HSN/SAC</th>
                <th className="border border-border px-2 py-1 text-right">Taxable Value</th>
                <th className="border border-border px-2 py-1 text-right">{data.igst > 0 ? "IGST Rate" : "CGST Rate"}</th>
                <th className="border border-border px-2 py-1 text-right">{data.igst > 0 ? "IGST Amount" : "CGST Amount"}</th>
                <th className="border border-border px-2 py-1 text-right">{data.igst > 0 ? "" : "SGST Rate"}</th>
                <th className="border border-border px-2 py-1 text-right">{data.igst > 0 ? "" : "SGST Amount"}</th>
                <th className="border border-border px-2 py-1 text-right">Total Tax Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-border px-2 py-1">{data.lines[0]?.hsnSac ?? "—"}</td>
                <td className="border border-border px-2 py-1 text-right tabular-nums">{n2(data.taxableValue)}</td>
                <td className="border border-border px-2 py-1 text-right">{data.igst > 0 ? data.igstRate : data.cgstRate}%</td>
                <td className="border border-border px-2 py-1 text-right tabular-nums">{n2(data.igst > 0 ? data.igst : data.cgst)}</td>
                <td className="border border-border px-2 py-1 text-right">{data.igst > 0 ? "" : `${data.sgstRate}%`}</td>
                <td className="border border-border px-2 py-1 text-right tabular-nums">{data.igst > 0 ? "" : n2(data.sgst)}</td>
                <td className="border border-border px-2 py-1 text-right tabular-nums">
                  {n2(data.cgst + data.sgst + data.igst)}
                </td>
              </tr>
              <tr className="font-semibold">
                <td className="border border-border px-2 py-1">Total</td>
                <td className="border border-border px-2 py-1 text-right tabular-nums">{n2(data.taxableValue)}</td>
                <td className="border border-border px-2 py-1" />
                <td className="border border-border px-2 py-1 text-right tabular-nums">{n2(data.igst > 0 ? data.igst : data.cgst)}</td>
                <td className="border border-border px-2 py-1" />
                <td className="border border-border px-2 py-1 text-right tabular-nums">{data.igst > 0 ? "" : n2(data.sgst)}</td>
                <td className="border border-border px-2 py-1 text-right tabular-nums">
                  {n2(data.cgst + data.sgst + data.igst)}
                </td>
              </tr>
            </tbody>
          </table>}


          {gstEnabled && <div className="mt-2 border border-border p-2">
            <span className="text-muted-foreground">Tax Amount (in words) : </span>
            <span className="font-semibold">{inrWords(data.cgst + data.sgst + data.igst, true)}</span>
          </div>}

          {/* Footer */}
          <table className="mt-2 w-full border border-border">
            <tbody>
              <tr>
                <td className="w-1/2 border border-border p-2 align-top">
                  <div className="text-muted-foreground">Remarks:</div>
                  <div>Bill Period - {data.periodLabel}</div>
                  <div className="mt-2 font-semibold">Company&apos;s Bank Details</div>
                  {c.pan && <div>Company&apos;s PAN : {c.pan}</div>}
                  {c.bankName && (
                    <div>
                      Bank Name : {c.bankName}
                      {c.bankAccountNo ? ` A/C NO. ${c.bankAccountNo}` : ""}
                    </div>
                  )}
                  {c.bankAccountNo && <div>A/c No. : {c.bankAccountNo}</div>}

                  {(c.bankBranch || c.bankIfsc) && (
                    <div>Branch &amp; IFS Code : {[c.bankBranch, c.bankIfsc].filter(Boolean).join(" & ")}</div>
                  )}
                  <div className="mt-2">
                    {c.supplierType && <div>Supplier Type: {c.supplierType}</div>}
                    {c.msmeUdyamNo && <div>Udyam Registration No: {c.msmeUdyamNo}</div>}
                    {c.cin && <div>CIN No : {c.cin}</div>}
                    {c.pfNumber && <div>PF No: {c.pfNumber}</div>}
                    {c.esicNumber && <div>ESIC No: {c.esicNumber}</div>}
                  </div>
                </td>
                <td className="border border-border p-2 align-top">
                  <div className="font-semibold">Declaration</div>
                  {c.declaration && <div className="muted text-muted-foreground">&quot;{c.declaration}&quot;</div>}
                  {c.note && <div className="muted mt-1 text-muted-foreground">Note: &quot;{c.note}&quot;</div>}
                  <div className="mt-8 text-right">
                    <div>for {c.name}</div>
                    <div className="mt-8">Authorised Signatory</div>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          <div className="mt-1 text-center text-[10px] text-muted-foreground">
            This is a Computer Generated Invoice
          </div>
        </div>
      </div>
      {/* The document the PDF button prints. */}
      <div ref={docRef} hidden><TaxInvoicePage data={data} /></div>

      <Dialog open={viewing} onOpenChange={setViewing}>
        <DialogContent data-workspace="" className="max-h-[94vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Invoice {data.invoiceNumber}</DialogTitle>
            <DialogDescription>This is how the invoice prints and downloads.</DialogDescription>
          </DialogHeader>
          <FittedDocument><TaxInvoiceSheet data={data} /></FittedDocument>
        </DialogContent>
      </Dialog>
    </div>
  );
}
