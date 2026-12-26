import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays, Check, CheckCheck, ChevronLeft, ChevronRight, Clock3, ListChecks, MoreHorizontal, Plus, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const WEEKDAY = new Intl.DateTimeFormat("en-IN", { weekday: "short" });
const LONG_DAY = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long" });

/**
 * Phone attendance, one day at a time (owner 16-Dec): a date strip, then one card per person with big
 * one-tap codes. Every tap goes through the sheet's own `applyCodeToCells` (same caps, rules and save as the
 * desktop grid) — this file only lays it out for a thumb. "Select" picks several people and several days,
 * then one code or Extra Duty goes to all of them, like dragging over cells on the desktop sheet.
 */

export type DayViewCode = { code: string; label: string; color: string };

export type DayViewRow = {
  key: string;
  name: string;
  employeeCode: string;
  designation: string;
  doj: string;
  /** Extra-duty-only line (reliever OT): no day code, only ED. */
  otOnly: boolean;
  /** Vacant contract slot — "Add person". */
  vacant?: boolean;
  totalDays: number;
  /** "!" when the attendance sheet's name / ID is not this employee's (tap for details). */
  nameFlag?: ReactNode;
};

const QUICK_ORDER = ["P", "A", "WO", "HD", "PH", "L", "CL", "SL"];

export function quickCodes(codes: DayViewCode[], max = 4): DayViewCode[] {
  const by = new Map(codes.map((c) => [c.code.toUpperCase(), c]));
  const picked: DayViewCode[] = [];
  for (const k of QUICK_ORDER) {
    const c = by.get(k);
    if (c && picked.length < max) picked.push(c);
  }
  for (const c of codes) if (picked.length < max && !picked.includes(c)) picked.push(c);
  return picked;
}

/**
 * Cells ("rowKey|date") a multi-select marks: picked people × picked days, leaving out what the sheet never
 * takes — future days, days before joining, and (for a day code) Extra-Duty-only lines.
 */
export function selectionCells(
  rows: Pick<DayViewRow, "key" | "doj" | "otOnly" | "vacant">[],
  picked: ReadonlySet<string>,
  dates: Iterable<string>,
  opts: { todayStr: string; extraDuty?: boolean },
): string[] {
  const days = [...new Set(dates)].filter((d) => d <= opts.todayStr).sort();
  return rows
    .filter((r) => picked.has(r.key) && !r.vacant && (opts.extraDuty || !r.otOnly))
    .flatMap((r) => days.filter((d) => !r.doj || d >= r.doj).map((d) => `${r.key}|${d}`));
}

function dayParts(date: string) {
  const d = new Date(`${date}T12:00:00`);
  return {
    weekday: WEEKDAY.format(d),
    day: d.getDate(),
    long: LONG_DAY.format(d),
  };
}

export function MobileDayView(props: {
  dates: string[];
  date: string;
  onDate: (date: string) => void;
  todayStr: string;
  editable: boolean;
  rows: DayViewRow[];
  codes: DayViewCode[];
  /** Saved day code of a row on a date ("" = not marked). */
  codeAt: (rowKey: string, date: string) => string;
  /** Extra duty hours of a row on a date. */
  edHoursAt: (rowKey: string, date: string) => number;
  onSet: (rowKey: string, code: string) => void;
  onMarkRest: (rowKeys: string[]) => void;
  onMore: (rowKey: string) => void;
  onEd: (rowKey: string) => void;
  /** Several people / days at once: one code ("" = clear), or the Extra Duty picker, for these cells. */
  onApplyCode: (cells: string[], code: string) => Promise<void> | void;
  onApplyEd: (cells: string[]) => void;
  onVacant: (rowKey: string) => void;
  loading?: boolean;
}) {
  const { dates, date, onDate, todayStr, editable, rows, codes, codeAt } = props;
  const quick = useMemo(() => quickCodes(codes), [codes]);
  const codeMeta = useMemo(() => new Map(codes.map((c) => [c.code, c])), [codes]);
  const people = rows.filter((r) => !r.vacant);

  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [pickedDates, setPickedDates] = useState<ReadonlySet<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const selectOn = selecting && editable;
  const codeCells = selectOn ? selectionCells(people, picked, pickedDates, { todayStr }) : [];
  const edCells = selectOn ? selectionCells(people, picked, pickedDates, { todayStr, extraDuty: true }) : [];
  // Counted from the people on screen, so a search never leaves someone picked but hidden.
  const pickedPeople = people.filter((r) => picked.has(r.key)).length;
  const startSelecting = () => {
    setPicked(new Set());
    setPickedDates(new Set([date]));
    setSelecting(true);
  };
  const toggle = (set: ReadonlySet<string>, value: string) => {
    const next = new Set(set);
    if (!next.delete(value)) next.add(value);
    return next;
  };
  const togglePerson = (key: string) => setPicked((cur) => toggle(cur, key));
  const pickDay = (d: string) => {
    if (!selectOn) return onDate(d);
    if (!pickedDates.has(d)) onDate(d);
    setPickedDates((cur) => (cur.has(d) && cur.size === 1 ? cur : toggle(cur, d)));
  };
  const apply = async (code: string) => {
    if (!codeCells.length || applying) return;
    setApplying(true);
    try {
      await props.onApplyCode(codeCells, code);
      setPicked(new Set());
    } finally {
      setApplying(false);
    }
  };

  const canMark = (r: DayViewRow, d: string) => editable && !r.otOnly && d <= todayStr && (!r.doj || d >= r.doj);

  // Per-day completeness for the strip dots.
  const status = useMemo(() => {
    const m = new Map<string, { marked: number; total: number }>();
    for (const d of dates) {
      let marked = 0;
      let total = 0;
      for (const r of people) {
        if (r.otOnly || d > todayStr || (r.doj && d < r.doj)) continue;
        total += 1;
        if (codeAt(r.key, d)) marked += 1;
      }
      m.set(d, { marked, total });
    }
    return m;
  }, [dates, people, todayStr, codeAt]);

  const today = status.get(date) ?? { marked: 0, total: 0 };
  const unmarked = people.filter((r) => canMark(r, date) && !codeAt(r.key, date)).map((r) => r.key);
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const r of people) {
      const code = codeAt(r.key, date);
      if (code) c.set(code, (c.get(code) ?? 0) + 1);
    }
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  }, [people, date, codeAt]);

  // Keep the picked day in view in the strip.
  const stripRef = useRef<HTMLDivElement>(null);
  // Scroll only the strip itself (never the page); instant the first time, smooth after.
  const stripPlaced = useRef(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const strip = stripRef.current;
      const chip = strip?.querySelector<HTMLElement>(`[data-date="${date}"]`);
      if (!strip || !chip) return;
      const left = strip.scrollLeft + chip.getBoundingClientRect().left - strip.getBoundingClientRect().left - (strip.clientWidth - chip.offsetWidth) / 2;
      strip.scrollTo({ left: Math.max(0, left), behavior: stripPlaced.current ? "smooth" : "auto" });
      stripPlaced.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [date, dates.length]);

  const idx = dates.indexOf(date);
  const prev = idx > 0 ? dates[idx - 1] : null;
  const next = idx >= 0 && idx < dates.length - 1 && dates[idx + 1] <= todayStr ? dates[idx + 1] : null;
  const info = dayParts(date);

  return (
    <div className="space-y-3" data-mobile-day-view>
      {/* Date strip */}
      <div className="mobile-glass-surface sticky top-1 z-30 rounded-2xl border border-border/70 bg-card/95 p-2 shadow-sm">
        <div className="flex items-center gap-1">
          <Button size="icon" variant="ghost" className="h-10 w-10 shrink-0 rounded-full" aria-label="Previous day" disabled={!prev || selectOn} onClick={() => prev && onDate(prev)}>
            <ChevronLeft className="h-5 w-5" />
          </Button>
          <div ref={stripRef} className="scrollbar-hide flex min-w-0 flex-1 snap-x gap-1.5 overflow-x-auto py-0.5">
            {dates.map((d) => {
              const p = dayParts(d);
              const s = status.get(d);
              const future = d > todayStr;
              const done = s && s.total > 0 && s.marked >= s.total;
              const some = s && s.marked > 0 && !done;
              const on = selectOn ? pickedDates.has(d) : d === date;
              return (
                <button
                  key={d}
                  type="button"
                  data-date={d}
                  disabled={future}
                  onClick={() => pickDay(d)}
                  className={cn(
                    "flex w-11 shrink-0 snap-center flex-col items-center rounded-xl py-1.5 text-center transition-colors",
                    on ? "bg-primary text-primary-foreground shadow" : "text-foreground",
                    future && "opacity-35",
                  )}
                  aria-label={`${p.long}${s ? ` · ${s.marked} of ${s.total} marked` : ""}`}
                  aria-current={!selectOn && on ? "date" : undefined}
                  aria-pressed={selectOn ? on : undefined}
                >
                  <span className={cn("text-[10px] font-medium uppercase", on ? "text-primary-foreground/80" : "text-muted-foreground")}>{p.weekday.slice(0, 2)}</span>
                  <span className="text-base font-bold leading-tight tabular-nums">{p.day}</span>
                  <span
                    className="mt-0.5 h-1.5 w-1.5 rounded-full"
                    style={{ background: future ? "transparent" : done ? "#10b981" : some ? "#f59e0b" : on ? "rgba(255,255,255,.5)" : "color-mix(in oklab, currentColor 25%, transparent)" }}
                  />
                </button>
              );
            })}
          </div>
          <Button size="icon" variant="ghost" className="h-10 w-10 shrink-0 rounded-full" aria-label="Next day" disabled={!next || selectOn} onClick={() => next && onDate(next)}>
            <ChevronRight className="h-5 w-5" />
          </Button>
        </div>

        {/* Several people / days: stays in view with the strip while the list scrolls. */}
        {selectOn && (
          <div className="mt-2 space-y-2 border-t border-border/60 pt-2" data-multi-select>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 text-xs text-muted-foreground" aria-live="polite">
                {pickedPeople ? (
                  <><span className="font-semibold text-foreground tabular-nums">{pickedPeople}</span> {pickedPeople === 1 ? "person" : "people"} · <span className="font-semibold text-foreground tabular-nums">{pickedDates.size}</span> {pickedDates.size === 1 ? "day" : "days"}</>
                ) : (
                  "Tap people below, and more days above"
                )}
              </span>
              <Button size="sm" variant="outline" className="h-10 shrink-0 rounded-xl" onClick={() => setPicked(people.length > 0 && pickedPeople === people.length ? new Set() : new Set(people.map((r) => r.key)))}>
                {people.length > 0 && pickedPeople === people.length ? "None" : "All"}
              </Button>
              <Button size="sm" variant="ghost" className="h-10 shrink-0 rounded-xl" onClick={() => setSelecting(false)}>Done</Button>
            </div>
            <div className="scrollbar-hide flex gap-1.5 overflow-x-auto">
              {[...quick, ...codes.filter((c) => !quick.includes(c))].map((c) => (
                <button
                  key={c.code}
                  type="button"
                  disabled={!codeCells.length || applying}
                  onClick={() => void apply(c.code)}
                  aria-label={`Mark selected: ${c.label}`}
                  className="h-12 min-w-12 shrink-0 rounded-xl px-2 text-sm font-bold transition-transform active:scale-95 disabled:opacity-40"
                  style={{ background: `color-mix(in oklab, ${c.color} 10%, var(--card))`, color: c.color, boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${c.color} 30%, transparent)` }}
                >
                  {c.code}
                </button>
              ))}
              <button type="button" disabled={!edCells.length || applying} onClick={() => props.onApplyEd(edCells)} aria-label="Extra duty for selected" className="inline-flex h-12 shrink-0 items-center rounded-xl bg-secondary px-3 text-sm font-bold text-secondary-foreground disabled:opacity-40">
                <Plus className="h-4 w-4" />ED
              </button>
              <button type="button" disabled={!codeCells.length || applying} onClick={() => void apply("")} className="h-12 shrink-0 rounded-xl bg-muted px-3 text-xs font-semibold text-muted-foreground disabled:opacity-40">Clear</button>
            </div>
          </div>
        )}
      </div>

      {/* Day summary + mark the rest */}
      <div className="rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <CalendarDays className="h-3.5 w-3.5" /> {date === todayStr ? "Today" : info.weekday}
            </div>
            <div className="text-base font-semibold leading-snug">{info.long}</div>
            <div className="mt-1 text-sm text-muted-foreground">
              <span className="font-semibold text-foreground tabular-nums">{today.marked}</span> of <span className="tabular-nums">{today.total}</span> marked
              {counts.length > 0 && (
                <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">
                  {counts.slice(0, 4).map(([c, n]) => (
                    <span key={c} className="rounded-full px-1.5 py-0.5 text-[11px] font-semibold" style={{ color: codeMeta.get(c)?.color, background: "color-mix(in oklab, currentColor 12%, transparent)" }}>
                      {n} {c}
                    </span>
                  ))}
                </span>
              )}
            </div>
          </div>
          {editable && !selectOn && people.length > 0 && (
            <Button size="sm" variant="outline" className="h-10 shrink-0 rounded-xl" onClick={startSelecting}>
              <ListChecks className="h-4 w-4" /> Select
            </Button>
          )}
        </div>
        {editable && !selectOn && unmarked.length > 0 && codeMeta.has("P") && (
          <Button className="mt-3 h-12 w-full rounded-xl text-sm font-semibold" onClick={() => props.onMarkRest(unmarked)}>
            <CheckCheck className="h-5 w-5" /> Mark the rest P ({unmarked.length})
          </Button>
        )}
        {!editable && <p className="mt-2 text-xs text-muted-foreground">This sheet is locked — view only.</p>}
      </div>

      {/* People */}
      {props.loading ? (
        <div className="rounded-2xl border border-border/70 bg-card p-6 text-center text-sm text-muted-foreground">Loading people…</div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-border/70 bg-card p-6 text-center text-sm text-muted-foreground">No people on this sheet yet.</div>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) =>
            r.vacant ? (
              <li key={r.key}>
                <button
                  type="button"
                  disabled={!editable}
                  onClick={() => props.onVacant(r.key)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-border bg-card/60 p-3.5 text-left"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><UserPlus className="h-5 w-5" /></span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">Vacant · {r.designation}</span>
                    <span className="block text-xs text-muted-foreground">{editable ? "Tap to add the person working here" : "No one posted on this designation"}</span>
                  </span>
                </button>
              </li>
            ) : (
              <DayCard
                key={r.key}
                row={r}
                code={codeAt(r.key, date)}
                edHours={props.edHoursAt(r.key, date)}
                quick={quick}
                codeMeta={codeMeta}
                enabled={canMark(r, date)}
                edEnabled={editable && date <= todayStr && (!r.doj || date >= r.doj)}
                beforeJoin={Boolean(r.doj) && date < r.doj}
                selecting={selectOn}
                picked={picked.has(r.key)}
                onToggle={togglePerson}
                onSet={props.onSet}
                onMore={props.onMore}
                onEd={props.onEd}
              />
            ),
          )}
        </ul>
      )}
    </div>
  );
}

const DayCard = memo(function DayCard(p: {
  row: DayViewRow;
  code: string;
  edHours: number;
  quick: DayViewCode[];
  codeMeta: Map<string, DayViewCode>;
  enabled: boolean;
  edEnabled: boolean;
  beforeJoin: boolean;
  selecting: boolean;
  picked: boolean;
  onToggle: (rowKey: string) => void;
  onSet: (rowKey: string, code: string) => void;
  onMore: (rowKey: string) => void;
  onEd: (rowKey: string) => void;
}) {
  const { row, code } = p;
  const meta = code ? p.codeMeta.get(code) : undefined;
  const otherCode = code && !p.quick.some((q) => q.code === code);
  const initials = (row.name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  if (p.selecting) {
    return (
      <li>
        <button
          type="button"
          role="checkbox"
          aria-checked={p.picked}
          aria-label={`${row.name || "Unnamed"} · ${row.designation}`}
          onClick={() => p.onToggle(row.key)}
          className={cn("flex w-full items-center gap-3 rounded-2xl border bg-card p-3 text-left shadow-sm", p.picked ? "border-primary bg-primary/5" : "border-border/70")}
        >
          <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full border-2", p.picked ? "border-primary bg-primary text-primary-foreground" : "border-border")} aria-hidden>
            {p.picked && <Check className="h-4 w-4" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{row.name || "Unnamed"}</span>
            <span className="block truncate text-xs text-muted-foreground">{row.employeeCode || "No ID"} · {row.designation}{row.otOnly ? " · extra duty only" : ""}</span>
          </span>
          <span className="shrink-0 text-right text-sm font-bold" style={{ color: meta?.color }}>
            {code || "–"}{p.edHours > 0 ? <span className="ml-1 text-xs font-semibold text-muted-foreground">+{p.edHours}h</span> : null}
          </span>
        </button>
      </li>
    );
  }
  return (
    <li className={cn("rounded-2xl border bg-card p-3 shadow-sm", row.nameFlag ? "border-amber-400 bg-amber-50 dark:bg-amber-500/10" : "border-border/70")}>
      <div className="flex items-center gap-3">
        <span
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-bold"
          style={meta ? { color: "#fff", background: meta.color } : { background: "var(--muted)", color: "var(--muted-foreground)" }}
          aria-hidden
        >
          {code || initials}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            {row.nameFlag}
            <div className="truncate text-sm font-semibold">{row.name || "Unnamed"}</div>
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {row.employeeCode || "No ID"} · {row.designation}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-sm font-bold tabular-nums">{row.totalDays}</div>
          <div className="text-[10px] text-muted-foreground">days</div>
        </div>
      </div>

      {row.otOnly ? (
        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><Clock3 className="h-4 w-4" /> Extra duty line</span>
          <Button size="sm" variant="outline" className="h-10 rounded-xl" disabled={!p.edEnabled} onClick={() => p.onEd(row.key)}>
            {p.edHours > 0 ? `ED ${p.edHours}h` : "+ ED"}
          </Button>
        </div>
      ) : p.beforeJoin ? (
        <div className="mt-2.5 rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">Joined on {row.doj} — nothing to mark yet.</div>
      ) : (
        <div className="mt-2.5 grid grid-cols-[repeat(4,minmax(0,1fr))_auto_auto] gap-1.5">
          {p.quick.map((q) => {
            const on = code === q.code;
            return (
              <button
                key={q.code}
                type="button"
                disabled={!p.enabled}
                onClick={() => p.onSet(row.key, q.code)}
                aria-pressed={on}
                aria-label={`${row.name}: ${q.label}`}
                className={cn("h-12 rounded-xl text-sm font-bold transition-transform active:scale-95 disabled:opacity-40")}
                style={
                  on
                    ? { background: q.color, color: "#fff", boxShadow: `0 4px 14px -4px ${q.color}` }
                    : { background: `color-mix(in oklab, ${q.color} 10%, var(--card))`, color: q.color, boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${q.color} 30%, transparent)` }
                }
              >
                {q.code}
              </button>
            );
          })}
          <button
            type="button"
            disabled={!p.enabled}
            onClick={() => p.onMore(row.key)}
            aria-label={`${row.name}: more codes`}
            className="grid h-12 min-w-12 place-items-center rounded-xl px-2 text-xs font-bold disabled:opacity-40"
            style={otherCode && meta ? { background: meta.color, color: "#fff" } : { background: "var(--muted)", color: "var(--foreground)" }}
          >
            {otherCode ? code : <MoreHorizontal className="h-5 w-5" />}
          </button>
          <button
            type="button"
            disabled={!p.edEnabled}
            onClick={() => p.onEd(row.key)}
            aria-label={`${row.name}: extra duty`}
            className="grid h-12 min-w-12 place-items-center rounded-xl px-2 text-[11px] font-bold disabled:opacity-40"
            style={p.edHours > 0 ? { background: "var(--secondary)", color: "var(--secondary-foreground)" } : { background: "var(--muted)", color: "var(--muted-foreground)" }}
          >
            {p.edHours > 0 ? `+${p.edHours}h` : <span className="inline-flex items-center"><Plus className="h-3.5 w-3.5" />ED</span>}
          </button>
        </div>
      )}
    </li>
  );
});
