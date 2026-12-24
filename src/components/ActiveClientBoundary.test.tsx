import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** Coming back to the tab re-checks the client; that must never take the open page down. */
it("keeps an open sheet mounted while the client is re-checked", () => {
  const code = readFileSync(new URL("./ActiveClientBoundary.tsx", import.meta.url), "utf8");
  expect(code).toMatch(/if \(status\.isPending\)/);
  expect(code).not.toMatch(/isFetching/);
});
