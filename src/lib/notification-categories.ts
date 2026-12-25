// Notification page categories (owner 24-Dec), in priority order: rate revisions, approvals and dates first,
// routine attendance / payroll / invoice steps after. The first rule that matches the notice type wins.
export type NotificationCategory = { key: string; label: string; match: RegExp };

export const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  { key: "rates", label: "Rate revisions", match: /^(approval:contract|revised_rates|contract_rate|arrears|crm_rate)/ },
  { key: "approvals", label: "Approvals", match: /^(approval|contract_(pending_approval|approved)|candidate_(pending|approved|rejected)|rehire)/ },
  { key: "due", label: "Due dates", match: /(expiry|hearing|^attendance_due|^invoice_pending_weekly)/ },
  { key: "uploads", label: "Attendance uploads", match: /^attendance:upload/ },
  { key: "attendance", label: "Attendance", match: /^(attendance|client_query|absence|shift|presence|duty|field_|punch)/ },
  { key: "payroll", label: "Payroll", match: /^(payroll|own_payroll|deductions|additions|cost_component|held_pay)/ },
  { key: "invoice", label: "Invoices", match: /^invoic/ },
  { key: "contracts", label: "Clients & contracts", match: /^(client|contract|organi[sz]ation|unit|customer|crm|sales)/ },
  { key: "employees", label: "Employees & documents", match: /^(employee|candidate|document|interview|rec_|hire|offboard|birthday|my_profile|own_document|own_hire)/ },
  { key: "stock", label: "Uniform & assets", match: /^(inventory|own_uniform|held_asset|asset|uniform)/ },
  { key: "transport", label: "Transport", match: /^(vehicle|driver|transport|travel)/ },
  { key: "tasks", label: "Tasks", match: /^task/ },
  { key: "other", label: "Other", match: /.*/ },
];

export function notificationCategory(type: string | null | undefined): string {
  const t = (type ?? "").toLowerCase();
  return NOTIFICATION_CATEGORIES.find((c) => c.match.test(t))!.key;
}

export type NotificationTypeRow<T> = { type: string; total: number; unread: number; recent: T[] };
export type NotificationCategoryGroup<T> = { key: string; label: string; types: string[]; total: number; unread: number; recent: T[] };

/** Categories that have notices, in priority order, with their counts and latest three. */
export function groupByCategory<T extends { createdAt: string }>(rows: readonly NotificationTypeRow<T>[]): NotificationCategoryGroup<T>[] {
  return NOTIFICATION_CATEGORIES.map((c) => {
    const mine = rows.filter((r) => notificationCategory(r.type) === c.key);
    return {
      key: c.key, label: c.label, types: mine.map((r) => r.type),
      total: mine.reduce((s, r) => s + r.total, 0),
      unread: mine.reduce((s, r) => s + r.unread, 0),
      recent: mine.flatMap((r) => r.recent).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3),
    };
  }).filter((g) => g.total > 0);
}

/** Important notices first, each once, then the rest in their own order. */
export function importantFirst<T extends { id: string }>(important: readonly T[], latest: readonly T[]): (T & { important?: boolean })[] {
  const top = new Set(important.map((n) => n.id));
  return [...important.map((n) => ({ ...n, important: true })), ...latest.filter((n) => !top.has(n.id))];
}
