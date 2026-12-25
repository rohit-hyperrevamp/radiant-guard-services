import { describe, expect, it } from "vitest";
import { splitAppLinks } from "./text-links";

describe("splitAppLinks", () => {
  it("finds Radiant pages and leaves the rest as text", () => {
    expect(splitAppLinks("Open the draft: /admin/contracts/client-contracts?tab=prospect&unit=ab-1.\nThanks")).toEqual([
      { text: "Open the draft: " },
      { text: "/admin/contracts/client-contracts?tab=prospect&unit=ab-1", to: "/admin/contracts/client-contracts?tab=prospect&unit=ab-1" },
      { text: ".\nThanks" },
    ]);
  });
  it("never links another website", () => {
    expect(splitAppLinks("see https://example.com/admin/x")).toEqual([{ text: "see https://example.com/admin/x" }]);
    expect(splitAppLinks("")).toEqual([]);
  });
});
