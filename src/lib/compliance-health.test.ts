import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, statuses: [] as Row[], failing: "", calls: [] as string[] }));
vi.mock("@/integrations/supabase/client", () => {
  const query = (table: string, all: () => Row[]) => {
    let from = 0, to = 999; // one request returns at most 1,000 rows
    const q: Record<string, unknown> = {};
    for (const f of ["select", "eq", "in", "or", "not", "gte", "lte", "lt", "order", "limit"]) q[f] = (...a: unknown[]) => { if (f !== "select") h.calls.push(`${table}.${f}(${a.join(",")})`); return q; };
    q.range = (a: number, b: number) => { from = a; to = Math.min(b, a + 999); return q; };
    q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve(h.failing === table ? { data: null, error: { message: "timeout" } } : { data: all().slice(from, to + 1), error: null }).then(ok, bad);
    return q;
  };
  return {
    supabase: {
      from: (t: string) => query(t, () => h.tables[t] ?? []),
      rpc: (_fn: string, args: { p_periods: { unit_id: string; period_start: string }[] }) =>
        query("batch_period_statuses", () => h.statuses.filter((s) => args.p_periods.some((p) => p.unit_id === s.unit_id && p.period_start === s.period_start))),
    },
  };
});
import { fetchComplianceIssues } from "./compliance";

const site = (i: number): Row => ({ id: `u${String(i).padStart(4, "0")}`, name: `Site ${i}`, status: "active", customer_id: "c", gst_number: "G", latitude: 1, longitude: 1, emergency_contact_mobile: "1" });
const sheet = (unit: string, start: string, end: string, status = "approved"): Row => ({ id: `s-${unit}-${start}`, unit_id: unit, status, period_start: start, period_end: end });
const status = (unit: string, start: string, over: Row): Row => ({ unit_id: unit, period_start: start, attendance_status: "approved", tally_invoice_path: null, run_id: "r", run_status: "approved", payroll_status: "processed", invoice_status: "open", finalised: false, part_finalised: false, ...over });
const of = (issues: { check: string; subject: string }[], check: string) => issues.filter((i) => i.check === check).map((i) => i.subject);

describe("operations health check", () => {
  beforeEach(() => { h.tables = { payroll_day_bases: [{ id: 1 }], org_settings: [{ id: 1 }] }; h.statuses = []; h.failing = ""; h.calls = []; });

  it("reads every site and live client contract, not the first 1,000", async () => {
    h.tables.units = Array.from({ length: 1501 }, (_, i) => site(i));
    h.tables.client_contracts = h.tables.units.slice(0, 1500).map((u) => ({ id: `k${u.id}`, unit_id: u.id, status: "active", approval_status: "approved", record_type: "client", end_date: "2099-01-01" }));
    expect(of(await fetchComplianceIssues("2026-09"), "Site running without contract")).toEqual(["Site 1500"]);
  });

  it("takes the periods ending in the month", async () => {
    await fetchComplianceIssues("2026-02");
    expect(h.calls).toContain("attendance_sheets.gte(period_end,2026-02-01)");
    expect(h.calls).toContain("attendance_sheets.lte(period_end,2026-02-28)");
  });

  it("an invoice is raised when the main final invoice exists, whatever the payroll run says", async () => {
    h.tables.units = [site(1), site(2), site(3)];
    h.tables.attendance_sheets = ["u0001", "u0002", "u0003"].map((u) => sheet(u, "2026-08-21", "2026-09-20"));
    h.statuses = [
      status("u0001", "2026-08-21", { finalised: true, part_finalised: true }),
      status("u0002", "2026-08-21", { invoice_status: "processed" }),
      status("u0003", "2026-08-21", { payroll_status: "open", part_finalised: true }),
    ];
    const issues = await fetchComplianceIssues("2026-09");
    expect(of(issues, "Invoice not raised").sort()).toEqual(["Site 2", "Site 3"]);
    expect(of(issues, "Payroll not processed")).toEqual(["Site 3"]);
  });

  it("checks both sheets of a site with two periods in the month", async () => {
    h.tables.units = [site(1)];
    h.tables.attendance_sheets = [sheet("u0001", "2026-09-01", "2026-09-15"), sheet("u0001", "2026-09-16", "2026-09-30")];
    h.statuses = [status("u0001", "2026-09-01", { finalised: true }), status("u0001", "2026-09-16", {})];
    const open = (await fetchComplianceIssues("2026-09")).filter((i) => i.check === "Invoice not raised");
    expect(open.map((i) => i.id)).toEqual(["inv-open-s-u0001-2026-09-16"]);
  });

  it("a failed read stops the check instead of reporting nothing wrong", async () => {
    h.failing = "client_contracts";
    await expect(fetchComplianceIssues("2026-09")).rejects.toMatchObject({ message: "timeout" });
  });
});
