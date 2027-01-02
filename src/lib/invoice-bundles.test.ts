import { describe, expect, it } from "vitest";
import { bundleAnnexureRows, bundleBlockers, bundleSiteStates, invoiceGroups, summariseBundle, withoutIdleOtSites, type BundleLine, type BundleSite } from "./invoice-bundles";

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

describe("issued invoices keep their sites", () => {
  const s = (unitId: string, state: BundleSite["state"], invoiceNo: string | null = null): BundleSite => ({ unitId, state, reason: "", invoiceNo });
  it("lists an issued invoice once, with the sites it was issued for", () => {
    const cards = [
      { bundle: { id: "new" }, sites: [s("moved", "invoiced", "INV1"), s("x", "ready")] },
      { bundle: { id: "old" }, sites: [s("a", "invoiced", "INV1"), s("b", "invoiced", "INV1")] },
    ];
    expect(invoiceGroups(cards, () => ["a", "b", "moved", "closed"])).toEqual([
      { cardId: "new", ids: ["x"], invoiceNo: null },
      { cardId: "old", ids: ["a", "b", "moved", "closed"], invoiceNo: "INV1" },
    ]);
    expect(() => invoiceGroups(cards, () => undefined)).toThrow(/could not be read/);
  });
  it("an OT card is done when the sites left have no OT", () => {
    const sites = [s("a", "invoiced", "OT1"), s("b", "ready"), s("c", "pending")];
    expect(summariseBundle(withoutIdleOtSites(sites.slice(0, 2), new Set())).stage).toBe("done");
    expect(withoutIdleOtSites(sites, new Set(["b"])).map((x) => x.state)).toEqual(["invoiced", "ready", "pending"]);
  });
});
