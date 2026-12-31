import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { punchPlace } from "./use-self-punch";

const site = { id: "u1", name: "Sample site", latitude: 18.6, longitude: 73.9 };
const rule = (x: object) => ({ mode: "units", radius_m: 300, require_selfie: true, units: [site], ...x }) as never;

describe("where a person may start and end duty", () => {
  it("follows the server's rule, not the page's own list", () => {
    expect(punchPlace(rule({}), [], 500)).toMatchObject({ gated: true, proximityThresholdM: 300, selfieRequired: true, allowedUnits: [site] });
  });
  it("lets a field officer start anywhere", () => {
    expect(punchPlace(rule({ mode: "anywhere", require_selfie: false }), [site] as never, 300)).toMatchObject({ gated: false, selfieRequired: false });
  });
  it("a tap before the rule is loaded waits for it (it used to say: no site is mapped to you)", () => {
    const code = readFileSync("src/lib/use-self-punch.ts", "utf8");
    expect(code.match(/const \{ allowedUnits, gated, selfieRequired \} = await readyPlace\(\);/g)).toHaveLength(2);
    expect(code.indexOf("await readyPlace()")).toBeLessThan(code.indexOf('t("noSiteMapped")'));
  });
});
