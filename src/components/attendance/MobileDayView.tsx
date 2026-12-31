import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, CheckCheck, CheckCircle2, ChevronLeft, ChevronRight, ListChecks, Loader2, MoreHorizontal, Plus, TriangleAlert, Undo2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { otHoursText } from "@/lib/attendance-ot";
import { useDutyLanguage } from "@/lib/duty-language";
import type { DutyKey } from "@/lib/duty-words";

const WEEKDAY = new Intl.DateTimeFormat("en-IN", { weekday: "short" });
const LONG_DAY = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long" });

/**
 * Phone attendance, one day at a time: the day on top, then one card per guard with large P / A / Weekly off /
 * Half day buttons and one OT button. A tap shows at once and is saved in turn through the sheet's own
 * `applyCodeToCells` (same caps, rules and save as the computer sheet); the bar under the day says Saving, Saved
 * (with Undo) or Not saved. "Select many" picks several people and several days, then one mark goes to all.
 */

export type DayViewCode = { code: string; label: string; color: string };

export type DayViewRow = {
  key: string;
  name: string;
  employeeCode: string;
  /** Small photo; initials when there is none. */
  photo?: string | null;
  designation: string;
  doj: string;
  /** Extra-duty-only line (reliever OT): no day code, only ED. */
  otOnly: boolean;
  /** Vacant contract slot — "Add person". */
  vacant?: boolean;
  /** "!" when the attendance sheet's name / ID is not this employee's (tap for details). */
  nameFlag?: ReactNode;
};

/** What the last tap did: shown under the day, never as a floating message over the list. */
export type DaySave = { state: "saving" | "saved" | "error"; text: string; undo?: () => void } | null;

const CODE_WORDS: Record<string, DutyKey> = { P: "attPresent", A: "attAbsent", WO: "attWeeklyOff", W: "attWeeklyOff", HD: "attHalfDay" };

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
  /** Saves one mark. */
  onSet: (rowKey: string, code: string) => Promise<unknown> | void;
  onMarkRest: (rowKeys: string[]) => Promise<unknown> | void;
  onMore: (rowKey: string) => void;
  onEd: (rowKey: string) => void;
  /** Several people / days at once: one code ("" = clear), or the Extra Duty picker, for these cells. */
  onApplyCode: (cells: string[], code: string) => Promise<unknown> | void;
  onApplyEd: (cells: string[]) => void;
  onVacant: (rowKey: string) => void;
  loading?: boolean;
  save?: DaySave;
  /** Row to bring into view (a day tapped in the preview). */
  focusRow?: string | null;
}) {
  const { dates, date, onDate, todayStr, editable, rows, codes, codeAt } = props;
  const { t, lang } = useDutyLanguage();
  const quick = useMemo(() => quickCodes(codes), [codes]);
  const codeMeta = useMemo(() => new Map(codes.map((c) => [c.code, c])), [codes]);
  const word = (c: DayViewCode) => (CODE_WORDS[c.code] ? t(CODE_WORDS[c.code]) : c.label);
  const people = rows.filter((r) => !r.vacant);

  // Marks on their way to the server, shown at once. Keyed "row|date".
  const [sending, setSending] = useState<ReadonlyMap<string, string>>(new Map());
  const sendSeq = useRef(new Map<string, number>());
  const shown = (key: string, d: string) => sending.get(`${key}|${d}`) ?? codeAt(key, d);
  const send = async (keys: string[], code: string, run: () => Promise<unknown> | void) => {
    const cells = keys.map((k) => `${k}|${date}`);
    const mine = new Map(cells.map((c) => [c, (sendSeq.current.get(c) ?? 0) + 1]));
    mine.forEach((n, c) => sendSeq.current.set(c, n));
    setSending((cur) => new Map([...cur, ...cells.map((c) => [c, code] as const)]));
    try {
      await run();
    } finally {
      setSending((cur) => {
        const next = new Map(cur);
        // A newer tap on the same person is still on its way: keep showing that one.
        for (const c of cells) if (sendSeq.current.get(c) === mine.get(c)) next.delete(c);
        return next;
      });
    }
  };

  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [pickedDates, setPickedDates] = useState<ReadonlySet<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const selectOn = selecting && editable;
  const codeCells = selectOn ? selectionCells(people, picked, pickedDates, { todayStr }) : [];
  const edCells = selectOn ? selectionCells(people, picked, pickedDates, { todayStr, extraDuty: true }) : [];
  // Counted from the people on screen, so a search never leaves someone picked but hidden.
  const pickedPeople = people.filter((r) => picked.has(r.key)).length;
  const allPicked = people.length > 0 && pickedPeople === people.length;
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
      for (const r of rows) {
        if (r.vacant || r.otOnly || d > todayStr || (r.doj && d < r.doj)) continue;
        total += 1;
        if (codeAt(r.key, d)) marked += 1;
      }
      m.set(d, { marked, total });
    }
    return m;
  }, [dates, rows, todayStr, codeAt]);

  const markable = people.filter((r) => !r.otOnly && (!r.doj || date >= r.doj));
  const unmarked = markable.filter((r) => canMark(r, date) && !shown(r.key, date)).map((r) => r.key);
  const marked = markable.filter((r) => shown(r.key, date)).length;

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

  const listRef = useRef<HTMLUListElement>(null);
  const { focusRow } = props;
  useEffect(() => {
    if (!focusRow) return;
    const el = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].find((x) => x.dataset.row === focusRow);
    el?.scrollIntoView({ block: "center" });
  }, [focusRow, date]);

  const idx = dates.indexOf(date);
  const prev = idx > 0 ? dates[idx - 1] : null;
  const next = idx >= 0 && idx < dates.length - 1 && dates[idx + 1] <= todayStr ? dates[idx + 1] : null;
  const dayName = new Intl.DateTimeFormat(lang === "hi" ? "hi-IN" : "en-IN", { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${date}T12:00:00`));
  const save = props.save;
  const textButton = "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm";

  return (
    <div className="space-y-3" data-mobile-day-view>
      <div className="sticky top-1 z-30 rounded-2xl border border-border/70 bg-card p-2 shadow-sm">
        <div className="flex items-center gap-1">
          <button type="button" data-no-pill className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary disabled:opacity-35" aria-label="Previous day" disabled={!prev || selectOn} onClick={() => prev && onDate(prev)}>
            <ChevronLeft className="h-6 w-6" />
          </button>
          <div className="min-w-0 flex-1 truncate text-center text-lg font-semibold" aria-live="polite">{date === todayStr ? `${t("today")}, ` : ""}{dayName}</div>
          <button type="button" data-no-pill className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary disabled:opacity-35" aria-label="Next day" disabled={!next || selectOn} onClick={() => next && onDate(next)}>
            <ChevronRight className="h-6 w-6" />
          </button>
        </div>
        <div ref={stripRef} className="scrollbar-hide mt-1 flex min-w-0 snap-x gap-1 overflow-x-auto py-0.5">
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
                data-no-pill
                data-date={d}
                disabled={future}
                onClick={() => pickDay(d)}
                className={cn("flex w-11 shrink-0 snap-center flex-col items-center rounded-xl py-1 text-center", on ? "bg-accent text-accent-foreground" : "text-foreground", future && "opacity-35")}
                aria-label={`${p.long}${s ? ` · ${s.marked} of ${s.total} marked` : ""}`}
                aria-current={!selectOn && on ? "date" : undefined}
                aria-pressed={selectOn ? on : undefined}
              >
                <span className={cn("text-[11px]", !on && "text-muted-foreground")}>{p.weekday.slice(0, 2)}</span>
                <span className="text-base font-semibold leading-tight tabular-nums">{p.day}</span>
                <span className="mt-0.5 h-1.5 w-1.5 rounded-full" style={{ background: future ? "transparent" : done ? (on ? "#fff" : "#10b981") : some ? "#f59e0b" : "color-mix(in oklab, currentColor 25%, transparent)" }} />
              </button>
            );
          })}
        </div>

        {selectOn ? (
          /* Several people / days: stays in view with the strip while the list scrolls. */
          <div className="mt-2 space-y-2 border-t border-border/60 pt-2" data-multi-select>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 text-sm text-muted-foreground" aria-live="polite">
                {pickedPeople ? (
                  <><span className="font-semibold text-foreground tabular-nums">{pickedPeople}</span> {pickedPeople === 1 ? "person" : "people"} · <span className="font-semibold text-foreground tabular-nums">{pickedDates.size}</span> {pickedDates.size === 1 ? "day" : "days"}</>
                ) : (
                  "Tap people below, and more days above"
                )}
              </span>
              <Button size="sm" variant="outline" className="h-11 shrink-0 rounded-full" onClick={() => setPicked(allPicked ? new Set() : new Set(people.map((r) => r.key)))}>
                {allPicked ? "None" : "All"}
              </Button>
              <Button size="sm" variant="ghost" data-no-confirm="true" className="h-11 shrink-0 rounded-full" onClick={() => setSelecting(false)}>Done</Button>
            </div>
            <div className="scrollbar-hide flex gap-1.5 overflow-x-auto">
              {[...quick, ...codes.filter((c) => !quick.includes(c))].map((c) => (
                <button key={c.code} type="button" data-no-pill disabled={!codeCells.length || applying} onClick={() => void apply(c.code)} aria-label={`Mark selected: ${c.label}`} className="h-12 shrink-0 rounded-xl px-2 text-base font-semibold disabled:opacity-40" style={{ minWidth: 48, background: `color-mix(in oklab, ${c.color} 10%, var(--card))`, color: c.color }}>
                  {c.code}
                </button>
              ))}
              <button type="button" data-no-pill disabled={!edCells.length || applying} onClick={() => props.onApplyEd(edCells)} aria-label="Extra duty for selected" className="inline-flex h-12 shrink-0 items-center gap-0.5 rounded-xl bg-secondary px-3 text-base font-semibold disabled:opacity-40">
                <Plus className="h-4 w-4" />{t("attOt")}
              </button>
              <button type="button" data-no-pill disabled={!codeCells.length || applying} onClick={() => void apply("")} className="h-12 shrink-0 rounded-xl bg-muted px-3 text-sm font-medium text-muted-foreground disabled:opacity-40">Clear</button>
            </div>
          </div>
        ) : (
          <div className="mt-1 flex min-h-11 items-center gap-2 border-t border-border/60 pl-2 pt-1 text-sm" data-save-line>
            <div className="min-w-0 flex-1 truncate" role="status">
              {save?.state === "saving" ? (
                <span className="inline-flex items-center gap-1.5 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />{t("attSaving")}</span>
              ) : save?.state === "error" ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-destructive"><TriangleAlert className="h-4 w-4 shrink-0" />{t("attNotSaved")}</span>
              ) : save?.state === "saved" ? (
                <span className="inline-flex max-w-full items-center gap-1.5"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /><span className="truncate">{t("attSaved")}{save.text ? `: ${save.text}` : ""}</span></span>
              ) : markable.length ? (
                <span className="text-muted-foreground">{marked >= markable.length ? t("attAllMarked", { total: markable.length }) : t("attMarked", { n: marked, total: markable.length })}</span>
              ) : null}
            </div>
            {save?.state === "saved" && save.undo ? (
              <button type="button" data-no-pill onClick={save.undo} className={cn(textButton, "font-semibold text-accent")}><Undo2 className="h-4 w-4" />{t("attUndo")}</button>
            ) : editable && people.length > 1 ? (
              <button type="button" data-no-pill onClick={startSelecting} className={cn(textButton, "font-medium text-muted-foreground")}><ListChecks className="h-4 w-4" />{t("attSeveral")}</button>
            ) : null}
          </div>
        )}
      </div>

      {!editable && !props.loading ? <p className="rounded-2xl bg-secondary px-4 py-3 text-sm">{t("attLocked")}</p> : null}
      {editable && !selectOn && unmarked.length > 0 && codeMeta.has("P") ? (
        <Button data-no-confirm="true" className="h-12 w-full rounded-full text-base font-semibold" onClick={() => void send(unmarked, "P", () => props.onMarkRest(unmarked))}>
          <CheckCheck className="h-5 w-5" /> {unmarked.length === markable.length ? t("attEveryonePresent", { n: unmarked.length }) : t("attRestPresent", { n: unmarked.length })}
        </Button>
      ) : null}

      {props.loading ? (
        <div className="rounded-2xl border border-border/70 bg-card p-6 text-center text-sm text-muted-foreground">{t("attLoadingPeople")}</div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-border/70 bg-card p-6 text-center text-sm text-muted-foreground">{t("attNobody")}</div>
      ) : (
        <ul ref={listRef} className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {rows.map((r) =>
            r.vacant ? (
              <li key={r.key}>
                <button type="button" data-no-pill disabled={!editable} onClick={() => props.onVacant(r.key)} className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-border bg-card/60 p-3 text-left">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><UserPlus className="h-5 w-5" /></span>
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
                code={shown(r.key, date)}
                edHours={props.edHoursAt(r.key, date)}
                quick={quick}
                word={word}
                codeMeta={codeMeta}
                enabled={canMark(r, date)}
                edEnabled={editable && date <= todayStr && (!r.doj || date >= r.doj)}
                beforeJoin={Boolean(r.doj) && date < r.doj}
                selecting={selectOn}
                picked={picked.has(r.key)}
                onToggle={() => setPicked((cur) => toggle(cur, r.key))}
                onSet={(code) => void send([r.key], code, () => props.onSet(r.key, code))}
                onMore={() => props.onMore(r.key)}
                onEd={() => props.onEd(r.key)}
              />
            ),
          )}
        </ul>
      )}
    </div>
  );
}

function DayCard(p: {
  row: DayViewRow;
  code: string;
  edHours: number;
  quick: DayViewCode[];
  word: (c: DayViewCode) => string;
  codeMeta: Map<string, DayViewCode>;
  enabled: boolean;
  edEnabled: boolean;
  beforeJoin: boolean;
  selecting: boolean;
  picked: boolean;
  onToggle: () => void;
  onSet: (code: string) => void;
  onMore: () => void;
  onEd: () => void;
}) {
  const { t } = useDutyLanguage();
  const { row, code } = p;
  const meta = code ? p.codeMeta.get(code) : undefined;
  const otherCode = code && !p.quick.some((q) => q.code === code);
  const initials = (row.name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const who = (
    <span className="min-w-0 flex-1">
      <span className="line-clamp-2 break-words text-base font-semibold leading-snug">{row.name || "Unnamed"}</span>
      <span className="block truncate text-xs text-muted-foreground">{[row.employeeCode, row.otOnly ? t("attOtOnly") : row.designation].filter(Boolean).join(" · ")}</span>
    </span>
  );
  if (p.selecting) {
    return (
      <li>
        <button
          type="button"
          data-no-pill
          role="checkbox"
          aria-checked={p.picked}
          aria-label={`${row.name || "Unnamed"} · ${row.designation}`}
          onClick={p.onToggle}
          className={cn("flex w-full items-center gap-3 rounded-2xl border bg-card p-3 text-left shadow-sm", p.picked ? "border-accent bg-accent/5" : "border-border/70")}
        >
          <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-full border-2", p.picked ? "border-accent bg-accent text-accent-foreground" : "border-border")} aria-hidden>
            {p.picked && <Check className="h-4 w-4" />}
          </span>
          {who}
          <span className="shrink-0 text-right text-sm font-bold" style={{ color: meta?.color }}>
            {code || "–"}{p.edHours > 0 ? <span className="ml-1 text-xs font-semibold text-muted-foreground">+{p.edHours}h</span> : null}
          </span>
        </button>
      </li>
    );
  }
  return (
    <li data-row={row.key} className={cn("rounded-2xl border bg-card p-3 shadow-sm", row.nameFlag ? "border-amber-400 bg-amber-50 dark:bg-amber-500/10" : "border-border/70")}>
      <div className="flex items-center gap-2.5">
        {row.photo ? (
          <img src={row.photo} alt="" loading="lazy" className="h-11 w-11 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary text-sm font-semibold text-muted-foreground" aria-hidden>{initials}</span>
        )}
        {row.nameFlag}
        {who}
        {p.beforeJoin ? null : (
          <button
            type="button"
            data-no-pill
            disabled={!p.edEnabled}
            onClick={p.onEd}
            aria-label={`${row.name}: extra duty${p.edHours > 0 ? `, ${otHoursText(p.edHours)}` : ""}`}
            className={cn("inline-flex h-11 shrink-0 items-center gap-1 rounded-full border px-3 text-sm font-semibold", p.edHours > 0 ? "border-transparent bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100" : "border-border text-foreground", !p.edEnabled && "opacity-50")}
          >
            {p.edHours > 0 ? null : <Plus className="h-4 w-4" />}{t("attOt")}{p.edHours > 0 ? ` ${otHoursText(p.edHours)}` : ""}
          </button>
        )}
      </div>
      {row.otOnly ? null : p.beforeJoin ? (
        <div className="mt-2.5 rounded-xl bg-muted/50 px-3 py-2 text-sm text-muted-foreground">{t("attNotJoined", { date: row.doj.split("-").reverse().join("/") })}</div>
      ) : (
        <div className="mt-2.5 grid grid-cols-[repeat(4,minmax(0,1fr))_2.5rem] gap-1.5">
          {p.quick.map((q) => {
            const on = code === q.code;
            return (
              <button
                key={q.code}
                type="button"
                data-no-pill
                disabled={!p.enabled}
                onClick={() => { if (!on) p.onSet(q.code); }}
                aria-pressed={on}
                aria-label={`${row.name}: ${q.label}`}
                className={cn("flex h-14 min-w-0 flex-col items-center justify-center rounded-xl px-0 transition-transform active:scale-95", !p.enabled && !on && "opacity-40")}
                style={on ? { background: q.color, color: "#fff" } : { background: `color-mix(in oklab, ${q.color} 9%, var(--card))`, color: `color-mix(in oklab, ${q.color} 80%, var(--foreground))` }}
              >
                <span className="text-lg font-bold leading-none">{q.code}</span>
                <span className="mt-1 max-w-full truncate text-[11px] font-medium leading-none max-[359px]:text-[10px]">{p.word(q)}</span>
              </button>
            );
          })}
          <button
            type="button"
            data-no-pill
            disabled={!p.enabled}
            onClick={p.onMore}
            aria-label={`${row.name}: more codes`}
            className={cn("grid h-14 min-w-0 place-items-center rounded-xl text-sm font-bold", !p.enabled && !otherCode && "opacity-40")}
            style={otherCode && meta ? { background: meta.color, color: "#fff" } : { background: "var(--muted)", color: "var(--foreground)" }}
          >
            {otherCode ? code : <MoreHorizontal className="h-5 w-5" />}
          </button>
        </div>
      )}
    </li>
  );
}
