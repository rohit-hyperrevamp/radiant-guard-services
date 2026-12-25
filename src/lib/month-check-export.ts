/** The Month-end check workbook: Summary, Matched, Differences, Only in MIS, Only in Radiant. */
import type { WorkBook, WorkSheet } from "xlsx-js-style";
import { dateRangeLabel } from "@/lib/date-range-label";
import { DIFFERENCE_LABEL, PENDING_LABEL, type CheckResult, type CheckSummary, type PendingStep } from "@/lib/month-check";
import type { MisCompared, MisDifference, MisResult } from "@/lib/month-check-mis";

type Value = string | number | null;
export type SheetRows = { name: string; rows: Value[][] };
const rateText = (rates: number[]) => (rates.length > 1 ? rates.map((r) => r.toFixed(2)).join(" / ") : rates[0] ?? null);
const MIS_DIFFERS: Record<MisDifference, string> = { duties: "Duties", rate: "Rate", amount: "Amount" };
const NO_FILE = "No client MIS file was compared.";

const CHECK_HEAD = ["Client code", "Client", "Organization", "Period", "Attendance duties", "Payroll duties", "Invoice duties", "Our amount", "Issued amount"];
function checkCells(r: CheckResult): Value[] {
  const m = r.site.money;
  // A group invoice's value is not one client's amount.
  const own = r.site.issued.filter((i) => i.sites === 1 && i.amount != null);
  return [
    r.site.code, r.site.name, r.site.customer, dateRangeLabel(r.site.start, r.site.end),
    m?.markedDuties ?? null, r.payrollDuties, m?.billedDuties ?? null, m ? m.amount : null,
    own.length && own.length === r.site.issued.length ? Math.round(own.reduce((t, i) => t + (i.amount ?? 0), 0) * 100) / 100 : null,
  ];
}

export function checkSheets(month: string, results: CheckResult[], s: CheckSummary): SheetRows[] {
  const pending = results.filter((r) => r.pending.length);
  return [
    { name: "Summary", rows: [
      ["Month-end check", month], [],
      ["Clients", s.clients], ["Matching", s.matching], ["With a difference", s.difference], ["Still pending", s.pending],
      ...(Object.keys(PENDING_LABEL) as PendingStep[]).map((k): Value[] => [`   ${PENDING_LABEL[k]}`, s.steps[k]]),
      ["Value of the differences (₹)", s.value], ["Differences without an amount", s.withoutValue], ["Approved, waiting to be invoiced (₹)", s.toInvoice],
      ...(pending.length ? [[], ["Still to be done"], ["Client code", "Client", "Organization", "What is pending"], ...pending.map((r): Value[] => [r.site.code, r.site.name, r.site.customer, r.pending.map((p) => PENDING_LABEL[p]).join(", ")])] : []),
    ] },
    { name: "Matched", rows: [[...CHECK_HEAD, "Note"], ...results.filter((r) => r.bucket === "matching").map((r) => [...checkCells(r), r.note])] },
    { name: "Differences", rows: [
      [...CHECK_HEAD, "Difference", "Reason", "Value (₹)"],
      ...results.flatMap((r) => r.differences.map((d) => [...checkCells(r), DIFFERENCE_LABEL[d.kind], d.reason, d.value])),
    ] },
    { name: "Only in MIS", rows: [[NO_FILE]] },
    { name: "Only in Radiant", rows: [[NO_FILE]] },
  ];
}

export function misSheets(month: string, file: string, res: MisResult): SheetRows[] {
  const head = ["Client code", "Client", "SAP code", "Matched by", "Their duties", "Our duties", "Duties difference", "Their rate", "Our rate", "Their amount", "Our amount", "Amount difference", "What differs"];
  const by = { code: "Client code", sap: "SAP code", name: "Name" } as const;
  const line = (c: MisCompared): Value[] => [
    c.site.code, c.site.name, c.site.sap, by[c.by], c.theirs.duties, c.site.duties, c.dutyGap, rateText(c.theirs.rates), rateText(c.site.rates),
    c.theirs.amount, c.site.amount, c.amountGap, c.oursMissing ? "Our figure is not available" : c.differs.map((d) => MIS_DIFFERS[d]).join(", ") || null,
  ];
  const same = res.compared.filter((c) => !c.differs.length && !c.oursMissing);
  const differ = res.compared.filter((c) => c.differs.length || c.oursMissing);
  const total = (list: (number | null)[]) => Math.round(list.reduce<number>((t, n) => t + (n ?? 0), 0) * 100) / 100;
  return [
    { name: "Summary", rows: [
      ["Compared with the client's MIS", month], ["File", file], [],
      ["", "Clients", "Their duties", "Our duties", "Their amount", "Our amount"],
      ...([["Matched", same], ["Differences", differ]] as const).map(([label, list]): Value[] => [
        label, list.length, total(list.map((c) => c.theirs.duties)), total(list.map((c) => c.site.duties)), total(list.map((c) => c.theirs.amount)), total(list.map((c) => c.site.amount)),
      ]),
      ["Only in MIS", res.onlyInMis.length, total(res.onlyInMis.map((u) => u.theirs.duties)), null, total(res.onlyInMis.map((u) => u.theirs.amount)), null],
      ["Only in Radiant", res.onlyInRadiant.length, null, total(res.onlyInRadiant.map((x) => x.duties)), null, total(res.onlyInRadiant.map((x) => x.amount))],
    ] },
    { name: "Matched", rows: [head, ...same.map(line)] },
    { name: "Differences", rows: [head, ...differ.map(line)] },
    { name: "Only in MIS", rows: [["In the file", "Why it is not matched", "Rows in the file", "Duties", "Rate", "Amount"], ...res.onlyInMis.map((u): Value[] => [u.label, u.reason, u.theirs.lines.join(", "), u.theirs.duties, rateText(u.theirs.rates), u.theirs.amount])] },
    { name: "Only in Radiant", rows: [["Client code", "Client", "SAP code", "Organization", "Our duties", "Our rate", "Our amount"], ...res.onlyInRadiant.map((x): Value[] => [x.code, x.name, x.sap, x.customer, x.duties, rateText(x.rates), x.amount])] },
  ];
}

const MONEY = /amount|value|rate/i;
export function monthCheckWorkbook(XLSX: typeof import("xlsx-js-style"), sheets: SheetRows[]): WorkBook {
  const wb = XLSX.utils.book_new();
  for (const { name, rows } of sheets) {
    const ws: WorkSheet = XLSX.utils.aoa_to_sheet(rows);
    const cols = Math.max(1, ...rows.map((r) => r.length));
    ws["!cols"] = Array.from({ length: cols }, (_, c) => ({ wch: Math.min(60, Math.max(10, ...rows.map((r) => String(r[c] ?? "").length + 2))) }));
    const listed = name !== "Summary" && rows.length > 1;
    rows.forEach((row, r) => row.forEach((v, c) => {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (!cell) return;
      if (r === 0) cell.s = { font: { bold: true } };
      else if (typeof v === "number" && MONEY.test(String((name === "Summary" ? row[0] : rows[0][c]) ?? ""))) cell.z = "#,##0.00";
    }));
    if (listed) ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: cols - 1 } }) };
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return wb;
}
