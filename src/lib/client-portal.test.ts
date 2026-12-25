import { describe, expect, it } from "vitest";
import {
  clientDate,
  clientFailure,
  clientPeriod,
  reviewLabel,
  sameOriginRequest,
  type ClientReview,
} from "./client-portal";
import { isClientPortalPath } from "./client-portal-path";
import { buildClientSheet, datesBetween, type RawClientSheet } from "./client-portal-sheet";
import { computeAttendanceTotals } from "./payroll-calc";

const CODES = [
  { code: "P", label: "Present", day_value: 1, counts_as_present: true, is_paid: true },
  { code: "HD", label: "Half Day", day_value: 0.5, counts_as_present: true, is_paid: true },
  {
    code: "WO",
    label: "Weekly Off (With Pay)",
    day_value: 1,
    counts_as_present: false,
    is_paid: true,
  },
  { code: "PH", label: "Paid Holiday", day_value: 1, counts_as_present: false, is_paid: true },
  { code: "A", label: "Absent", day_value: 0, counts_as_present: false, is_paid: false },
];
const raw = (
  over: Partial<RawClientSheet> = {},
  rules: Partial<RawClientSheet["rules"]> = {},
): RawClientSheet => ({
  site: { id: "site", name: "Sample Site", code: "CLI0" },
  fingerprint: "f",
  review: null,
  rules: {
    ph_enabled: true,
    ph_multiplier: 1,
    ph_day_value: null,
    ph_off_people: [],
    ph_off_days: [],
    wo_as_present: false,
    public_holidays: [{ month: 10, day: 2 }],
    site_holidays: [],
    ...rules,
  },
  codes: CODES,
  people: [
    { id: "g1", name: "Guard One", employee_id: "E1", joined: "2020-01-01" },
    { id: "g2", name: "Guard Two", employee_id: "E2", joined: "2020-01-01" },
  ],
  entries: [
    ["g1", "2026-10-01", "d", "Security Guard", 8, false, "P", 0],
    ["g1", "2026-10-02", "d", "Security Guard", 8, false, "P", 0.5],
    ["g1", "2026-10-03", "d", "Security Guard", 8, false, "WO", 0],
    ["g1", "2026-10-04", "d", "Security Guard", 8, false, "HD", 0],
    ["g2", "2026-10-02", "d", "Security Guard", 8, true, "", 1],
  ],
  ...over,
});
const build = (r: RawClientSheet) => buildClientSheet(r, "2026-10-01", "2026-10-05");

describe("client sheet", () => {
  it("lists every date, month ends included", () => {
    expect(datesBetween("2026-02-27", "2026-03-02")).toEqual([
      "2026-02-27",
      "2026-02-28",
      "2026-03-01",
      "2026-03-02",
    ]);
  });
  it("shows one row per guard line with codes and extra duty", () => {
    const s = build(raw());
    expect(s.rows.map((r) => r.name)).toEqual(["Guard One", "Guard Two"]);
    expect(s.rows[0]!.marks).toEqual(["P", "P", "WO", "HD", ""]);
    expect(s.rows[0]!.extra).toEqual([0, 0.5, 0, 0, 0]);
    expect(s.rows[0]!.totals).toEqual({
      present: 2.5,
      weeklyOff: 1,
      holiday: 1,
      extra: 0.5,
      total: 4,
    });
    // A relief line earns extra duty only, never the holiday credit (same as the staff sheet).
    expect(s.rows[1]!.totals).toEqual({ present: 0, weeklyOff: 0, holiday: 0, extra: 1, total: 1 });
    expect(s.totals.total).toBe(5);
  });
  it("totals equal the shared duty formula", () => {
    const r = raw();
    const t = computeAttendanceTotals(
      "g1",
      datesBetween("2026-10-01", "2026-10-05"),
      r.entries
        .filter((e) => e[0] === "g1")
        .map((e) => ({
          candidate_id: "g1",
          entry_date: e[1],
          code: e[6],
          ot_hours: e[7],
        })) as never,
      CODES as never,
      { dates: ["2026-10-02"], multiplier: 1 },
      "2020-01-01",
      null,
      false,
    );
    expect(build(r).rows[0]!.totals.total).toBe(t.tDays);
  });
  it("follows the site's holiday and weekly-off settings", () => {
    expect(build(raw({}, { ph_enabled: false })).rows[0]!.totals.holiday).toBe(0);
    expect(build(raw({}, { ph_off_people: ["g1"] })).rows[0]!.totals.holiday).toBe(0);
    expect(build(raw({}, { ph_off_days: ["g1|2026-10-02"] })).rows[0]!.totals.holiday).toBe(0);
    expect(
      build(raw({}, { public_holidays: [], site_holidays: ["2026-10-01"] })).rows[0]!.totals
        .holiday,
    ).toBe(1);
    expect(build(raw({}, { wo_as_present: true })).rows[0]!.totals).toMatchObject({
      present: 2.5,
      weeklyOff: 1,
      total: 5,
    });
  });
  it("sends no record ids, joining dates or pay wording to the browser", () => {
    const s = build(raw());
    expect(Object.keys(s).sort()).toEqual([
      "codes",
      "dates",
      "end",
      "fingerprint",
      "review",
      "rows",
      "site",
      "start",
      "totals",
    ]);
    expect(Object.keys(s.rows[0]!).sort()).toEqual([
      "designation",
      "employeeId",
      "extra",
      "marks",
      "name",
      "relief",
      "shiftHours",
      "totals",
    ]);
    const text = JSON.stringify(s);
    for (const secret of ["g1", "g2", "2020-01-01", "With Pay", "joined", "ph_"])
      expect(text).not.toContain(secret);
  });
});

describe("client login rules", () => {
  it("accepts only requests from our own pages", () => {
    expect(sameOriginRequest({ site: "same-origin" })).toBe(true);
    for (const site of ["cross-site", "same-site", "none"])
      expect(sameOriginRequest({ site, origin: "https://a.example", host: "a.example" })).toBe(
        false,
      );
    expect(sameOriginRequest({ origin: "https://a.example", host: "a.example" })).toBe(true);
    expect(sameOriginRequest({ origin: "https://b.example", host: "a.example" })).toBe(false);
    expect(sameOriginRequest({ origin: "null", host: "a.example" })).toBe(false);
    expect(sameOriginRequest({ host: "a.example" })).toBe(false);
  });
  it("never repeats an internal error to the client", () => {
    expect(clientFailure("CLIENT_SIGNED_OUT").reason).toBe("signed_out");
    expect(clientFailure('column "bank" of table x').message).toBe(
      "Something went wrong. Please try again.",
    );
  });
  it("knows its own pages only", () => {
    expect(["/client", "/client/x"].every(isClientPortalPath)).toBe(true);
    expect(["/", "/clients", "/admin/client-logins", "/login"].some(isClientPortalPath)).toBe(
      false,
    );
  });
  it("says when an approved sheet changed", () => {
    const r: ClientReview = {
      status: "approved",
      note: "",
      at: "2026-10-06T00:00:00Z",
      mine: true,
      closed: false,
      changed: false,
    };
    expect(reviewLabel(null).text).toBe("Please check");
    expect(reviewLabel(r).text).toBe("Approved");
    expect(reviewLabel({ ...r, changed: true }).text).toBe("Changed since you approved");
    expect(reviewLabel({ ...r, status: "query" }).text).toBe("Query sent");
    expect(reviewLabel({ ...r, status: "query", closed: true }).text).toBe("Query closed");
  });
  it("writes dates day first", () => {
    expect(clientDate("2026-09-05")).toBe("5 Sep 2026");
    expect(clientPeriod("2026-09-21", "2026-10-20")).toBe("21 Sep – 20 Oct 2026");
    expect(clientPeriod("2026-12-21", "2027-01-20")).toBe("21 Dec 2026 – 20 Jan 2027");
  });
});
