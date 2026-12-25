import { isMgmtFeeLine, isRelieverLine } from "@/lib/contract-billing-addons";
import { mergePayItems, standardPayItemName } from "@/lib/pay-item-names";
import {
  type BenefitItem,
  contractEditorTotals,
  describeComponentFormula,
  ESI_CONTRACT_NOTE,
  isStatutoryEsi,
  type PayrollDayBase,
  previewLineHint,
  type ResourceComponent,
} from "@/lib/contract-lines";


/** Compute total payable days for a resource in the current month, based on the payroll-day base rule. */
function computePayableDays(base: PayrollDayBase | undefined, ref: Date = new Date()): number {
  if (!base) return 0;
  const year = ref.getFullYear();
  const month = ref.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  if (base.method === "fixed_days") return Number(base.fixedDays) || 0;
  if (base.method === "fixed_annual_average") return 30.4166;
  if (base.method === "actual_days") return daysInMonth;
  if (base.method === "actual_minus_days") return Math.max(1, daysInMonth - (Number(base.fixedDays) || 0));
  if (base.method === "actual_minus_weekly_off") {
    const off = base.weeklyOffDay == null ? 0 : Number(base.weeklyOffDay); // 0=Sun..6=Sat
    let count = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      if (new Date(year, month, d).getDay() === off) count++;
    }
    return daysInMonth - count;
  }
  if (base.method === "custom_weekdays") {
    const allowed = base.includedWeekdays ?? [];
    if (allowed.length === 0) return 0;
    let count = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      if (allowed.includes(new Date(year, month, d).getDay())) count++;
    }
    return count;
  }
  return daysInMonth;
}

/* ------------------------------------------------------------------ */
/* Salary Breakdown Table                                             */
/* ------------------------------------------------------------------ */

export function SalaryBreakdownTable({
  designationName,
  payrollDayBase,
  components,
  benefits,
  deductions,
  employerContributions,
  componentDescriptions,
  hidePayableAndBelow = false,
  roundOffFinal = false,
  roundOffTotals = {},
  liveEsi = false,
}: {
  designationName: string;
  payrollDayBase: PayrollDayBase | undefined;
  components: ResourceComponent[];
  benefits: BenefitItem[];
  deductions: BenefitItem[];
  employerContributions: BenefitItem[];
  componentDescriptions?: Record<string, string>;
  hidePayableAndBelow?: boolean;
  /** Round the Final Billing Rate row to the nearest rupee. */
  roundOffFinal?: boolean;
  /** Saved per-total rounding (gross, employer, ctc, billing…), as on the summary card. */
  roundOffTotals?: Record<string, boolean>;
  /** Editor only, after a line changed: show the live statutory ESI instead of the saved one. */
  liveEsi?: boolean;
}) {
  const describeRow = (b: BenefitItem) =>
    describeComponentFormula(b, b.contractOverride ? null : componentDescriptions?.[b.costComponentId] ?? null);
  const payableDays = computePayableDays(payrollDayBase);
  const divisorDays = payableDays;

  // Every total and add-on row here comes from contractEditorTotals — the same figures as
  // the Total Summary card, the resource list and invoices (one calculation, never two).
  const totals = contractEditorTotals({
    components,
    benefits,
    deductions,
    employerContributions,
    roundOffFinal,
    roundOffTotals,
  }, { liveEsi });
  const isReliever = (b: BenefitItem) => isRelieverLine(b);
  const isMgmtFee = (b: BenefitItem) => isMgmtFeeLine(b);
  const coreEmployer = employerContributions.filter((b) => !isReliever(b) && !isMgmtFee(b));
  const coreBenefits = benefits.filter((b) => !isReliever(b) && !isMgmtFee(b));
  const esiEmployeeAmount = totals.esiEmployeeAmount;
  const esiEmployerAmount = totals.esiEmployerAmount;
  const gross = totals.gross;
  const deductionsTotal = totals.deductions;
  const coreEmployerTotal = totals.employer;
  const relieverItems = totals.relieverLines;
  const mgmtFeeItems = totals.mgmtFeeLines;
  const relieverAmountFor = (item: BenefitItem) => Number(item.amount) || 0;
  const managementAmountFor = (item: BenefitItem) => Number(item.amount) || 0;
  const relieverTotal = totals.reliever;
  const totalCTC = totals.ctc;
  const totalRate = totals.billing;
  const mgmtFeeTotal = totals.mgmtFee;
  const grandTotalRaw = totals.finalRaw;
  const grandTotal = totals.final;

  const basisLabel = payrollDayBase
    ? payrollDayBase.method === "fixed_days"
      ? `${payrollDayBase.fixedDays ?? 0} Days`
      : payrollDayBase.method === "fixed_annual_average"
        ? `30.4166 Days (annual average)`
        : payrollDayBase.method === "actual_minus_weekly_off"
          ? `${payableDays} Days (actual − weekly off)`
          : payrollDayBase.method === "actual_minus_days"
            ? `${payableDays} Days (actual − ${payrollDayBase.fixedDays ?? 0})`
          : payrollDayBase.method === "custom_weekdays"
            ? `${payableDays} Days (custom weekdays)`
            : `${payableDays} Days (actual)`
    : "—";

  const earnedFor = (amount: number) =>
    divisorDays > 0 ? (amount / divisorDays) * payableDays : 0;

  const earnedGross = earnedFor(gross);
  const earnedDeductions = earnedFor(deductionsTotal);
  const netPayable = gross - deductionsTotal;
  const earnedNetPayable = earnedFor(netPayable);
  const earnedCTC = earnedFor(totalCTC);
  const earnedRate = earnedFor(totalRate);
  const earnedGrand = earnedFor(grandTotal);

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      <div className="border-b border-border bg-secondary/40 px-4 py-2.5">
        <h4 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          Salary Breakdown Preview
        </h4>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          Auto-computed from wage components, benefits, deductions and the selected payroll-days rule.
        </p>
      </div>
      <div className="overflow-x-clip">
        <table className="ios-table w-full text-sm">
          <tbody className="[&_tr]:border-b [&_tr]:border-border/60 [&_td]:px-3 [&_td]:py-2">
            <tr className="bg-secondary/20">
              <td className="font-medium text-muted-foreground">Designation</td>
              <td className="text-center font-semibold">{designationName || "—"}</td>
              <td className="text-right text-muted-foreground">Total Payable Days</td>
              <td className="text-right">
                <span className="inline-block rounded bg-amber-200/70 px-2 py-0.5 font-bold text-amber-900 dark:bg-amber-300/30 dark:text-amber-100">
                  {payableDays || "—"}
                </span>
              </td>
            </tr>
            <tr className="bg-muted/40">
              <td className="font-bold uppercase text-foreground">Salary Particulars</td>
              <td className="text-center font-bold">{basisLabel}</td>
              <td />
              <td className="text-right font-bold tracking-wider">( EARNED ) Rs.</td>
            </tr>
            {(() => {
              const visibleComponents = mergePayItems(components).filter((c) => Number(c.amount) > 0);
              const visibleBenefits = coreBenefits.filter((b) => Number(b.amount) > 0);
              if (visibleComponents.length === 0 && visibleBenefits.length === 0) {
                return (
                  <tr>
                    <td colSpan={4} className="py-3 text-center text-xs text-muted-foreground">
                      No salary particulars configured.
                    </td>
                  </tr>
                );
              }
              return (
                <>
                  {visibleComponents.map((c) => (
                    <tr key={`c-${c.name}`}>
                      <td>{standardPayItemName(c.name)}</td>
                      <td className="text-center tabular-nums">{Number(c.amount).toFixed(2)}</td>
                      <td />
                      <td className="text-right tabular-nums">{earnedFor(Number(c.amount)).toFixed(2)}</td>
                    </tr>
                  ))}
                  {visibleBenefits.map((b) => (
                    <tr key={`b-${b.costComponentId}`}>
                      <td>
                        {standardPayItemName(b.name)}
                        {previewLineHint(b) && (
                          <span className="ml-2 text-[11px] text-muted-foreground">{previewLineHint(b)}</span>
                        )}
                      </td>
                      <td className="text-center tabular-nums">{Number(b.amount).toFixed(2)}</td>
                      <td />
                      <td className="text-right tabular-nums">{earnedFor(Number(b.amount)).toFixed(2)}</td>
                    </tr>
                  ))}
                </>
              );
            })()}
            <tr className="bg-sky-100 font-bold dark:bg-sky-500/20">
              <td className="uppercase">TOTAL Gross Rs.</td>
              <td className="text-center tabular-nums">{gross.toFixed(2)}</td>
              <td />
              <td className="text-right text-base tabular-nums">{earnedGross.toFixed(2)}</td>
            </tr>
            <tr className="bg-muted/40">
              <td className="font-bold uppercase text-foreground">Deductions</td>
              <td />
              <td />
              <td className="text-right font-bold tracking-wider">( EARNED ) Rs.</td>
            </tr>
            {(() => {
              const visibleDeductions = deductions.filter((b) => Number(b.amount) > 0 || isStatutoryEsi(b));
              if (visibleDeductions.length === 0) {
                return (
                  <tr>
                    <td colSpan={4} className="py-3 text-center text-xs text-muted-foreground">
                      No deductions configured.
                    </td>
                  </tr>
                );
              }
              return visibleDeductions.map((b) => (
                <tr key={`d-${b.costComponentId}`}>
                  <td>
                    {standardPayItemName(b.name)}
                    {isStatutoryEsi(b) ? (
                      <span className="ml-2 text-[11px] text-muted-foreground">
                        {describeRow(b) || `${b.percentage}% · ${ESI_CONTRACT_NOTE}`}
                      </span>
                    ) : describeRow(b) ? (
                      <span className="ml-2 text-[11px] text-muted-foreground">{describeRow(b)}</span>
                    ) : null}


                  </td>
                  <td className="text-center tabular-nums">{isStatutoryEsi(b) ? esiEmployeeAmount.toFixed(2) : Number(b.amount).toFixed(2)}</td>
                  <td />
                  <td className="text-right tabular-nums">{isStatutoryEsi(b) ? earnedFor(esiEmployeeAmount).toFixed(2) : earnedFor(Number(b.amount)).toFixed(2)}</td>
                </tr>
              ));
            })()}
            <tr className="bg-rose-100 font-semibold dark:bg-rose-500/20">
              <td className="uppercase">Total Deductions Rs.</td>
              <td className="text-center tabular-nums">{deductionsTotal.toFixed(2)}</td>
              <td />
              <td className="text-right tabular-nums">{earnedDeductions.toFixed(2)}</td>
            </tr>
            {!hidePayableAndBelow && <tr className="bg-cyan-100 font-bold dark:bg-cyan-500/20">
              <td className="uppercase">Total Amount (Payable) Rs.</td>
              <td className="text-center tabular-nums">{netPayable.toFixed(2)}</td>
              <td />
              <td className="text-right text-base tabular-nums">{earnedNetPayable.toFixed(2)}</td>
            </tr>}
            {!hidePayableAndBelow && <>
            <tr className="bg-muted/40">
              <td className="font-bold uppercase text-foreground">Employer Contribution</td>
              <td />
              <td />
              <td className="text-right font-bold tracking-wider">( EARNED ) Rs.</td>
            </tr>
            {(() => {
              const visibleEmployer = coreEmployer.filter((b) => Number(b.amount) > 0 || isStatutoryEsi(b));
              if (visibleEmployer.length === 0) {
                return (
                  <tr>
                    <td colSpan={4} className="py-3 text-center text-xs text-muted-foreground">
                      No employer contributions configured.
                    </td>
                  </tr>
                );
              }
              return visibleEmployer.map((b) => (
                <tr key={`e-${b.costComponentId}`}>
                  <td>
                    {standardPayItemName(b.name)}
                    {isStatutoryEsi(b) ? (
                      <span className="ml-2 text-[11px] text-muted-foreground">
                        {describeRow(b) || `${b.percentage}% · ${ESI_CONTRACT_NOTE}`}
                      </span>
                    ) : describeRow(b) ? (
                      <span className="ml-2 text-[11px] text-muted-foreground">{describeRow(b)}</span>
                    ) : null}


                  </td>
                  <td className="text-center tabular-nums">{isStatutoryEsi(b) ? esiEmployerAmount.toFixed(2) : Number(b.amount).toFixed(2)}</td>
                  <td />
                  <td className="text-right tabular-nums">{isStatutoryEsi(b) ? earnedFor(esiEmployerAmount).toFixed(2) : earnedFor(Number(b.amount)).toFixed(2)}</td>
                </tr>
              ));
            })()}
            <tr className="bg-emerald-100 font-bold dark:bg-emerald-500/20">
              <td className="uppercase">Total CTC Rs.</td>
              <td className="text-center tabular-nums">{totalCTC.toFixed(2)}</td>
              <td />
              <td className="text-right text-base tabular-nums">{earnedCTC.toFixed(2)}</td>
            </tr>
            {relieverItems.map((b) => {
              const liveAmount = relieverAmountFor(b);
              return (
              <tr key={`r-${b.costComponentId}`}>
                <td>
                  {standardPayItemName(b.name)}
                  {previewLineHint(b) && (
                    <span className="ml-2 text-[11px] text-muted-foreground">{previewLineHint(b)}</span>
                  )}
                </td>
                <td className="text-center tabular-nums">{liveAmount.toFixed(2)}</td>
                <td />
                <td className="text-right tabular-nums">{earnedFor(liveAmount).toFixed(2)}</td>
              </tr>
              );
            })}
            {relieverItems.length > 0 && (
              <tr className="bg-teal-100 font-bold dark:bg-teal-500/20">
                <td className="uppercase">Billing Rate Rs.</td>
                <td className="text-center tabular-nums">{totalRate.toFixed(2)}</td>
                <td />
                <td className="text-right text-base tabular-nums">{earnedRate.toFixed(2)}</td>
              </tr>
            )}
            {mgmtFeeItems.map((b) => {
              const liveAmount = managementAmountFor(b);
              return (
              <tr key={`m-${b.costComponentId}`} className="bg-amber-50 dark:bg-amber-500/10">
                <td className="font-semibold">
                  {standardPayItemName(b.name)}
                  {previewLineHint(b) && (
                    <span className="ml-2 text-[11px] text-muted-foreground">{previewLineHint(b)}</span>
                  )}
                </td>
                <td className="text-center tabular-nums">{liveAmount.toFixed(2)}</td>
                <td />
                <td className="text-right tabular-nums">{earnedFor(liveAmount).toFixed(2)}</td>
              </tr>
              );
            })}
            {mgmtFeeItems.length > 0 && (
              <tr className="bg-indigo-100 font-bold dark:bg-indigo-500/20">
                <td className="uppercase">
                  Final Billing Rate Rs.
                  {roundOffFinal && grandTotal !== grandTotalRaw ? (
                    <span className="ml-2 text-[11px] font-normal normal-case text-muted-foreground">
                      rounded from ₹{grandTotalRaw.toFixed(2)}
                    </span>
                  ) : null}
                </td>
                <td className="text-center tabular-nums">{grandTotal.toFixed(2)}</td>
                <td />
                <td className="text-right text-base tabular-nums">{earnedGrand.toFixed(2)}</td>
              </tr>
            )}
            </>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
