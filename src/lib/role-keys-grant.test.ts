import { expect, it } from "vitest";
import { grantableRoles } from "./role-keys";

const roles = ["super_admin", "admin", "leadership", "hr", "guard"].map((key) => ({ key }));
const keys = (me: string, current?: string) => grantableRoles(roles, me, current).map((r) => r.key);
it("only an admin is offered the top roles; a role already held stays visible", () => {
  expect(keys("admin")).toHaveLength(5);
  expect(keys("hr")).toEqual(["hr", "guard"]);
  expect(keys("hr", "leadership")).toEqual(["leadership", "hr", "guard"]);
});
