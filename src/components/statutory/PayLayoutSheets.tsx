import type { CSSProperties, ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { fetchInChunks } from "@/lib/supabase-batch";
import { inrWords } from "@/components/TaxInvoiceSheet";
import { COMPANY_LOGO_URL } from "@/lib/company-documents";
import { maskSensitive } from "@/lib/sensitive";
import {
  amountOf, dmy, formBRates, formBSplit, longDate, wageMonth,
  type LayoutRow, type PayLayoutData, type PayLayoutKey, type PayPerson, type PaySite,
} from "@/lib/pay-layouts";

/** Real bold on paper: the app-wide weight cap thins <b> and <strong>. */
const B = ({ children }: { children?: React.ReactNode }) => <span style={{ fontWeight: 700 }}>{children}</span>;

/** Printable payslips and wage registers in the payroll team's own format (A4, thin black grid, Arial). */

const FONT = "Arimo, Arial, Helvetica, sans-serif";
const line = "0.6pt solid #000";
const cell: CSSProperties = { border: line, padding: "0 3pt", height: "16pt", verticalAlign: "middle" };
const right: CSSProperties = { ...cell, textAlign: "right", whiteSpace: "nowrap" };
const mid: CSSProperties = { ...cell, textAlign: "center" };
const chunk = <T,>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
const money = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plain = (n: number) => (n ? n.toFixed(2) : "0");
const words = (n: number) => inrWords(n, true).replace(/^INR /, "Rupees ");

/** Everything the layouts print besides the pay lines. Hidden details come masked unless `showHidden`. */
export async function loadPayLayoutContext(unitId: string, start: string, end: string, ids: string[], showHidden: boolean): Promise<{ site: Omit<PaySite, "approvedDate" | "approvalInfo">; people: Map<string, PayPerson> }> {
  type Row = Record<string, unknown>;
  const [unitRes, orgRes, contractRes, people] = await Promise.all([
    supabase.from("units").select("name,code,location,shipping_address1,shipping_address2,shipping_city,shipping_district,shipping_state,shipping_pincode,branches(name,code),customers(name,billing_address1,billing_address2,billing_city,billing_state,billing_pincode)" as never).eq("id", unitId).maybeSingle(),
    supabase.from("org_settings").select("company_name,registered_address,pf_number,esic_number").maybeSingle(),
    supabase.from("client_contracts").select("gst_option,start_date,end_date").eq("unit_id", unitId).lte("start_date", end).order("start_date", { ascending: false }).limit(1),
    fetchInChunks<Row & { id: string }>(ids, (c, a, b) =>
      supabase.from("candidates").select("id,gender,date_of_birth,preferred_joining_date,other_info,compliance,is_enabled,status,offboarded_at,is_disabled,bank_account_number,bank_ifsc,bank_name,bank_branch,bank_account_holder").in("id", c).order("id").range(a, b) as never),
  ]);
  if (unitRes.error) throw unitRes.error;
  if (orgRes.error) throw orgRes.error;
  const text = (v: unknown) => { const s = String(v ?? "").trim(); return /^(null\s*)+$/i.test(s) ? "" : s; };
  // The city is often typed again as district or inside the address line: each part prints once.
  const join = (...p: unknown[]) => {
    const seen = new Set<string>();
    return p.flatMap((x) => text(x).split(",")).map((x) => x.trim()).filter((x) => x && !seen.has(x.toLowerCase()) && !!seen.add(x.toLowerCase())).join(", ");
  };
  const u = (unitRes.data ?? {}) as Row, cust = (u.customers ?? {}) as Row, branch = (u.branches ?? {}) as Row, org = (orgRes.data ?? {}) as Row;
  const hide = (field: Parameters<typeof maskSensitive>[0], v: unknown) => (showHidden || !text(v) ? text(v) : maskSensitive(field, text(v)));
  const contract = contractRes.data?.[0];
  return {
    site: {
      company: text(org.company_name),
      companyAddress: text(org.registered_address),
      epfReg: text(org.pf_number),
      esiReg: text(org.esic_number),
      clientCode: text(u.code),
      clientName: text(cust.name) || text(u.name),
      siteName: text(u.name),
      siteAddress: join(u.shipping_address1, u.shipping_address2, u.shipping_city, u.shipping_district, u.shipping_state, u.shipping_pincode),
      principalName: text(cust.name) || text(u.name),
      principalAddress: join(cust.billing_address1, cust.billing_address2, cust.billing_city, cust.billing_state, cust.billing_pincode),
      branchCode: text(branch.code),
      branchName: text(branch.name),
      gstPercent: contract ? (contract.gst_option === "none" ? 0 : 18) : null,
    },
    people: new Map(people.map((p) => {
      const info = (p.other_info ?? {}) as Row, comp = (p.compliance ?? {}) as Row;
      return [p.id, {
        father: text(info.father_name) || text(info.husband_name),
        gender: text(p.gender).replace(/^./, (c) => c.toUpperCase()),
        dob: hide("date_of_birth", p.date_of_birth),
        joining: text(p.preferred_joining_date),
        lastDay: text(p.offboarded_at).slice(0, 10),
        active: p.is_enabled !== false && !text(p.offboarded_at),
        disabled: typeof p.is_disabled === "boolean" ? p.is_disabled : null,
        pf: text(comp.pf_number) || text(comp.epf_number),
        esi: hide("esic_number", comp.esic_number),
        uan: hide("uan", comp.uan),
        account: hide("bank_account_number", p.bank_account_number),
        ifsc: hide("bank_ifsc", p.bank_ifsc),
        bank: text(p.bank_name),
        bankBranch: text(p.bank_branch),
        holder: text(p.bank_account_holder),
      } satisfies PayPerson];
    })),
  };
}

function Sheet({ wide, draft, children, pad = "24pt 28pt" }: { wide?: boolean; draft: boolean; children: ReactNode; pad?: string }) {
  const [w, h] = wide ? [842, 595] : [595, 842];
  return (
    <div className="stat-sheet" data-size={`${w}pt ${h}pt`} style={{ width: `${w}pt`, height: `${h}pt`, fontFamily: FONT, fontSize: "8pt", lineHeight: 1.25, padding: pad, boxSizing: "border-box" }}>
      {children}
      {draft && <div style={{ position: "absolute", left: "28pt", bottom: "8pt", fontSize: "7pt", color: "#b00" }}>DRAFT — payroll for this period is not processed yet; figures can still change.</div>}
    </div>
  );
}

const table: CSSProperties = { borderCollapse: "collapse", width: "100%", tableLayout: "fixed", fontSize: "inherit" };
const Cols = ({ w }: { w: number[] }) => <colgroup>{w.map((x, i) => <col key={i} style={{ width: `${x}%` }} />)}</colgroup>;

type Pair = [string, number] | null;
/** Earned lines (with overtime as its own line) beside the deductions, padded to the same height. */
function lines(r: LayoutRow, d: PayLayoutData) {
  const earn: [string, number, number][] = d.earnCols.map((c) => [c.label, amountOf(r.std, c), amountOf(r.earned, c)] as [string, number, number]).filter((x) => x[1] || x[2]);
  if (r.overtime) earn.push(["OverTime Amount", 0, r.overtime]);
  const ded: [string, number][] = d.dedCols.filter((c, i) => i < 3 || amountOf(r.ded, c)).map((c) => [c.label, amountOf(r.ded, c)]);
  const n = Math.max(earn.length, ded.length);
  return Array.from({ length: n }, (_, i) => ({ e: earn[i] ?? null, d: (ded[i] ?? null) as Pair }));
}

function SlipTop({ d }: { d: PayLayoutData }) {
  const s = d.site;
  return (
    <>
      <tr><td style={cell} colSpan={6}><B>Form XIX</B></td><td style={right} colSpan={6}><B>[See Rule 78(1) (b)]</B></td></tr>
      <tr><td style={cell} colSpan={6}><B>WAGE SLIP</B></td><td style={right} colSpan={6}><B>The Contract Labour ( Regulation &amp; Abolition ) Act, 1971</B></td></tr>
      <tr style={{ verticalAlign: "top" }}>
        <td style={{ ...cell, height: "66pt", verticalAlign: "top", paddingTop: "3pt" }} colSpan={6}>Name of the contractor<div style={{ marginTop: "3pt" }}>M/s {s.company}<br />{s.companyAddress}</div></td>
        <td style={{ ...cell, verticalAlign: "top", paddingTop: "3pt" }} colSpan={6}>Name of establishment in under which the contract is carried on<div style={{ marginTop: "3pt" }}>{s.siteName}<br />{s.siteAddress}</div></td>
      </tr>
      <tr><td style={{ ...cell, height: "13pt" }} colSpan={2}>Location of work</td><td style={{ ...cell, height: "13pt" }} colSpan={10}>{s.clientName}</td></tr>
      <tr><td style={{ ...cell, height: "13pt" }} colSpan={2}>Site name</td><td style={{ ...cell, height: "13pt" }} colSpan={10}>{s.siteName}</td></tr>
    </>
  );
}

function SlipMoney({ r, d }: { r: LayoutRow; d: PayLayoutData }) {
  return (
    <>
      <tr><td style={mid} colSpan={6}><B>Earnings</B></td><td style={mid} colSpan={6}><B>Deductions</B></td></tr>
      {lines(r, d).map((l, i) => (
        <tr key={i}>
          <td style={cell} colSpan={4}>{l.e?.[0]}</td><td style={right} colSpan={2}>{l.e ? money(l.e[2]) : ""}</td>
          <td style={cell} colSpan={4}>{l.d?.[0]}</td><td style={right} colSpan={2}>{l.d ? money(l.d[1]) : ""}</td>
        </tr>
      ))}
      <tr><td style={cell} colSpan={4}><B>Gross Wages Payable</B></td><td style={right} colSpan={2}><B>Rs. {money(r.gross)}</B></td><td style={cell} colSpan={4}><B>Total Deductions</B></td><td style={right} colSpan={2}><B>Rs. {money(r.totalDed)}</B></td></tr>
      <tr><td style={cell} colSpan={4}><B>In Words</B></td><td style={cell} colSpan={2} /><td style={cell} colSpan={4}><B>Actual Wages Paid</B></td><td style={right} colSpan={2}><B>Rs. {money(r.net)}</B></td></tr>
      <tr><td style={cell} colSpan={12}><B>{words(r.net)}</B></td></tr>
    </>
  );
}

const TWELVE = Array(12).fill(100 / 12) as number[];
const Four = ({ a, b, c, e }: { a: string; b: ReactNode; c: string; e: ReactNode }) => (
  <tr><td style={cell} colSpan={2}>{a}</td><td style={cell} colSpan={4}>{b}</td><td style={cell} colSpan={2}>{c}</td><td style={cell} colSpan={4}>{e}</td></tr>
);

function FormXix({ r, d }: { r: LayoutRow; d: PayLayoutData }) {
  const s = d.site, p = r.person;
  const left: [string, string][] = [["Employee name", r.name], ["Father name", p.father], ["Employee Id", r.code], ["Designation", r.designation], ["Date Of Joining", longDate(p.joining)]];
  return (
    <table style={table}><Cols w={TWELVE} /><tbody>
      <SlipTop d={d} />
      {left.map(([k, v], i) => (
        <tr key={k}><td style={cell} colSpan={2}>{k}</td><td style={cell} colSpan={4}>{v}</td>
          {i === 0 && <td style={{ ...cell, verticalAlign: "top", paddingTop: "4pt", lineHeight: 1.6 }} colSpan={6} rowSpan={5}>Name and address of the principal employer<br />{s.principalName}<br />{s.principalAddress}</td>}
        </tr>
      ))}
      <tr><td style={cell} colSpan={2}>ESIC No</td><td style={cell} colSpan={4}>{p.esi}</td><td style={cell} colSpan={3}><B>For the week/fortnight/month</B></td><td style={cell} colSpan={3}><B>{wageMonth(d.end)}</B></td></tr>
      <Four a="EPF No" b={p.pf} c="UAN" e={p.uan} />
      <tr><td style={cell} colSpan={2}>Duty</td><td style={cell} colSpan={2}>{r.duties}</td><td style={cell} colSpan={2}>Overtime</td><td style={cell} colSpan={2}>{r.otDays}</td><td style={cell} colSpan={2}>Reliever</td><td style={cell} colSpan={2}>{r.relieverDays}</td></tr>
      <SlipMoney r={r} d={d} />
      <tr><td style={{ ...cell, height: "32pt", verticalAlign: "top", paddingTop: "4pt" }} colSpan={6}>Signature of the Contractor or his Representative</td><td style={{ ...cell, verticalAlign: "top", paddingTop: "4pt" }} colSpan={3}>Bank Account No</td><td style={{ ...cell, verticalAlign: "top", paddingTop: "4pt" }} colSpan={3}>{p.account}</td></tr>
    </tbody></table>
  );
}

function ComplianceSlip({ r, d }: { r: LayoutRow; d: PayLayoutData }) {
  const p = r.person;
  return (
    <table style={table}><Cols w={TWELVE} /><tbody>
      <SlipTop d={d} />
      <Four a="Employee name" b={r.name} c="Father name" e={p.father} />
      <Four a="Employee Id" b={r.code} c="Designation" e={r.designation} />
      <Four a="Date Of Joining" b={longDate(p.joining, true)} c="Paysheet Month" e={wageMonth(d.end)} />
      <Four a="ESIC No" b={p.esi} c="EPF No" e={p.pf} />
      <Four a="UAN" b={p.uan} c="Rate Of Pay" e={r.rate ? r.rate.toFixed(2) : ""} />
      <Four a="Present Days" b={r.duties} c="Week Off" e={r.weekOff} />
      <Four a="Paid Holiday" b={r.ph} c="Leave" e={r.leave} />
      <Four a="Overtime" b={`${r.otDays} / ${r.otHours} Hrs`} c="Reliever" e={r.relieverDays} />
      <SlipMoney r={r} d={d} />
      <tr><td style={{ ...cell, verticalAlign: "top", paddingTop: "4pt" }} colSpan={6} rowSpan={2}>This is a system generated Payslip and does not require signature.</td><td style={cell} colSpan={3}>Bank Account No</td><td style={cell} colSpan={3}>{p.account}</td></tr>
      <tr><td style={cell} colSpan={3}>Bank Ifsc Code</td><td style={cell} colSpan={3}>{p.ifsc}</td></tr>
    </tbody></table>
  );
}

function SlipHead({ d, small }: { d: PayLayoutData; small?: boolean }) {
  return (
    <div style={{ position: "relative", textAlign: "center", lineHeight: small ? 1.35 : 1.5, paddingBottom: "2pt" }}>
      <img src={COMPANY_LOGO_URL} alt="" style={{ position: "absolute", left: "2pt", top: 0, height: small ? "34pt" : "42pt" }} />
      <div style={{ fontWeight: 700, fontSize: small ? "10pt" : "13pt", textDecoration: "underline" }}>Form XIX</div>
      <div style={{ fontWeight: 700, fontSize: small ? "8.5pt" : "10pt" }}>[See Rule 78(1) (b)]</div>
      <div style={{ fontWeight: 700, fontSize: small ? "8.5pt" : "10pt" }}>{d.site.company}</div>
      <div>{d.site.companyAddress}</div>
      <div style={{ fontWeight: 700 }}>Pay Slip for the month of {wageMonth(d.end)}</div>
    </div>
  );
}
const SlipFoot = ({ gap }: { gap: string }) => (
  <>
    <div style={{ display: "flex", justifyContent: "space-between", padding: `${gap} 80pt 0 3pt`, fontWeight: 700 }}><span>Employee Signature</span><span>Employer Signature</span></div>
    <div style={{ padding: "5pt 3pt 0", fontSize: "7pt" }}>This is a system generated Payslip and does not require signature.</div>
  </>
);

function GeneralSlip({ r, d }: { r: LayoutRow; d: PayLayoutData }) {
  const p = r.person;
  return (
    <>
      <SlipHead d={d} />
      <table style={{ ...table, fontWeight: 700 }}><Cols w={TWELVE} /><tbody>
        <Four a="Employee Name" b={r.name} c="Employee Code" e={r.code} />
        <Four a="Father Name" b={p.father} c="Date Of Joining" e={dmy(p.joining)} />
        <Four a="Designation" b={r.designation} c="Month Days" e={d.dates.length} />
        <Four a="Bank Account No" b={p.account} c="Bank IFSC Code" e={p.ifsc} />
        <tr><td style={cell} colSpan={2}>Unit Name</td><td style={cell} colSpan={10}>{d.site.clientName}</td></tr>
        <tr><td style={cell} colSpan={2}>Site Name</td><td style={cell} colSpan={10}>{d.site.siteName}</td></tr>
        <Four a="ESI No" b={p.esi} c="UAN" e={p.uan} />
        <tr><td style={cell} colSpan={2}>Payrate</td><td style={cell} colSpan={2}>{r.rate ? r.rate.toFixed(2) : ""}</td><td style={cell} colSpan={2}>Days</td><td style={cell} colSpan={2}>{r.duties}</td><td style={cell} colSpan={2}>OT</td><td style={cell} colSpan={2}>{r.otDays + r.relieverDays} ({r.otHours} Hrs)</td></tr>
      </tbody></table>
      <table style={{ ...table, fontWeight: 700, marginTop: "-0.6pt" }}><Cols w={[37.5, 12.5, 12.5, 25, 12.5]} /><tbody>
        <tr><td style={mid} colSpan={3}>Earnings</td><td style={mid} colSpan={2}>Deductions</td></tr>
        <tr><td style={cell}>Description</td><td style={{ ...mid, fontSize: "7pt", padding: 0 }}>Standard Amount</td><td style={{ ...mid, fontSize: "7pt", padding: 0 }}>Earnings Amount</td><td style={cell}>Description</td><td style={mid}>Amount</td></tr>
        {lines(r, d).map((l, i) => (
          <tr key={i}><td style={cell}>{l.e?.[0]}</td><td style={right}>{l.e?.[1] ? money(l.e[1]) : ""}</td><td style={right}>{l.e ? money(l.e[2]) : ""}</td><td style={cell}>{l.d?.[0]}</td><td style={right}>{l.d ? money(l.d[1]) : ""}</td></tr>
        ))}
        <tr><td style={cell}>Total Earnings</td><td style={right}>{r.rate ? `Rs. ${money(r.rate)}` : ""}</td><td style={right}>Rs. {money(r.gross)}</td><td style={cell}>Total Deductions</td><td style={right}>Rs. {money(r.totalDed)}</td></tr>
        <tr><td style={cell}>Net Pay</td><td style={cell} /><td style={right}>Rs. {money(r.net)}</td><td style={cell} /><td style={cell} /></tr>
        <tr><td style={cell} colSpan={5}>{words(r.net)}</td></tr>
      </tbody></table>
      <SlipFoot gap="30pt" />
    </>
  );
}

function HalfSlip({ r, d }: { r: LayoutRow; d: PayLayoutData }) {
  const p = r.person, all = lines(r, d);
  const earn = all.flatMap((l) => (l.e ? [l.e] : [])).sort((a, b) => a[0].localeCompare(b[0]));
  // Many pay lines: rows shrink so the slip always stays on its half of the page.
  const h = `${Math.min(14, 168 / Math.max(1, all.length))}pt`, c = { ...cell, height: h }, rt = { ...right, height: h }, m = { ...mid, height: "13pt" }, t = { ...cell, height: "13pt" };
  return (
    <div style={{ height: "392pt", fontSize: "7.5pt" }}>
      <SlipHead d={d} small />
      <table style={{ ...table, fontWeight: 700 }}><Cols w={[16.7, 20.8, 12.5, 16.7, 8.3, 12.5, 12.5]} /><tbody>
        {[["Employee Name", r.name, "Father Name", p.father], ["Employee Code", r.code, "Date Of Joining", dmy(p.joining)], ["ESI No", p.esi, "UAN", p.uan], ["PF No", p.pf, "Bank Account No", p.account]].map((x) => (
          <tr key={x[0]}><td style={t}>{x[0]}</td><td style={t} colSpan={2}>{x[1]}</td><td style={t}>{x[2]}</td><td style={t} colSpan={3}>{x[3]}</td></tr>
        ))}
        <tr><td style={t} colSpan={3}>Unit</td><td style={t} colSpan={2}>Designation</td><td style={t}>Duty</td><td style={t}>Overtime</td></tr>
        <tr><td style={t} colSpan={3}>{d.site.siteName}</td><td style={t} colSpan={2}>{r.designation}</td><td style={t}>{r.duties}</td><td style={t}>{r.otDays + r.relieverDays}</td></tr>
        <tr><td style={m} colSpan={3}>Earnings</td><td style={m} colSpan={4}>Deductions</td></tr>
        <tr><td style={m} colSpan={2}>Particulars</td><td style={m}>Amount</td><td style={m} colSpan={3}>Particulars</td><td style={m}>Amount</td></tr>
        {all.map((l, i) => (
          <tr key={i}><td style={c} colSpan={2}>{earn[i]?.[0]}</td><td style={rt}>{earn[i] ? money(earn[i][2]) : ""}</td><td style={c} colSpan={3}>{l.d?.[0]}</td><td style={rt}>{l.d ? money(l.d[1]) : ""}</td></tr>
        ))}
        <tr><td style={t} colSpan={2}>Total Earnings</td><td style={{ ...right, height: "13pt" }}>Rs. {money(r.gross)}</td><td style={t} colSpan={3}>Total Deductions</td><td style={{ ...right, height: "13pt" }}>Rs. {money(r.totalDed)}</td></tr>
        <tr><td style={t} colSpan={2}>Net Pay</td><td style={{ ...right, height: "13pt" }}>Rs. {money(r.net)}</td><td style={t} colSpan={3} /><td style={t} /></tr>
        <tr><td style={t} colSpan={7}>{words(r.net)}</td></tr>
      </tbody></table>
      <SlipFoot gap="20pt" />
    </div>
  );
}

const tall: CSSProperties = { ...mid, padding: 0, fontWeight: 700 };
const Up = ({ children }: { children: ReactNode }) => (
  <div style={{ writingMode: "vertical-rl", transform: "rotate(180deg)", margin: "0 auto", maxHeight: "56pt", lineHeight: 1.05, textAlign: "center" }}>{children}</div>
);

function SalaryRegister({ list, from, d, general, last }: { list: LayoutRow[]; from: number; d: PayLayoutData; general: boolean; last: boolean }) {
  const s = d.site, earn = d.earnCols, n = earn.length + 1 + d.dedCols.length;
  const size = n > 16 ? 4.6 : n > 12 ? 5.4 : 6.2;
  const v: CSSProperties = { ...mid, padding: "0 1pt", fontSize: `${size}pt` };
  const sum = (f: (r: LayoutRow) => number) => plain(d.rows.reduce((a, r) => a + f(r), 0));
  const left = [`Client ID : ${s.clientCode}`, `Client Name : ${s.clientName}`, `Site Name : ${s.siteName}`, `EPF Reg No : ${s.epfReg}`, `ESI Reg No : ${s.esiReg}`];
  return (
    <>
      <div style={{ textAlign: "center", fontWeight: 700 }}>
        <div style={{ fontSize: "15pt" }}>{s.company.toUpperCase()}</div>
        {general && <div style={{ fontWeight: 400 }}>{s.companyAddress}</div>}
        <div style={{ fontSize: "9pt" }}>Payment for the period of : {dmy(d.start)} to {dmy(d.end)}</div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", fontWeight: 700, fontSize: "8.5pt", lineHeight: 1.45, padding: "0 28pt 5pt" }}>
        <div>{left.map((x) => <div key={x}>{x}</div>)}</div>
        <div style={{ textAlign: "right" }}><div>Wage Month : {wageMonth(d.end).replace(" ", "-")}</div><div>Providing security Services</div></div>
      </div>
      <table style={table}>
        <colgroup>
          {[2, 4, 13, 7, 4.4, 3, 3, 3].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
          {Array.from({ length: n }, (_, i) => <col key={`c${i}`} />)}
          {[4.4, 4.2, 4.4, 5].map((w, i) => <col key={`e${i}`} style={{ width: `${w}%` }} />)}
        </colgroup>
        <thead style={{ fontSize: "7pt" }}>
          <tr>
            {["SI No", "ID No", "Employee Name", "Designation", "Fixed Wages", general ? "Duties" : "Duties Done", "OT/Others", "Total Duties"].map((h) => <th key={h} style={tall} rowSpan={2}><Up>{h}</Up></th>)}
            <th style={{ ...tall, height: "14pt" }} colSpan={earn.length + 1}>Earned Wages</th>
            <th style={tall} rowSpan={2}><Up>Gross Amount</Up></th>
            <th style={tall} colSpan={d.dedCols.length}>Deductions</th>
            {["Total Deductions", "Net Pay", "Signature / Thumb Impression"].map((h) => <th key={h} style={tall} rowSpan={2}><Up>{h}</Up></th>)}
          </tr>
          <tr style={{ height: "58pt", fontSize: "6pt" }}>
            {[...earn.map((c) => c.label), "OverTime Amount"].map((h) => <th key={h} style={tall}><Up>{h.toUpperCase()}</Up></th>)}
            {d.dedCols.map((c) => <th key={c.key} style={tall}><Up>{c.label}</Up></th>)}
          </tr>
        </thead>
        <tbody>
          {list.map((r, i) => (
            <tr key={r.id} style={{ height: general ? "56pt" : "48pt" }}>
              <td style={v}>{from + i + 1}</td><td style={v}>{r.code}</td>
              <td style={{ ...cell, fontSize: "6.5pt", lineHeight: 1.45 }}>{r.name}<br />ESI No :{r.person.esi}<br />UAN No :{r.person.uan}<br />A/c No :{r.person.account}{general && <><br />IFSC :{r.person.ifsc}</>}</td>
              <td style={v}>{r.designation}</td><td style={v}>{plain(r.rate)}</td><td style={v}>{r.duties.toFixed(2)}</td>
              <td style={v}>{general ? `${r.otDays.toFixed(2)}/${r.relieverDays}` : r.otDays + r.relieverDays}</td><td style={v}>{r.duties + r.otDays + r.relieverDays}</td>
              {earn.map((c) => <td key={c.key} style={v}>{plain(amountOf(r.earned, c))}</td>)}<td style={v}>{plain(r.overtime)}</td>
              <td style={v}>{plain(r.gross)}</td>
              {d.dedCols.map((c) => <td key={c.key} style={v}>{plain(amountOf(r.ded, c))}</td>)}
              <td style={v}>{plain(r.totalDed)}</td><td style={{ ...v, fontWeight: 700 }}>{plain(r.net)}</td><td style={v} />
            </tr>
          ))}
          {last && (
            <tr style={{ height: "18pt", fontWeight: 700 }}>
              <td style={mid} colSpan={4}>Total</td><td style={v}>{sum((r) => r.rate)}</td><td style={v}>{sum((r) => r.duties)}</td><td style={v}>{sum((r) => r.otDays + r.relieverDays)}</td><td style={v}>{sum((r) => r.duties + r.otDays + r.relieverDays)}</td>
              {earn.map((c) => <td key={c.key} style={v}>{sum((r) => amountOf(r.earned, c))}</td>)}<td style={v}>{sum((r) => r.overtime)}</td><td style={v}>{sum((r) => r.gross)}</td>
              {d.dedCols.map((c) => <td key={c.key} style={v}>{sum((r) => amountOf(r.ded, c))}</td>)}
              <td style={v}>{sum((r) => r.totalDed)}</td><td style={v}>{sum((r) => r.net)}</td><td style={v} />
            </tr>
          )}
        </tbody>
      </table>
    </>
  );
}

function FormB({ list, from, page, d }: { list: LayoutRow[]; from: number; page: number; d: PayLayoutData }) {
  const s = d.site, rates = formBRates(d.rows).slice(0, 6), v: CSSProperties = { ...mid, padding: "0 1pt", fontSize: "7pt" };
  return (
    <>
      <div style={{ textAlign: "center", fontWeight: 700, paddingBottom: "10pt" }}><div style={{ fontSize: "12pt" }}>FORM B</div><div>Wage Register</div></div>
      {page === 1 && (
        <table style={{ ...table, marginBottom: "12pt" }}><tbody>
          <tr><td style={{ ...mid, height: "12pt" }} colSpan={rates.length + 1}><B>Rate of Minimum Wages for {wageMonth(d.end)}</B></td></tr>
          <tr><td style={{ ...mid, width: "8%", height: "12pt" }} />{rates.map((x) => <td key={x.designation} style={{ ...mid, height: "12pt" }}>{x.designation}</td>)}</tr>
          <tr><td style={{ ...mid, height: "12pt" }}><B>Minimum Basic</B></td>{rates.map((x) => <td key={x.designation} style={{ ...mid, height: "12pt" }}>{x.basic ? x.basic.toFixed(2) : ""}</td>)}</tr>
          <tr><td style={{ ...mid, height: "12pt" }}><B>DA</B></td>{rates.map((x) => <td key={x.designation} style={{ ...mid, height: "12pt" }}>{x.da ? x.da.toFixed(2) : ""}</td>)}</tr>
          <tr><td style={{ ...mid, height: "12pt" }}><B>OverTime</B></td>{rates.map((x) => <td key={x.designation} style={{ ...mid, height: "12pt" }} />)}</tr>
        </tbody></table>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", padding: "0 3pt 8pt" }}><span>Name Of The Establishment : {s.company}</span><span>Name Of The Owner : {s.clientCode} - {s.clientName}</span><span>LIN</span></div>
      <div style={{ padding: "0 3pt 8pt" }}>Wage period From {dmy(d.start)} To {dmy(d.end)}</div>
      <table style={table}>
        <Cols w={[3.2, 12.4, 5, 4, 4.4, 5, 4, 4.6, 5, 4.6, 5, 5.2, 4.6, 4.2, 4, 4, 4.4, 4.4, 5, 5]} />
        <thead style={{ fontSize: "7pt" }}>
          <tr>{["SI No", "Name", "Rate Of Wage", "No Of Days Worked", "Overtime Days Worked"].map((h) => <th key={h} style={{ ...mid, fontWeight: 400, padding: "0 1pt" }} rowSpan={2}>{h}</th>)}<th style={{ ...mid, fontWeight: 400 }} colSpan={7}>Earnings</th><th style={{ ...mid, fontWeight: 400 }} colSpan={8}>Deductions</th></tr>
          <tr style={{ height: "30pt" }}>{["Basic", "Special Basic", "DA", "Payment Overtime", "HRA", "Others", "Total ", "PF", "ESIC", "Society", "Income Tax", "Insurance", "Others ", "Recoveries", "Total"].map((h) => <th key={h} style={{ ...mid, fontWeight: 400, padding: 0, fontSize: "6.5pt" }}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {list.map((r, i) => {
            const b = formBSplit(r);
            return (
              <tr key={r.id} style={{ height: "34pt" }}>
                <td style={v}>{from + i + 1}</td><td style={v}>{r.name}</td><td style={v}>{plain(r.rate)}</td><td style={v}>{r.duties.toFixed(2)}</td><td style={v}>{(r.otDays + r.relieverDays).toFixed(2)}</td>
                {[b.basic, 0, b.da, b.overtime, b.hra, b.others, b.total, b.pf, b.esic, b.society, b.tax, b.insurance, b.dedOthers, b.recoveries, b.dedTotal].map((x, j) => <td key={j} style={v}>{plain(x)}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div style={{ textAlign: "center", paddingTop: "10pt" }}>Page {page}</div>
    </>
  );
}

const T_RULES = [
  "(See Rule 24(9-B of Karnataka Shops and Commercial Establishment Rules,1963) in lieu of",
  "1. Form I, II of Rule22(4); Form IV of Rule 28(2); Form V and VII of Rule 29(1) and (5) of the Karnataka Minimum Wages Rules,1958",
  "2. Form I of Rule3(1) of the Karnataka Payment of Wages Rules 1963.",
  "3. Form XIII of Rules 75; Form XV, XVII, XX, XXI, XXII, XXIII of Rule 78(1)(a)(i),(ii) and (iii) of the Contract Labour (Regulation and Abolition) Karnataka Rules1974.",
  "4. Form XIII of Rule43; Form XVII,XVIII, XIX, XX,XXI, XXII of Rule 46(2)(a),(c) and (d) of Karnataka Interstate Migrant Workmen Rules 1981.",
];
function FormTHead({ d }: { d: PayLayoutData }) {
  const s = d.site;
  return (
    <>
      <div style={{ textAlign: "center", fontWeight: 700, lineHeight: 1.4 }}>FORM-T<br />COMBINED MUSTER ROLL cum REGISTER OF WAGES {wageMonth(d.end)}<br />The Karnataka Shops &amp; Commercial Establishments Act, 1961 &amp; Rules 1963</div>
      <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr 1fr", gap: "10pt", fontWeight: 700, fontSize: "6pt", lineHeight: 1.5, padding: "8pt 2pt" }}>
        <div>{T_RULES.map((x) => <div key={x}>{x}</div>)}</div>
        <div>Name &amp; Address of Contractor :<br />{s.company}<br />{s.companyAddress}</div>
        <div>Name &amp; Address of Establishment (Location of Work) :<br />{s.siteName}<br />{s.siteAddress}</div>
        <div>Name &amp; Address of Principal Employer :<br />{s.principalName}<br />{s.principalAddress}</div>
      </div>
    </>
  );
}
const short = (c: string) => (c === "WO" ? "W" : c);

function FormTMuster({ list, from, d }: { list: LayoutRow[]; from: number; d: PayLayoutData }) {
  const v: CSSProperties = { ...mid, padding: "0 1pt", fontSize: "5.4pt", height: "20pt" };
  return (
    <>
      <FormTHead d={d} />
      <table style={table}>
        <colgroup>{[1.8, 3.4, 8, 6.4, 3, 7, 5, 5.4, 5.8, 4.2].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}{d.dates.map((x) => <col key={x} />)}{[3, 2.8, 2.8].map((w, i) => <col key={`e${i}`} style={{ width: `${w}%` }} />)}</colgroup>
        <thead><tr style={{ height: "48pt" }}>
          {["Sr. No.", "Emp. ID", "Name Of The Employee", "Father / Husband Name", "Gender", "Designation", "Date Of Joining", "ESI No", "UAN No", "Wages Fixed Including VDA"].map((h) => <th key={h} style={{ ...v, fontWeight: 700 }}>{h}</th>)}
          {d.dates.map((x) => <th key={x} style={{ ...v, padding: 0 }}>{x.slice(8)}</th>)}
          {["Date of susp.", "Payable Days", "Total OT Hrs"].map((h) => <th key={h} style={{ ...v, padding: 0, fontSize: "4.8pt" }}>{h}</th>)}
        </tr></thead>
        <tbody>{list.map((r, i) => (
          <tr key={r.id}>
            <td style={v}>{from + i + 1}</td><td style={v}>{r.code}</td><td style={v}>{r.name}</td><td style={v}>{r.person.father}</td><td style={v}>{r.person.gender}</td><td style={v}>{r.designation}</td><td style={v}>{dmy(r.person.joining).replace(/-/g, "/")}</td><td style={v}>{r.person.esi}</td><td style={v}>{r.person.uan}</td><td style={v}>{plain(r.rate)}</td>
            {r.codes.map((c, j) => <td key={d.dates[j]} style={{ ...v, padding: 0 }}>{short(c)}</td>)}
            <td style={v} /><td style={v}>{r.duties.toFixed(2)}</td><td style={v}>{r.otHours}</td>
          </tr>
        ))}</tbody>
      </table>
    </>
  );
}

function FormTWages({ list, from, d }: { list: LayoutRow[]; from: number; d: PayLayoutData }) {
  const v: CSSProperties = { ...mid, padding: "0 1pt", fontSize: "5.8pt", height: "20pt" };
  const heads = ["Sr. No.", "Emp. ID", "Name Of The Employee"];
  return (
    <>
      <FormTHead d={d} />
      <table style={table}>
        <colgroup><col style={{ width: "2.2%" }} /><col style={{ width: "4.5%" }} /><col style={{ width: "13%" }} /></colgroup>
        <thead>
          <tr>{heads.map((h) => <th key={h} style={v} rowSpan={2}>{h}</th>)}<th style={v} colSpan={d.earnCols.length + 2}>Earned Wages</th><th style={v} colSpan={d.dedCols.length + 1}>Deductions</th><th style={v} rowSpan={2}>Net Pay</th><th style={v} rowSpan={2}>Mode of Payment / Account No</th><th style={v} rowSpan={2}>Signature / Thumb Impression</th></tr>
          <tr style={{ height: "28pt" }}>{[...d.earnCols.map((c) => c.label), "OverTime Amount", "Gross", ...d.dedCols.map((c) => c.label), "Total"].map((h, i) => <th key={`${h}${i}`} style={{ ...v, padding: 0, fontSize: "5pt" }}>{h}</th>)}</tr>
        </thead>
        <tbody>{list.map((r, i) => (
          <tr key={r.id}>
            <td style={v}>{from + i + 1}</td><td style={v}>{r.code}</td><td style={v}>{r.name}</td>
            {d.earnCols.map((c) => <td key={c.key} style={v}>{plain(amountOf(r.earned, c))}</td>)}<td style={v}>{plain(r.overtime)}</td><td style={v}><B>{plain(r.gross)}</B></td>
            {d.dedCols.map((c) => <td key={c.key} style={v}>{plain(amountOf(r.ded, c))}</td>)}<td style={v}>{plain(r.totalDed)}</td><td style={v}><B>{plain(r.net)}</B></td>
            <td style={{ ...v, fontSize: "5pt", overflowWrap: "anywhere" }}>{r.person.account}</td><td style={v} />
          </tr>
        ))}</tbody>
      </table>
    </>
  );
}

export function PayLayoutPages({ layout, d, draft }: { layout: PayLayoutKey; d: PayLayoutData; draft: boolean }) {
  const pages = (size: number, wide: boolean, body: (list: LayoutRow[], from: number, page: number, last: boolean) => ReactNode, pad?: string) =>
    chunk(d.rows, size).map((list, i, all) => <Sheet key={`${layout}${i}`} wide={wide} draft={draft} pad={pad}>{body(list, i * size, i + 1, i === all.length - 1)}</Sheet>);
  switch (layout) {
    case "payslip":
      return pages(1, false, ([r]) => <><FormXix r={r} d={d} /><div style={{ padding: "3pt" }}>This is computer generated payslip hence signature is not required</div></>);
    case "general":
      return pages(1, false, ([r]) => <GeneralSlip r={r} d={d} />);
    case "compliance":
      return pages(1, false, ([r]) => <ComplianceSlip r={r} d={d} />);
    case "combined":
      return pages(2, false, (list) => list.map((r) => <HalfSlip key={r.id} r={r} d={d} />), "14pt 28pt");
    case "salary":
      return pages(7, true, (list, from, _p, last) => <SalaryRegister list={list} from={from} d={d} general={false} last={last} />, "14pt 8pt");
    case "salaryGeneral":
      return pages(6, true, (list, from, _p, last) => <SalaryRegister list={list} from={from} d={d} general last={last} />, "14pt 8pt");
    case "formB":
      return pages(6, true, (list, from, page) => <FormB list={list} from={from} page={page} d={d} />, "14pt 12pt");
    case "formT":
      return [
        ...pages(15, true, (list, from) => <FormTMuster list={list} from={from} d={d} />, "10pt"),
        ...chunk(d.rows, 15).map((list, i) => <Sheet key={`w${i}`} wide draft={draft} pad="10pt"><FormTWages list={list} from={i * 15} d={d} /></Sheet>),
      ];
    default:
      return null;
  }
}
