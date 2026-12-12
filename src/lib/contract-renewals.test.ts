import { describe, expect, it } from "vitest";
import { addDaysISO, contractEndsWithin, todayIST } from "./contract-renewals";

describe("contractEndsWithin (dashboard renewals rule)", () => {
  const today = "2026-12-12";
  it("counts active contracts ending today through today + 60", () => {
    expect(contractEndsWithin({ status: "active", endDate: "2026-12-12" }, 60, today)).toBe(true);
    expect(contractEndsWithin({ status: "active", endDate: addDaysISO(today, 60) }, 60, today)).toBe(true);
    expect(contractEndsWithin({ status: "active", endDate: addDaysISO(today, 61) }, 60, today)).toBe(false);
  });
  it("skips already ended, inactive and open-ended contracts", () => {
    expect(contractEndsWithin({ status: "active", endDate: "2026-12-11" }, 60, today)).toBe(false);
    expect(contractEndsWithin({ status: "inactive", endDate: "2026-12-20" }, 60, today)).toBe(false);
    expect(contractEndsWithin({ status: "active", endDate: null }, 60, today)).toBe(false);
  });
  it("uses the India date", () => {
    expect(todayIST(new Date("2026-12-11T19:00:00Z"))).toBe("2026-12-12");
  });
});
