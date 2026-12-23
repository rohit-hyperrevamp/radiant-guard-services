import { describe, expect, it } from "vitest";
import { bundleAnnexureRows, bundleBlockers, bundleSiteStates, guardMisSections, guardMisTable, summariseBundle, type BundleLine } from "./invoice-bundles";

const st = (attendance: string) => ({ unitId: "", attendance, handedOff: false, payroll: "open", invoice: "open", runId: null }) as never;

describe("invoice bundles", () => {
  it("counts invoiced, ready, pending and out-of-month sites", () => {
    const statuses = new Map([["a", st("approved")], ["b", st("approved")], ["c", st("submitted")], ["d", st("approved")]]);
    const sites = bundleSiteStates(["a", "b", "c", "d", "e"], statuses, new Set(["a", "b", "c", "d"]), (u) => (u === "d" ? "MH-NOV26-27-4104" : null));
    expect(sites.map((s) => s.state)).toEqual(["ready", "ready", "pending", "invoiced", "not_this_month"]);
    const sum = summariseBundle(sites);
    expect(sum).toMatchObject({ total: 5, invoiced: 1, ready: 2, pending: 1, notThisMonth: 1, stage: "partial", invoiceNos: ["MH-NOV26-27-4104"] });
  });

  it("is ready only when every site this month is ready, done when all are invoiced", () => {
    const all = new Set(["a", "b"]);
    expect(summariseBundle(bundleSiteStates(["a", "b"], new Map([["a", st("approved")], ["b", st("approved")]]), all, () => null)).stage).toBe("ready");
    expect(summariseBundle(bundleSiteStates(["a", "b"], new Map([["a", st("approved")]]), all, () => null)).stage).toBe("pending");
    expect(summariseBundle(bundleSiteStates(["a", "b"], undefined, all, () => "X-1")).stage).toBe("done");
  });

  const line = (o: Partial<BundleLine>): BundleLine => ({ unitId: "u", code: "CLI1", name: "Site", sapCode: "", district: "", state: "Maharashtra", pincode: "", address: "", strength: 1, duties: 30, taxable: 1000, gstOption: null, periodStart: "2026-10-21", periodEnd: "2026-11-20", ...o });

  it("refuses mixed periods or mixed GST in one invoice", () => {
    expect(bundleBlockers([line({}), line({ unitId: "v" })], [])).toEqual([]);
    expect(bundleBlockers([line({}), line({ periodStart: "2026-11-01", periodEnd: "2026-11-30" })], [])[0]).toMatch(/different attendance periods/);
    expect(bundleBlockers([line({}), line({ gstOption: "none" })], [])[0]).toMatch(/GST/);
    expect(bundleBlockers([line({})], [{ unitId: "u", name: "Pune", reason: "Duties without a contract rate" }])[0]).toBe("Pune: Duties without a contract rate");
  });

  it("annexure rows carry each site's amount and 18% GST to the paisa", () => {
    const rows = bundleAnnexureRows({
      bundle: { name: "BFL", client_gstin: "27AABCB1518L1ZS", deployment: "permanent", location_category: "SGL" },
      lines: [line({ taxable: 67501.74, duties: 93 }), line({ name: "Pune", taxable: 22925.25, gstOption: "none" })],
      supplierGstin: "27AAECR2832A1ZT", invoiceNo: "MH-NOV26-27-4104", invoiceDate: "2026-11-25", intraState: true,
    });
    expect(rows[0]["GST@18% (CGST+SGST)"]).toBe(12150.31);
    expect(rows[0]["With GST Invoice Value"]).toBe(79652.05);
    expect(rows[0]["Dpl Type"]).toBe("Permanent");
    expect(rows[1]["GST@18% (CGST+SGST)"]).toBe(0);
  });
});

import { bundlePartKey, withOtBundleSites, type InvoiceBundle } from "./invoice-bundles";
describe("state OT bundles", () => {
  const b = (id: string, state: string, units: string[], kind: "sites" | "ot" = "sites", group = "L&T Finance"): InvoiceBundle => ({
    id, client_group: group, name: id, customer_id: null, party_name: "", party_address: "", client_gstin: null, billing_state: state,
    deployment: null, location_category: null, client_token: null, notes: "", active: true, sort_order: 0, kind, unitIds: units,
  });
  it("an OT bundle bills the OT part of every site of the client's bundles in its state", () => {
    const out = withOtBundleSites([b("gj1", "Gujarat", ["a", "b"]), b("gj2", "Gujarat", ["c"]), b("mh", "Maharashtra", ["d"]), b("gjot", "Gujarat", [], "ot"), b("bfl", "Gujarat", ["e"], "sites", "BFL")]);
    expect(out.find((x) => x.id === "gjot")?.unitIds.sort()).toEqual(["a", "b", "c"]);
    expect(bundlePartKey(out.find((x) => x.id === "gjot")!)).toBe("ed");
    expect(bundlePartKey(out.find((x) => x.id === "gj1")!)).toBe("main");
  });
});

describe("guard-wise MIS", () => {
  const guard = (o: Record<string, unknown>) => ({ candidateId: "g1", employeeCode: "E001", name: "Guard One", joiningDate: "2026-01-01", isRegular: true, designation: "Security Guard", shiftHours: 12, contracted: 42208.45, perDay: 1623.4, billingDays: 26, workingDays: 26, edDays: 0, edAmount: 0, duties: 26, amount: 42208.4, ...o });
  const site = (guards: unknown[], o: Record<string, unknown> = {}) => ({ unitId: "u1", name: "Branch A", state: "Maharashtra", sapCode: "S01", zone: "West", gstOption: null, extraCharges: [], guards, ...o });
  const input = (kind: "main" | "ot", sites: unknown[], o: Record<string, unknown> = {}) => ({ kind, bundleName: kind === "ot" ? "MH · OT" : "MH · Regular", invoiceNo: kind === "ot" ? "OT-1" : "MH-1", invoiceDate: "23-12-2026", intraState: true, sites, ...o }) as never;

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
    const t = guardMisTable([s], "Radiant");
    const total = t.rows[t.totalRows[0]];
    const at = (h: string) => total[t.header.indexOf(h)];
    expect([at("Working days"), at("Total Billing Amt"), at("OT & Night Duties"), at("OT & Night Amount")]).toEqual([26, 42208.4, 6, 12448.5]);
    expect(t.header).not.toContain("Extra Duty in invoice (days)");
  });

  it("joins a guard's two lines of the same rate, keeps a line per different rate, and lists extra charges", () => {
    const [s] = guardMisSections([input("main", [site([guard({ workingDays: 10, duties: 10, amount: 16234 }), guard({ isRegular: false, workingDays: 2, duties: 2, amount: 3246.8 }), guard({ perDay: 1168.38, workingDays: 1, duties: 1, amount: 1168.38 })], { extraCharges: [{ description: "Uniform", amount: 500 }] })])]);
    expect(s.lines.map((l) => [l.name, l.workingDays, l.amount])).toEqual([["Guard One", 12, 19480.8], ["Guard One", 1, 1168.38], ["Uniform", 0, 500]]);
  });

  it("lists OT guards on their own when only the OT card is chosen, and charges IGST or no GST as the invoice does", () => {
    const [s] = guardMisSections([input("ot", [site([guard({ duties: 4, amount: 100 })])])]);
    expect([s.kind, s.invoiceNo, s.lines[0].otInvoiceNo, s.lines[0].otDuties]).toEqual(["ot", "", "OT-1", 4]);
    const tax = (o: Record<string, unknown>, gstOption: string | null) => { const t = guardMisTable(guardMisSections([input("main", [site([guard({ amount: 100 })], { gstOption })], o)]), "R"); return t.rows[0].slice(-4); };
    expect(tax({}, null)).toEqual([9, 9, 0, 118]);
    expect(tax({ intraState: false }, null)).toEqual([0, 0, 18, 118]);
    expect(tax({}, "none")).toEqual([0, 0, 0, 100]);
  });
});
