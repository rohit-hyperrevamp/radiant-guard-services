/**
 * Splits site periods into batches for the invoice engine, which works out one period per site at a
 * time: the same site with two periods goes into two batches, so neither borrows the other's amount.
 */
export function sitePeriodBatches<T extends { unit_id: string }>(rows: readonly T[], size: number): T[][] {
  const batches: { sites: Set<string>; rows: T[] }[] = [];
  for (const row of rows) {
    let batch = batches.find((b) => b.rows.length < size && !b.sites.has(row.unit_id));
    if (!batch) batches.push((batch = { sites: new Set(), rows: [] }));
    batch.sites.add(row.unit_id);
    batch.rows.push(row);
  }
  return batches.map((b) => b.rows);
}
