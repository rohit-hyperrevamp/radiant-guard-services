import { describe, expect, it } from "vitest";
import { cardFacets, matchesFacets, NO_FACETS } from "./bundle-facets";

const b = (billing_state: string, location_category: string | null, deployment: string | null) => ({ billing_state, location_category, deployment });

describe("state-wise card filters", () => {
  it("shows a filter only when the cards differ", () => {
    const f = cardFacets([b("Goa", "SGL", "permanent"), b("Gujarat", "SGL", "temporary"), b("Gujarat", null, null)]);
    expect(f.map((x) => x.key)).toEqual(["billing_state", "deployment"]);
    expect(f[0].values).toEqual(["Goa", "Gujarat"]);
  });
  it("combines the picked filters", () => {
    const card = b("Gujarat", "Non-GL", "temporary");
    expect(matchesFacets(card, NO_FACETS)).toBe(true);
    expect(matchesFacets(card, { ...NO_FACETS, billing_state: "Gujarat", deployment: "temporary" })).toBe(true);
    expect(matchesFacets(card, { ...NO_FACETS, location_category: "SGL" })).toBe(false);
  });
});
