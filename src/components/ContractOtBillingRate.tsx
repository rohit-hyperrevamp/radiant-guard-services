import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { contractOtHourlyRate } from "@/lib/invoice-duty-rates";
import { fmtDate } from "@/lib/crm";

export type ContractOtRule = { from: string; divisor: number };

/** The rule as typed on the contract form, before it is saved (null = no rule). */
export function contractOtRuleOf(from: string | null | undefined, divisor: string | number | null | undefined): ContractOtRule | null {
  const n = Number(divisor);
  return from && n > 0 ? { from: String(from).slice(0, 10), divisor: n } : null;
}

/** The contract's "OT per hour = day rate ÷ N" setting behind a saved role (null = the role's own OT rate bills). */
export function useContractOtRule(resourceId: string | null | undefined): ContractOtRule | null {
  const { data } = useQuery({
    queryKey: ["contract-ot-rule", resourceId],
    // Always the contract as saved now, never a remembered copy.
    staleTime: 0,
    refetchOnWindowFocus: true,
    enabled: !!resourceId && /^[0-9a-f-]{36}$/i.test(resourceId),
    queryFn: async () => {
      const { data: row, error } = await supabase
        .from("contract_resources" as never)
        .select("client_contracts(invoice_ot_invoice_from,invoice_ot_hour_divisor)" as never)
        .eq("id", resourceId as string)
        .maybeSingle();
      if (error) throw error;
      const c = (row as { client_contracts?: { invoice_ot_invoice_from?: string | null; invoice_ot_hour_divisor?: number | null } | null } | null)?.client_contracts;
      return contractOtRuleOf(c?.invoice_ot_invoice_from, c?.invoice_ot_hour_divisor);
    },
  });
  return data ?? null;
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** What one OT hour is billed at on this role, with how it is worked out. */
export function ContractOtBillingRate({ rule, monthly, billingDays, shiftHours }: { rule: ContractOtRule; monthly: number; billingDays: number; shiftHours: number }) {
  const hourly = contractOtHourlyRate(monthly, billingDays, rule.divisor) ?? 0;
  return (
    <div className="mb-3 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-xs font-semibold text-foreground">OT rate billed to the client</span>
        <span className="text-base font-semibold tabular-nums text-foreground">{inr(hourly)} <span className="text-xs font-medium text-muted-foreground">per hour</span></span>
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground">
        {inr(monthly)} a month ÷ {billingDays} days ÷ {rule.divisor} = {inr(hourly)} an hour ({shiftHours} h duty = {inr(hourly * shiftHours)}). Bills from {fmtDate(rule.from)}; it follows the billing rate. Set under "Invoice pricing rules" on the contract. The rates below are only for the guards' OT pay.
      </p>
    </div>
  );
}
