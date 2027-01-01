import { useEffect, useRef } from "react";
import { Check, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { validateExpression } from "@/lib/formula-engine";
import { standardPayItemName } from "@/lib/pay-item-names";
import type { SalaryOt, SalaryOtBasis } from "@/lib/salary-structure";
import { billingDayRate, billingHoursFormula, billingOtMethod, billingOtPerDuty, readBillingHoursFormula, salaryOtPerDuty, type BillingOtInput, type BillingOtMethod } from "@/lib/ot-sides";

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const field = "space-y-1 text-[11px] font-semibold text-muted-foreground";

function HoursTimes({ hours, times, shift, onHours, onTimes, disabled, side }: {
  hours: number; times: number; shift: number; onHours: (n: number) => void; onTimes: (n: number) => void; disabled?: boolean; side: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className={field}>
        Divide one day by (hours)
        <Input aria-label={`${side}: divide one day by hours`} type="number" min={1} max={24} step={1} className="h-8" disabled={disabled} value={hours}
          onChange={(e) => { const n = Math.round(Number(e.target.value)); if (n >= 1 && n <= 24) onHours(n); }} />
        <span className="block font-normal">Duty here is {shift} hours</span>
      </label>
      <label className={field}>
        Times
        <Input aria-label={`${side}: times`} type="number" min={0.25} max={5} step={0.25} className="h-8" disabled={disabled} value={times}
          onChange={(e) => { const n = Number(e.target.value); if (n > 0 && n <= 5) onTimes(n); }} />
        <span className="block font-normal">1 = single, 2 = double</span>
      </label>
    </div>
  );
}

function Result({ perDuty, shift, tone, text }: { perDuty: number | null; shift: number; tone: string; text: string }) {
  return (
    <div className={cn("rounded-lg border px-3 py-2 text-xs", tone)}>
      {perDuty == null ? "Worked out every month from the formula." : (
        <><b className="tabular-nums">{inr(perDuty / shift)}</b> an hour · <b className="tabular-nums">{inr(perDuty)}</b> for a full {shift}-hour OT duty<span className="block text-muted-foreground">{text}</span></>
      )}
    </div>
  );
}

/** OT for the client's bill and OT for the guard's pay: one common setting, or two separate ones. */
export function OtSides({ separate, onSeparate, canEdit, shiftHours, billing, onBilling, salary, salaryComponents, salaryDays, onSalary, onSalaryTick }: {
  separate: boolean;
  onSeparate: (on: boolean) => void;
  canEdit: boolean;
  shiftHours: number;
  billing: BillingOtInput;
  onBilling: (p: { basis?: "components" | "hourly"; hourlyRate?: string; hourlyEsic?: string; formula?: string }) => void;
  salary: SalaryOt | null;
  salaryComponents: { name?: string; amount?: unknown; includeInOt?: boolean }[];
  salaryDays: number;
  onSalary: (p: Partial<SalaryOt>) => void;
  onSalaryTick: (index: number) => void;
}) {
  // "Day ÷ hours" carries the post's hours: when the duty length or agreed day rate changes, the same choice is rewritten.
  const was = useRef({ shiftHours, day: billing.dayFormula });
  useEffect(() => {
    const before = was.current;
    was.current = { shiftHours, day: billing.dayFormula };
    if (before.shiftHours === shiftHours && before.day === billing.dayFormula) return;
    const h = readBillingHoursFormula(billing.formula, before.shiftHours, before.day);
    if (h) onBilling({ formula: billingHoursFormula(h.hours, shiftHours, billing.dayFormula, h.times) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shiftHours, billing.dayFormula]);

  const method = billingOtMethod(billing, shiftHours);
  const hours = readBillingHoursFormula(billing.formula, shiftHours, billing.dayFormula) ?? { hours: shiftHours, times: 1 };
  const pickBilling = (m: BillingOtMethod) => {
    if (m === "hourly") onBilling({ basis: "hourly", hourlyRate: billing.hourlyRate || String(Math.round((billingDayRate(billing) / shiftHours) * 100) / 100) });
    else onBilling({
      ...(billing.basis === "hourly" ? { basis: "components" as const } : {}),
      formula: m === "day" ? "" : m === "hours" ? billingHoursFormula(shiftHours, shiftHours, billing.dayFormula) : billing.formula || "monthly_billing / billing_days",
    });
  };
  const perDutyBill = billingOtPerDuty(billing, shiftHours);
  const wageDay = salary ? salaryOtPerDuty({ ...salary, multiplier: 1, hours: null }, salaryComponents, salaryDays, shiftHours) : null;

  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-foreground">OT rate: client's bill and guard's salary</h4>
          <p className="text-xs text-muted-foreground">{separate ? "The invoice reads only Billing OT. Payroll reads only Salary OT." : "Both use the same setting below. Separate them to give each its own rate and hours."}</p>
        </div>
        <div className="flex gap-2" role="radiogroup" aria-label="OT setting">
          {([[false, "Same for both"], [true, "Separate"]] as const).map(([v, label]) => (
            <button key={label} type="button" role="radio" aria-checked={separate === v} data-panel disabled={!canEdit} onClick={() => { if (separate !== v) onSeparate(v); }}
              className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold disabled:opacity-60", separate === v ? "border-primary/50 bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-muted/50")}>{label}</button>
          ))}
        </div>
      </div>

      {!separate ? (
        <p className="mt-2 text-xs text-muted-foreground">
          The invoice bills OT at <b className="text-foreground">{method === "day" ? "the normal day rate" : method === "hourly" ? "the rate per hour" : method === "hours" ? "the day rate divided by hours" : "its own formula"}</b>
          {perDutyBill != null ? ` (${inr(perDutyBill)} for a full duty)` : ""}.
        </p>
      ) : salary ? (
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
          <section aria-label="Billing OT" className="space-y-2 rounded-lg border border-blue-500/30 p-3">
            <div className="text-xs font-bold text-blue-700 dark:text-blue-300">Billing OT (client's invoice)</div>
            <label className={cn(field, "block")}>
              How the client is billed
              <Select value={method} onValueChange={(v) => pickBilling(v as BillingOtMethod)}>
                <SelectTrigger aria-label="Billing OT method" className="h-8"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="day">Same as a normal duty</SelectItem>
                  <SelectItem value="hours">Day rate ÷ hours</SelectItem>
                  <SelectItem value="hourly">Fixed rate per hour</SelectItem>
                  <SelectItem value="formula">Custom formula</SelectItem>
                </SelectContent>
              </Select>
            </label>
            {method === "hours" ? (
              <HoursTimes side="Billing" {...hours} shift={shiftHours}
                onHours={(h) => onBilling({ formula: billingHoursFormula(h, shiftHours, billing.dayFormula, hours.times) })}
                onTimes={(x) => onBilling({ formula: billingHoursFormula(hours.hours, shiftHours, billing.dayFormula, x) })} />
            ) : method === "hourly" ? (
              <div className="grid grid-cols-2 gap-2">
                <label className={field}>Rate per hour (₹)<Input aria-label="Billing OT rate per hour" type="number" min="0" step="0.01" className="h-8" value={billing.hourlyRate} onChange={(e) => onBilling({ hourlyRate: e.target.value })} /></label>
                <label className={field}>ESIC per hour on top (₹)<Input aria-label="Billing ESIC per hour" type="number" min="0" step="0.01" className="h-8" value={billing.hourlyEsic} onChange={(e) => onBilling({ hourlyEsic: e.target.value })} /></label>
              </div>
            ) : method === "formula" ? <p className="text-[11px] text-muted-foreground">Write it under "Invoice Extra Duty rate" below. It is the price of one OT duty.</p> : null}
            <Result perDuty={perDutyBill} shift={shiftHours} tone="border-blue-500/30 bg-blue-500/5" text={`Normal duty is billed ${inr(billingDayRate(billing))}`} />
          </section>

          <section aria-label="Salary OT" className="space-y-2 rounded-lg border border-emerald-500/30 p-3">
            <div className="text-xs font-bold text-emerald-700 dark:text-emerald-300">Salary OT (guard's pay)</div>
            <label className={cn(field, "block")}>
              How the guard is paid
              <Select disabled={!canEdit} value={salary.basis} onValueChange={(v) => onSalary({
                basis: v as SalaryOtBasis,
                ...(v === "hourly" && !salary.hourlyRate ? { hourlyRate: wageDay ? Math.round((wageDay / shiftHours) * 100) / 100 : 0 } : {}),
                ...(v === "formula" && !salary.formula ? { formula: "earned_gross / payroll_days * 2" } : {}),
              })}>
                <SelectTrigger aria-label="Salary OT method" className="h-8"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="components">On selected pay items</SelectItem>
                  <SelectItem value="gross">On full monthly gross</SelectItem>
                  <SelectItem value="earned_gross">On the gross earned this month</SelectItem>
                  <SelectItem value="hourly">Fixed rate per hour</SelectItem>
                  <SelectItem value="formula">Custom formula</SelectItem>
                </SelectContent>
              </Select>
            </label>
            {salary.basis === "components" ? (
              <div className="flex flex-wrap gap-1.5">
                {salaryComponents.map((c, i) => {
                  const on = c.includeInOt !== false;
                  return (
                    <button key={`${i}-${c.name}`} type="button" aria-pressed={on} disabled={!canEdit} onClick={() => onSalaryTick(i)}
                      className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-semibold", on ? "border-emerald-500/40 bg-emerald-500/10 text-foreground" : "border-border text-muted-foreground")}>
                      {on ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}{standardPayItemName(String(c.name ?? ""))}
                    </button>
                  );
                })}
              </div>
            ) : null}
            {salary.basis === "hourly" ? (
              <label className={cn(field, "block")}>Rate per hour (₹)<Input aria-label="Salary OT rate per hour" type="number" min="0" step="0.01" className="h-8" disabled={!canEdit} value={salary.hourlyRate ?? ""} onChange={(e) => onSalary({ hourlyRate: e.target.value === "" ? null : Number(e.target.value) })} /></label>
            ) : salary.basis === "formula" ? (
              <label className={cn(field, "block")}>
                Pay for one OT duty
                <Input aria-label="Salary OT formula" className="h-8 font-mono text-xs" disabled={!canEdit} value={salary.formula ?? ""} onChange={(e) => onSalary({ formula: e.target.value })} />
                {salary.formula?.trim() && !validateExpression(salary.formula).ok ? <span className="block font-normal text-destructive">Formula is not valid.</span> : null}
              </label>
            ) : (
              <HoursTimes side="Salary" hours={salary.hours ?? shiftHours} times={salary.multiplier} shift={shiftHours} disabled={!canEdit}
                onHours={(h) => onSalary({ hours: h === shiftHours ? null : h })} onTimes={(x) => onSalary({ multiplier: x })} />
            )}
            <Result perDuty={salaryOtPerDuty(salary, salaryComponents, salaryDays, shiftHours)} shift={shiftHours} tone="border-emerald-500/30 bg-emerald-500/5" text={wageDay != null && salary.basis !== "hourly" ? `One day's pay used is ${inr(wageDay)}` : "Before PF, ESIC and other deductions"} />
          </section>
          <p className="text-[11px] text-muted-foreground lg:col-span-2">The OT hours on the attendance sheet are the same for both. Only the rate is different.</p>
        </div>
      ) : null}
    </div>
  );
}
