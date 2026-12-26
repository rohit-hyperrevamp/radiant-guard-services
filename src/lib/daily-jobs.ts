// "Daily jobs" on every office home page: the few things a role does every day, one press away.
// The role only decides the ORDER; whether a job shows is decided by the same Access Control check
// as the page or button it opens. Nothing here grants access.

export type DailyJobKey =
  | "approvals"
  | "attendance"
  | "attendance_missing"
  | "payroll_ready"
  | "payroll_process"
  | "bank_file"
  | "allowance"
  | "invoice_ready"
  | "invoice_list"
  | "month_check"
  | "compliance"
  | "add_joiner"
  | "documents"
  | "employees"
  | "new_prospect"
  | "follow_ups"
  | "clients"
  | "new_case"
  | "hearings"
  | "notices"
  | "book_trip"
  | "expenses"
  | "vehicles"
  | "fastag"
  | "site_visits"
  | "uniform_requests"
  | "give_to_guard"
  | "brief"
  | "tasks";

export type DailyJob = {
  key: DailyJobKey;
  label: string;
  to: string;
  search?: Record<string, unknown>;
};

type Action = "view" | "edit" | "delete" | "approve";
export type DailyJobAccess = {
  can: (module: string, action?: Action) => boolean;
  canSub: (module: string, sub: string, action?: Action) => boolean;
  canAction: (module: string, key: string, action: Action, fallback?: boolean) => boolean;
  canSwitch: (module: string, sub: string) => boolean;
  canExplicit: (module: string, sub: string) => boolean;
  canWidget: (widget: string) => boolean;
  /** `current_user_can_process_payroll()`: includes the processors named in Workflow Manager. */
  canProcessPayroll: boolean;
};

const ready = (status: string) => ({ dashboard: true, status });

const JOBS: Record<DailyJobKey, (a: DailyJobAccess) => Omit<DailyJob, "key"> | null> = {
  approvals: () => ({ label: "Approvals", to: "/admin/approvals" }),
  attendance: (a) =>
    !a.can("attendance")
      ? null
      : a.canAction("attendance", "approve", "approve")
        ? { label: "Approve attendance", to: "/admin/attendance", search: ready("submitted") }
        : { label: "Attendance sheets", to: "/admin/attendance" },
  attendance_missing: (a) =>
    a.can("attendance")
      ? { label: "Attendance not filled", to: "/admin/attendance", search: ready("open") }
      : null,
  payroll_ready: (a) =>
    !a.can("payroll")
      ? null
      : {
          label: a.canAction("payroll", "approve", "approve") ? "Approve payroll" : "Check payroll",
          to: "/admin/payroll",
          search: ready("ready"),
        },
  payroll_process: (a) =>
    a.can("payroll") && a.canProcessPayroll
      ? { label: "Process payroll", to: "/admin/payroll", search: ready("approved") }
      : null,
  bank_file: (a) =>
    a.can("payroll") && a.canProcessPayroll
      ? { label: "Bank file", to: "/admin/payroll/bank-file" }
      : null,
  allowance: (a) =>
    a.can("payroll") && a.canExplicit("payroll", "held_pay")
      ? { label: "Allowance payable", to: "/admin/payroll/held-pay" }
      : null,
  invoice_ready: (a) =>
    a.can("invoice") && a.canAction("invoice", "finalise", "edit")
      ? { label: "Generate invoices", to: "/admin/invoice", search: ready("ready") }
      : null,
  // The list of generated invoices with their payment badges; a payment is recorded on the invoice itself.
  invoice_list: (a) =>
    a.can("invoice")
      ? {
          label: a.can("invoice", "edit") ? "Record payment" : "Invoices sent",
          to: "/admin/invoice",
          search: ready("processed"),
        }
      : null,
  month_check: (a) =>
    a.can("invoice") ? { label: "Month-end check", to: "/admin/invoice/month-check" } : null,
  compliance: (a) =>
    a.can("payroll") || a.can("compliance")
      ? { label: "PF & ESIC checklist", to: "/admin/compliance" }
      : null,
  add_joiner: (a) =>
    a.canSub("employees", "joiners") && a.canAction("employees", "create", "edit")
      ? { label: "Add joiner", to: "/admin/hr/joiners", search: { add: 1 } }
      : null,
  documents: (a) =>
    a.canSub("recruitment", "dashboard")
      ? { label: "Employee documents", to: "/admin/hr/recruitment/documents" }
      : null,
  employees: (a) =>
    a.can("employees") ? { label: "Find an employee", to: "/admin/employees" } : null,
  new_prospect: (a) =>
    a.canSub("sales_marketing", "prospects", "edit")
      ? { label: "New prospect", to: "/admin/sales/prospects", search: { new: true } }
      : null,
  follow_ups: (a) =>
    a.canSub("sales_marketing", "prospects")
      ? {
          label: "Prospects to follow up",
          to: "/admin/sales/prospects",
          search: { tab: "attention" },
        }
      : null,
  clients: (a) =>
    a.canSub("contracts", "client_contracts")
      ? { label: "Clients & Contracts", to: "/admin/contracts/client-contracts" }
      : null,
  new_case: (a) =>
    a.can("legal_cases", "edit")
      ? { label: "New case", to: "/admin/cases", search: { new: true } }
      : null,
  hearings: (a) =>
    a.can("legal_cases")
      ? { label: "Upcoming hearings", to: "/admin/cases", search: { view: "upcoming" } }
      : null,
  notices: (a) =>
    a.can("legal_cases") && a.canSwitch("legal_cases", "legal_notices")
      ? { label: "Legal notices", to: "/admin/cases", search: { view: "notices" } }
      : null,
  book_trip: (a) =>
    a.canSub("vehicles", "trips", "edit")
      ? { label: "Book trip", to: "/admin/vehicles/trips", search: { new: true } }
      : null,
  expenses: (a) =>
    a.canSub("vehicles", "expense_manager")
      ? {
          label: "Expenses to review",
          to: "/admin/vehicles/expense-manager",
          search: { status: "submitted" },
        }
      : null,
  vehicles: (a) =>
    a.canSub("vehicles", "vehicle_inventory")
      ? { label: "Vehicles", to: "/admin/vehicles/inventory" }
      : null,
  fastag: (a) =>
    a.canSub("vehicles", "fastag_manager")
      ? { label: "FASTag", to: "/admin/vehicles/fastags" }
      : null,
  site_visits: (a) =>
    a.canSub("field_sense", "dashboard")
      ? { label: "Field officers today", to: "/admin/field-sense" }
      : null,
  uniform_requests: (a) =>
    a.canSub("inventory", "demands")
      ? { label: "Uniform requests", to: "/admin/inventory/demands" }
      : null,
  give_to_guard: (a) =>
    a.canSub("inventory", "issuances", "edit")
      ? { label: "Give uniform to guard", to: "/admin/inventory/issuances" }
      : null,
  brief: (a) =>
    a.canWidget("my_brief") ? { label: "Today's brief", to: "/admin/morning-brief" } : null,
  tasks: () => ({ label: "Tasks", to: "/admin/tasks" }),
};

const HR: DailyJobKey[] = [
  "add_joiner",
  "attendance",
  "documents",
  "approvals",
  "attendance_missing",
  "payroll_ready",
  "employees",
];
const FINANCE: DailyJobKey[] = [
  "invoice_ready",
  "invoice_list",
  "month_check",
  "payroll_process",
  "bank_file",
  "compliance",
  "approvals",
];
const OPERATIONS: DailyJobKey[] = [
  "attendance",
  "attendance_missing",
  "site_visits",
  "uniform_requests",
  "employees",
  "approvals",
];

/** What each role does most, first. Unknown roles get the general order. */
const ORDER: Record<string, DailyJobKey[]> = {
  hr: HR,
  hr_executive: HR,
  payroll: [
    "payroll_ready",
    "payroll_process",
    "bank_file",
    "allowance",
    "attendance_missing",
    "compliance",
    "employees",
  ],
  finance: FINANCE,
  accounts: FINANCE,
  leadership: [
    "approvals",
    "brief",
    "payroll_ready",
    "invoice_ready",
    "invoice_list",
    "clients",
    "attendance",
  ],
  sales: ["new_prospect", "follow_ups", "clients", "approvals", "tasks"],
  marketing: ["new_prospect", "follow_ups", "clients", "approvals", "tasks"],
  legal: ["new_case", "hearings", "notices", "compliance", "clients", "approvals"],
  transport: ["book_trip", "expenses", "vehicles", "fastag", "approvals"],
  operations_manager: OPERATIONS,
  operations: OPERATIONS,
  vp_operations: OPERATIONS,
  branch_manager: [
    "attendance",
    "attendance_missing",
    "uniform_requests",
    "give_to_guard",
    "site_visits",
    "employees",
  ],
  branch_admin: [
    "attendance",
    "attendance_missing",
    "uniform_requests",
    "give_to_guard",
    "site_visits",
    "employees",
  ],
};
const GENERAL: DailyJobKey[] = [
  "approvals",
  "attendance",
  "payroll_ready",
  "invoice_ready",
  "add_joiner",
  "clients",
  "tasks",
];

export const DAILY_JOBS_MAX = 6;

export function dailyJobs(roleKey: string | null | undefined, access: DailyJobAccess): DailyJob[] {
  return (ORDER[roleKey ?? ""] ?? GENERAL)
    .flatMap((key) => {
      const job = JOBS[key](access);
      return job ? [{ key, ...job }] : [];
    })
    .slice(0, DAILY_JOBS_MAX);
}
