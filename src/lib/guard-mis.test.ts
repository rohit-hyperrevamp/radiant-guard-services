import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx-js-style";
import { guardMisSections, guardMisWorkbook, misBranchName, misPeriodLabel } from "./guard-mis";

describe("guard-wise MIS", () => {
  const guard = (o: Record<string, unknown>) => ({ candidateId: "g1", employeeCode: "E001", name: "Guard One", joiningDate: "2026-01-01", isRegular: true, designation: "Security Guard", shiftHours: 12, contracted: 42208.45, perDay: 1623.4, billingDays: 26, workingDays: 26, edDays: 0, edAmount: 0, duties: 26, amount: 42208.4, otHourly: 172.89, ...o });
  const site = (guards: unknown[], o: Record<string, unknown> = {}) => ({ unitId: "u1", name: "Branch A", state: "Maharashtra", sapCode: "S01", zone: "West", gstOption: null, extraCharges: [], guards, ...o });
  const input = (kind: "main" | "ot", sites: unknown[], o: Record<string, unknown> = {}) => ({ kind, bundleName: kind === "ot" ? "MH · OT" : "MH · Regular", bundleState: "Maharashtra", periodStart: "2026-11-21", periodEnd: "2026-12-20", invoiceNo: kind === "ot" ? "OT-1" : "MH-1", invoiceDate: "2026-12-23", intraState: true, sites, ...o }) as never;

  it("puts each guard on one line, with his OT invoice duties beside his regular duties", () => {
    const main = input("main", [site([guard({ workingDays: 20, duties: 20, amount: 32468 }), guard({ candidateId: "g2", name: "Guard Two", isRegular: false, workingDays: 6, duties: 6, amount: 9740.4 })])]);
    const ot = input("ot", [site([guard({ workingDays: 0, duties: 4, amount: 8299 }), guard({ candidateId: "g3", name: "Guard Three", workingDays: 0, duties: 2, amount: 4149.5 })])]);
    // The order the cards are given in does not matter.
    const [s, ...rest] = guardMisSections([ot, main]);
    expect(rest).toEqual([]);
    expect(s.lines.map((l) => [l.name, l.regular, l.workingDays, l.amount, l.otDuties, l.otAmount, l.otInvoiceNo])).toEqual([
      ["Guard One", true, 20, 32468, 4, 8299, "OT-1"],
      ["Guard Three", true, 0, 0, 2, 4149.5, "OT-1"],
      ["Guard Two", false, 6, 9740.4, 0, 0, ""],
    ]);
    const wb = guardMisWorkbook(XLSX, { client: "ABC Finance", entity: "Radiant", inputs: [ot, main] });
    expect(wb.SheetNames).toEqual(["Summary", "21 Nov To 20 Dec 2026"]);
    const ws = wb.Sheets["21 Nov To 20 Dec 2026"];
    const head = XLSX.utils.sheet_to_json(ws, { header: 1 })[0] as string[];
    expect(head.length).toBe(28);
    expect(["T5", "U5", "V5", "X5", "AB5"].map((c) => Math.round(ws[c].v * 100) / 100)).toEqual([26, 6, 12448.5, 42208.4, 49805.91]);
    expect([ws.X5.f, ws.AB2.f, ws.S2.v]).toEqual(["SUM(X2:X4)", "X2+Y2+Z2+AA2", 172.89]);
    const sm = wb.Sheets.Summary;
    expect([sm.A2.v, sm.A3.v, sm.C5.v, sm.A7.v, sm.C9.v, sm.B11.v, sm.C11.v]).toEqual(["Billing Summary for ABC Finance - 21 Nov To 20 Dec 2026", "Regular Location as per PO", 49806, "OT & Night", 14689, "Total (A+B)", 64495]);
  });

  it("joins a guard's two lines of the same rate, keeps a line per different rate, and lists extra charges", () => {
    const [s] = guardMisSections([input("main", [site([guard({ workingDays: 10, duties: 10, amount: 16234 }), guard({ isRegular: false, workingDays: 2, duties: 2, amount: 3246.8 }), guard({ perDay: 1168.38, workingDays: 1, duties: 1, amount: 1168.38 })], { extraCharges: [{ description: "Uniform", amount: 500 }] })])]);
    expect(s.lines.map((l) => [l.name, l.workingDays, l.amount])).toEqual([["Guard One", 12, 19480.8], ["Guard One", 1, 1168.38], ["Uniform", 0, 500]]);
  });

  it("lists OT guards on their own when only the OT card is chosen, and charges IGST or no GST as the invoice does", () => {
    const [s] = guardMisSections([input("ot", [site([guard({ duties: 4, amount: 100 })])])]);
    expect([s.kind, s.invoiceNo, s.lines[0].otInvoiceNo, s.lines[0].otDuties]).toEqual(["ot", "", "OT-1", 4]);
    const tax = (o: Record<string, unknown>, gstOption: string | null) => { const ws = guardMisWorkbook(XLSX, { client: "", entity: "R", inputs: [input("main", [site([guard({ amount: 100 })], { gstOption })], o)] }).Sheets["21 Nov To 20 Dec 2026"]; return ["Y2", "Z2", "AA2", "AB2"].map((c) => ws[c].v); };
    expect(tax({}, null)).toEqual([9, 9, 0, 118]);
    expect(tax({ intraState: false }, null)).toEqual([0, 0, 18, 118]);
    expect(tax({}, "none")).toEqual([0, 0, 0, 100]);
  });

  it("lists a guard with only OT duties at 0 days, regular invoices before additional ones", () => {
    const s = guardMisSections([input("main", [site([guard({ duties: 0, amount: 0, workingDays: 0, zeroLine: true })])], { bundleName: "MH · Additional" }), input("main", [site([guard({})], { unitId: "u2" })])]);
    expect(s.map((x) => [x.bundleName, x.lines.map((l) => l.workingDays)])).toEqual([["MH · Regular", [26]], ["MH · Additional", [0]]]);
  });

  it("writes branch names the client's way", () => {
    expect(misBranchName("ABC FINANCE LTD-RIVER PARK COLONY GL-(X001)", "ABC Finance")).toBe("River Park Colony GL");
    expect(misBranchName("ABC FINANCE LIMITED-  MG ROAD HTBP", "ABC Finance")).toBe("MG Road HTBP");
    expect(misBranchName("ABC Finance", "ABC Finance")).toBe("ABC Finance");
    expect(misPeriodLabel("2026-12-21", "2027-01-20")).toBe("21 Dec 2026 To 20 Jan 2027");
  });

  it("keeps each state together in card order: regular, then additional", () => {
    const mk = (state: string, kind: string, u: string) => input("main", [site([guard({})], { unitId: u, state })], { bundleName: `${state} · ${kind}`, bundleState: state });
    const s = guardMisSections([mk("Gujarat", "Additional", "a"), mk("Goa", "Additional", "b"), mk("Gujarat", "Regular", "c"), mk("Goa", "Regular", "d")]);
    expect(s.map((x) => x.bundleName)).toEqual(["Gujarat · Regular", "Gujarat · Additional", "Goa · Regular", "Goa · Additional"]);
  });
});
