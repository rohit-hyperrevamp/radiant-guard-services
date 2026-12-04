import { useMemo, useRef, useState } from "react";
import { Columns2, RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

/** One muster line as the attendance page shows it (codes per day + the page's own totals). */
export type CompareSheetRow = {
  key: string;
  empCode: string;
  name: string;
  designation: string;
  reliever: boolean;
  /** date -> code shown on the sheet ("" = blank) */
  codes: Record<string, string>;
  /** date -> extra-duty days on that date */
  ed: Record<string, number>;
  present: number;
  edDays: number;
  phDays: number;
  total: number;
};

export type CompareSheet = {
  dates: { date: string; day: number; weekday: string }[];
  rows: CompareSheetRow[];
};

type CardFile = { url: string; name: string; kind: "image" | "pdf" | "other" };

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();
const WORKED = new Set(["P", "HD"]);

/**
 * Side-by-side review: the client's attendance card on the left, the attendance entered in the system on the
 * right, so a reviewer can tick through day by day. The card is shown as stored (image with zoom/rotate or PDF);
 * the right side is read-only and uses the page's own totals so both screens agree with the sheet below.
 */
export function AttendanceCompareDialog({
  open,
  onOpenChange,
  card,
  sheet,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  card: CardFile | null;
  sheet: CompareSheet | null;
  title: string;
}) {
  const [zoom, setZoom] = useState(1);
  const [turns, setTurns] = useState(0);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState("");

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!sheet) return [];
    return q
      ? sheet.rows.filter((r) => `${r.empCode} ${r.name}`.toLowerCase().includes(q))
      : sheet.rows;
  }, [sheet, filter]);

  const dayTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of sheet?.rows ?? [])
      for (const d of sheet?.dates ?? []) {
        const c = r.codes[d.date] ?? "";
        const v = (c === "P" ? 1 : c === "HD" ? 0.5 : 0) + (r.ed[d.date] || 0);
        if (v) m.set(d.date, (m.get(d.date) ?? 0) + v);
      }
    return m;
  }, [sheet]);
  const grand = (sheet?.rows ?? []).reduce(
    (a, r) => ({ p: a.p + r.present, ed: a.ed + r.edDays, ph: a.ph + r.phDays, t: a.t + r.total }),
    { p: 0, ed: 0, ph: 0, t: 0 },
  );

  const reset = (o: boolean) => {
    if (!o) {
      setZoom(1);
      setTurns(0);
      setBox(null);
      setFilter("");
    }
    onOpenChange(o);
  };

  const sideways = turns % 2 === 1;
  const baseW = (leftRef.current?.clientWidth ?? 800) - 16;
  const shownW = baseW * zoom;
  const shownH = box ? shownW * (sideways ? box.w / box.h : box.h / box.w) : 0;

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent className="flex h-[96vh] w-[98vw] max-w-[98vw] flex-col gap-2 p-3 sm:max-w-[98vw]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 truncate pr-8 text-base">
            <Columns2 className="h-4 w-4 shrink-0" /> Compare: {title}
          </DialogTitle>
        </DialogHeader>
        <div className="grid min-h-0 flex-1 grid-rows-2 gap-3 lg:grid-cols-2 lg:grid-rows-1">
          {/* Left: the client's card exactly as stored */}
          <section className="flex min-h-0 flex-col rounded-lg border border-border">
            <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-border px-2 py-1.5">
              <span className="truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Attendance card · {card?.name}
              </span>
              {card?.kind === "image" ? (
                <div className="flex gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label="Rotate left"
                    onClick={() => setTurns((t) => (t + 3) % 4)}
                  >
                    <RotateCcw className="h-4 w-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label="Rotate right"
                    onClick={() => setTurns((t) => (t + 1) % 4)}
                  >
                    <RotateCw className="h-4 w-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label="Zoom out"
                    onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
                  >
                    <ZoomOut className="h-4 w-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label="Zoom in"
                    onClick={() => setZoom((z) => Math.min(4, z + 0.25))}
                  >
                    <ZoomIn className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
            </div>
            <div ref={leftRef} className="min-h-0 flex-1 overflow-auto bg-muted/40 p-2">
              {!card ? null : card.kind === "pdf" ? (
                <iframe
                  src={card.url}
                  title={card.name}
                  className="h-full min-h-[60vh] w-full rounded bg-white"
                />
              ) : card.kind === "image" ? (
                turns === 0 || !box ? (
                  <img
                    src={card.url}
                    alt={card.name}
                    onLoad={(e) =>
                      setBox({
                        w: e.currentTarget.naturalWidth || 1,
                        h: e.currentTarget.naturalHeight || 1,
                      })
                    }
                    style={{ width: `${zoom * 100}%` }}
                    className="mx-auto block max-w-none"
                  />
                ) : (
                  <div className="relative mx-auto" style={{ width: shownW, height: shownH }}>
                    <img
                      src={card.url}
                      alt={card.name}
                      style={{
                        position: "absolute",
                        top: "50%",
                        left: "50%",
                        width: sideways ? shownH : shownW,
                        height: sideways ? shownW : shownH,
                        maxWidth: "none",
                        transform: `translate(-50%, -50%) rotate(${turns * 90}deg)`,
                      }}
                    />
                  </div>
                )
              ) : (
                <div className="p-6 text-center text-sm text-muted-foreground">
                  This file type can't be shown here.{" "}
                  <a
                    className="text-primary underline"
                    href={card.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open it in a new tab
                  </a>
                  .
                </div>
              )}
            </div>
          </section>

          {/* Right: attendance entered in the system */}
          <section className="flex min-h-0 flex-col rounded-lg border border-border">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-2 py-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Entered in system · {sheet?.rows.length ?? 0} lines · {fmt(grand.t)} total days
              </span>
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Find ID or name"
                className="h-8 w-40 rounded-md border border-input bg-background px-2 text-xs"
              />
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="border-collapse text-[11px] leading-tight">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr>
                    <th className="sticky left-0 z-20 min-w-[11rem] border border-border bg-card px-1.5 py-1 text-left">
                      Employee
                    </th>
                    {sheet?.dates.map((d) => (
                      <th
                        key={d.date}
                        className={`w-7 border border-border px-0.5 py-1 text-center ${d.weekday === "Sun" ? "bg-amber-50 dark:bg-amber-950/40" : ""}`}
                      >
                        <div>{d.day}</div>
                        <div className="font-normal text-muted-foreground">
                          {d.weekday.slice(0, 2)}
                        </div>
                      </th>
                    ))}
                    <th className="border border-border px-1 py-1">P</th>
                    <th className="border border-border px-1 py-1">ED</th>
                    <th className="border border-border px-1 py-1">PH</th>
                    <th className="border border-border px-1 py-1">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key} className="hover:bg-muted/50">
                      <td className="sticky left-0 z-[5] border border-border bg-card px-1.5 py-1">
                        <div className="font-medium">
                          {r.empCode} · {r.name}
                        </div>
                        <div className="text-muted-foreground">
                          {r.designation}
                          {r.reliever ? " · Reliever" : ""}
                        </div>
                      </td>
                      {sheet?.dates.map((d) => {
                        const c = r.codes[d.date] ?? "";
                        const ed = r.ed[d.date] || 0;
                        const label =
                          c && ed
                            ? `${c}+${fmt(ed)}`
                            : c || (ed ? `ED${ed === 1 ? "" : fmt(ed)}` : "");
                        const tone =
                          WORKED.has(c) || ed
                            ? ""
                            : c === "A"
                              ? "text-red-600"
                              : c
                                ? "text-muted-foreground"
                                : "";
                        return (
                          <td
                            key={d.date}
                            className={`border border-border px-0.5 py-1 text-center ${tone} ${ed ? "bg-sky-50 dark:bg-sky-950/40" : ""}`}
                          >
                            {label}
                          </td>
                        );
                      })}
                      <td className="border border-border px-1 text-center">{fmt(r.present)}</td>
                      <td className="border border-border px-1 text-center">{fmt(r.edDays)}</td>
                      <td className="border border-border px-1 text-center">{fmt(r.phDays)}</td>
                      <td className="border border-border px-1 text-center font-semibold">
                        {fmt(r.total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="sticky bottom-0 bg-card font-semibold">
                  <tr>
                    <td className="sticky left-0 border border-border bg-card px-1.5 py-1">
                      Day total (P + ED)
                    </td>
                    {sheet?.dates.map((d) => (
                      <td key={d.date} className="border border-border px-0.5 py-1 text-center">
                        {dayTotals.get(d.date) ? fmt(dayTotals.get(d.date)!) : ""}
                      </td>
                    ))}
                    <td className="border border-border px-1 text-center">{fmt(grand.p)}</td>
                    <td className="border border-border px-1 text-center">{fmt(grand.ed)}</td>
                    <td className="border border-border px-1 text-center">{fmt(grand.ph)}</td>
                    <td className="border border-border px-1 text-center">{fmt(grand.t)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
