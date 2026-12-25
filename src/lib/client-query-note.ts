/** The days a client tapped on the sheet, written as one clear line per guard for the query note. */
type Row = { name: string; employeeId: string };
export const pickKey = (row: number, date: string) => `${row}|${date}`;

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function queryNote(rows: readonly Row[], dates: readonly string[], picked: ReadonlySet<string>, text: string): string {
  const lines = rows.flatMap((r, i) => {
    const mine = dates.filter((d) => picked.has(pickKey(i, d)));
    return mine.length ? [`${r.name}${r.employeeId ? ` (${r.employeeId})` : ""}: ${mine.map(day).join(", ")}`] : [];
  });
  return [...lines, text.trim()].filter(Boolean).join("\n");
}
