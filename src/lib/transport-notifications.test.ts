import { describe, expect, it } from "vitest";
import { filterNotificationsByAccess, notificationModuleKey } from "./notification-access";
import { shouldRedirect } from "./notification-routing";

describe("transport notifications", () => {
  it("maps manager notices to the Transport module", () => {
    for (const t of ["vehicles_expense_submitted", "vehicles_trip_declined", "vehicles_fastag_recharge", "vehicles_expiry_insurance:15", "vehicles_expiry_puc:7"]) {
      expect(notificationModuleKey(t)).toBe("vehicles");
    }
  });

  it("keeps a driver's own notices visible without Transport access", () => {
    const items = ["driver_trip", "driver_trip_cancelled", "driver_expense_approve", "driver_expense_reject", "driver_expense_reimburse", "driver_fastag_recharged"]
      .map((type) => ({ type }));
    expect(filterNotificationsByAccess(items, () => false)).toHaveLength(items.length);
    expect(filterNotificationsByAccess([{ type: "vehicles_expense_submitted" }], () => false)).toHaveLength(0);
  });

  it("opens the exact record on tap", () => {
    expect(shouldRedirect("driver_trip")).toBe(true);
    expect(shouldRedirect("vehicles_trip_accepted")).toBe(true);
    expect(shouldRedirect("driver_expense_reject")).toBe(true);
    expect(shouldRedirect("vehicles_expiry_puc:30")).toBe(true);
  });
});
