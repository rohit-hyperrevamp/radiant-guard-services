import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CheckCheck, CheckCircle2, Loader2, TriangleAlert, Undo2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { roundDutyDays } from "@/lib/duty-days";
import { haptic } from "@/lib/haptics";
import { boxCells, cellOpen, type Box, type SheetLine, type SheetRow } from "@/lib/phone-sheet";
import { isUsualOff } from "@/lib/muster-prefill";
import { useDutyLanguage } from "@/lib/duty-language";
import type { PreviewDay } from "@/components/attendance/MonthPreview";

/**
 * Attendance on a phone: the same sheet as on the computer. Names stay on the left, days run across, and every
 * person has two lines: the mark (P, A, WO…) and the OT hours below it.
 *  - tap an empty day: P at once; tap a marked day: choose another mark; tap the line below: choose OT
 *  - hold and drag: many days and people together; tap a date or a name: that whole day or person
 * Nothing is saved here: marks go through the page's own `applyCodeToCells` / `applyOtToSelection`.
 */
export type PhoneSheetRow = SheetRow & {
  name: string;
  employeeCode: string;
  designation: string;
  reliever: boolean;
  /** Usual weekly off (0 = Sunday): a grey WO on days without a mark, never saved by itself. */
  weeklyOff?: number | null;
  /** "!" when the attendance sheet's name / ID is not this employee's (tap for details). */
  nameFlag?: ReactNode;
  /** The page's own totals, never counted here. */
  totals?: { present: number; wo: number; edDays: number; phDays: number; total: number };
};

/** What the last tap did: shown above the sheet, never as a floating message over it. */
export type DaySave = { state: "saving" | "saved" | "error"; text: string; undo?: () => void } | null;

const TOTALS = [["present", "P"], ["wo", "WO"], ["edDays", "OT"], ["phDays", "PH"], ["total", "Total"]] as const;
const NAME_W = 104;
const HOLD_MS = 280;
const MOVED_PX = 8;
const EDGE_PX = 32;
const LINE = "border-b border-r border-border";

export function PhoneSheet(p: {
  days: PreviewDay[];
  todayStr: string;
  /** Day the "everyone present" button marks, also tinted in the sheet. */
  date: string;
  editable: boolean;
  loading?: boolean;
  rows: PhoneSheetRow[];
  colorOf: (code: string) => string | undefined;
  codeAt: (rowKey: string, date: string) => string;
  otAt: (rowKey: string, date: string) => number;
  /** Marks these cells P. */
  onPresent: (cells: string[]) => Promise<unknown> | void;
  onPickMark: (cells: string[]) => void;
  onPickOt: (cells: string[]) => void;
  /** A choice window is open for the picked cells: they stay coloured until it closes. */
  picking: boolean;
  onVacant: (rowKey: string) => void;
  save?: DaySave;
  /** Cell to bring into view (tapped in the full-screen preview). */
  focus?: { row: string | null; date: string } | null;
}) {
  const { t, lang } = useDutyLanguage();
  const { days, rows, todayStr, editable } = p;
  const dates = useMemo(() => days.map((d) => d.date), [days]);
  const [box, setBox] = useState<Box | null>(null);

  // P on its way to the server, shown at once.
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  const present = async (cells: string[]) => {
    const fresh = cells.filter((c) => !sending.has(c));
    if (!fresh.length) return;
    setSending((cur) => new Set([...cur, ...fresh]));
    try {
      await p.onPresent(fresh);
    } finally {
      setSending((cur) => new Set([...cur].filter((c) => !fresh.includes(c))));
    }
  };

  const pick = (line: SheetLine, cells: string[]) => {
    if (!cells.length) return setBox(null);
    (line === "mark" ? p.onPickMark : p.onPickOt)(cells);
  };
  const pickBox = (b: Box) => {
    setBox(b);
    pick(b.line, boxCells(rows, dates, b, todayStr));
  };
  const tap = (line: SheetLine, r: number, d: number) => {
    const row = rows[r];
    if (!editable || !row || !cellOpen(row, dates[d], line, todayStr)) return;
    const cell = `${row.key}|${dates[d]}`;
    if (sending.has(cell) && line === "mark") return;
    // A day worked as OT only (above the monthly limit) is not an empty day: ask, never add a P on top.
    if (line === "mark" && !p.codeAt(row.key, dates[d]) && !p.otAt(row.key, dates[d])) return void present([cell]);
    pickBox({ line, r1: r, r2: r, d1: d, d2: d });
  };
  useEffect(() => { if (!p.picking) setBox(null); }, [p.picking]);

  // Hold and drag. Plain listeners: the page may only be stopped from scrolling by a non-passive touchmove.
  const scroller = useRef<HTMLDivElement>(null);
  const live = useRef({ pickBox, tap, editable });
  live.current = { pickBox, tap, editable };
  const skipClick = useRef(false);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let from: { r: number; d: number; line: SheetLine } | null = null;
    let start = { x: 0, y: 0 };
    let at = { x: 0, y: 0 };
    let hold = 0;
    let frame = 0;
    let now: Box | null = null;
    const cellAt = (target: Element | null) => {
      const c = target?.closest<HTMLElement>("[data-cell]");
      if (!c || !el.contains(c)) return null;
      const [r, d, line] = c.dataset.cell!.split(",");
      return { r: Number(r), d: Number(d), line: line as SheetLine };
    };
    const show = (b: Box) => {
      if (now && now.r2 === b.r2 && now.d2 === b.d2) return;
      now = b;
      setBox(b);
    };
    const extend = () => {
      const c = cellAt(document.elementFromPoint(at.x, at.y));
      if (c && from) show({ line: from.line, r1: from.r, d1: from.d, r2: c.r, d2: c.d });
    };
    /** A finger held at the edge brings the next days or people in. */
    const edge = () => {
      const b = el.getBoundingClientRect();
      const top = Math.max(b.top, 0) + 44;
      const bottom = Math.min(b.bottom, window.innerHeight);
      const dx = at.x > b.right - EDGE_PX ? 7 : at.x < b.left + NAME_W + EDGE_PX / 2 ? -7 : 0;
      const dy = at.y > bottom - EDGE_PX ? 6 : at.y < top + EDGE_PX / 2 ? -6 : 0;
      if (dx || dy) { el.scrollBy(dx, dy); extend(); }
      frame = requestAnimationFrame(edge);
    };
    const begin = () => {
      if (!from) return;
      show({ line: from.line, r1: from.r, r2: from.r, d1: from.d, d2: from.d });
      frame = requestAnimationFrame(edge);
    };
    const stop = () => {
      window.clearTimeout(hold);
      cancelAnimationFrame(frame);
      from = null;
      now = null;
    };
    const finish = () => {
      const b = now;
      stop();
      if (!b) return false;
      skipClick.current = true;
      window.setTimeout(() => { skipClick.current = false; }, 350);
      live.current.pickBox(b);
      return true;
    };
    const cancel = () => { if (now) setBox(null); stop(); };

    const touchStart = (e: TouchEvent) => {
      cancel();
      if (e.touches.length !== 1 || !live.current.editable) return;
      from = cellAt(e.target as Element);
      if (!from) return;
      start = at = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      hold = window.setTimeout(() => { haptic("select"); begin(); }, HOLD_MS);
    };
    const touchMove = (e: TouchEvent) => {
      if (!from) return;
      at = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      if (now) {
        e.preventDefault();
        extend();
      } else if (Math.hypot(at.x - start.x, at.y - start.y) > MOVED_PX) stop(); // a scroll
    };
    const touchEnd = (e: TouchEvent) => { if (finish()) e.preventDefault(); };
    const mouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || !live.current.editable) return;
      from = cellAt(e.target as Element);
      at = { x: e.clientX, y: e.clientY };
      if (from) e.preventDefault();
    };
    const mouseMove = (e: MouseEvent) => {
      if (!from) return;
      at = { x: e.clientX, y: e.clientY };
      if (now) return extend();
      const c = cellAt(document.elementFromPoint(at.x, at.y));
      if (c && (c.r !== from.r || c.d !== from.d)) { begin(); extend(); }
    };
    const menu = (e: Event) => { if (cellAt(e.target as Element)) e.preventDefault(); };
    el.addEventListener("touchstart", touchStart, { passive: true });
    el.addEventListener("touchmove", touchMove, { passive: false });
    el.addEventListener("touchend", touchEnd);
    el.addEventListener("touchcancel", cancel);
    el.addEventListener("mousedown", mouseDown);
    el.addEventListener("contextmenu", menu);
    window.addEventListener("mousemove", mouseMove);
    window.addEventListener("mouseup", finish);
    return () => {
      stop();
      el.removeEventListener("touchstart", touchStart);
      el.removeEventListener("touchmove", touchMove);
      el.removeEventListener("touchend", touchEnd);
      el.removeEventListener("touchcancel", cancel);
      el.removeEventListener("mousedown", mouseDown);
      el.removeEventListener("contextmenu", menu);
      window.removeEventListener("mousemove", mouseMove);
      window.removeEventListener("mouseup", finish);
    };
  }, [p.loading, rows.length === 0]);

  const onCell = useCallback((line: SheetLine, r: number, d: number) => { if (!skipClick.current) live.current.tap(line, r, d); }, []);
  const onName = useCallback((r: number, line: SheetLine) => {
    if (live.current.editable) live.current.pickBox({ line, r1: r, r2: r, d1: 0, d2: Number.MAX_SAFE_INTEGER });
  }, []);

  // Open with the marked day in view and the days before it beside it; later only when a cell is asked for.
  const focusRow = p.focus?.row ?? null;
  const focusDate = p.focus?.date ?? p.date;
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const el = scroller.current;
      const th = el?.querySelector<HTMLElement>(`[data-day="${focusDate}"]`);
      if (!el || !th) return;
      el.scrollLeft = Math.max(0, th.offsetLeft + th.offsetWidth * 1.5 - el.clientWidth);
      const tr = focusRow ? [...el.querySelectorAll<HTMLElement>("[data-row]")].find((x) => x.dataset.row === focusRow) : null;
      if (tr) el.scrollTop = Math.max(0, tr.offsetTop - el.clientHeight / 2);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusDate, focusRow, p.loading, dates[0], rows.length === 0]);

  const people = rows.filter((r) => !r.vacant && !r.otOnly && (!r.doj || p.date >= r.doj));
  const unmarked = editable && p.date <= todayStr ? people.filter((r) => !p.codeAt(r.key, p.date) && !p.otAt(r.key, p.date) && !isUsualOff({ weekly_off: r.weeklyOff ?? null }, p.date) && !sending.has(`${r.key}|${p.date}`)) : [];
  const dayName = new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "short" }).format(new Date(`${p.date}T12:00:00`));
  const selected = box ? boxCells(rows, dates, box, todayStr).length : 0;
  const save = p.save;
  const [lo, hi] = box ? [Math.min(box.r1, box.r2), Math.max(box.r1, box.r2)] : [-1, -1];
  const [dLo, dHi] = box ? [Math.min(box.d1, box.d2), Math.max(box.d1, box.d2)] : [-1, -1];

  if (p.loading || !rows.length) {
    return <div className="rounded-2xl border border-border/70 bg-card p-6 text-center text-sm text-muted-foreground">{t(p.loading ? "attLoadingPeople" : "attNobody")}</div>;
  }
  // No bg-card class here: the app gives every table inside one wide list padding.
  return (
    <div className="overflow-hidden rounded-2xl border border-border/70 shadow-sm" style={{ background: "var(--card)" }} data-phone-sheet>
      <div className="flex min-h-12 items-center gap-2 px-3 text-sm" data-save-line>
        <div className="min-w-0 flex-1" role="status">
          {selected > 1 ? (
            <span className="font-semibold tabular-nums text-accent">{t("attPicked", { n: selected })}</span>
          ) : save?.state === "saving" ? (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />{t("attSaving")}</span>
          ) : save?.state === "error" ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-destructive"><TriangleAlert className="h-4 w-4 shrink-0" />{t("attNotSaved")}</span>
          ) : save?.state === "saved" ? (
            <span className="flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /><span className="truncate">{t("attSaved")}{save.text ? `: ${save.text}` : ""}</span></span>
          ) : (
            <span className="block py-1.5 text-xs leading-snug text-muted-foreground">{t(editable ? "attSheetHelp" : "attLocked")}</span>
          )}
        </div>
        {selected < 2 && save?.state === "saved" && save.undo ? (
          <button type="button" data-no-pill onClick={save.undo} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3 font-semibold text-accent"><Undo2 className="h-4 w-4" />{t("attUndo")}</button>
        ) : null}
      </div>
      {unmarked.length ? (
        <div className="px-3 pb-3">
          <Button data-no-confirm="true" className="h-11 w-full rounded-full text-base font-semibold" onClick={() => void present(unmarked.map((r) => `${r.key}|${p.date}`))}>
            <CheckCheck className="h-5 w-5" /> {dayName}: {t(unmarked.length === people.length ? "attEveryonePresent" : "attRestPresent", { n: unmarked.length })}
          </Button>
        </div>
      ) : null}
      <div ref={scroller} className="max-h-[64dvh] select-none overflow-auto border-t border-border" style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none" }}>
        {/* The box above scrolls, not the table: phones otherwise turn every table into its own scroller. */}
        <table className="border-separate border-spacing-0 text-center tabular-nums" style={{ display: "table", overflow: "visible", width: "max-content", maxWidth: "none" }}>
          <thead>
            <tr>
              <th className={cn(LINE, "sticky left-0 top-0 z-30 bg-muted px-2 text-left text-xs font-medium")} style={{ width: NAME_W, minWidth: NAME_W, maxWidth: NAME_W, borderRadius: 0 }}>{rows.filter((r) => !r.vacant).length}</th>
              {days.map((d, i) => {
                const future = d.date > todayStr;
                return (
                  <th key={d.date} data-day={d.date} className={cn(LINE, "sticky top-0 z-20 bg-muted p-0 font-medium", d.date === todayStr && "bg-accent text-accent-foreground", future && "text-muted-foreground")} style={{ borderRadius: 0 }}>
                    <button type="button" data-no-pill disabled={future || !editable} onClick={() => pickBox({ line: "mark", r1: 0, r2: rows.length - 1, d1: i, d2: i })} aria-label={`${d.weekday} ${d.day}: mark everyone`} style={{ borderRadius: 0 }} className="flex h-11 w-[42px] flex-col items-center justify-center leading-tight">
                      <span className={cn("text-[10px] font-normal", d.weekday === "Sun" && d.date !== todayStr && "font-semibold text-teal-700 dark:text-teal-300")}>{d.weekday.slice(0, 2)}</span>
                      <span className="text-sm">{d.day}</span>
                    </button>
                  </th>
                );
              })}
              {TOTALS.map(([k, label]) => <th key={k} className={cn(LINE, "sticky top-0 z-20 min-w-11 bg-muted px-1 text-xs font-medium")} style={{ borderRadius: 0 }}>{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => row.vacant ? (
              <tr key={row.key}>
                <th scope="row" className={cn(LINE, "sticky left-0 z-10 bg-card p-0 text-left")} style={{ width: NAME_W, minWidth: NAME_W, maxWidth: NAME_W, borderRadius: 0 }}>
                  <button type="button" data-no-pill disabled={!editable} onClick={() => p.onVacant(row.key)} className="flex min-h-12 w-full items-center gap-1.5 px-2 text-left text-xs font-medium text-accent disabled:text-muted-foreground">
                    <UserPlus className="h-4 w-4 shrink-0" /><span className="line-clamp-2">{row.designation}</span>
                  </button>
                </th>
                <td colSpan={days.length + TOTALS.length} className="border-b border-border bg-muted/30" />
              </tr>
            ) : (
              <Line key={row.key} row={row} r={r} dates={dates} todayStr={todayStr} editable={editable} codeAt={p.codeAt} otAt={p.otAt} colorOf={p.colorOf} sending={sending} onCell={onCell} onName={onName}
                line={r >= lo && r <= hi ? box!.line : null} from={r >= lo && r <= hi ? dLo : -1} to={r >= lo && r <= hi ? dHi : -1} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const Line = memo(function Line(p: {
  row: PhoneSheetRow; r: number; dates: string[]; todayStr: string; editable: boolean;
  codeAt: (rowKey: string, date: string) => string; otAt: (rowKey: string, date: string) => number; colorOf: (code: string) => string | undefined;
  sending: ReadonlySet<string>;
  onCell: (line: SheetLine, r: number, d: number) => void; onName: (r: number, line: SheetLine) => void;
  /** Picked days of this line. */
  line: SheetLine | null; from: number; to: number;
}) {
  const { row, r } = p;
  return (
    <tr data-row={row.key}>
      <th scope="row" className={cn(LINE, "sticky left-0 z-10 p-0 text-left font-normal", row.nameFlag ? "bg-amber-50 dark:bg-amber-950" : "bg-card")} style={{ width: NAME_W, minWidth: NAME_W, maxWidth: NAME_W, borderRadius: 0 }}>
        <div className="flex items-center">
          <button type="button" data-no-pill disabled={!p.editable} onClick={() => p.onName(r, row.otOnly ? "ot" : "mark")} aria-label={`${row.name || "Unnamed"}: mark all days`} className="min-h-20 min-w-0 flex-1 px-2 text-left">
            <span className="line-clamp-3 break-words text-xs font-semibold leading-tight">{row.name || "Unnamed"}</span>
            <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">{row.employeeCode}{row.reliever || row.otOnly ? " · R" : ""}</span>
          </button>
          {row.nameFlag}
        </div>
      </th>
      {p.dates.map((date, d) => {
        const code = row.otOnly ? "" : p.sending.has(`${row.key}|${date}`) ? "P" : p.codeAt(row.key, date);
        const ot = p.otAt(row.key, date);
        const color = code ? p.colorOf(code) : undefined;
        const markOpen = cellOpen(row, date, "mark", p.todayStr);
        const otOpen = cellOpen(row, date, "ot", p.todayStr);
        const otOpenOrLater = !row.otOnly && !row.vacant;
        const on = d >= p.from && d <= p.to;
        const label = `${row.name}, ${Number(date.slice(8))}`;
        return (
          <td key={date} className={cn(LINE, "p-0", !otOpen && "bg-muted/60")}>
            <button type="button" data-no-pill data-cell={`${r},${d},mark`} aria-disabled={!markOpen || !p.editable} onClick={() => p.onCell("mark", r, d)}
              aria-label={`${label}: ${code || "not marked"}`} className={cn("flex h-11 w-[42px] items-center justify-center text-base font-bold leading-none", otOpen && !markOpen && "bg-muted/60", on && p.line === "mark" && markOpen && "ring-2 ring-inset ring-accent")}
              style={{ borderRadius: 0, color, background: color ? `color-mix(in oklab, ${color} 14%, var(--card))` : undefined }}>
              {code || (!ot && otOpenOrLater && isUsualOff({ weekly_off: row.weeklyOff ?? null, doj: row.doj }, date) ? <span className="text-xs font-medium text-muted-foreground/60">WO</span> : markOpen && !ot ? <span className="text-sm font-normal text-muted-foreground/60">–</span> : null)}
            </button>
            <button type="button" data-no-pill data-cell={`${r},${d},ot`} aria-disabled={!otOpen || !p.editable} onClick={() => p.onCell("ot", r, d)}
              aria-label={`${label}: OT ${ot ? `${ot} h` : "none"}`} className={cn("flex h-9 w-[42px] items-center justify-center border-t border-dashed border-border text-xs font-semibold leading-none", ot ? "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100" : "text-muted-foreground/50", on && p.line === "ot" && otOpen && "ring-2 ring-inset ring-amber-500")}
              style={{ borderRadius: 0 }}>
              {ot ? `${ot}h` : otOpen ? "OT" : null}
            </button>
          </td>
        );
      })}
      {TOTALS.map(([k]) => <td key={k} className={cn(LINE, "px-1.5 text-sm", k === "total" && "font-semibold")}>{row.totals ? roundDutyDays(row.totals[k]) : ""}</td>)}
    </tr>
  );
});
