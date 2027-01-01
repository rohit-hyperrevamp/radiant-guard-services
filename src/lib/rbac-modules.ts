// Single source of truth for the RBAC module/sub-module registry.
// Both the editor (admin.rbac.tsx) and any future enforcement helpers
// import from here so module keys stay consistent.

import {
  BadgeCheck,
  Bell,
  Boxes,
  Briefcase,
  Building2,
  Calculator,
  CalendarDays,
  CalendarHeart,
  CalendarRange,
  Car,
  ClipboardList,
  Clock,
  Coins,
  CreditCard,
  DatabaseZap,
  FileSignature,
  FileSpreadsheet,
  FileText,
  Files,
  Fuel,
  HandCoins,
  LayoutDashboard,
  Siren,
  Languages,
  LogOut,
  MapPin,
  PackageOpen,
  Receipt,
  Route,
  ReceiptText,
  Shield,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Sunrise,
  UserPlus,
  Users,
  Wallet,
  Warehouse,
  Wind,
  Wrench,
} from "lucide-react";

export type SubModuleDef = {
  key: string;
  label: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
};

export type ModuleDef = {
  key: string;
  label: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
  subModules: SubModuleDef[];
};

export const RBAC_MODULES: ModuleDef[] = [
  {
    key: "organizations",
    label: "Organizations",
    path: "/admin/customers",
    icon: LayoutDashboard,
    subModules: [
      { key: "state_manager",        label: "State Manager",        path: "/admin/customers/state-manager",    icon: MapPin },
      { key: "branch_manager",       label: "Branch Manager",       path: "/admin/customers/branch-manager",   icon: Building2 },
      { key: "organization_manager", label: "Organizations", path: "/admin/customers/customer-manager", icon: Users },
      { key: "unit_manager",         label: "Clients",         path: "/admin/customers/unit-manager",     icon: Warehouse },
    ],
  },
  {
    key: "contracts",
    label: "Contracts",
    path: "/admin/contracts/client-contracts",
    icon: Files,
    subModules: [
      { key: "client_contracts", label: "Client Contracts (view / edit / delete contract)", path: "/admin/contracts/client-contracts", icon: FileText },
      { key: "create", label: "Create / Copy Contracts", path: "/admin/contracts/client-contracts#create", icon: FileText },
      { key: "resources", label: "Manage Resources (add / copy / remove)", path: "/admin/contracts/client-contracts#resources", icon: FileText },
      { key: "delete_resources", label: "Delete Saved Resources (View = can delete; off unless granted)", path: "/admin/contracts/client-contracts#delete-resources", icon: FileText },
      { key: "rate_revision", label: "Revise Rates (Copy as revised rate)", path: "/admin/contracts/client-contracts#rate-revision", icon: FileText },
      { key: "edit_existing_rates", label: "Edit Existing Contract Rates", path: "/admin/contracts/client-contracts#edit-existing-rates", icon: FileText },
      { key: "rate_export", label: "Export Rate Structure & Comparison (View = can download; off unless granted)", path: "/admin/contracts/client-contracts#rate-export", icon: FileText },
      { key: "salary_structure", label: "Salary structure (payroll column of a contract designation — Edit = may pay differently from billing; no row = whoever edits the designation)", path: "/admin/contracts/client-contracts#salary-structure", icon: FileText },
    ],
  },
  {
    key: "sales_marketing",
    label: "Sales & Marketing",
    path: "/admin/sales/dashboard",
    icon: Sparkles,
    subModules: [
      { key: "dashboard", label: "Sales Dashboard", path: "/admin/sales/dashboard", icon: LayoutDashboard },
      { key: "prospects", label: "Prospects (add / edit / delete; reps see their own)", path: "/admin/sales/prospects", icon: Users },
      { key: "quotes",    label: "Proposals (make, send and record the client's answer — on each prospect)", path: "/admin/sales/prospects#proposals", icon: FileText },
      { key: "clients",   label: "Clients (every contract — billing & salary rates, proofs, rate timeline; read-only, Edit asks leadership)", path: "/admin/sales/clients", icon: FileText },
      { key: "view_all",  label: "See every rep's prospects, team numbers & send alerts (View)", path: "/admin/sales/prospects#view-all", icon: Users },
    ],
  },
  {
    key: "recruitment",
    label: "Recruitment",
    path: "/admin/hr/recruitment/dashboard",
    icon: Sparkles,
    subModules: [
      { key: "dashboard",  label: "Recruitment Dashboard", path: "/admin/hr/recruitment/dashboard", icon: LayoutDashboard },
      { key: "candidates", label: "Candidates", path: "/admin/hr/recruitment/candidates", icon: Users },
      { key: "openings",   label: "Openings", path: "/admin/hr/recruitment/openings", icon: FileText },
      { key: "interviews", label: "Interviews", path: "/admin/hr/recruitment/interviews", icon: Clock },
      { key: "onboarding", label: "Offer approvals", path: "/admin/hr/recruitment/onboarding", icon: UserPlus },
      { key: "staff_hiring", label: "Staff hiring: non-billable jobs, applicants, joiners and requests from departments (Edit limits the person to this side; neither side ticked = both)", path: "/admin/hr/recruitment/openings#staff-hiring", icon: Users },
      { key: "field_hiring", label: "Field hiring: billable jobs, applicants, guards added by field officers and their rehires (Edit limits the person to this side; neither side ticked = both)", path: "/admin/hr/recruitment/openings#field-hiring", icon: Users },
    ],
  },
  {
    key: "employees",
    label: "Employees",
    path: "/admin/employees",
    icon: UserPlus,
    subModules: [
      { key: "create",    label: "Add / onboard employees (Edit)",   path: "/admin/employees#create",    icon: UserPlus },
      { key: "create_from_attendance", label: "Create employee button on attendance (Edit). Turn off for every role once everyone is in the system", path: "/admin/employees#create-from-attendance", icon: UserPlus },
      { key: "edit",      label: "Edit employee details (Edit)",     path: "/admin/employees#edit",      icon: Users },
      { key: "wages",     label: "Salary / wages (View / Edit)",     path: "/admin/employees#wages",     icon: Wallet },
      { key: "offboard",  label: "Offboard employees (Edit)",        path: "/admin/employees#offboard",  icon: LogOut },
      { key: "cancel_exit", label: "Cancel a started exit, or close it before the uniform is back (Edit)", path: "/admin/employees#cancel-exit", icon: LogOut },
      { key: "approvals", label: "Approve onboarding (Approve)",     path: "/admin/employees#approvals", icon: BadgeCheck },
      { key: "mapping",   label: "Manage unit / designation / manager mapping (Edit)", path: "/admin/employees#mapping", icon: Users },
      { key: "employee_id", label: "Change Employee ID (Edit)",       path: "/admin/employees#employee-id", icon: Users },
      { key: "joiners",   label: "New joiners & rehire (Hiring hub)", path: "/admin/hr/joiners",         icon: UserPlus },
      { key: "non_billable", label: "Add non-billable (internal) staff (Edit)", path: "/admin/employees#non-billable", icon: UserPlus },
      { key: "document_review", label: "Verify documents & details sent by employees (Approve)", path: "/admin/hr/recruitment/documents", icon: BadgeCheck },
      { key: "view_sensitive", label: "See hidden details — Aadhaar, PAN, bank, UAN/ESIC, DOB (View; every look is logged, others must request access)", path: "/admin/employees#view-sensitive", icon: ShieldCheck },
    ],
  },
  {
    key: "training",
    label: "Training Center",
    path: "/admin/training",
    icon: FileSignature,
    subModules: [],
  },
  {
    key: "vehicles",
    // Stored keys stay as they are so existing permissions keep working; only
    // the words people see changed to the one "Transport" naming.
    label: "Transport",
    path: "/admin/vehicles",
    icon: Car,
    subModules: [
      { key: "vehicle_inventory",  label: "Vehicles (register, RC and papers)", path: "/admin/vehicles/inventory",  icon: Car },
      { key: "drivers",            label: "Drivers (register and Transport Manager team)", path: "/admin/vehicles/drivers", icon: Users },
      { key: "trips",              label: "Trips (book, track, history)",        path: "/admin/vehicles/trips", icon: Route },
      { key: "driver_team_all",    label: "Driver map: also show drivers mapped to my team (View; off unless granted)", path: "/admin/dashboard", icon: Users },
      { key: "expense_manager",    label: "Expenses (all vehicle costs; Edit = add, approve, reject, mark paid back)", path: "/admin/vehicles/expense-manager", icon: Fuel },
      { key: "fastag_manager",     label: "FASTag (tolls, balance, recharge requests)", path: "/admin/vehicles/fastags",    icon: CreditCard },
      { key: "insurance_manager",  label: "Insurance",            path: "/admin/vehicles/insurances", icon: ShieldCheck },
      { key: "puc_manager",        label: "PUC",                  path: "/admin/vehicles/pucs",       icon: Wind },
      { key: "service_manager",    label: "Service History",      path: "/admin/vehicles/service-manager", icon: Wrench },
    ],
  },
  {
    key: "assets",
    label: "Assets",
    path: "/admin/assets",
    icon: Building2,
    subModules: [
      { key: "asset_inventory", label: "Asset Inventory", path: "/admin/assets/inventory",        icon: Building2 },
      { key: "loan_manager",    label: "Loan Manager",    path: "/admin/assets/loan-manager",     icon: HandCoins },
      { key: "expense_manager", label: "Expense Manager", path: "/admin/assets/expense-manager",  icon: ReceiptText },
    ],
  },
  {
    key: "office_expenses",
    label: "Office Expenses",
    path: "/admin/expenses",
    icon: ReceiptText,
    subModules: [
      { key: "add", label: "Add expenses and order from vendors (Edit = can add and send)", path: "/admin/expenses#add", icon: ReceiptText },
      { key: "all_expenses", label: "Everyone's expenses (View = see all; Edit = also attach bills or cancel for others)", path: "/admin/expenses#all", icon: ReceiptText },
      { key: "told", label: "Always informed (View = already chosen under Also inform on a new order)", path: "/admin/expenses#told", icon: Bell },
    ],
  },
  {
    key: "inventory",
    label: "Uniform Manager",
    path: "/admin/inventory",
    icon: Boxes,
    subModules: [
      { key: "inventory_dashboard", label: "Uniform Dashboard", path: "/admin/inventory/dashboard",       icon: LayoutDashboard },
      { key: "inventory_workflows", label: "Uniform Workflows", path: "/admin/inventory/workflows",       icon: Sparkles },
      { key: "item_master",       label: "Products",          path: "/admin/inventory/items",           icon: PackageOpen },
      { key: "vendors",           label: "Vendors",           path: "/admin/inventory/vendors",         icon: ShoppingBag },
      { key: "warehouses",        label: "Warehouses",        path: "/admin/inventory/warehouses",      icon: Warehouse },
      { key: "purchase_orders",   label: "Purchase Orders",   path: "/admin/inventory/purchase-orders", icon: FileText },
      { key: "goods_receipts",    label: "Deliveries",        path: "/admin/inventory/goods-receipts",  icon: ClipboardList },
      { key: "demands",           label: "Requests",          path: "/admin/inventory/demands",         icon: ClipboardList },
      { key: "transfers",         label: "Transfers",         path: "/admin/inventory/transfers",       icon: Boxes },
      { key: "issuances",         label: "Give to guard",     path: "/admin/inventory/issuances",       icon: UserPlus },
      { key: "collections",       label: "Collections",       path: "/admin/inventory/collections",     icon: UserPlus },
      { key: "inventory_caps",    label: "Uniform Caps",      path: "/admin/inventory/caps",            icon: ShieldCheck },
      { key: "my_inventory",      label: "My Uniform",        path: "/admin/my-inventory",              icon: PackageOpen },
      { key: "field_dashboard",   label: "Field Dashboard",   path: "/admin/field-dashboard",           icon: LayoutDashboard },

      { key: "stock_report",      label: "Stock",             path: "/admin/inventory/stock",           icon: Wallet },
      { key: "stock_ledger",      label: "Who got what",      path: "/admin/inventory/stock-ledger",    icon: Wallet },
      { key: "distribution",      label: "State-wise distribution", path: "/admin/inventory/distribution", icon: Wallet },
      { key: "rate_cards",        label: "Vendor price lists", path: "/admin/inventory/rate-cards",      icon: FileText },
      // Explicit grant only (no row = hidden): purchase prices, cost, margin and the money page.
      { key: "view_costs",        label: "Money — costs, purchase prices & margin (explicit grant only)", path: "/admin/inventory/money", icon: Wallet },
    ],

  },
  {
    key: "attendance",
    label: "Attendance",
    path: "/admin/attendance",
    icon: ClipboardList,
    subModules: [
      { key: "mark",    label: "Mark / edit attendance (Edit)",          path: "/admin/attendance#mark",    icon: ClipboardList },
      { key: "upload",  label: "Upload attendance sheet (Edit)",         path: "/admin/attendance#upload",  icon: FileSpreadsheet },
      { key: "submit",  label: "Submit for approval (Edit)",             path: "/admin/attendance#submit",  icon: FileText },
      { key: "approve", label: "Approve / reject attendance (Approve)",  path: "/admin/attendance#approve", icon: BadgeCheck },
      { key: "reopen",  label: "Reopen approved attendance (Approve)",   path: "/admin/attendance#reopen",  icon: ClipboardList },
      { key: "amend",   label: "Amend after payroll paid (Approve)",     path: "/admin/attendance#amend",   icon: ClipboardList },
      { key: "all_units", label: "Work on all units — otherwise only mapped units (View)", path: "/admin/attendance#all-units", icon: Building2 },
      { key: "compliance", label: "Compliance box — people over 31 duties in the window (View)", path: "/admin/attendance#compliance", icon: BadgeCheck },
    ],
  },
  {
    key: "payroll",
    label: "Payroll",
    path: "/admin/payroll",
    icon: Wallet,
    subModules: [
      { key: "submit",  label: "Submit payroll for approval (Edit)",                        path: "/admin/payroll#submit",  icon: FileText },
      { key: "approve", label: "Approve / reject payroll (Approve) — plus Workflow approvers", path: "/admin/payroll#approve", icon: BadgeCheck },
      { key: "process", label: "Process payroll & bank file (Edit) — plus Workflow processors", path: "/admin/payroll#process", icon: Wallet },
      { key: "reopen",  label: "Reopen approved payroll (Approve)",                         path: "/admin/payroll#reopen",  icon: Wallet },
      { key: "held_pay", label: "Allowance payable — bonus and other pay owed to employees later, all sites (View; Leadership only by default)", path: "/admin/payroll/held-pay", icon: Wallet },
      // Hash path on purpose (like month_check): the page checks the switch itself; a real path would shut out roles that have other payroll switches.
      { key: "owed_to_us", label: "Penalties & recoveries — uniform, advances, loans and fines employees owe, recovered from payslips (View; no row = Payroll view)", path: "/admin/payroll#owed-to-us", icon: Wallet },
    ],
  },
  {
    key: "invoice",
    label: "Invoice",
    path: "/admin/invoice",
    icon: Receipt,
    subModules: [
      { key: "finalise",     label: "Finalise invoices (Edit)",     path: "/admin/invoice#finalise",     icon: Receipt },
      { key: "upload_tally", label: "Upload Tally invoice (Edit)", path: "/admin/invoice#upload-tally", icon: FileText },
      { key: "month_check",  label: "Month-end check — attendance, payroll, invoice and the client's MIS compared (View; no row = Invoice view)", path: "/admin/invoice#month-check", icon: BadgeCheck },
    ],
  },
  {
    key: "control_center",
    label: "Control Center",
    path: "/admin/control-center",
    icon: SlidersHorizontal,
    subModules: [
      { key: "professional_tax_manager", label: "Professional Tax Manager", path: "/admin/professional-tax-manager", icon: ReceiptText },
      { key: "lwf_manager",              label: "Labour Welfare Fund",      path: "/admin/lwf-manager",              icon: HandCoins },
      { key: "duty_manager",             label: "Duty Manager",             path: "/admin/duty-manager",             icon: Clock },
      { key: "attendance_code_manager",  label: "Attendance Code Manager",  path: "/admin/attendance-code-manager",  icon: CalendarDays },
      { key: "public_holiday_manager",    label: "Public Holiday Manager",    path: "/admin/public-holiday-manager",    icon: CalendarHeart },
      { key: "service_type_manager",     label: "Service Type Manager",     path: "/admin/service-type-manager",     icon: Briefcase },
      { key: "payroll_manager",          label: "Payroll Manager",          path: "/admin/payroll-manager",          icon: CalendarRange },
      { key: "payroll_days_manager",     label: "Payroll Days Manager",     path: "/admin/payroll-days-manager",     icon: CalendarDays },
      { key: "allowance_manager",        label: "Allowance Manager",        path: "/admin/allowance-manager",        icon: Coins },
      { key: "addition_type_manager",    label: "Addition Type Manager",    path: "/admin/addition-type-manager",    icon: HandCoins },
      { key: "deduction_type_manager",   label: "Deduction Type Manager",   path: "/admin/deduction-type-manager",   icon: HandCoins },
      { key: "billing_type_manager",     label: "Billing Type Manager",     path: "/admin/billing-type-manager",     icon: Receipt },
      { key: "designation_manager",      label: "Designation Manager",      path: "/admin/designation-manager",      icon: BadgeCheck },
      { key: "department_manager",       label: "Department Manager",       path: "/admin/department-manager",       icon: BadgeCheck },
      { key: "platform_settings",        label: "Platform Settings",        path: "/admin/platform-settings",        icon: SlidersHorizontal },
      { key: "cost_component_manager",   label: "Cost Component Manager",   path: "/admin/cost-component-manager",   icon: Calculator },
      { key: "ex_service_manager",       label: "Ex-Service Manager",       path: "/admin/ex-service-manager",       icon: Shield },
      { key: "offboarding_reason_manager", label: "Offboarding Reason Manager", path: "/admin/offboarding-reason-manager", icon: LogOut },
      { key: "absence_policy", label: "Guard Absence Rules", path: "/admin/absence-policy", icon: ShieldCheck },
      { key: "esic_branch_manager",      label: "ESIC Branch Manager",      path: "/admin/esic-branch-manager",      icon: Building2 },
      { key: "invoice_numbering",        label: "Invoice Numbering",        path: "/admin/invoice-numbering",        icon: Receipt },
      { key: "mis_manager",              label: "MIS Manager",              path: "/admin/mis-manager",              icon: FileSpreadsheet },
      { key: "asset_manager",            label: "Asset Manager",            path: "/admin/asset-manager",            icon: PackageOpen },
      { key: "language_manager",         label: "Language Manager",         path: "/admin/language-manager",         icon: Languages },
      { key: "company_documents",        label: "Company Documents",        path: "/admin/company-documents",        icon: FileSignature },
      { key: "policy_manager",           label: "Policy Manager",           path: "/admin/policy-manager",           icon: FileSignature },
      { key: "roles_manager",            label: "Roles Manager",            path: "/admin/roles-manager",            icon: ShieldCheck },
      { key: "workflows",                label: "Workflow Manager",         path: "/admin/workflow-manager",         icon: Sparkles },
      { key: "system_logs",              label: "System Logs",              path: "/admin/system-logs",              icon: ClipboardList },
      { key: "migration_utility",         label: "Data Migration",           path: "/admin/migration-utility",         icon: DatabaseZap },
      { key: "org_settings",              label: "Company Settings",         path: "/admin/org-settings",              icon: Building2 },
      { key: "case_types",                label: "Case Types (Case Desk)",   path: "/admin/case-type-manager",         icon: ShieldCheck },

    ],
  },

  {
    key: "field_sense",
    label: "Radar",
    path: "/admin/field-sense",
    icon: MapPin,
    subModules: [
      { key: "dashboard",       label: "Dashboard",       path: "/admin/field-sense",          icon: LayoutDashboard },
      { key: "day_patrol",      label: "Day Patrol",      path: "/admin/field-sense/team",     icon: Users },
      { key: "expense_manager", label: "Expense Manager", path: "/admin/field-sense/expenses", icon: Wallet },
      { key: "reports",         label: "Reports",         path: "/admin/field-sense/reports",  icon: FileText },
      // Switches (no page of their own). On = the person signs in to the full map, sees everyone on duty and gets the short menu.
      { key: "control_room",    label: "Control room: opens on the full map, sees everyone on duty", path: "", icon: MapPin },
      { key: "deployments",     label: "Client requests & temporary deployments (View = see, Edit = send)", path: "/admin/field-sense/deployments", icon: Siren },
      { key: "show_drivers",    label: "Show drivers on the control room map", path: "", icon: Car },
    ],
  },
  {
    key: "notification_center",
    label: "Notification Center",
    path: "/admin/notifications",
    icon: Bell,
    subModules: [],
  },
  {
    key: "dashboard",
    label: "Dashboard",
    path: "/admin/dashboard",
    icon: LayoutDashboard,
    // Dashboard widgets. No row = visible (subject to the data module);
    // an explicit row from role/department/designation/employee decides.
    subModules: [
      { key: "w_readiness", label: "Readiness: attendance / payroll / invoices approved vs open", path: "", icon: LayoutDashboard },
      { key: "w_team_clients", label: "Team members & client attendance", path: "", icon: LayoutDashboard },
      { key: "w_open_positions", label: "Open positions (job openings for referrals)", path: "", icon: LayoutDashboard },
      { key: "w_hire_requests", label: "Request people from Recruitment (new hire, with details, or rehire) — no row = department heads only", path: "", icon: LayoutDashboard },
      { key: "w_pending_approvals", label: "Pending approvals tracker (who it waits on, nudge)", path: "", icon: LayoutDashboard },
      { key: "w_my_pending", label: "My pending: approvals, documents, tasks, claims & unread notices waiting on me", path: "", icon: LayoutDashboard },
      { key: "w_sales", label: "Sales team: pipeline, stale leads & alerts (needs Sales view-all)", path: "", icon: LayoutDashboard },
      { key: "w_sales_closing", label: "My sales: clients won or not yet, and what each deal waits on", path: "", icon: LayoutDashboard },
      { key: "w_sales_mine", label: "My sales: follow-ups due & alerts to acknowledge", path: "", icon: LayoutDashboard },
      { key: "w_team_people_only", label: "Show only own team in Live staff, birthdays & anniversaries (switch on to limit)", path: "", icon: LayoutDashboard },
      { key: "w_live_people", label: "Live now: field officers & staff", path: "", icon: LayoutDashboard },
      { key: "w_attendance_today", label: "Today’s attendance and mapped check-in locations", path: "/admin/live-staff", icon: Users },
      { key: "w_my_team", label: "My Team — department-head attendance and employee IDs", path: "/admin/dashboard", icon: Users },
      { key: "w_driver_team", label: "Transport: driver map and present / absent counts", path: "/admin/dashboard", icon: Car },
      { key: "w_orgs", label: "Organizations tile", path: "", icon: LayoutDashboard },
      { key: "w_units", label: "Clients tile", path: "", icon: LayoutDashboard },
      { key: "w_contracts", label: "Contracts tile", path: "", icon: LayoutDashboard },
      { key: "w_contract_designations", label: "Contract designation follow-up", path: "", icon: LayoutDashboard },
      { key: "w_emp", label: "Employees tile", path: "", icon: LayoutDashboard },
      { key: "w_uan", label: "UAN follow-up", path: "", icon: LayoutDashboard },
      { key: "w_veh", label: "Transport tile", path: "", icon: LayoutDashboard },
      { key: "w_transport", label: "Transport card: vehicles added / removed, insurance & PUC due, money owed to drivers", path: "", icon: Car },
      { key: "w_inv", label: "Inventory tile", path: "", icon: LayoutDashboard },
      { key: "w_inventory_summary", label: "Uniform summary card (stock, requests, low stock; value needs See costs)", path: "", icon: LayoutDashboard },
      { key: "w_att", label: "Attendance tile", path: "", icon: LayoutDashboard },
      { key: "w_pay", label: "Payroll tile", path: "", icon: LayoutDashboard },
      { key: "w_inv2", label: "Invoicing tile", path: "", icon: LayoutDashboard },
      { key: "w_onb", label: "Pending onboarding tile", path: "", icon: LayoutDashboard },
      { key: "w_tasks", label: "Tasks summary tile", path: "", icon: LayoutDashboard },
      { key: "w_cases", label: "Case Desk tile (needs Case Desk access)", path: "", icon: LayoutDashboard },
      { key: "w_fo", label: "Field officers tiles", path: "", icon: LayoutDashboard },
      { key: "w_people_insights", label: "Birthdays & anniversaries", path: "", icon: LayoutDashboard },
      { key: "w_employee_insights", label: "Employee insights", path: "", icon: LayoutDashboard },
      { key: "w_contract_portfolio", label: "Client contract portfolio", path: "", icon: LayoutDashboard },
      { key: "w_renewals", label: "Agreement renewals due (60 days)", path: "", icon: LayoutDashboard },
      { key: "w_payroll_coverage", label: "Payroll coverage", path: "", icon: LayoutDashboard },
      { key: "w_invoice_coverage", label: "Invoice coverage", path: "", icon: LayoutDashboard },
      { key: "w_profitability", label: "Profitability", path: "", icon: LayoutDashboard },
      { key: "w_invoice_payments", label: "Invoice payments & real invoice pending (needs Invoice access)", path: "", icon: LayoutDashboard },
      { key: "w_duty_shortfall", label: "Sites short on duty (10% or more below agreement)", path: "", icon: LayoutDashboard },
      { key: "w_compliance", label: "Compliance: payroll approved, government files, client files (only where switched on)", path: "", icon: LayoutDashboard },
      { key: "w_rate_revisions", label: "Rate revisions & arrears (in progress, arrears to settle)", path: "", icon: LayoutDashboard },
      { key: "w_commercial", label: "Invoice & profit figures on dashboards (Leadership only by default)", path: "", icon: LayoutDashboard },
      { key: "w_office_expenses", label: "Office expenses: stationery and pantry, bills pending", path: "", icon: LayoutDashboard },
      { key: "w_expenses", label: "Expenses: today, this month and the month report for Office and Transport (needs both modules)", path: "", icon: LayoutDashboard },
      { key: "w_team_exit", label: "Ask Recruitment to offboard a person of my own team (heads and transport managers)", path: "", icon: LayoutDashboard },
      { key: "w_id_cards", label: "ID cards ready to print (recruiter home page)", path: "", icon: LayoutDashboard },
      { key: "w_my_brief", label: "My brief: each person's own waiting work and own sites (on for everyone unless switched off)", path: "/admin/morning-brief", icon: Sunrise },
      { key: "w_morning_brief", label: "Morning brief: whole company, what is late, money stuck, who must act, early warnings (only where switched on)", path: "/admin/morning-brief", icon: Sunrise },
      { key: "w_radar", label: "Radar & visits", path: "", icon: LayoutDashboard },
      { key: "w_guards_to_talk", label: "Guards to talk to: missed checks, away from site, uniform not proper (field officer home)", path: "", icon: LayoutDashboard },
      { key: "w_fo_mapping", label: "Field officer mapping (only where explicitly allowed)", path: "", icon: LayoutDashboard },
      { key: "w_org_tree", label: "Organization tree", path: "", icon: LayoutDashboard },
    ],
  },
  {
    key: "legal_cases",
    label: "Case Desk (Legal cases)",
    path: "/admin/cases",
    icon: ShieldCheck,
    // View = see cases, Edit = add/update cases & upload documents, Delete = remove.
    subModules: [
      { key: "hearing_alerts", label: "Upcoming case date alerts (feed)", path: "/admin/cases#alerts", icon: ShieldCheck },
      // No row = anyone who can view Case Desk; an explicit row decides.
      { key: "legal_notices", label: "Legal notices", path: "/admin/cases#notices", icon: ShieldCheck },
      { key: "advocates", label: "Advocates & retainers", path: "/admin/cases#advocates", icon: ShieldCheck },
      { key: "party_history", label: "Party history search", path: "/admin/cases#party-history", icon: ShieldCheck },
      { key: "employee_summary", label: "Employee summary", path: "/admin/cases#employee-summary", icon: ShieldCheck },
    ],
  },
  {
    key: "tasks",
    label: "Tasks",
    path: "/admin/tasks",
    icon: ClipboardList,
    // Everyone can receive, comment on and complete their own tasks. No row = default:
    // create = back-office staff (not guards); view_all = none (Leadership has a role row);
    // manage = view_all holders; labels = anyone who may create. An explicit row decides.
    // Tasks are cancelled with a reason, never deleted (history stays).
    subModules: [
      { key: "create", label: "Create & assign tasks (Edit)", path: "/admin/tasks#create", icon: ClipboardList },
      { key: "view_all", label: "See everyone's tasks (View)", path: "/admin/tasks#view-all", icon: ClipboardList },
      { key: "manage", label: "Change dates / reassign / cancel / reopen others' tasks (Edit)", path: "/admin/tasks#manage", icon: ClipboardList },
      { key: "labels", label: "Add & edit task labels (Edit)", path: "/admin/tasks#labels", icon: ClipboardList },
    ],
  },
  {
    key: "approvals",
    label: "Approvals",
    path: "/admin/approvals",
    icon: BadgeCheck,
    // Approvers come from Workflow Manager steps; this switch only widens visibility.
    subModules: [
      { key: "view_all", label: "See all approval requests (View) — Leadership & Super Admin always can", path: "/admin/approvals#view-all", icon: BadgeCheck },
    ],
  },
  {
    key: "my_attendance",
    label: "My Attendance",
    path: "/admin/my-attendance",
    icon: ClipboardList,
    subModules: [],
  },
  {
    key: "profile",
    label: "Profile",
    path: "/admin/profile",
    icon: BadgeCheck,
    subModules: [],
  },
  {
    key: "rbac",
    label: "Role-Based Access Control",
    path: "/admin/rbac",
    icon: ShieldCheck,
    subModules: [],
  },
];

// Export permission: every data module gets an "export" switch (View = may
// download XLS/PDF/CSV). No explicit row = follows the module's View access.
export const EXPORT_CAPABLE_MODULES = [
  "organizations", "contracts", "sales_marketing", "recruitment", "employees", "vehicles",
  "assets", "office_expenses", "inventory", "attendance", "payroll", "invoice", "control_center", "field_sense",
];
for (const m of RBAC_MODULES) {
  if (!EXPORT_CAPABLE_MODULES.includes(m.key)) continue;
  if (m.key === "contracts") {
    m.subModules.push({
      key: "expiry_alerts",
      label: "Contract expiry alerts (View = receive 15/10/5/3/2/1-day notices)",
      path: `${m.path}#expiry-alerts`,
      icon: m.icon,
    });
  }
  if (m.key === "vehicles") {
    m.subModules.push({
      key: "expiry_alerts",
      label: "Insurance / PUC expiry alerts (View = receive 30/15/7-day notices; no row = Transport view)",
      path: `${m.path}#expiry-alerts`,
      icon: m.icon,
    });
  }
  m.subModules.push({ key: "export", label: "Export data (View = can download)", path: `${m.path}#export`, icon: m.icon });
}

/** Module whose page is at this pathname (longest prefix wins). */
export function moduleForPath(pathname: string): string | null {
  let best: { key: string; len: number } | null = null;
  for (const m of RBAC_MODULES) {
    const paths = [m.path, ...m.subModules.map((s) => s.path.split("#")[0])];
    for (const p of paths) {
      if (!p) continue;
      const base = p.replace(/\/[^/]*$/, ""); // module section, e.g. /admin/inventory
      const cands = base.split("/").length >= 3 ? [p, base] : [p];
      for (const cand of cands) {
        if ((pathname === cand || pathname.startsWith(cand + "/")) && (!best || cand.length > best.len)) {
          best = { key: m.key, len: cand.length };
        }
      }
    }
  }
  return best?.key ?? null;
}

/**
 * Access Control row that owns the page at this pathname: the sub-module whose page it is
 * (longest path wins), else the module. Action switches (paths with "#") never own a page.
 */
export function permissionTargetForPath(pathname: string): { module: string; sub: string | null } | null {
  let best: { module: string; sub: string | null; len: number } | null = null;
  const consider = (module: string, sub: string | null, path: string) => {
    if (!path || path.includes("#")) return;
    // A sub-module wins a tie with its module (same page path).
    if ((pathname === path || pathname.startsWith(path + "/")) && (!best || path.length > best.len || (sub && path.length === best.len))) {
      best = { module, sub, len: path.length };
    }
  };
  for (const m of RBAC_MODULES) {
    consider(m.key, null, m.path);
    for (const s of m.subModules) consider(m.key, s.key, s.path);
  }
  const found = best as { module: string; sub: string | null; len: number } | null;
  return found ? { module: found.module, sub: found.sub } : null;
}

export type PermissionAction = "view" | "edit" | "delete" | "approve";
export const PERMISSION_ACTIONS: PermissionAction[] = ["view", "edit", "delete", "approve"];

// Modules where the "approve" permission is meaningful. Add module keys here
// when introducing other approval-gated workflows (e.g. write-offs, payroll runs).
// Keep this list as the single source of truth — the RBAC editor reads it to
// decide which rows show the Approve checkbox, and runtime checks call
// `moduleSupportsApprove` before evaluating an approval permission.
export const APPROVE_CAPABLE_MODULES: ReadonlySet<string> = new Set(["contracts", "attendance", "payroll", "invoice", "employees", "control_center", "recruitment", "inventory"]);

export function moduleSupportsApprove(moduleKey: string): boolean {
  return APPROVE_CAPABLE_MODULES.has(moduleKey);
}
