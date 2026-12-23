/**
 * Row security hides rows a person may not change: the update then succeeds with 0 rows and no error.
 * Ask for the changed ids (`.select("id")`) and pass them here so a refused save is never shown as saved.
 */
export function assertRowSaved(rows: unknown, message = "You don't have permission to change this employee — nothing was saved."): void {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(message);
}
