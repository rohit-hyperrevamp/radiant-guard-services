import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx-js-style";
import { checkSite, summarizeChecks } from "./month-check";
import { checkSheets, misSheets, monthCheckWorkbook } from "./month-check-export";
import { compareMis } from "./month-check-mis";

const NAMES = ["Summary", "Matched", "Differences", "Only in MIS", "Only in Radiant"];
const site = (id: string, issued: number) => checkSite({
  id, code: `CLI${id}`, name: `Site ${id}`, customer: "Org", customerId: "o", closed: false, start: "2026-11-21", end: "2026-12-20", marked: true,
  status: { attendance: "approved", payroll: "processed", finalised: true } as never, processedDuties: 60,
  money: { internal: false, markedDuties: 60, countedDuties: 60, leftOut: { people: 0, duties: 0, names: [] }, payrollDuties: 60, payrollBlocked: null, unpaid: [], gaps: [], billedDuties: 60, otDuties: 0, rates: { perDay: [100], monthly: [], ot: [] }, unbilled: [], amount: 6000, parts: [{ key: "main", label: "Main invoice", amount: 6000 }] },
  issued: [{ id, part: "main", invoiceNo: `INV/${id}`, amount: issued, sites: 1 }],
});

describe("month-end check workbook", () => {
  it("has the five sheets, with every client where it belongs", () => {
    const results = [site("1", 6000), site("2", 5500)];
    const wb = monthCheckWorkbook(XLSX, checkSheets("December 2026", results, summarizeChecks(results)));
    expect(wb.SheetNames).toEqual(NAMES);
    const rows = (n: string) => XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[n]);
    expect(rows("Matched").map((r) => r["Client code"])).toEqual(["CLI1"]);
    expect(rows("Differences")).toMatchObject([{ "Client code": "CLI2", "Our amount": 6000, "Issued amount": 5500, "Value (₹)": 500 }]);
  });
  it("keeps both sides of the client's file and leaves a missing figure blank", () => {
    const base = { alias: null, sap: null, customerId: "o", customer: "Org", ot: 0, rates: [100] };
    const res = compareMis(
      [{ line: 2, code: "CLI1", sap: "", name: "", duties: 60, ot: null, rate: 100, amount: null }, { line: 3, code: "", sap: "", name: "Elsewhere", duties: 5, ot: null, rate: null, amount: 500 }],
      [{ ...base, id: "1", code: "CLI1", name: "Site 1", duties: 60, amount: 6000 }, { ...base, id: "2", code: "CLI2", name: "Site 2", duties: 30, amount: 3000 }],
    );
    const sheets = misSheets("December 2026", "client.xlsx", res);
    expect(sheets.map((s) => s.name)).toEqual(NAMES);
    expect(sheets.map((s) => s.rows.length)).toEqual([8, 2, 1, 2, 2]);
    expect(sheets[1].rows[1][9]).toBeNull();
  });
});
