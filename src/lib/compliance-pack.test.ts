import { describe, expect, it } from "vitest";
import { cutFor, esicRows, esicChallans, fileProblem, filesForState, memberLines, pfRows, readFileFacts, readingText, gstFor, joinDraftPt, ptRows, stateName, summaryTables, type MonthSlip, type PageText } from "./compliance-pack";
import { crc32, safeFileName, zipStore } from "./zip-store";

const slip = (id: string, unitId: string, ded: [string, number][], over: Partial<MonthSlip> = {}): MonthSlip => ({
  unitId, clientCode: unitId, clientName: `Client ${unitId}`, state: "Maharashtra", start: "2026-08-01", end: "2026-08-31", source: "processed", uan: "100000000001", ip: "3300000001", gender: "Male",
  pay: { candidateId: id, employeeCode: id, name: `Guard ${id}`, paidDays: 26, edDays: 0, gross: 20531, netPay: 0, earnings: [], deductions: ded.map(([name, amount]) => ({ name, amount })) }, ...over,
});

describe("government files are recognised from their own words", () => {
  it.each([
    ["PROVISIONAL CHALLAN FOR WAGE MONTH : AUG 2026 | EMPLOYEES' PROVIDENT FUND TRRN : 2609315517238", "pf_challan", "2026-08", ""],
    ["Payment Confirmation Receipt TRRN : 2609315517238 Wage Month : AUG-2026 Total Amount (Rs) : 1,69,36,542", "pf_trrn", "2026-08", ""],
    ["RETURN STATEMENT ( Regular Return ) : Aug 2026 EMPLOYEE'S PROVIDENT FUND ORGANISATION", "pf_ecr", "2026-08", ""],
    ["Employees' State Insurance Corporation Contribution History Of 33000000000001018 for Aug2026", "esic_ecr", "2026-08", "33000000000001018"],
    ["Transaction Details Employer's Code No: 33000000000001018 Challan Period: Aug-2026 Amount Paid: 768291.00", "esic_challan", "2026-08", "33000000000001018"],
    ["FORM III B Electronic Return under The Maharashtra State Tax on Professions, Trades Period Sep 2026", "pt_return", null, "Maharashtra"],
    ["ptax.tgct.gov.in Type of Tax Profession Tax Tax Period Aug-2026", "pt_challan", "2026-08", "Telangana"],
    ["GOODS AND SERVICES TAX PAYMENT RECEIPT CPIN: 1 GSTIN: 30AAAAA0000A1Z5", "gst_challan", null, "Goa"],
    ["", null, null, ""],
  ])("%s", (text, kind, month, scope) => {
    expect(readFileFacts(text)).toMatchObject({ kind, month, scope });
  });
  it("a challan that mentions the receipt is still a challan; labels stored apart from values are read by position", () => {
    expect(readFileFacts("PROVISIONAL CHALLAN FOR WAGE MONTH : AUG 2026 TRRN : 2609315517238 Note : not a payment confirmation receipt.").kind).toBe("pf_challan");
    const p: PageText = { page: 1, rotate: 0, items: [{ s: "AUG-2026", x: 300, y: 600, w: 40 }, { s: "Payment Confirmation Receipt", x: 200, y: 700, w: 90 }, { s: "2609315517238", x: 300, y: 650, w: 60 }, { s: "TRRN :", x: 60, y: 651, w: 30 }, { s: "Wage Month :", x: 60, y: 601, w: 50 }] };
    expect(readFileFacts(readingText(p))).toMatchObject({ kind: "pf_trrn", month: "2026-08", trrn: "2609315517238" });
  });
  it("GST counts issued invoices only, for the picked clients", () => {
    const i = (number: string, units: string[]) => ({ number, date: "", party: "", state: "", registration: "", taxable: 1, cgst: 0, sgst: 0, igst: 0, total: 1, units });
    const list = [i("1", ["a"]), i("2", []), i("3", ["b", "c"])];
    expect(gstFor(list, []).map((x) => x.number)).toEqual(["1", "3"]);
    expect(gstFor(list, ["c"]).map((x) => x.number)).toEqual(["3"]);
  });
  it("refuses a file of another kind or month, and a scanned return", () => {
    const ecr = readFileFacts("RETURN STATEMENT ( Regular Return ) : Jul 2026 EMPLOYEE'S PROVIDENT FUND");
    expect(fileProblem(ecr, "pf", "pf_challan", "2026-07")).toMatch(/PF ECR, not a PF Challan/);
    expect(fileProblem(ecr, "pf", "pf_ecr", "2026-08")).toMatch(/July 2026, not August 2026/);
    expect(fileProblem(ecr, "pf", "pf_ecr", "2026-07")).toBeNull();
    expect(fileProblem(readFileFacts(""), "pf", "pf_ecr", "2026-08")).toMatch(/not a scan/);
    expect(fileProblem(readFileFacts(""), "pt", "pt_challan", "2026-08")).toBeNull();
  });
});

describe("a client's guards on a return", () => {
  const page = (n: number, ids: string[]): PageText => ({ page: n, rotate: 90, items: ids.flatMap((s, i) => [{ s: String(i), x: 100 + i * 25, y: 20, w: 8 }, { s, x: 100 + i * 25, y: 48, w: 60 }, { s: "NAME", x: 100 + i * 25, y: 130, w: 80 }, { s: "0", x: 100 + i * 25, y: 780, w: 8 }]) });
  const lines = memberLines("pf_ecr", [page(1, ["100000000001", "100000000002"]), page(2, ["100000000003"]), page(3, ["100000000004", "100000000005"])]);
  it("finds every member and the whole line of each", () => {
    expect(lines).toHaveLength(5);
    const [, p, x, y, w, h] = lines[1];
    expect(p).toBe(1);
    expect(x).toBeLessThan(125); expect(x + w).toBeGreaterThan(122); expect(w).toBeLessThan(25);
    expect([y, y + h]).toEqual([17, 791]);
  });
  it("reads a number printed together with its serial, and ignores a 12-digit number elsewhere", () => {
    const p = page(1, ["100000000001", "100000000002"]);
    p.items = p.items.map((i) => (i.s === "100000000002" ? { ...i, s: "1673 100000000002", y: 23, w: 85 } : i));
    p.items.push({ s: "260900000000", x: 137, y: 607, w: 60 });
    expect(memberLines("pf_ecr", [p]).map((l) => l[0])).toEqual(["100000000001", "100000000002"]);
  });
  it("keeps the first page and only the pages with the client's guards", () => {
    const cut = cutFor(lines, ["100000000005", "100000000099"]);
    expect(cut.pages).toEqual([1, 3]);
    expect([...cut.found]).toEqual(["100000000005"]);
    expect(cutFor(lines, []).pages).toEqual([1]);
  });
});

describe("summaries", () => {
  it("reads PF wages from the deduction and shares the pension limit over a guard's clients", () => {
    const rows = pfRows([slip("a", "C1", [["EPF", 1440]]), slip("a", "C2", [["EPF", 960]]), slip("b", "C2", [["ESI", 10]])]);
    expect(rows.map((r) => [r.epfWages, r.epsWages, r.ee])).toEqual([[12000, 12000, 1440], [8000, 3000, 960]]);
    for (const r of rows) expect(Math.round((r.eps + r.er) * 100) / 100).toBe(r.ee);
  });
  it("uses the saved employer ESIC line when there is one", () => {
    const s = slip("a", "C1", [["ESI", 150]]);
    expect(esicRows([s])[0]).toMatchObject({ wages: 20000, er: 650 });
    expect(esicRows([{ ...s, pay: { ...s.pay, employer: [{ name: "ER ESIC 3.25%", amount: 647.4 }] } }])[0]).toMatchObject({ wages: 19920, er: 647.4 });
  });
  it("client-wise and guard-wise totals agree", () => {
    const t = summaryTables("pt", [slip("a", "C1", [["Professional Tax", 200]]), slip("b", "C2", [["PT", 200]], { state: "Telangana" })], (_f, v) => v);
    const sum = (kind: string) => { const x = t.find((y) => y.kind === kind)!; return x.totals[x.heads.indexOf("Professional Tax Amount")]; };
    expect(["lines", "clients", "people", "states"].map(sum)).toEqual([400, 400, 400, 400]);
    expect(t.find((x) => x.kind === "total")!.rows.at(-1)).toEqual(["Professional Tax Amount", 400]);
    expect(t.find((x) => x.kind === "states")!.rows.map((r) => r[1])).toEqual(["Maharashtra", "Telangana"]);
  });
  it("uses the old payroll's sheets and columns, and lists who has no PF", () => {
    const t = summaryTables("pf", [slip("a", "C1", [["EPF", 1200]]), slip("b", "C2", [["ESI", 10]])], (_f, v) => v);
    expect(t.map((x) => x.name)).toEqual(["EPF Summary", "Non EPF Summary", "EPF Client Wise Summary", "EPF Employee Wise Summary", "EPF Total Summary"]);
    expect(t[0].heads).toHaveLength(25);
    expect(t[1].rows.map((r) => r.at(-1))).toEqual(["EPF Amount Zero"]);
  });
  it("pension limit is 15,000 up to August 2026 and 25,000 after; pension stops at 58, EDLI does not", () => {
    const pf = (end: string, over = {}) => { const r = pfRows([slip("a", "C1", [["EPF", 3600]], { end, ...over })])[0]; return [r.epsWages, r.edliWages, Math.round((r.eps + r.er) * 100) / 100]; };
    expect(pf("2026-08-31")).toEqual([15000, 15000, 3600]);
    expect(pf("2026-09-30")).toEqual([25000, 25000, 3600]);
    expect(pf("2026-11-30", { dob: "1968-11-30" })).toEqual([0, 25000, 3600]);
    expect(pf("2026-11-30", { dob: "1968-12-01" })).toEqual([25000, 25000, 3600]);
    expect(pf("2026-11-30", { epsOff: true })).toEqual([0, 25000, 3600]);
  });
  it("a guard at two clients of a draft month pays one month's PT, and his net pay follows", () => {
    const a = slip("a", "C1", [["PT", 0]]), b = slip("a", "C2", [["PT", 200]]), alone = slip("b", "C1", [["PT", 200]]);
    const net = b.pay.netPay, slab = (g: number) => (g > a.pay.gross ? 300 : 200);
    joinDraftPt([a, b, alone], new Map([a, b, alone].map((s) => [s, slab])));
    expect(ptRows([a, b, alone]).map((r) => r.tax)).toEqual([200, 100, 200]);
    expect(b.pay.netPay - net).toBe(100);
  });
});

describe("which files a client gets", () => {
  const f = (id: string, kind: never, scope: string) => ({ id, kind, scope, file_name: id });
  it("PT and GST by the client's state; ESIC by the return its guards are on", () => {
    const files = [f("1", "pt_challan" as never, "Maharashtra"), f("2", "pt_challan" as never, "Telangana"), f("3", "pt_return" as never, "")];
    expect(filesForState(files, ["pt_challan", "pt_return"], "MAHARASHTRA").map((x) => x.id)).toEqual(["1", "3"]);
    const es = [f("a", "esic_challan" as never, "11"), f("b", "esic_challan" as never, "22")];
    expect(esicChallans(es, ["22"], "11").map((x) => x.id)).toEqual(["b"]);
    expect(esicChallans(es, [], "11").map((x) => x.id)).toEqual(["a"]);
    expect(stateName("Gujrat")).toBe("Gujarat");
  });
});

describe("zip", () => {
  it("writes a file every ZIP tool reads", () => {
    const text = new TextEncoder().encode("123456789");
    expect(crc32(text)).toBe(0xcbf43926);
    const z = zipStore([{ path: "a/1. PF.pdf", bytes: text }, { path: "b.txt", bytes: new Uint8Array() }]);
    const v = new DataView(z.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint16(z.length - 12, true)).toBe(2);
    expect(v.getUint32(v.getUint32(z.length - 6, true), true)).toBe(0x02014b50);
    expect(safeFileName('A/B: "C" <D>. ')).toBe("A B C D");
  });
});
