import { describe, expect, it, vi } from "vitest";
const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
import { stillOnFilter } from "./field-visits";
import { lwfTakenElsewhere, salaryMonthOf } from "./lwf-once";
import { rideNow, type Ride } from "@/components/DriverRide";

describe("work that runs past midnight", () => {
  it("the running day also loads yesterday's open visit of the last 12 hours; an older day only itself", () => {
    const now = new Date("2026-12-31T19:00:00Z"); // 00:30 on 1 January in India
    expect(stillOnFilter("2027-01-01", now)).toBe("visit_date.eq.2027-01-01,and(visit_date.eq.2026-12-31,check_out_at.is.null,check_in_at.gt.2026-12-31T07:00:00.000Z)");
    expect(stillOnFilter("2026-12-20", now)).toBe("visit_date.eq.2026-12-20");
  });
  it("a ride accepted before midnight stays until 12 hours after its time; today's ride wins", () => {
    const now = Date.parse("2027-01-01T00:20:00+05:30");
    const ride = (o: Partial<Ride>) => ({ id: "a", status: "accepted", trip_date: "2026-12-31", start_time: "23:45:00", ...o }) as Ride;
    expect(rideNow([ride({})], "2027-01-01", now)?.id).toBe("a");
    expect(rideNow([ride({}), ride({ id: "b", trip_date: "2027-01-01", start_time: "06:00:00" })], "2027-01-01", now)?.id).toBe("b");
    expect(rideNow([ride({ start_time: "09:00:00" })], "2027-01-01", now)).toBeNull();
  });
});

describe("typed LWF of an earlier month", () => {
  it("belongs to the salary month its date falls in", () => {
    expect(salaryMonthOf("2026-12-10", "2027-01-31")).toBe("2026-12");
    expect(salaryMonthOf("2026-11-27", "2027-01-25")).toBe("2026-12");
    expect(salaryMonthOf("2026-12-25", "2027-01-25")).toBe("2026-12");
    expect(salaryMonthOf("2026-12-31", "2027-01-20")).toBe("2027-01");
  });
  it("is not taken again when another client took it; this client's own unpaid one still is", async () => {
    rpc.mockResolvedValue({ data: [{ candidate_id: "p", ee_unit: "A", er_unit: "A" }], error: null });
    const row = (id: string, candidate_id: string, deduction_name = "Labour Welfare Fund") => ({ id, candidate_id, deduction_name, deduction_date: "2026-12-10" });
    const rows = [row("1", "p"), row("2", "alone"), row("3", "p", "Uniform")];
    expect([...await lwfTakenElsewhere(rows, "B", "2027-01-01", "2027-01-31")]).toEqual(["1"]);
    expect([...await lwfTakenElsewhere(rows, "A", "2027-01-01", "2027-01-31")]).toEqual([]);
    expect(rpc.mock.calls[0][1]._month).toBe("2026-12-01");
  });
});
