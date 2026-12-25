const dmy = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};

/** A period as people read it: "21/11/2026 → 20/12/2026", or one date when both ends are the same day. */
export function dateRangeLabel(start: string, end: string): string {
  return start === end ? dmy(start) : `${dmy(start)} → ${dmy(end)}`;
}
