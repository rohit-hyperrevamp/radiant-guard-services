import { fetchAllPages } from "@/lib/supabase-batch";
// Transport → Expenses shows EVERY vehicle cost in one list: the expenses people send or the office adds
// (vehicle_fuel_entries) plus the costs saved with their own records: service bills, insurance premiums and
// FASTag tolls. The records stay where they are; this only reads them, so nothing is typed or stored twice.
import { supabase } from "@/integrations/supabase/client";
import { itemsText, type OfficeExpense } from "@/lib/office-expenses";
import { OFFICE_FILE_PREFIX } from "@/lib/transport";

export type CostSource = "service_record" | "insurance_policy" | "fastag_toll" | "office_order";
export const COST_SOURCE_PAGE: Record<CostSource, { label: string; to: string }> = {
  service_record: { label: "Open service history", to: "/admin/vehicles/service-manager" },
  insurance_policy: { label: "Open insurance", to: "/admin/vehicles/insurances" },
  fastag_toll: { label: "Open FASTag", to: "/admin/vehicles/fastags" },
  office_order: { label: "View order", to: "/admin/expenses" },
};
export const isCostRecord = (source: string | null | undefined): source is CostSource => !!source && source in COST_SOURCE_PAGE;

export type RecordCost = {
  id: string;
  source: CostSource;
  vehicle_id: string;
  expense_type: "service" | "insurance" | "toll" | OfficeExpense["category"];
  entry_date: string;
  entry_time: string | null;
  amount: number;
  payment_mode: string;
  description: string;
  submitted_by: string | null;
  submitter: { full_name: string; employee_code: string | null } | null;
  proofs: Array<{ label: string; value: string }>;
  /** Why the amount is not added to the totals; empty = it counts. */
  not_counted: string;
  /** The stationery or pantry order itself. */
  office?: OfficeExpense;
};

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const t = (v: unknown) => String(v ?? "");
const proof = (label: string, v: unknown) => (v ? [{ label, value: String(v) }] : []);
type Raw = Record<string, unknown>;

export function serviceCost(r: Raw): RecordCost {
  return {
    id: `service-${t(r.id)}`, source: "service_record", vehicle_id: t(r.vehicle_id), expense_type: "service", entry_date: t(r.service_date), entry_time: null,
    amount: n(r.cost), payment_mode: "Company", description: [t(r.workshop), t(r.work_done)].filter(Boolean).join(" · "), submitted_by: null, submitter: null,
    proofs: [...proof("Bill", r.invoice_photo_path), ...proof("Odometer", r.odometer_photo_path)], not_counted: "",
  };
}

/** The premium is a cost of the day the policy starts. */
export function insuranceCost(r: Raw): RecordCost {
  return {
    id: `insurance-${t(r.id)}`, source: "insurance_policy", vehicle_id: t(r.vehicle_id), expense_type: "insurance", entry_date: t(r.start_date), entry_time: null,
    amount: n(r.premium_amount), payment_mode: "Company", description: [t(r.insurance_company), t(r.policy_number)].filter(Boolean).join(" · "), submitted_by: null, submitter: null,
    proofs: proof("Policy", r.policy_file_path), not_counted: "",
  };
}

/** A FASTag toll is paid from money already counted when the tag was recharged: listed, never added again. */
export function tollCost(r: Raw): RecordCost {
  const at = new Date(t(r.happened_at));
  const ist = new Date(at.getTime() + 330 * 60_000).toISOString();
  return {
    id: `toll-${t(r.id)}`, source: "fastag_toll", vehicle_id: t(r.vehicle_id), expense_type: "toll", entry_date: ist.slice(0, 10), entry_time: ist.slice(11, 19),
    amount: n(r.amount), payment_mode: "FASTag", description: t(r.toll_plaza), submitted_by: (r.submitted_by as string | null) ?? null, submitter: (r.submitter as RecordCost["submitter"]) ?? null,
    proofs: proof("Toll message", r.screenshot_path), not_counted: "Paid from the FASTag balance. The recharge is already counted.",
  };
}

/** Stationery and pantry orders of the office. The money counts once the bill is attached, as on their own list. */
export function officeCost(x: OfficeExpense): RecordCost {
  return {
    id: `office-${x.id}`, source: "office_order", vehicle_id: "", expense_type: x.category, entry_date: x.order_date, entry_time: null,
    amount: n(x.amount), payment_mode: "Company", description: x.vendor_name, submitted_by: x.by_id, submitter: { full_name: x.by_name, employee_code: x.by_code },
    proofs: x.bill_files.map((f, i) => ({ label: x.bill_files.length > 1 ? `Bill ${i + 1}` : "Bill", value: OFFICE_FILE_PREFIX + f.path })),
    not_counted: x.status === "closed" ? "" : "The amount is added when the bill is attached.", office: x,
  };
}
/** Orders that belong on the joint list: sent or done (not a draft, not cancelled). */
export const officeCosts = (rows: OfficeExpense[]) => rows.filter((x) => x.status === "closed" || x.status === "ordered").map(officeCost);
export const officeOrderTitle = (x: OfficeExpense) => itemsText(x.items) || "Order";

type Typed = { vehicle_id: string; entry_date: string; amount: number; expense_type: string; status: string };
/** The same service bill saved both as an expense and in the service history counts once. */
export function markSameBills(costs: RecordCost[], expenses: Typed[]): RecordCost[] {
  const left = expenses.filter((e) => e.status !== "rejected" && ["service", "maintenance", "repair"].includes(e.expense_type));
  return costs.map((c) => {
    if (c.source !== "service_record" || !c.amount) return c;
    const i = left.findIndex((e) => e.vehicle_id === c.vehicle_id && e.entry_date === c.entry_date && Math.abs(e.amount - c.amount) < 0.005);
    if (i < 0) return c;
    left.splice(i, 1);
    return { ...c, not_counted: "Same bill is also in the expenses, so it is counted once." };
  });
}

/** Costs from the records in a date range. Only the books this person may open are read. */
export async function fetchRecordCosts(from: string, to: string, may: { service: boolean; insurance: boolean; fastag: boolean }): Promise<RecordCost[]> {
  const read = async (q: (a: number, b: number) => PromiseLike<{ data: unknown; error: unknown }>, map: (r: Raw) => RecordCost) =>
    (await fetchAllPages<Raw>(q as never)).map(map).filter((c) => c.amount > 0);
  const parts = await Promise.all([
    may.service ? read((a, b) => supabase.from("vehicle_services" as never).select("id,vehicle_id,service_date,cost,workshop,work_done,invoice_photo_path,odometer_photo_path").gte("service_date", from).lte("service_date", to).order("service_date", { ascending: false }).order("id").range(a, b), serviceCost) : [],
    may.insurance ? read((a, b) => supabase.from("vehicle_insurances" as never).select("id,vehicle_id,start_date,premium_amount,insurance_company,policy_number,policy_file_path").gte("start_date", from).lte("start_date", to).order("start_date", { ascending: false }).order("id").range(a, b), insuranceCost) : [],
    may.fastag ? read((a, b) => supabase.from("fastag_transactions" as never).select("id,vehicle_id,amount,happened_at,toll_plaza,screenshot_path,submitted_by,submitter:candidates!submitted_by(full_name,employee_code)").eq("kind", "toll").gte("happened_at", `${from}T00:00:00+05:30`).lte("happened_at", `${to}T23:59:59.999+05:30`).order("happened_at", { ascending: false }).order("id").range(a, b), tollCost) : [],
  ]);
  return parts.flat();
}
