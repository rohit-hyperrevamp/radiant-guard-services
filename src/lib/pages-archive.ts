/** Old records copied from Pages Payroll: labels and small helpers for the view-only "Old records" page. */
export const ARCHIVE_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const monthName = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return `${ARCHIVE_MONTHS[m - 1] ?? ""} ${y}`;
};

/** First day of the month after "2024-12". */
export const nextMonth = (key: string) => {
  const [y, m] = key.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};

/** What kinds of old record there are, in the order of the picker. Each follows the access of its own area (database rule). */
export const RECORD_KINDS: { key: string; label: string; module: "employees" | "payroll" | "contracts" | "inventory" | "inventory_cost" | "invoice" }[] = [
  { key: "contract", label: "Client contracts", module: "contracts" },
  { key: "client", label: "Clients", module: "contracts" },
  { key: "organization", label: "Organisations", module: "contracts" },
  { key: "client_contact", label: "Client contact people", module: "contracts" },
  { key: "client_document", label: "Client documents", module: "contracts" },
  { key: "branch", label: "Branches", module: "contracts" },
  { key: "employee", label: "Employees", module: "employees" },
  { key: "candidate", label: "Candidates", module: "employees" },
  { key: "exit", label: "Exits", module: "employees" },
  { key: "document", label: "Employee documents", module: "employees" },
  { key: "field_officer", label: "Field officers", module: "employees" },
  { key: "office_user", label: "Office users", module: "employees" },
  { key: "deduction", label: "Deductions", module: "payroll" },
  { key: "salary_month", label: "Salary by client and month", module: "payroll" },
  { key: "extra_duty", label: "Extra duties", module: "payroll" },
  { key: "salary_payment", label: "Salary payments", module: "payroll" },
  { key: "invoice", label: "Invoices", module: "invoice" },
  { key: "register_file", label: "Monthly registers and compliance files", module: "payroll" },
  { key: "challan", label: "Government challans", module: "payroll" },
  { key: "duty_approval", label: "Duty approvals by client and month", module: "payroll" },
  { key: "duty_agreed", label: "Agreed and actual duties", module: "payroll" },
  { key: "deduction_recovery", label: "Deductions recovered month by month", module: "payroll" },
  { key: "bank_check", label: "Bank account checks", module: "employees" },
  { key: "uniform_issue", label: "Uniform given", module: "inventory" },
  { key: "manager_issue", label: "Uniform given by officers", module: "inventory" },
  { key: "product_return", label: "Uniform returned", module: "inventory" },
  { key: "vendor", label: "Suppliers", module: "inventory" },
  { key: "product", label: "Uniform products", module: "inventory_cost" },
  { key: "purchase_order", label: "Purchase orders", module: "inventory_cost" },
  { key: "delivery_challan", label: "Delivery challans", module: "inventory_cost" },
  { key: "designation", label: "Settings: designations", module: "payroll" },
  { key: "wage_class", label: "Settings: wage classes", module: "payroll" },
  { key: "attendance_type", label: "Settings: attendance codes", module: "payroll" },
  { key: "addition_type", label: "Settings: addition types", module: "payroll" },
  { key: "deduction_type", label: "Settings: deduction types", module: "payroll" },
  { key: "document_type", label: "Settings: document types", module: "payroll" },
  { key: "labour_fund_rule", label: "Settings: labour welfare fund", module: "payroll" },
  { key: "esic_code", label: "Settings: ESIC codes", module: "payroll" },
  { key: "tax_slab", label: "Settings: professional tax slabs", module: "payroll" },
  { key: "setting", label: "Settings: other lists", module: "payroll" },
  { key: "letter_template", label: "Letter templates", module: "employees" },
  { key: "service_request", label: "Client service requests", module: "contracts" },
  { key: "visit_form", label: "Client visit forms", module: "payroll" },
];

/** The old lists one page offers, in the order asked, without the ones this person may not see. */
export const oldRecordKinds = (keys: string[], allowed: (module: (typeof RECORD_KINDS)[number]["module"]) => boolean) =>
  keys.flatMap((key) => RECORD_KINDS.filter((k) => k.key === key && allowed(k.module)));

const HIDE = /(^|_)id$|_formatted$|^key$|_at$|^properties$/;
const words = (k: string) => {
  const s = k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_|]/g, " ").trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const show = (v: unknown) => (v === true ? "Yes" : v === false ? "No" : String(v));

/** Identity and bank numbers are never printed in the old records: only the last four characters show. */
const SECRET = /aadhaa?r|^pan$|pan_?(no|num|card)|account_?(no|num)|bank_?acc|ifsc|(^|_)uan|esic?_?(ip|no|num)|(^|_)ip_?(no|num)|birth|(^|_)dob/i;
const mask = (v: unknown) => { const t = String(v).trim(); return t.length > 4 ? `••••${t.slice(-4)}` : "••••"; };

/** One saved record as "label: value" lines; lists of items become one line each. */
export function recordLines(details: unknown, prefix = "", depth = 0): { label: string; value: string }[] {
  if (!details || typeof details !== "object" || depth > 3) return [];
  const out: { label: string; value: string }[] = [];
  for (const [k, v] of Object.entries(details as Record<string, unknown>)) {
    if (v == null || v === "") continue;
    const isCode = /^(client|contract|employee|order|issue|organization|branch|supplier|product|manager|delivery_challan)_id$/.test(k) && typeof v === "string";
    if (HIDE.test(k) && !isCode) continue;
    const label = prefix ? `${prefix} · ${words(k).toLowerCase()}` : words(k);
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        if (x && typeof x === "object") {
          const text = recordLines(x, "", depth + 1).map((l) => `${l.label} ${l.value}`).join(", ");
          if (text) out.push({ label: `${label} ${i + 1}`, value: text });
        }
      });
      const plain = v.filter((x) => x != null && typeof x !== "object");
      if (plain.length) out.push({ label, value: plain.map(show).join(", ") });
    } else if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.label === "string") out.push({ label, value: o.label });
      else out.push(...recordLines(v, label, depth + 1));
    } else out.push({ label, value: SECRET.test(k) && typeof v !== "boolean" ? (/birth|dob/i.test(k) ? "Hidden" : mask(v)) : show(v) });
  }
  return out;
}

/** Search words safe inside a PostgREST `or(...)`. */
export const archiveSearch = (q: string) => q.trim().replace(/[,()%*"\\]/g, " ").replace(/\s+/g, " ").trim();

export type ContractRole = { role: string; people: number | null; earnings: { name: string; amount: number }[]; total: number; costs: { name: string; amount: number }[]; facts: { label: string; value: string }[] };

const DAY_RULES: Record<string, string> = {
  "end-month": "Days of the month", "end-month-minus-4": "Days of the month minus 4", "end-month-26": "26 days", "month-sundays": "Days of the month minus Sundays",
};
export const dayRule = (v: unknown) => {
  const s = String(v ?? "");
  return DAY_RULES[s] ?? (/^end-month-[\d.]+$/.test(s) ? `${s.slice(10)} days` : s.replace(/-/g, " "));
};

const first = (name: string) => { const i = ["basic", "da"].indexOf(name.trim().toLowerCase()); return i < 0 ? 2 : i; };

/** The roles of an old contract with their monthly rate, as saved in Pages (nothing is worked out here). */
export function contractRoles(details: unknown): ContractRole[] {
  const rates = (details as { rate?: unknown } | null)?.rate;
  if (!Array.isArray(rates)) return [];
  const lines = (o: unknown) => Object.entries((o ?? {}) as Record<string, unknown>).map(([name, a]) => ({ name, amount: Number(a) })).filter((l) => Number.isFinite(l.amount) && l.amount !== 0)
    // The database keeps the names in its own order: Basic and DA come first, the rest by amount.
    .sort((a, b) => first(a.name) - first(b.name) || b.amount - a.amount);
  return rates.map((r: Record<string, unknown>) => {
    const facts: { label: string; value: string }[] = [];
    if (r.working_days) facts.push({ label: "Salary divides by", value: dayRule(r.working_days) });
    if (r.billing_working_days) facts.push({ label: "Bill divides by", value: dayRule(r.billing_working_days) });
    if (Number(r.reliever)) facts.push({ label: "Reliever", value: show(r.reliever) });
    if (Number(r.service_charge_amount)) facts.push({ label: "Service charge", value: show(r.service_charge_amount) });
    if (Number(r.admin_charge_amount)) facts.push({ label: "Admin charge", value: show(r.admin_charge_amount) });
    if (Number(r.resource_invoice_rate)) facts.push({ label: "Invoice rate", value: show(r.resource_invoice_rate) });
    if (Number(r.overtime_amount)) facts.push({ label: "Overtime", value: show(r.overtime_amount) });
    return {
      role: String(r.role ?? "Role"), people: r.people == null ? null : Number(r.people),
      earnings: lines(r.fixed_earning_components), total: Number(r.grand_total ?? r.total ?? r.gross) || 0,
      costs: lines(r.fixed_cost_to_company_components), facts,
    };
  });
}
