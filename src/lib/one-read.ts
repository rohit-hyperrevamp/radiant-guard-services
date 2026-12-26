/**
 * A register month in ONE answer (`register_*` database functions, same rows and same access rules)
 * instead of a request per 1,000 rows. If the function cannot answer (older database, a passing
 * error), the paged read runs as before, so a register never depends on it.
 */
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;

export async function oneRead<T>(db: unknown, fn: string, args: Record<string, unknown>, paged: () => Promise<T[]>): Promise<T[]> {
  try {
    const { data, error } = await (db as { rpc: Rpc }).rpc(fn, args);
    if (!error && Array.isArray(data)) return data as T[];
  } catch {
    // fall through to the paged read
  }
  return paged();
}
