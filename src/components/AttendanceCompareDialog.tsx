import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Columns2,
  Expand,
  ListOrdered,
  Minimize,
  RotateCcw,
  RotateCw,
  Rows2,
  Save,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useMobileApp } from "@/components/mobile/mobile-app";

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

/** Rows in the card's own sequence (employee IDs as they appear on the card); unknown people go last. */
function orderLikeCard(rows: CompareSheetRow[], order: string[] | null | undefined) {
  if (!order?.length) return { rows, ordered: false };
  const pos = new Map<string, number>();
  order.forEach((code, i) => {
    const k = String(code).trim().toUpperCase();
    if (!pos.has(k)) pos.set(k, i);
  });
  const idx = (r: CompareSheetRow) =>
    pos.get(r.empCode.trim().toUpperCase()) ?? Number.MAX_SAFE_INTEGER;
  const sorted = rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => idx(a.r) - idx(b.r) || a.i - b.i)
    .map((x) => x.r);
  return { rows: sorted, ordered: true };
}

/**
 * Full-screen side-by-side review: the client's attendance card on the left, the attendance entered in the
 * system on the right, with the system rows in the same sequence as the card. The card is shown as stored
 * (image with zoom/rotate, or PDF); the right side is read-only and uses the page's own totals. People with
 * Attendance upload rights can fix the sequence once and save it on the card for every later comparison.
 */
export function AttendanceCompareDialog({
  open,
  onOpenChange,
  card,
  sheet,
  title,
  cardOrder,
  onSaveOrder,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  card: CardFile | null;
  sheet: CompareSheet | null;
  title: string;
  /** Employee IDs in the order they appear on the card. */
  cardOrder?: string[] | null;
  /** Save a corrected sequence on the card (omit when the viewer may not edit). */
  onSaveOrder?: (codes: string[]) => Promise<void>;
}) {
  const [zoom, setZoom] = useState(1);
  const [turns, setTurns] = useState(0);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  // Phones (owner 16-Dec): always card on top, muster below — side by side is unreadable there.
  const phone = useMobileApp();
  const [split, setSplit] = useState(phone ? 42 : 50);
  const [stackedPref, setStacked] = useState(false);
  const stacked = phone || stackedPref;
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [isFull, setIsFull] = useState(false);
  const leftRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [leftW, setLeftW] = useState(800);

  // Measure the card pane when it mounts (the dialog mounts after this component renders,
  // so an effect on `open` ran too early and the card kept an 800px default — overflowing phones).
  const roRef = useRef<ResizeObserver | null>(null);
  const setLeftPane = useCallback((el: HTMLDivElement | null) => {
    leftRef.current = el;
    roRef.current?.disconnect();
    roRef.current = null;
    if (!el) return;
    const ro = new ResizeObserver(() => setLeftW(el.clientWidth));
    ro.observe(el);
    roRef.current = ro;
    setLeftW(el.clientWidth);
  }, []);

  useEffect(() => {
    const onFs = () => setIsFull(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const order = draft ?? cardOrder ?? null;
  const { rows: orderedRows, ordered } = useMemo(
    () => orderLikeCard(sheet?.rows ?? [], order),
    [sheet, order],
  );
  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q
      ? orderedRows.filter((r) => `${r.empCode} ${r.name}`.toLowerCase().includes(q))
      : orderedRows;
  }, [orderedRows, filter]);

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
      setEditing(false);
      setDraft(null);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    }
    onOpenChange(o);
  };

  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  // Reorder: move one person (all of their lines) up or down in the sequence.
  const move = (code: string, dir: -1 | 1) => {
    const seq: string[] = [];
    for (const r of orderedRows) if (!seq.includes(r.empCode)) seq.push(r.empCode);
    const i = seq.indexOf(code);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= seq.length) return;
    [seq[i], seq[j]] = [seq[j], seq[i]];
    setDraft(seq);
  };
  const save = async () => {
    if (!onSaveOrder) return;
    const seq: string[] = [];
    for (const r of orderedRows) if (!seq.includes(r.empCode)) seq.push(r.empCode);
    setSaving(true);
    try {
      await onSaveOrder(seq);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  // Drag the divider to give either side more room.
  const startDrag = useCallback(
    (e: React.PointerEvent) => {
      const body = bodyRef.current;
      if (!body) return;
      e.preventDefault();
      const rect = body.getBoundingClientRect();
      const onMove = (ev: PointerEvent) => {
        const pct = stacked
          ? ((ev.clientY - rect.top) / rect.height) * 100
          : ((ev.clientX - rect.left) / rect.width) * 100;
        setSplit(Math.min(80, Math.max(20, pct)));
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [stacked],
  );

  const sideways = turns % 2 === 1;
  const shownW = Math.max(200, leftW - 16) * zoom;
  const shownH = box ? shownW * (sideways ? box.w / box.h : box.h / box.w) : 0;

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent className="attendance-compare-screen flex flex-col gap-2">
        <DialogHeader className="pr-12">
          <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
            <Columns2 className="h-4 w-4 shrink-0 max-sm:hidden" />
            <span className="min-w-0 truncate max-sm:w-full">Compare: {title}</span>
            <span className="ml-auto flex flex-wrap items-center gap-1.5 text-xs font-normal">
              <span
                className={`rounded-full px-2 py-0.5 ${ordered ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-muted text-muted-foreground"}`}
              >
                {ordered ? "Same order as the card" : "Sheet order (card order not saved yet)"}
              </span>
              {!phone && <Button size="sm" variant="outline" onClick={() => setStacked((s) => !s)}>
                {stacked ? (
                  <Columns2 className="mr-1 h-4 w-4" />
                ) : (
                  <Rows2 className="mr-1 h-4 w-4" />
                )}
                {stacked ? "Side by side" : "Top / bottom"}
              </Button>}
              {!phone && <Button size="sm" variant="outline" onClick={toggleFull}>
                {isFull ? (
                  <Minimize className="mr-1 h-4 w-4" />
                ) : (
                  <Expand className="mr-1 h-4 w-4" />
                )}
                {isFull ? "Exit full screen" : "Full screen"}
              </Button>}
            </span>
          </DialogTitle>
        </DialogHeader>

        <div
          ref={bodyRef}
          className="flex min-h-0 flex-1"
          style={{ flexDirection: stacked ? "column" : "row" }}
        >
          {/* Left / top: the client's card exactly as stored */}
          <section
            className="flex min-h-0 min-w-0 flex-col rounded-lg border border-border"
            style={{ flexBasis: `${split}%` }}
          >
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
                  <span className="grid min-w-[3rem] place-items-center text-xs">
                    {Math.round(zoom * 100)}%
                  </span>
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
            <div ref={setLeftPane} className="min-h-0 flex-1 overflow-auto bg-muted/40 p-2">
              {!card ? null : card.kind === "pdf" ? (
                <iframe
                  src={card.url}
                  title={card.name}
                  className="h-full w-full rounded bg-white"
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
                    style={{ width: shownW }}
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

          {/* Divider: drag to resize */}
          <div
            role="separator"
            aria-orientation={stacked ? "horizontal" : "vertical"}
            onPointerDown={startDrag}
            onDoubleClick={() => setSplit(50)}
            title="Drag to resize · double-click to reset"
            className={`shrink-0 touch-none rounded bg-border hover:bg-primary/60 ${stacked ? "my-1 h-1.5 w-full cursor-row-resize" : "mx-1 w-1.5 cursor-col-resize"}`}
          />

          {/* Right / bottom: attendance entered in the system */}
          <section className="flex min-h-0 min-w-0 flex-1 flex-col rounded-lg border border-border">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-2 py-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Entered in system · {sheet?.rows.length ?? 0} lines · {fmt(grand.t)} total days
              </span>
              <span className="flex flex-wrap items-center gap-1.5 max-sm:w-full">
                <input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Find ID or name"
                  className="h-8 w-36 rounded-md border border-input bg-background px-2 text-xs max-sm:min-w-0 max-sm:flex-1"
                />
                {onSaveOrder ? (
                  editing ? (
                    <>
                      <Button size="sm" onClick={() => void save()} disabled={saving}>
                        <Save className="mr-1 h-4 w-4" /> {saving ? "Saving…" : "Save card order"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditing(false);
                          setDraft(null);
                        }}
                      >
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                      <ListOrdered className="mr-1 h-4 w-4" /> Arrange like card
                    </Button>
                  )
                ) : null}
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="border-collapse text-[11px] leading-tight">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr>
                    <th className="sticky left-0 z-20 min-w-[12rem] max-sm:min-w-[8.5rem] border border-border bg-card px-1.5 py-1 text-left">
                      # · Employee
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
                  {rows.map((r, i) => (
                    <tr key={r.key} className="hover:bg-muted/50">
                      <td className="sticky left-0 z-[5] border border-border bg-card px-1.5 py-1">
                        <div className="flex items-start gap-1.5">
                          <span className="w-5 shrink-0 text-right text-muted-foreground">
                            {i + 1}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium">
                              {r.empCode} · {r.name}
                            </span>
                            <span className="block text-muted-foreground">
                              {r.designation}
                              {r.reliever ? " · Reliever" : ""}
                            </span>
                          </span>
                          {editing ? (
                            <span className="flex shrink-0 flex-col">
                              <button
                                type="button"
                                aria-label={`Move ${r.name} up`}
                                className="rounded p-0.5 hover:bg-muted"
                                onClick={() => move(r.empCode, -1)}
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${r.name} down`}
                                className="rounded p-0.5 hover:bg-muted"
                                onClick={() => move(r.empCode, 1)}
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            </span>
                          ) : null}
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
