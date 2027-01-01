import type { ReactNode } from "react";
import { WhyHint } from "@/components/WhyHint";
import { DUTY_LIMIT_CHOICES, dutyLimitFor, dutyLimitLabel } from "@/lib/duty-limit";
import { cn } from "@/lib/utils";
import type { Why } from "@/lib/why";

export type DutyCountValue = {
  invoiceFills: boolean; invoiceFrom: string;
  /** duty-limit choice: 26, 27, month-4, month, designation or any number. */
  invoiceLimit: string; guardLimit: string;
  guardFrom: string; secondDuty: "ot" | "regular";
  woAsPresent: boolean;
};
export type DutyCountRole = { name: string; posts: number; payDays: string; billDays: string; payN: number | null; billN: number | null };

/** The words behind every "i" of the section: how it works, then the same worked example everywhere. */
export const DUTY_COUNT_HELP: Record<"section" | "invoice" | "guard" | "second" | "wo" | "days" | "limit", Why> = {
  section: {
    title: "How duties are counted",
    why: [
      "The attendance sheet never changes. These choices only decide which duties are regular and which are OT when the invoice and the salary are worked out.",
      "The client's invoice and the guard's salary are counted separately. You can switch on one, both or none.",
    ],
    tone: "info",
  },
  invoice: {
    title: "Client's invoice: deployment first",
    why: [
      "1 person deployed = 26 duties (or the number you choose). Every duty done at this site fills those 26 first, no matter who did it. Only what is left over is billed as OT.",
      "Example: deployment 1. The regular guard did 22 duties and a reliever did 8. Total 30. The invoice shows 26 regular + 4 OT.",
      "With deployment 2 the first 52 duties are regular. Days nobody worked are never billed.",
    ],
    fix: "Choose the first invoice period it should start from. Invoices already generated do not change.",
    tone: "info",
  },
  guard: {
    title: "Guard's salary: one count over all sites",
    why: [
      "Each guard has his own 26 duties for the month (or the number you choose). His duties at all sites are added together. The site where he worked most fills first, then the next site.",
      "Example: 16 duties at site 1, 10 at site 2 and 5 at site 3. Salary = 16 + 10 = 26 regular and 5 OT. Each duty is paid at its own site's rate.",
      "When this is off, only his main site is regular: 16 regular + 15 OT.",
      "A duty marked in the OT row, or on a weekly off, always stays OT.",
      "PF and ESIC limits are looked at for the full month, not once per site.",
    ],
    fix: "Switch it on at every site that should count together. Regular duties at a site where it is off stay there, but they use up his number first.",
    tone: "info",
  },
  limit: {
    title: "How many duties are regular",
    why: [
      "Example: a guard did 30 duties in a 30-day month.",
      "26 duties: 26 regular + 4 OT. 27 duties: 27 regular + 3 OT. Full month: 30 regular, no OT.",
      "26 or 27 by month: 26 in a 30-day month, 27 in a 31-day month.",
      "The rate for one day does not change here. It still comes from the designation's Payroll days or Billing days.",
    ],
    fix: "If a guard works at sites with different numbers, the site where he worked most decides.",
    tone: "info",
  },
  second: {
    title: "Two duties on the same day",
    why: [
      "OT: only one duty a day can be regular. Example: morning at site 1 and night at site 2 on 5 December = 1 regular + 1 OT.",
      "Regular: both duties count towards his 26 until it is full.",
      "Each client follows its own choice, for the duty done at that client.",
    ],
    tone: "info",
  },
  wo: {
    title: "Weekly off counted as a Present day",
    why: ["Every WO on the sheet is paid and billed as a Present day.", "Example: 22 P + 4 WO = 26 paid days."],
    tone: "info",
  },
  days: {
    title: "Where 26 or 27 comes from",
    why: [
      "Unless you chose a number above, it comes from the Payroll days and Billing days chosen for each designation.",
      "Example: \"Days minus 4\" gives 26 in a 30-day month and 27 in a 31-day month. \"Actual days in month\" gives 30 or 31.",
    ],
    fix: "To change it for one designation only, open it under Resources and choose other Payroll days or Billing days.",
    tone: "info",
  },
};

function Option({ on, onToggle, title, line, help, children, disabled }: {
  on: boolean; onToggle: (v: boolean) => void; title: string; line: string; help: Why; children?: ReactNode; disabled?: boolean;
}) {
  return (
    <div className={cn("rounded-xl border px-3 py-2.5 transition-colors", on ? "border-primary/40 bg-primary/5" : "border-border bg-card")}>
      <div className="flex items-start gap-2">
        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
          <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-accent" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-foreground">{title}</span>
            <span className="block text-xs text-muted-foreground">{line}</span>
          </span>
        </label>
        <WhyHint why={help} glyph="i" />
      </div>
      {on && children ? <div className="mt-2 space-y-2 pl-6">{children}</div> : null}
    </div>
  );
}

/** Step 1 of both options: pick how many duties are regular. Tap a choice, or type any number. */
function LimitPicker({ value, onChange, days, who }: { value: string; onChange: (v: string) => void; days: number; who: string }) {
  const preset = DUTY_LIMIT_CHOICES.some((c) => c.value === value);
  const n = dutyLimitFor(value, days);
  const pill = (on: boolean) => cn("rounded-full border px-3 py-1.5 text-xs font-semibold", on ? "border-primary/50 bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-muted/50");
  return (
    <div>
      <div className="flex items-center text-xs text-muted-foreground">Regular duties {who}<WhyHint why={DUTY_COUNT_HELP.limit} glyph="i" /></div>
      <div className="mt-1 flex flex-wrap items-center gap-2" role="radiogroup" aria-label={`Regular duties ${who}`}>
        {DUTY_LIMIT_CHOICES.map((c) => (
          <button key={c.value} type="button" role="radio" aria-checked={value === c.value} data-panel title={c.hint} onClick={() => onChange(c.value)} className={pill(value === c.value)}>{c.label}</button>
        ))}
        <label className={cn(pill(!preset), "inline-flex items-center gap-1.5 py-0.5")}>
          Own number
          <input
            type="number" min={1} max={62} inputMode="numeric" aria-label={`Own number of regular duties ${who}`} value={preset ? "" : value.replace("month-", "")}
            onChange={(e) => { const v = Math.round(Number(e.target.value)); onChange(v >= 1 && v <= 62 ? String(v) : "designation"); }}
            className="h-6 w-12 rounded border border-border bg-background px-1 text-center text-xs text-foreground"
          />
        </label>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{n == null ? "Each designation's own number is used (see the list below)." : <>This month ({days} days): <b className="text-foreground">{n} regular</b>, the rest OT.</>}</p>
    </div>
  );
}

const dateField = "mt-1 block h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground sm:w-48";

/** Contract form: the one place that says how duties turn into regular and OT, for the invoice and the salary. */
export function DutyCountSection({ value, onChange, roles, periodStart, monthDays, newContract = false }: {
  /** Not live yet: the database switches the salary count on when the contract goes live (trigger b1_duty_count_new_contract). */
  newContract?: boolean;
  value: DutyCountValue;
  onChange: (patch: Partial<DutyCountValue>) => void;
  roles: DutyCountRole[];
  /** First day of the running period: the date a newly ticked option starts with. */
  periodStart: string;
  /** Days in the running period (30 / 31). */
  monthDays: number;
}) {
  const noLimit = (newContract || Boolean(value.guardFrom)) && value.guardLimit === "designation" && roles.some((r) => r.payDays.toLowerCase().startsWith("actual days in"));
  const billFor = (r: DutyCountRole) => (value.invoiceFills && value.invoiceFrom ? dutyLimitFor(value.invoiceLimit, monthDays) : null) ?? r.billN;
  return (
    <div className="space-y-2.5">
      <p className="text-xs text-muted-foreground">
        What becomes regular and what becomes OT. The attendance sheet itself never changes.
        <WhyHint why={DUTY_COUNT_HELP.section} glyph="i" />
      </p>
      <Option
        on={value.invoiceFills}
        onToggle={(v) => onChange(v ? { invoiceFills: true, invoiceFrom: value.invoiceFrom || periodStart } : { invoiceFills: false, invoiceFrom: "" })}
        title="Client's invoice: fill the deployment first, the rest is OT"
        line="Deployment 1 = 26 duties, whoever did them. 22 by the guard + 8 by a reliever = 26 regular + 4 OT."
        help={DUTY_COUNT_HELP.invoice}
      >
        {value.invoiceFrom ? <LimitPicker value={value.invoiceLimit} onChange={(v) => onChange({ invoiceLimit: v })} days={monthDays} who="for each deployed person" /> : null}
        <label className="block text-xs text-muted-foreground">
          Start from the invoice period beginning on
          <input type="date" value={value.invoiceFrom} onChange={(e) => onChange({ invoiceFrom: e.target.value })} className={dateField} />
        </label>
        {!value.invoiceFrom ? (
          <p className="text-xs text-amber-700 dark:text-amber-300">No date: it works only for designations on a "5th Sunday as P" billing days choice.</p>
        ) : null}
      </Option>
      <Option
        on={newContract || Boolean(value.guardFrom)}
        disabled={newContract}
        onToggle={(v) => onChange({ guardFrom: v ? periodStart : "" })}
        title="Guard's salary: count his duties at all sites together"
        line="16 at site 1 + 10 at site 2 + 5 at site 3 = 26 regular + 5 OT."
        help={DUTY_COUNT_HELP.guard}
      >
        <LimitPicker value={value.guardLimit} onChange={(v) => onChange({ guardLimit: v })} days={monthDays} who="for each guard" />
        {newContract && !value.guardFrom ? (
          <p className="text-xs text-muted-foreground">On by itself from the first salary period when this contract goes live. It can be switched off after that.</p>
        ) : <label className="block text-xs text-muted-foreground">
          Start from the salary period beginning on
          <input type="date" value={value.guardFrom} onChange={(e) => { if (e.target.value) onChange({ guardFrom: e.target.value }); }} className={dateField} />
        </label>}
        <div>
          <div className="flex items-center text-xs text-muted-foreground">Two duties on the same day<WhyHint why={DUTY_COUNT_HELP.second} glyph="i" /></div>
          <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label="Two duties on the same day">
            {([["ot", "Second duty is OT"], ["regular", "Both count as regular"]] as const).map(([k, label]) => (
              <button
                key={k} type="button" role="radio" aria-checked={value.secondDuty === k} data-panel onClick={() => onChange({ secondDuty: k })}
                className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold", value.secondDuty === k ? "border-primary/50 bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-muted/50")}
              >{label}</button>
            ))}
          </div>
        </div>
        {noLimit ? (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            A designation here has "Actual days in month" as payroll days. That gives 30 or 31 regular duties, not 26.
          </p>
        ) : null}
      </Option>
      <Option
        on={value.woAsPresent} onToggle={(v) => onChange({ woAsPresent: v })}
        title="Weekly off counts as a Present day" line="WO on the sheet is paid and billed as P for every designation. 22 P + 4 WO = 26. For one designation, or only salary or only billing, use the WO switch inside the designation."
        help={DUTY_COUNT_HELP.wo}
      />
      {roles.length ? (
        <div className="rounded-xl border border-border px-3 py-2.5">
          <div className="flex items-center text-sm font-semibold text-foreground">Regular duties of one month, by designation<WhyHint why={DUTY_COUNT_HELP.days} glyph="i" /></div>
          <ul className="mt-1.5 divide-y divide-border/60 text-xs">
            {roles.map((r, i) => (
              <li key={`${r.name}-${i}`} className="grid gap-x-4 gap-y-0.5 py-1.5 sm:grid-cols-[minmax(0,1.2fr)_1fr_1fr]">
                <span className="font-medium text-foreground">{r.name} · deployment {r.posts}</span>
                <span className="text-muted-foreground">Salary: <b className="text-foreground">{(value.guardFrom ? dutyLimitFor(value.guardLimit, monthDays) : null) ?? r.payN ?? "—"}</b> ({value.guardFrom && value.guardLimit !== "designation" ? dutyLimitLabel(value.guardLimit) : r.payDays})</span>
                <span className="text-muted-foreground">Invoice: <b className="text-foreground">{billFor(r) == null ? "—" : billFor(r)! * Math.max(1, r.posts)}</b> ({value.invoiceFills && value.invoiceFrom && value.invoiceLimit !== "designation" ? dutyLimitLabel(value.invoiceLimit) : r.billDays})</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
