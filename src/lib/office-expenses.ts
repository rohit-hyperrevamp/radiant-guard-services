import { supabase } from "@/integrations/supabase/client";
import { openFileInViewer } from "@/components/FileViewer";
import { addMonths, financialYearStart, monthStart } from "@/lib/asset-finance";
import { prepareUpload, withUploadRetry } from "@/lib/robust-upload";
import { serverSearchWords } from "@/lib/search-match";

/** Office expenses (Access Control module `office_expenses`): stationery and pantry orders, open until the bill is attached. */
export const EXPENSE_CATEGORIES = [
  { value: "stationery", label: "Stationery", example: "Pens" },
  { value: "pantry", label: "Pantry", example: "Coffee" },
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["value"];
export type ExpenseStatus = "draft" | "ordered" | "closed" | "cancelled";
export type SentVia = "radiant" | "own_mail" | "phone";
export const categoryLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.value === c)?.label ?? c;
export const STATUS_LABEL: Record<ExpenseStatus, string> = { draft: "Not sent", ordered: "Bill pending", closed: "Done", cancelled: "Cancelled" };
export const VIA_LABEL: Record<SentVia, string> = { radiant: "Emailed from Radiant", own_mail: "Emailed from own mail", phone: "Ordered by phone or at the shop" };
export const UNITS = ["pcs", "box", "packet", "kg", "litre", "dozen", "bottle", "ream"];

export type ExpenseItem = { name: string; qty: number; unit: string };
export type ExpensePerson = { id: string; name: string; note?: string | null; code?: string | null };
export type ExpenseVendor = { id: string; name: string; email: string; phone: string };
export type OfficeExpense = {
  id: string; order_no: string; category: ExpenseCategory; order_date: string; status: ExpenseStatus; in_range: boolean;
  vendor_id: string; vendor_name: string; vendor_email: string; vendor_phone: string; items: ExpenseItem[]; note: string;
  amount: number | null; bill_no: string; bill_date: string | null; bill_files: { path: string; name: string }[];
  created_at: string; sent_at: string | null; sent_via: SentVia | null; closed_at: string | null; closed_by: string | null;
  cancelled_at: string | null; cancel_reason: string; by_id: string; by_name: string; by_code: string | null; by_department: string | null;
  mine: boolean; can_act: boolean; inform: ExpensePerson[];
};
export type ExpenseList = { can_add: boolean; sees_all: boolean; rows: OfficeExpense[] };
export type ExpenseForm = { vendors: ExpenseVendor[]; items: { category: ExpenseCategory; name: string; unit: string }[]; told: ExpensePerson[] };
export const OFFICE_EXPENSE_QK = ["office-expenses"] as const;

export const itemsText = (items: ExpenseItem[]) => items.map((i) => [i.qty, i.unit, i.name].filter(Boolean).join(" ")).join(", ");
/** "Manjusha · Recruitment": who made the expense, as shown on every list. */
export const byLabel = (x: Pick<OfficeExpense, "by_name" | "by_department">) => [x.by_name.trim().split(/\s+/)[0], x.by_department].filter(Boolean).join(" · ");

const indiaDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
/** Whole days the order has been waiting for its bill (India dates, like the daily reminder). */
export function daysOpen(x: Pick<OfficeExpense, "status" | "sent_at">, today: string): number {
  if (x.status !== "ordered" || !x.sent_at) return 0;
  return Math.max(0, Math.round((Date.parse(today) - Date.parse(indiaDay(x.sent_at))) / 86_400_000));
}

/** Money counts once the bill is attached; open orders have no amount yet. */
export function expenseTotals(rows: OfficeExpense[]) {
  const done = rows.filter((r) => r.in_range && r.status === "closed");
  const paise = (list: OfficeExpense[]) => list.reduce((s, r) => s + Math.round(Number(r.amount ?? 0) * 100), 0) / 100;
  return {
    total: paise(done), count: done.length, pending: rows.filter((r) => r.status === "ordered").length,
    byCategory: Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.value, paise(done.filter((r) => r.category === c.value))])) as Record<ExpenseCategory, number>,
  };
}

export const EXPENSE_PERIODS = [
  { value: "today", label: "Today" }, { value: "month", label: "This month" }, { value: "last_month", label: "Last month" },
  { value: "fy", label: "This financial year" }, { value: "all", label: "All dates" }, { value: "custom", label: "Choose dates" },
] as const;
export type ExpensePeriod = (typeof EXPENSE_PERIODS)[number]["value"];
const dayBefore = (iso: string) => new Date(Date.parse(iso) - 86_400_000).toISOString().slice(0, 10);
export function expenseRange(p: ExpensePeriod, today: string, from: string, to: string): [string | null, string | null] {
  if (p === "today") return [today, today];
  if (p === "month") return [monthStart(today), null];
  if (p === "last_month") return [addMonths(monthStart(today), -1), dayBefore(monthStart(today))];
  if (p === "fy") return [financialYearStart(today), null];
  if (p === "custom") return [from || null, to || null];
  return [null, null];
}

/** The standard order email; the person can change the words before it goes. */
export function orderEmail(x: Pick<OfficeExpense, "order_no" | "category" | "vendor_name" | "items" | "note" | "by_name" | "by_department">) {
  return {
    subject: `Order ${x.order_no}: ${categoryLabel(x.category)} for Radiant Guard Services`,
    body: [
      `Dear ${x.vendor_name},`, "",
      `Please supply the following ${x.category === "pantry" ? "pantry items" : "stationery"} to our office:`, "",
      ...x.items.map((i, n) => `${n + 1}. ${i.name}: ${[i.qty, i.unit].filter(Boolean).join(" ")}`), "",
      ...(x.note ? [x.note, ""] : []),
      `Please confirm the order and share the tax invoice with the delivery, mentioning order number ${x.order_no}.`, "",
      "Thank you,", x.by_name.trim(), [x.by_department, "Radiant Guard Services Pvt. Ltd."].filter(Boolean).join(", "),
    ].join("\n"),
  };
}

const call = async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await (supabase as unknown as { rpc: (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> }).rpc(name, args);
  if (error) throw error;
  return data as T;
};
export const fetchExpenses = (from: string | null, to: string | null) => call<ExpenseList>("office_expense_list", { _from: from, _to: to });
export const fetchExpenseForm = () => call<ExpenseForm>("office_expense_form");
export const findPeople = (text: string) => call<ExpensePerson[]>("office_expense_find_people", { _words: serverSearchWords(text) });
export const saveExpense = (id: string | null, f: { category: ExpenseCategory; date: string; vendor: { name: string; email: string; phone: string }; items: ExpenseItem[]; note: string; inform: string[] }, requestKey: string) =>
  call<string>("office_expense_save", { _id: id, _category: f.category, _order_date: f.date, _vendor: f.vendor, _items: f.items, _note: f.note, _inform: f.inform, _request_key: requestKey });
export const markExpenseSent = (id: string, via: SentVia) => call<number>("office_expense_sent", { _id: id, _via: via });
export const closeExpense = (id: string, b: { amount: number; billNo: string; billDate: string | null; files: { path: string; name: string }[] }) =>
  call<null>("office_expense_close", { _id: id, _amount: b.amount, _bill_no: b.billNo, _bill_date: b.billDate, _files: b.files });
export const cancelExpense = (id: string, reason: string) => call<null>("office_expense_cancel", { _id: id, _reason: reason });

/** Who may add expenses and who takes care of them: the same Access Control rows, set from the page (admins only). */
export type ExpenseHandlers = { can_manage: boolean; add: ExpensePerson[]; supervisor: ExpensePerson[] };
export const fetchHandlers = () => call<ExpenseHandlers>("office_expense_handlers");
export const setHandler = (person: string, job: "add" | "supervisor", on: boolean) => call<ExpenseHandlers>("office_expense_handler_set", { _person: person, _job: job, _on: on });

const BUCKET = "office-expenses";
export async function uploadBill(id: string, file: File): Promise<{ path: string; name: string }> {
  const { blob, ext, contentType } = await prepareUpload(file);
  // Plain name on purpose: storage decodes "%20", and the bill must be found again by exactly this path.
  const path = `${id}/${crypto.randomUUID()}.${ext}`;
  await withUploadRetry(async () => {
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType });
    if (error) throw error;
  });
  return { path, name: file.name };
}
export async function openBill(f: { path: string; name: string }) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(f.path, 300);
  if (error || !data) throw error ?? new Error("The bill did not open");
  if (!openFileInViewer({ url: data.signedUrl, name: f.name || "Bill" })) window.open(data.signedUrl, "_blank", "noopener");
}
