import { memo, useEffect, useMemo, useRef, type ReactNode } from "react";
import { CalendarDays, CheckCheck, ChevronLeft, ChevronRight, Clock3, MoreHorizontal, Plus, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Phone attendance, one day at a time (owner 16-Dec): a date strip, then one card per person with big
 * one-tap codes. Every tap goes through the sheet's own `applyCodeToCells` (same caps, rules and save as the
 * desktop grid) — this file only lays it out for a thumb.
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

function dayParts(date: string) {
  const d = new Date(`${date}T12:00:00`);
  return {
    weekday: d.toLocaleDateString("en-IN", { weekday: "short" }),
    day: d.getDate(),
    long: d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }),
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
  onVacant: (rowKey: string) => void;
  loading?: boolean;
}) {
  const { dates, date, onDate, todayStr, editable, rows, codes, codeAt } = props;
  const quick = useMemo(() => quickCodes(codes), [codes]);
  const codeMeta = useMemo(() => new Map(codes.map((c) => [c.code, c])), [codes]);
  const people = rows.filter((r) => !r.vacant);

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
          <Button size="icon" variant="ghost" className="h-10 w-10 shrink-0 rounded-full" aria-label="Previous day" disabled={!prev} onClick={() => prev && onDate(prev)}>
            <ChevronLeft className="h-5 w-5" />
          </Button>
          <div ref={stripRef} className="scrollbar-hide flex min-w-0 flex-1 snap-x gap-1.5 overflow-x-auto py-0.5">
            {dates.map((d) => {
              const p = dayParts(d);
              const s = status.get(d);
              const future = d > todayStr;
              const done = s && s.total > 0 && s.marked >= s.total;
              const some = s && s.marked > 0 && !done;
              const on = d === date;
              return (
                <button
                  key={d}
                  type="button"
                  data-date={d}
                  disabled={future}
                  onClick={() => onDate(d)}
                  className={cn(
                    "flex w-11 shrink-0 snap-center flex-col items-center rounded-xl py-1.5 text-center transition-colors",
                    on ? "bg-primary text-primary-foreground shadow" : "text-foreground",
                    future && "opacity-35",
                  )}
                  aria-label={`${p.long}${s ? ` · ${s.marked} of ${s.total} marked` : ""}`}
                  aria-current={on ? "date" : undefined}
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
          <Button size="icon" variant="ghost" className="h-10 w-10 shrink-0 rounded-full" aria-label="Next day" disabled={!next} onClick={() => next && onDate(next)}>
            <ChevronRight className="h-5 w-5" />
          </Button>
        </div>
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
        </div>
        {editable && unmarked.length > 0 && codeMeta.has("P") && (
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
                    <span className="block text-xs text-muted-foreground">{editable ? "Tap to add the person working here" : "No one posted on this role"}</span>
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
  onSet: (rowKey: string, code: string) => void;
  onMore: (rowKey: string) => void;
  onEd: (rowKey: string) => void;
}) {
  const { row, code } = p;
  const meta = code ? p.codeMeta.get(code) : undefined;
  const otherCode = code && !p.quick.some((q) => q.code === code);
  const initials = (row.name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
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
