/**
 * Why a salary differs from the person's last one at the same client, told only from the two processed payslips.
 * Net = gross − deductions on every payslip, so the parts always add up to the difference.
 */
export type PaySlipFacts = {
  period_end: string; paid_days: number; ed_days: number; gross: number; net_pay: number;
  deductions: readonly { name: string; amount: number }[];
};
export type PayChange = {
  /** Paise-exact difference; 0 = same salary. */
  diff: number;
  previousEnd: string;
  /** Biggest first: "3 fewer duties", "Uniform ₹500 more cut". */
  reasons: string[];
  /** Same duties but the earnings moved: somebody should look at the rate or the additions. */
  unexplained: boolean;
};

const paise = (n: number) => Math.round((Number(n) || 0) * 100);
const rupees = (p: number) => `₹${(Math.abs(p) / 100).toLocaleString("en-IN", { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const duties = (n: number) => `${Math.round(Math.abs(n) * 100) / 100}`;

export function payChange(now: PaySlipFacts, before: PaySlipFacts | null | undefined): PayChange | null {
  if (!before) return null;
  const diff = paise(now.net_pay) - paise(before.net_pay);
  const days = Math.round((now.paid_days + now.ed_days - before.paid_days - before.ed_days) * 100) / 100;
  const gross = paise(now.gross) - paise(before.gross);
  const parts: { size: number; text: string }[] = [];
  if (gross || days) {
    const text = days ? `${duties(days)} ${days > 0 ? "more" : "fewer"} ${Math.abs(days) === 1 ? "duty" : "duties"}` : "Same duties";
    parts.push({ size: Math.abs(gross), text: gross ? `${text}, earnings ${rupees(gross)} ${gross > 0 ? "more" : "less"}` : text });
  }
  const cut = new Map<string, number>();
  for (const d of before.deductions) cut.set(d.name, (cut.get(d.name) ?? 0) - paise(d.amount));
  for (const d of now.deductions) cut.set(d.name, (cut.get(d.name) ?? 0) + paise(d.amount));
  for (const [name, p] of cut) if (p) parts.push({ size: Math.abs(p), text: `${name} ${rupees(p)} ${p > 0 ? "more" : "less"} cut` });
  parts.sort((a, b) => b.size - a.size);
  return { diff: diff / 100, previousEnd: before.period_end, reasons: diff ? parts.map((p) => p.text) : [], unexplained: !days && gross !== 0 };
}

/** "₹2,100 less than Nov" / "Same as Nov". */
export function payChangeTitle(c: PayChange): string {
  const month = new Date(`${c.previousEnd}T00:00:00Z`).toLocaleString("en-IN", { month: "short", timeZone: "UTC" });
  return c.diff ? `${rupees(paise(c.diff))} ${c.diff > 0 ? "more" : "less"} than ${month}` : `Same as ${month}`;
}
