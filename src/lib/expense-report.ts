import { supabase } from "@/integrations/supabase/client";
import { categoryLabel, fetchExpenses, itemsText } from "@/lib/office-expenses";
import { fetchRecordCosts, markSameBills } from "@/lib/transport-costs";
import { EXPENSE_CATEGORY_LABEL, OFFICE_FILE_PREFIX, expenseCategory } from "@/lib/transport";

/** Leadership's expenses: every recorded entry once, by department and category, exact to the paisa. */
export type ExpenseDepartment = "Office" | "Transport";
export type ExpenseEntry = {
  id: string; department: ExpenseDepartment; category: string; date: string; what: string; by: string; amount: number;
  /** Recorded, but the manager has not approved it yet. */
  waiting: boolean; proofs: { label: string; value: string }[];
};
export type ReportScope = { office: boolean; transport: boolean; service: boolean; insurance: boolean; fastag: boolean };

const paise = (n: number) => Math.round(n * 100);
export const sumAmount = (rows: { amount: number }[]) => rows.reduce((s, r) => s + paise(r.amount), 0) / 100;
export type Split = { key: string; department: ExpenseDepartment; label: string; amount: number; count: number };
/** Totals of the report; the department split and the category split always add up to the total. */
export function expenseReport(rows: ExpenseEntry[]) {
  const group = (label: (r: ExpenseEntry) => string): Split[] => {
    const m = new Map<string, ExpenseEntry[]>();
    for (const r of rows) { const k = `${r.department}|${label(r)}`; m.set(k, [...(m.get(k) ?? []), r]); }
    return [...m].map(([key, list]) => ({ key, department: list[0].department, label: label(list[0]), amount: sumAmount(list), count: list.length })).sort((a, b) => b.amount - a.amount);
  };
  return { total: sumAmount(rows), count: rows.length, waiting: sumAmount(rows.filter((r) => r.waiting)), noProof: rows.filter((r) => !r.proofs.length).length,
    departments: group((r) => r.department), categories: group((r) => r.category) };
}

export const monthRange = (month: string): [string, string] => {
  const [y, m] = month.split("-").map(Number);
  return [`${month}-01`, `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`];
};
/** This month and the 23 before it, newest first. */
export const reportMonths = (today: string) => {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: 24 }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
};
export const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

type Raw = {
  id: string; vehicle_id: string | null; entry_date: string; expense_type: string; amount: number | string; quantity: number | string; status: string; description: string;
  receipt_photo_url: string; odometer_photo_url: string; pump_photo_url: string; filling_photo_url: string; submitter: { full_name: string } | null;
};
const PAGE = 1000;
async function transportEntries(from: string, to: string, scope: ReportScope): Promise<ExpenseEntry[]> {
  const raw: Raw[] = [];
  for (let at = 0; ; at += PAGE) {
    const { data, error } = await supabase.from("vehicle_fuel_entries" as never)
      .select("id,vehicle_id,entry_date,expense_type,amount,quantity,status,description,receipt_photo_url,odometer_photo_url,pump_photo_url,filling_photo_url,submitter:candidates!submitted_by(full_name)")
      .gte("entry_date", from).lte("entry_date", to).neq("status", "rejected").order("entry_date", { ascending: false }).order("id").range(at, at + PAGE - 1);
    if (error) throw error;
    raw.push(...((data as unknown as Raw[]) ?? []));
    if ((data?.length ?? 0) < PAGE) break;
  }
  const [costs, cars] = await Promise.all([fetchRecordCosts(from, to, scope), supabase.from("vehicles").select("id,vehicle_number")]);
  if (cars.error) throw cars.error;
  const car = new Map((cars.data ?? []).map((v) => [v.id, v.vehicle_number]));
  const own = raw.map((r) => ({ ...r, amount: Number(r.amount), vehicle_id: r.vehicle_id ?? "" }));
  return [
    ...own.map((r): ExpenseEntry => ({
      id: r.id, department: "Transport", category: EXPENSE_CATEGORY_LABEL[expenseCategory(r.expense_type)], date: r.entry_date,
      what: [car.get(r.vehicle_id) ?? (r.expense_type === "field_travel" ? "Own vehicle" : ""), r.expense_type === "fuel" && Number(r.quantity) ? `${Number(r.quantity)} L` : "", r.description].filter(Boolean).join(" · "),
      by: r.submitter?.full_name ?? "Office", amount: r.amount, waiting: r.status === "submitted",
      proofs: [{ label: "Bill", value: r.receipt_photo_url }, { label: "Odometer", value: r.odometer_photo_url }, { label: "Pump", value: r.pump_photo_url }, { label: "Filling", value: r.filling_photo_url }].filter((p) => p.value),
    })),
    // Services, premiums and tolls from their own books; a bill also entered as an expense is counted once.
    ...markSameBills(costs, own).filter((c) => !c.not_counted).map((c): ExpenseEntry => ({
      id: c.id, department: "Transport", category: EXPENSE_CATEGORY_LABEL[expenseCategory(c.expense_type)], date: c.entry_date,
      what: [car.get(c.vehicle_id) ?? "", c.description].filter(Boolean).join(" · "), by: "Office", amount: c.amount, waiting: false,
      proofs: c.proofs,
    })),
  ];
}
export async function fetchExpenseEntries(from: string, to: string, scope: ReportScope): Promise<ExpenseEntry[]> {
  const [office, transport] = await Promise.all([
    scope.office ? fetchExpenses(from, to) : null,
    scope.transport ? transportEntries(from, to, scope) : [],
  ]);
  const rows: ExpenseEntry[] = (office?.rows ?? []).filter((r) => r.in_range && r.status === "closed").map((r) => ({
    id: r.id, department: "Office", category: categoryLabel(r.category), date: r.order_date, what: [itemsText(r.items), r.vendor_name].filter(Boolean).join(" · "),
    by: r.by_name, amount: Number(r.amount ?? 0), waiting: false, proofs: r.bill_files.map((f, i) => ({ label: r.bill_files.length > 1 ? `Bill ${i + 1}` : "Bill", value: OFFICE_FILE_PREFIX + f.path })),
  }));
  return [...rows, ...transport].sort((a, b) => b.date.localeCompare(a.date));
}
