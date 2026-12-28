import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// A guard typing /admin: the page and the shell both redirected, over and over, and the page crashed.
it("the admin shell does not draw a page it is sending the person away from", () => {
  const s = readFileSync("src/routes/admin.tsx", "utf8");
  expect(s).toMatch(/if \(sendTo && sendTo !== pathname\) leaving\.current = true;\s*else if \(arrived\) leaving\.current = false;/);
  expect(s).toMatch(/isReady && user && !permsLoading && !leaving\.current \? \(\s*<RoutePermissionGuard>/);
  expect(s).toMatch(/if \(sendTo && sendTo !== pathname\) navigate\(\{ to: sendTo, replace: true \}\)/);
});
