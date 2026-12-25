// Morning brief page body (widget dashboard::w_morning_brief): four sections, each a short list of plain
// lines with one figure and one link. Data and rules: src/lib/use-morning-brief.ts, src/lib/morning-brief.ts.
import { useState, type ReactNode } from "react";
import { CardInfo } from "@/components/WhyHint";
import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Sunrise,
} from "lucide-react";
import { PageStat } from "@/components/PageHeader";
import { usePendingOverview } from "@/components/PendingTracker";
import { COMPLIANCE_DUTY_LIMIT } from "@/components/AttendanceComplianceBox";
import {
  count,
  inr,
  MARGIN_FALL_POINTS,
  missingAmounts,
  type BriefLine,
  type BriefTone,
  type PersonToAct,
} from "@/lib/morning-brief";
import { isPendingLate } from "@/lib/pending-age";
import { useMorningBrief } from "@/lib/use-morning-brief";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

const TOP = 4;
const STEP = 100;
const FIGURE: Record<BriefTone, string> = {
  bad: "text-destructive",
  warn: "text-amber-700 dark:text-amber-300",
  plain: "text-foreground",
};

export function LineRow({ line }: { line: BriefLine }) {
  return (
    <li>
      <Link
        to={line.to as never}
        params={line.params as never}
        search={(line.search ?? {}) as never}
        className="flex min-h-12 items-center gap-3 px-3 py-2.5 outline-none hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium leading-snug sm:truncate" title={line.text}>
            {line.text}
          </span>
          {line.detail && (
            <span
              className="mt-0.5 block text-xs leading-snug text-muted-foreground sm:truncate"
              title={line.detail}
            >
              {line.detail}
            </span>
          )}
        </span>
        <span
          className={cn(
            "shrink-0 text-right text-sm font-semibold tabular-nums",
            FIGURE[line.tone],
          )}
        >
          {line.figure}
        </span>
        <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

/** The first few rows, then "Show all" (long lists open a hundred at a time so the page stays quick). */
export function ShortList<T>({
  items,
  children,
}: {
  items: readonly T[];
  children: (item: T) => ReactNode;
}) {
  const [shown, setShown] = useState(TOP);
  const left = items.length - shown;
  return (
    <>
      <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60">
        {items.slice(0, shown).map(children)}
      </ul>
      {items.length > TOP && (
        <button
          type="button"
          onClick={() => setShown(left > 0 ? shown + (shown === TOP ? STEP - TOP : STEP) : TOP)}
          className="mt-1 min-h-10 px-1 text-xs font-semibold text-accent hover:underline"
        >
          {left <= 0
            ? "Show fewer"
            : items.length <= STEP
              ? `Show all ${count(items.length)}`
              : `Show more (${count(left)} left)`}
        </button>
      )}
    </>
  );
}

type GroupState = { loading: boolean; error: boolean; retry: () => void };

export function Group({
  title,
  figure,
  state,
  isEmpty,
  empty,
  note,
  children,
}: {
  title: string;
  figure?: string;
  state: GroupState;
  isEmpty: boolean;
  empty: string;
  /** What the figures leave out (still calculating, not comparable …). */
  note?: string;
  children: ReactNode;
}) {
  const ready = !state.loading && !state.error;
  return (
    <div className="min-w-0" aria-busy={state.loading}>
      <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
        <h3 className="min-w-0 text-[13px] font-semibold text-foreground">{title}</h3>
        {ready && figure && (
          <span className="shrink-0 text-[13px] font-semibold tabular-nums text-muted-foreground">
            {figure}
          </span>
        )}
      </div>
      {state.error ? (
        <p
          role="alert"
          className="rounded-2xl border border-dashed border-destructive/40 px-3 py-3 text-sm text-destructive"
        >
          Could not load this list.{" "}
          <button type="button" onClick={state.retry} className="font-semibold underline">
            Try again
          </button>
        </p>
      ) : state.loading ? (
        <p className="flex items-center gap-2 rounded-2xl border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Still working this
          out…
        </p>
      ) : isEmpty ? (
        <p className="flex items-center gap-2 rounded-2xl border border-dashed border-border px-3 py-3 text-sm text-muted-foreground">
          {!note && (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          )}{" "}
          {empty}
        </p>
      ) : (
        children
      )}
      {ready && note && <p className="mt-1.5 px-1 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

export function Section({
  id,
  title,
  summary,
  children,
}: {
  id: string;
  title: string;
  summary: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="min-w-0 scroll-mt-20 rounded-[var(--r-card)] border border-border/60 bg-card p-4 sm:p-6"
    >
      <h2 id={`${id}-title`} className="text-lg font-medium leading-tight text-foreground">
        {title}
      </h2>
      <p className="mt-1 text-[13px] text-muted-foreground">{summary}</p>
      <div className="mt-4 space-y-5">{children}</div>
    </section>
  );
}

function PersonRow({ person }: { person: PersonToAct }) {
  const [open, setOpen] = useState(false);
  const n = person.items.length;
  const oldest = person.items[0].line;
  return (
    <li>
      <button
        type="button"
        data-panel
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium leading-snug sm:truncate">
            {person.name}{" "}
            {person.designation && (
              <span className="font-normal text-muted-foreground">· {person.designation}</span>
            )}
          </span>
          <span
            className="mt-0.5 block text-xs leading-snug text-muted-foreground sm:truncate"
            title={oldest.text}
          >
            Oldest: {oldest.text} ({oldest.figure})
          </span>
        </span>
        <span className={cn("shrink-0 text-sm font-semibold tabular-nums", FIGURE[oldest.tone])}>
          {count(n)} {n === 1 ? "item" : "items"}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>
      {open && (
        <ul className="divide-y divide-border/60 border-t border-border/60 bg-muted/30 pl-3">
          {person.items.map((i) => (
            <LineRow key={i.line.id} line={i.line} />
          ))}
        </ul>
      )}
    </li>
  );
}

const goTo = (id: string) => () => document.getElementById(id)?.scrollIntoView({ block: "start" });
/** A tile shows its figure only when it is known. */
const tile = (s: GroupState, value: string) => (s.error ? "—" : s.loading ? "…" : value);

export function MorningBrief() {
  const b = useMorningBrief(true);
  const [age, setAge] = useState<string | null>(null);
  const { late, money, act, soon, show } = b;
  const span = `${b.months.at(-1)!.label} to ${b.months[0].label}`;
  const ages = money.unpaid.ages.filter((a) => a.lines.length > 0);
  const shownAge = ages.find((a) => a.key === age) ?? ages[0];
  const row = (l: BriefLine) => <LineRow key={l.id} line={l} />;
  const shortGaps = missingAmounts(soon.short.calculating, soon.short.blocked);
  const marginGaps = missingAmounts(soon.margin.calculating, soon.margin.blocked);
  const gaps = missingAmounts(money.notInvoiced.calculating, money.notInvoiced.blocked);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 [&>*]:min-w-0 max-lg:[&>*:last-child:nth-child(odd)]:col-span-2">
        {show.attendance && (
          <PageStat
            hero="ink"
            label="Attendance sheets late"
            value={tile(late.attendance, count(late.attendance.sheets))}
            sub={span}
            onClick={goTo("brief-late")}
          />
        )}
        {show.money ? (
          <>
            <PageStat
              hero="brand"
              label="Approved, not invoiced"
              value={tile(
                money.notInvoiced,
                money.notInvoiced.value != null
                  ? inr(money.notInvoiced.value)
                  : money.notInvoiced.sites
                    ? "Calculating"
                    : inr(0),
              )}
              sub={gaps || "Before GST"}
              onClick={goTo("brief-money")}
            />
            <PageStat
              label="Invoices unpaid"
              value={tile(money.unpaid, inr(money.unpaid.due))}
              sub={
                money.unpaid.loading
                  ? undefined
                  : `${count(money.unpaid.invoices)} invoices, with GST`
              }
              onClick={goTo("brief-money")}
            />
          </>
        ) : (
          <PageStat
            hero="brand"
            label="Waiting over 3 days"
            value={tile(late.waiting, count(late.waiting.lines.length))}
            sub="Approvals and checks"
            onClick={goTo("brief-late")}
          />
        )}
        {show.short && (
          <PageStat
            label="Sites short of guards"
            value={tile(
              soon.short,
              soon.short.checked ? count(soon.short.lines.length) : "Calculating",
            )}
            sub={missingAmounts(soon.short.calculating, soon.short.blocked) || b.months[0].label}
            onClick={goTo("brief-soon")}
          />
        )}
      </div>

      <Section id="brief-late" title="Late" summary="Work that should already be finished.">
        {show.attendance && (
          <Group
            title="Attendance not approved after the period closed"
            figure={`${count(late.attendance.sheets)} sheets`}
            state={late.attendance}
            isEmpty={late.attendance.lines.length === 0}
            empty={`Every closed period from ${span} is approved.`}
            note={late.attendance.lines.length ? `Pay months ${span}.` : undefined}
          >
            <ShortList items={late.attendance.lines}>{row}</ShortList>
          </Group>
        )}
        <Group
          title="Waiting over 3 days"
          figure={count(late.waiting.lines.length)}
          state={late.waiting}
          isEmpty={late.waiting.lines.length === 0}
          empty="Nothing has waited more than 3 days."
        >
          <ShortList items={late.waiting.lines}>{row}</ShortList>
        </Group>
        {late.documents.length > 0 && (
          <Group title="Documents to verify" state={late.waiting} isEmpty={false} empty="">
            <ShortList items={late.documents}>{row}</ShortList>
          </Group>
        )}
        <Group
          title="Tasks past their due date"
          figure={count(late.tasks.lines.length)}
          state={late.tasks}
          isEmpty={late.tasks.lines.length === 0}
          empty="No open task is past its due date."
        >
          <ShortList items={late.tasks.lines}>{row}</ShortList>
        </Group>
      </Section>

      {show.money && (
        <Section
          id="brief-money"
          title="Money stuck"
          summary="Work done but not yet turned into money in the bank."
        >
          <Group
            title="Attendance approved, not invoiced"
            figure={`${count(money.notInvoiced.sites)} site invoices${money.notInvoiced.value != null ? ` · ${inr(money.notInvoiced.value)}` : ""}`}
            state={money.notInvoiced}
            isEmpty={money.notInvoiced.lines.length === 0}
            empty="Every approved site has its invoice."
            note={gaps ? `Not in this amount: ${gaps}.` : undefined}
          >
            <ShortList items={money.notInvoiced.lines}>{row}</ShortList>
          </Group>
          <Group
            title="Invoices issued, not paid"
            figure={`${count(money.unpaid.invoices)} · ${inr(money.unpaid.due)}`}
            state={money.unpaid}
            isEmpty={ages.length === 0}
            empty="Every issued invoice is paid."
          >
            <div
              className="mb-2 flex flex-wrap gap-2"
              role="group"
              aria-label="Days since the invoice date"
            >
              {ages.map((a) => (
                <button
                  key={a.key}
                  type="button"
                  data-panel
                  aria-pressed={shownAge?.key === a.key}
                  onClick={() => setAge(a.key)}
                  className={cn(
                    "min-h-11 rounded-2xl border px-3 py-2 text-left",
                    shownAge?.key === a.key
                      ? "border-foreground/50 bg-muted/60"
                      : "border-border/60 hover:bg-muted/40",
                  )}
                >
                  <span className="block text-xs text-muted-foreground">
                    {a.label} · {count(a.lines.length)}
                  </span>
                  <span className="block text-sm font-semibold tabular-nums">{inr(a.due)}</span>
                </button>
              ))}
            </div>
            {shownAge && (
              <ShortList key={shownAge.key} items={shownAge.lines}>
                {row}
              </ShortList>
            )}
          </Group>
          <Group
            title="Sites blocked by a missing rate"
            figure={count(money.missingRate.lines.length)}
            state={money.missingRate}
            isEmpty={money.missingRate.lines.length === 0}
            empty="No site is blocked by a missing rate."
          >
            <ShortList items={money.missingRate.lines}>{row}</ShortList>
          </Group>
        </Section>
      )}

      <Section
        id="brief-act"
        title="Who must act"
        summary="Each person's waiting approvals and past-due tasks. Tap a name to see them."
      >
        <Group
          title="People with something waiting"
          figure={count(act.people.length)}
          state={act}
          isEmpty={act.people.length === 0}
          empty="Nobody has anything waiting."
          note={
            [
              act.people.length > 1
                ? "One approval can wait on several people, so it is counted for each of them."
                : "",
              act.shared.length
                ? `Not tied to one person: ${act.shared.map((i) => i.title).join(", ")}.`
                : "",
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
        >
          <ShortList items={act.people}>{(p) => <PersonRow key={p.id} person={p} />}</ShortList>
        </Group>
      </Section>

      <Section
        id="brief-soon"
        title="Early warnings"
        summary="What will go wrong soon if nobody acts."
      >
        {show.short && (
          <Group
            title={`Sites 10% or more short of guards · ${b.months[0].label}`}
            figure={`${count(soon.short.lines.length)} of ${count(soon.short.checked)}`}
            state={soon.short}
            isEmpty={soon.short.lines.length === 0}
            empty={
              soon.short.checked
                ? "Every checked site has its agreed guards."
                : "No site could be checked yet."
            }
            note={shortGaps ? `Not checked: ${shortGaps}.` : undefined}
          >
            <ShortList items={soon.short.lines}>{row}</ShortList>
          </Group>
        )}
        {show.money && (
          <Group
            title={`Margin down ${MARGIN_FALL_POINTS} points or more`}
            figure={`${count(soon.margin.lines.length)} of ${count(soon.margin.compared)}`}
            state={soon.margin}
            isEmpty={soon.margin.lines.length === 0}
            empty={
              soon.margin.compared
                ? "No margin has fallen."
                : "No site has two completed periods to compare yet."
            }
            note={[
              "Each site's latest approved period against the approved period before it.",
              soon.margin.single ? `${count(soon.margin.single)} sites have only one.` : "",
              marginGaps ? `Left out over these months: ${marginGaps}.` : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <ShortList items={soon.margin.lines}>{row}</ShortList>
          </Group>
        )}
        {show.contracts && (
          <Group
            title="Agreements ending in 60 days"
            figure={count(soon.contracts.total)}
            state={soon.contracts}
            isEmpty={soon.contracts.lines.length === 0}
            empty="No agreement ends in the next 60 days."
          >
            <ShortList items={soon.contracts.lines}>{row}</ShortList>
          </Group>
        )}
        {show.overLimit && (
          <Group
            title={`Guards with more than ${COMPLIANCE_DUTY_LIMIT} duties in a month`}
            figure={count(soon.overLimit.lines.length)}
            state={soon.overLimit}
            isEmpty={soon.overLimit.lines.length === 0}
            empty={`Nobody is above ${COMPLIANCE_DUTY_LIMIT} duties.`}
          >
            <ShortList items={soon.overLimit.lines}>{row}</ShortList>
          </Group>
        )}
      </Section>
    </div>
  );
}

/** Compact dashboard link to the page. Uses the pending list the dashboard already has; no extra reads. */
export function MorningBriefCard() {
  const { canWidgetGranted } = useCurrentPermissions();
  return canWidgetGranted("morning_brief") ? <BriefCard /> : null;
}

function BriefCard() {
  const q = usePendingOverview();
  const late = (q.data ?? []).filter((i) => isPendingLate(i.since)).length;
  return (
    <Link
      to="/admin/morning-brief"
      data-panel
      className="flex min-h-14 items-center gap-3 rounded-[var(--r-card)] border border-border/60 bg-card px-4 py-3 outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-accent"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/10 text-accent">
        <Sunrise className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Morning brief<CardInfo k="morning_brief" /></span>
        <span className="block text-xs text-muted-foreground sm:truncate">
          What is late, which money is stuck, who must act and what may go wrong soon
        </span>
      </span>
      {late > 0 && (
        <span className="shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
          {count(late)} over 3 days
        </span>
      )}
      <ArrowRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}
