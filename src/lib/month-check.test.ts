import { describe, expect, it } from "vitest";
import { addGroupInvoiceDifferences, checkSite, summarizeChecks, type CheckSite, type SiteMoney } from "./month-check";

const money = (over: Partial<SiteMoney> = {}): SiteMoney => ({
  internal: false, markedDuties: 60, countedDuties: 60, leftOut: { people: 0, duties: 0, names: [] },
  payrollDuties: 60, payrollBlocked: null, unpaid: [], gaps: [], billedDuties: 60, otDuties: 0,
  rates: { perDay: [100], monthly: [], ot: [] }, unbilled: [], amount: 6000, parts: [{ key: "main", label: "Main invoice", amount: 6000 }], ...over,
});
const status = (over: object = {}) => ({ unitId: "1", attendance: "approved", handedOff: true, payroll: "processed", invoice: "processed", runId: "r", finalised: true, realInvoice: false, ...over }) as CheckSite["status"];
const site = (over: Partial<CheckSite> = {}): CheckSite => ({
  id: "1", code: "CLI1", name: "Site 1", customer: "Org", customerId: "o", closed: false, start: "2026-11-21", end: "2026-12-20",
  status: status(), marked: true, money: money(), processedDuties: 60, issued: [{ id: "i", part: "main", invoiceNo: "INV/1", amount: 6000, sites: 1 }], ...over,
});
const kinds = (s: CheckSite) => checkSite(s).differences.map((d) => d.kind);

describe("month-end check", () => {
  it("matches when attendance, payslips and the issued invoice agree", () => {
    expect(checkSite(site())).toMatchObject({ bucket: "matching", differences: [], pending: [] });
  });
  it("lists what is still to be done, one step at a time", () => {
    const open = { finalised: false, payroll: "ready", invoice: "ready" };
    expect(checkSite(site({ status: status({ ...open, attendance: "none" }), marked: false, money: undefined, processedDuties: null, issued: [] }))).toMatchObject({ bucket: "pending", pending: ["no_attendance"] });
    expect(checkSite(site({ status: status({ ...open, attendance: "submitted" }), processedDuties: null, issued: [] })).pending).toEqual(["not_approved"]);
    expect(checkSite(site({ status: status(open), processedDuties: null, issued: [] }))).toMatchObject({ bucket: "pending", pending: ["not_processed", "not_invoiced"], toInvoice: 6000 });
  });
  it("is still checking until the figures arrive, never matching", () => {
    expect(checkSite(site({ money: undefined })).bucket).toBe("checking");
  });
  it("includes a closed client whose approved month was never invoiced, fixed from the client's record", () => {
    const r = checkSite(site({ closed: true, status: status({ finalised: false }), issued: [] }));
    expect(r.differences).toMatchObject([{ kind: "closed_not_invoiced", value: 6000, fix: "client" }]);
    expect(kinds(site({ closed: true, status: status({ finalised: false }), issued: [], money: null }))).toEqual(["no_contract", "closed_not_invoiced"]);
  });
  it("shows the issued amount against today's, with the signed gap", () => {
    const r = checkSite(site({ money: money({ amount: 6500, parts: [{ key: "main", label: "Main invoice", amount: 6500 }] }) }));
    expect(r.differences).toMatchObject([{ kind: "issued_amount", value: 500 }]);
    expect(kinds(site({ money: money({ amount: 6000.4 }) }))).toEqual([]);
  });
  it("compares a split invoice part by part and names the missing part", () => {
    const parts = [{ key: "main", label: "Main invoice", amount: 6000 }, { key: "ed", label: "OT", amount: 400 }];
    expect(checkSite(site({ money: money({ amount: 6400, parts }) })).differences).toMatchObject([{ kind: "part_not_invoiced", value: 400 }]);
  });
  it("flags a missing rate, people left out and a blocked payroll", () => {
    const m = money({
      unbilled: [{ name: "A", designation: "Sample Post", duties: 5 }], billedDuties: 55, leftOut: { people: 1, duties: 2, names: ["B"] }, markedDuties: 62,
      payrollBlocked: "Payroll blocked — Sample Post: no rate", unpaid: [{ name: "A", designation: "Sample Post", duties: 5 }],
    });
    expect(kinds(site({ money: m, processedDuties: null }))).toEqual(["left_out", "no_rate", "payroll_blocked"]);
  });
  it("flags a marked duty payroll leaves out, but not the contract's own extra Sunday", () => {
    const lost = money({ payrollDuties: 58, gaps: [{ name: "A", marked: 30, attendance: 30, payroll: 28 }] });
    expect(kinds(site({ money: lost, processedDuties: null }))).toEqual(["payroll_duties"]);
    const sunday = money({ countedDuties: 61, billedDuties: 61, gaps: [{ name: "A", marked: 30, attendance: 31, payroll: 30 }] });
    const r = checkSite(site({ money: sunday }));
    expect(r.differences).toEqual([]);
    expect(r.note).toContain("adds 1.00 duty");
  });
  it("accepts the client's final OT sheet, and still flags duties lost beyond it", () => {
    const cut = { countedDuties: 58, billedDuties: 58, clientOt: { duties: 3, ours: 5 }, gaps: [{ name: "A", marked: 30, attendance: 28, payroll: 30 }] };
    const r = checkSite(site({ money: money(cut) }));
    expect(r.differences).toEqual([]);
    expect(r.note).toContain("client's final sheet has 3.00 duties of OT; we counted 5.00");
    expect(kinds(site({ money: money({ ...cut, gaps: [{ name: "A", marked: 30, attendance: 27, payroll: 30 }] }) }))).toEqual(["invoice_duties"]);
  });
  it("flags attendance changed after payroll was processed", () => {
    expect(kinds(site({ processedDuties: 59 }))).toEqual(["payroll_duties"]);
  });
  it("flags duties that reach no invoice part, but not on a fixed-amount contract", () => {
    expect(kinds(site({ money: money({ billedDuties: 57 }) }))).toEqual(["invoice_duties"]);
    expect(kinds(site({ money: money({ billedDuties: null }) }))).toEqual([]);
  });
  it("compares a group invoice once, as a total, only when every client on it is worked out", () => {
    const issued = [{ id: "g", part: "main", invoiceNo: "INV/9", amount: 11000, sites: 2 }];
    const a = checkSite(site({ issued })), b = checkSite(site({ id: "2", code: "CLI2", issued }));
    expect([a.bucket, b.bucket]).toEqual(["matching", "matching"]);
    const out = addGroupInvoiceDifferences([b, a]);
    expect(out.map((r) => [r.site.id, r.differences.map((d) => d.value)])).toEqual([["2", []], ["1", [1000]]]);
    expect(addGroupInvoiceDifferences([a])[0].differences).toEqual([]);
  });
  it("adds up the summary without letting plus and minus cancel", () => {
    const up = checkSite(site({ issued: [{ id: "a", part: "main", invoiceNo: "1", amount: 5900, sites: 1 }] }));
    const down = checkSite(site({ issued: [{ id: "b", part: "main", invoiceNo: "2", amount: 6100, sites: 1 }] }));
    const open = checkSite(site({ status: status({ finalised: false }), issued: [] }));
    expect(summarizeChecks([up, down, open, checkSite(site())])).toMatchObject({ clients: 4, checked: 4, difference: 2, pending: 1, matching: 1, value: 200, toInvoice: 6000, steps: { not_invoiced: 1 } });
  });
});
