/** Contract option "count the guard's duties across all his sites" covers a salary period starting on `start`. */
export function guardCountApplies(contract: Record<string, unknown> | null | undefined, start: string): boolean {
  const from = contract?.salary_guard_count_from;
  return typeof from === "string" && from !== "" && contract?.is_internal !== true && start >= from.slice(0, 10);
}
