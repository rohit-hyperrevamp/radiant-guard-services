/**
 * Agreed number of people on a contract role. 0 is a real answer — "rate only": the role keeps its
 * rate (a second experience rate, a price-list post nobody is posted on) but adds nobody to the
 * site's standard deployment. Only a missing or unreadable value counts as 1.
 */
export function roleQuantity(value: unknown): number {
  if (value == null || value === "") return 1;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 1;
}
