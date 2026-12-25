import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchRoles, type RoleRow } from "@/lib/rbac";
import {
  type AllowanceType,
  type CostComponentOption,
  type FixedCalcMethod,
  type FixedDutyBucket,
  type FixedDutyDivisor,
  type PayrollDayBase,
} from "@/lib/contract-lines";


type ServiceType = { id: string; name: string };
export type PayrollWindow = {
  id: string;
  label: string;
  windowStartDay: number;
  windowEndDay: number;
  processingDay: number;
};
type BillingType = { id: string; name: string };
type EsicBranch = { id: string; esicCode: string; location: string };
type Designation = { id: string; name: string; code: string };
const QK_SVC = ["admin", "service-types", "enabled"] as const;
const QK_PAY = ["admin", "payroll-windows", "enabled"] as const;
const QK_BIL = ["admin", "billing-types", "enabled"] as const;
const QK_DSG = ["admin", "designations", "enabled"] as const;
const QK_ALW = ["admin", "allowance-types", "enabled"] as const;
const QK_PDB = ["admin", "payroll-day-bases", "enabled"] as const;
const QK_BDB = ["admin", "billing-day-bases", "enabled"] as const;
const QK_CC = ["admin", "cost-components", "enabled"] as const;
const QK_ESIC = ["admin", "esic-branches", "enabled"] as const;

export function useServiceTypes() {
  const { data = [] } = useQuery({
    queryKey: QK_SVC,
    queryFn: async (): Promise<ServiceType[]> => {
      const { data, error } = await supabase
        .from("service_types" as never)
        .select("id,name,enabled")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({ id: String(r.id), name: String(r.name) }));
    },
  });
  return data;
}

export function usePayrollWindows() {
  const { data = [] } = useQuery({
    queryKey: QK_PAY,
    queryFn: async (): Promise<PayrollWindow[]> => {
      const { data, error } = await supabase
        .from("payroll_windows" as never)
        .select("id,label,window_start_day,window_end_day,processing_day,enabled")
        .order("window_start_day");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          label: String(r.label),
          windowStartDay: Number(r.window_start_day),
          windowEndDay: Number(r.window_end_day),
          processingDay: Number(r.processing_day),
        }));
    },
  });
  return data;
}

export function useBillingTypes() {
  const { data = [] } = useQuery({
    queryKey: QK_BIL,
    queryFn: async (): Promise<BillingType[]> => {
      const { data, error } = await supabase
        .from("billing_types" as never)
        .select("id,name,enabled")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({ id: String(r.id), name: String(r.name) }));
    },
  });
  return data;
}

function useEsicBranches() {
  const { data = [] } = useQuery({
    queryKey: QK_ESIC,
    queryFn: async (): Promise<EsicBranch[]> => {
      const { data, error } = await supabase
        .from("esic_branches" as never)
        .select("id,esic_code,location,enabled")
        .order("esic_code");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          esicCode: String(r.esic_code ?? ""),
          location: String(r.location ?? ""),
        }));
    },
  });
  return data;
}


export function useDesignations() {
  const { data = [] } = useQuery({
    queryKey: QK_DSG,
    queryFn: async (): Promise<Designation[]> => {
      const { data, error } = await supabase
        .from("designations" as never)
        .select("id,name,code,enabled")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          name: String(r.name),
          code: String(r.code ?? ""),
        }));
    },
  });
  return data;
}

export function useRolesList() {
  const { data = [] } = useQuery({
    queryKey: ["admin", "roles-list"],
    queryFn: async (): Promise<RoleRow[]> => fetchRoles(),
  });
  return data;
}


export function mapAllowanceTypeRow(r: Record<string, unknown>): AllowanceType {
  return ({
          id: String(r.id),
          name: String(r.name),
          displayName: String(r.display_name || r.name),
          shortName: String(r.short_name ?? ""),
          isDefault: Boolean(r.is_default),
          calcType: (String(r.calc_type ?? "fixed") as "fixed" | "percentage"),
          percentage: Number(r.percentage ?? 0),
          baseComponents: Array.isArray(r.base_components)
            ? (r.base_components as { label: string; operator: "+" | "-" }[])
            : [],
          capAmount: r.cap_amount == null ? null : Number(r.cap_amount),
          includeInOt: r.include_in_ot == null ? true : Boolean(r.include_in_ot),
          formulaMode: r.formula_mode == null ? null : String(r.formula_mode),
          formulaExpression: r.formula_expression == null ? null : String(r.formula_expression),
          formulaVersion: r.formula_version == null ? null : Number(r.formula_version),
          fixedCalcMethod: (String(r.fixed_calc_method ?? "flat") as "flat" | "per_duty"),
          fixedDutyComponents: Array.isArray(r.fixed_duty_components)
            ? ((r.fixed_duty_components as string[]).filter((b) =>
                ["p_days","ot_days","ph_days","other_paid_days"].includes(b),
              ) as ("p_days"|"ot_days"|"ph_days"|"other_paid_days")[])
            : [],
          fixedDutyDivisor: (["base_days","days_in_month","payable_days","fixed_26"].includes(String(r.fixed_duty_divisor))
            ? (r.fixed_duty_divisor as "base_days"|"days_in_month"|"payable_days"|"fixed_26")
            : "base_days"),
        });
}

export function useAllowanceTypes() {
  const { data = [] } = useQuery({
    queryKey: QK_ALW,
    queryFn: async (): Promise<AllowanceType[]> => {
      const { data, error } = await supabase
        .from("allowance_types" as never)
        .select("id,name,display_name,short_name,is_default,enabled,calc_type,percentage,base_components,cap_amount,include_in_ot,formula_mode,formula_expression,formula_version,fixed_calc_method,fixed_duty_components,fixed_duty_divisor,created_at")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map(mapAllowanceTypeRow);
    },
  });
  return data;
}

export function useBillingDayBases() {
  const { data = [] } = useQuery({
    queryKey: QK_BDB,
    queryFn: async (): Promise<PayrollDayBase[]> => {
      const { data, error } = await supabase
        .from("billing_day_bases" as never)
        .select("id,name,code,method,fixed_days,weekly_off_day,included_weekdays,enabled,sort_order,weekly_off_top_up")
        .order("sort_order")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          name: String(r.name),
          code: String(r.code),
          method: r.method as PayrollDayBase["method"],
          fixedDays: r.fixed_days == null ? null : Number(r.fixed_days),
          weeklyOffDay: r.weekly_off_day == null ? null : Number(r.weekly_off_day),
          includedWeekdays: Array.isArray(r.included_weekdays)
            ? (r.included_weekdays as unknown[]).map((n) => Number(n)).filter((n) => n >= 0 && n <= 6)
            : null,
          enabled: Boolean(r.enabled ?? true),
          sortOrder: Number(r.sort_order ?? 0),
          weeklyOffTopUp: r.weekly_off_top_up === true,
        }));
    },
  });
  return data;
}

export function usePayrollDayBases() {
  const { data = [] } = useQuery({
    queryKey: QK_PDB,
    queryFn: async (): Promise<PayrollDayBase[]> => {
      const { data, error } = await supabase
        .from("payroll_day_bases" as never)
        .select("id,name,code,method,fixed_days,weekly_off_day,included_weekdays,enabled,sort_order,weekly_off_top_up")
        .order("sort_order")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map((r) => ({
          id: String(r.id),
          name: String(r.name),
          code: String(r.code),
          method: r.method as PayrollDayBase["method"],
          fixedDays: r.fixed_days == null ? null : Number(r.fixed_days),
          weeklyOffDay: r.weekly_off_day == null ? null : Number(r.weekly_off_day),
          includedWeekdays: Array.isArray(r.included_weekdays)
            ? (r.included_weekdays as unknown[]).map((n) => Number(n)).filter((n) => n >= 0 && n <= 6)
            : null,
          enabled: Boolean(r.enabled ?? true),
          sortOrder: Number(r.sort_order ?? 0),
          weeklyOffTopUp: r.weekly_off_top_up === true,
        }));
    },
  });
  return data;
}

export function mapCostComponentRow(r: Record<string, unknown>): CostComponentOption {
  return ({
          id: String(r.id),
          name: String(r.name),
          code: String(r.code ?? ""),
          calcType: (r.calc_type as "percentage" | "fixed") ?? "percentage",
          percentage: Number(r.percentage ?? 0),
          baseComponents: Array.isArray(r.base_components)
            ? (r.base_components as { label: string; operator: "+" | "-" }[])
            : [],
          capAmount: r.cap_amount == null ? null : Number(r.cap_amount),
          capFlatAmount: r.cap_flat_amount == null ? null : Number(r.cap_flat_amount),
          amount: r.amount == null ? null : Number(r.amount),
          state: String(r.state ?? "N/A"),
          description: String(r.description ?? "").trim(),
          party: (["employee", "employer", "both"].includes(String(r.party))
            ? (r.party as "employee" | "employer" | "both")
            : "both"),
          deductionCalcType:
            (String(r.deduction_calc_type ?? "earned_salary") as "earned_salary" | "fixed_amount"),
          fixedCalcMethod:
            (String(r.fixed_calc_method ?? "flat") as FixedCalcMethod),
          fixedDutyComponents: Array.isArray(r.fixed_duty_components)
            ? ((r.fixed_duty_components as string[]).filter((b) =>
                ["p_days","ot_days","ph_days","other_paid_days"].includes(b),
              ) as FixedDutyBucket[])
            : [],
          fixedDutyDivisor: (["base_days","days_in_month","payable_days","fixed_26"].includes(String(r.fixed_duty_divisor))
            ? (r.fixed_duty_divisor as FixedDutyDivisor)
            : "base_days"),
          formulaMode: r.formula_mode == null ? null : String(r.formula_mode),
          formulaExpression: r.formula_expression == null ? null : String(r.formula_expression),
          formulaVersion: r.formula_version == null ? null : Number(r.formula_version),
        });
}

export function useCostComponentOptions() {
  const { data = [] } = useQuery({
    queryKey: QK_CC,
    queryFn: async (): Promise<CostComponentOption[]> => {
      const { data, error } = await supabase
        .from("cost_components" as never)
        .select("id,name,code,calc_type,percentage,base_components,cap_amount,cap_flat_amount,amount,state,enabled,sort_order,deduction_calc_type,fixed_calc_method,fixed_duty_components,fixed_duty_divisor,description,formula_mode,formula_expression,formula_version,party")
        .order("sort_order")
        .order("name");
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[])
        .filter((r) => r.enabled !== false)
        .map(mapCostComponentRow);
    },

  });
  return data;
}
