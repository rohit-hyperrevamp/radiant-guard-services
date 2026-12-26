/** One-tap filters on a client's state-wise invoice cards, taken from the cards themselves — no client rule in code. */
export type CardFacet = "billing_state" | "location_category" | "deployment";
export type FacetBundle = { billing_state: string; location_category: string | null; deployment: string | null };
export const NO_FACETS: Record<CardFacet, string> = { billing_state: "", location_category: "", deployment: "" };

const DEFS: { key: CardFacet; label: string; all: string }[] = [
  { key: "billing_state", label: "State", all: "All states" },
  { key: "location_category", label: "Category", all: "All categories" },
  { key: "deployment", label: "Deployment", all: "Permanent + temporary" },
];
const valueOf = (b: FacetBundle, key: CardFacet) => (b[key] ?? "").trim();

/** Only filters with at least two different values are worth showing. */
export function cardFacets(bundles: FacetBundle[]) {
  return DEFS.map((d) => ({ ...d, values: [...new Set(bundles.map((b) => valueOf(b, d.key)).filter(Boolean))].sort((a, b) => a.localeCompare(b)) }))
    .filter((d) => d.values.length > 1);
}
export function matchesFacets(b: FacetBundle, pick: Record<CardFacet, string>) {
  return DEFS.every((d) => !pick[d.key] || valueOf(b, d.key) === pick[d.key]);
}
export const facetLabel = (key: CardFacet, value: string) => (key === "deployment" ? value.charAt(0).toUpperCase() + value.slice(1) : value);
