// "What is this?" — the words behind every small "i" on a card, tile, chart and list page.
// Each text was written from the code that works the number out. If that code changes, change the
// text with it. A test makes sure every dashboard widget and every main list page has one.
import type { Why } from "@/lib/why";

export type CardHelp = {
  /** Name of the card, as people see it. */
  title: string;
  /** What it shows, in one or two short sentences. */
  shows: string;
  /** Where the number comes from. */
  from: string;
  /** Which dates and which people or sites are counted. */
  covers: string;
  /** What to do when something looks wrong. */
  fix: string;
};

const OWN_REACH = "If you look after only some sites, only those are counted.";

export const CARD_HELP = {
  /* ── Month overview ── */
  workflow: {
    title: "Workflow Breakdown",
    shows: "How far attendance, payroll and invoices have moved this period: how many client sites are done, waiting or still open.",
    from: "The status of each site's attendance sheet, payroll and invoice.",
    covers: "Client sites in the payroll window and month chosen at the top, when their contract covers that period. Radiant's own offices are left out. " + OWN_REACH,
    fix: "Open the list of the stage that is behind. A site moves on only when the stage before it is approved.",
  },
  billing_vs_payroll: {
    title: "Billing vs Payroll",
    shows: "What clients are billed and what people have earned so far, beside the full-month value of the contracts.",
    from: "Saved attendance multiplied by the contract rates. A site is added once its totals are worked out.",
    covers: "Client sites in the window and month chosen at the top, up to today. Radiant's own offices are left out.",
    fix: "If the figure looks low, check for sites with no attendance or with no rate in the contract.",
  },
  payroll_so_far: {
    title: "Payroll so far",
    shows: "Pay earned so far beside the pay planned for the full month.",
    from: "Saved attendance multiplied by the pay in each contract.",
    covers: "Client sites in the window and month chosen at the top, up to today. Radiant's own offices are left out.",
    fix: "If the figure looks low, check for sites with no attendance.",
  },
  profit_margin: {
    title: "Profit Margin",
    shows: "Out of every ₹100 billed, how much is left after pay and employer contributions. A full dial means 20% or more.",
    from: "(Invoice − pay earned − employer contributions) ÷ invoice.",
    covers: "Only client sites whose main invoice is already generated for the chosen month and window.",
    fix: "Open Client Profitability below to see which client brings it down. A dash means no invoice is generated yet.",
  },
  payroll_completion: {
    title: "Payroll Completion",
    shows: "Pay earned so far as a share of the pay planned for the full month.",
    from: "Saved attendance multiplied by the pay in each contract.",
    covers: "Client sites in the window and month chosen at the top. Radiant's own offices are left out.",
    fix: "It grows as attendance is marked. If it stays low, look for sites with no attendance.",
  },
  payroll_register: {
    title: "Payroll Register",
    shows: "How many sites have their payroll processed, approved, ready or still open.",
    from: "The payroll status of each site. Ready means attendance is approved and payroll can start.",
    covers: "Client sites in the window and month chosen at the top.",
    fix: "Open the register and start with the sites marked Ready.",
  },
  work_status: {
    title: "Work status",
    shows: "How many client sites are at each step of attendance, payroll and invoices.",
    from: "The status of each site's attendance sheet, payroll and invoice.",
    covers: "Client sites in the window and month chosen at the top, when their contract covers that period. Radiant's own offices are left out.",
    fix: "Tap a column to open its list. Sites sent back need a correction before they can move on.",
  },
  hr_month: {
    title: "This month",
    shows: "The next pay dates of clients, the PF and ESIC due date, and client details still missing.",
    from: "The pay date saved on each client. PF and ESIC are due on the 15th of the next month.",
    covers: "Active clients you can see.",
    fix: "If a pay date is missing or wrong, correct it on the client.",
  },
  stage_payroll: {
    title: "Payroll this window",
    shows: "The share of sites with payroll finished, and how many are ready or still open.",
    from: "The payroll status of each site. Ready means attendance is approved and payroll waits for you.",
    covers: "Client sites in the window and month chosen above.",
    fix: "Start with Ready. Open sites first need their attendance approved.",
  },

  /* ── Dashboard tiles and cards, one per switch in Access Control (dashboard::w_<key>) ── */
  readiness: {
    title: "Ready vs open",
    shows: "Sites where the work is done or ready, beside sites still open, for attendance, payroll and invoices.",
    from: "The status of each site's attendance sheet, payroll and invoice.",
    covers: "Client sites in the window and month chosen at the top.",
    fix: "Open sites are waiting for attendance. Get the sheet submitted and approved first.",
  },
  team_clients: {
    title: "My team and their clients",
    shows: "The people who report to you, the client sites they look after, and the latest attendance status of each site.",
    from: "The reporting manager on each employee, their site mapping, active contracts and attendance sheets.",
    covers: "Your direct team. Attendance looks back up to 120 days for the latest sheet.",
    fix: "If a person or site is missing, ask HR to correct the reporting manager or the site mapping.",
  },
  open_positions: {
    title: "Open positions",
    shows: "Jobs Radiant is hiring for now. You can refer someone you know.",
    from: "Openings that Recruitment keeps open.",
    covers: "All openings you may refer to, today.",
    fix: "If a job is already filled, tell Recruitment so they can close it.",
  },
  hire_requests: {
    title: "Request people for my team",
    shows: "Your requests for new people or for a former employee, and the stage each one is at.",
    from: "Requests sent from this card and the decisions of Recruitment.",
    covers: "Only your own requests.",
    fix: "If a request is stuck, call Recruitment. A declined request shows the reason.",
  },
  pending_approvals: {
    title: "Waiting on people",
    shows: "Offers, new joiners, rehires and other requests that wait for someone, and whose turn it is.",
    from: "Every request that is not decided yet, with the approver of its current step.",
    covers: "Leadership sees everyone's. Others see their own requests and what waits on them. Over 3 days is marked red.",
    fix: "Press Remind to send the approver a notice. You can remind once every 30 minutes.",
  },
  my_pending: {
    title: "My pending",
    shows: "Everything that waits for you: approvals, documents, tasks, claims and hand-overs.",
    from: "The same lists as the pages themselves. It refreshes every minute.",
    covers: "Only you. Unread notices are counted on their own.",
    fix: "Tap a line to open and finish it. It leaves the list when it is done.",
  },
  sales: {
    title: "Sales team",
    shows: "Open prospects, deals won this month, and prospects that need a push.",
    from: "The Prospects list. The rupee value is the monthly value the sales person expects, not a bill.",
    covers: "The whole sales team. Won counts from the 1st of this month.",
    fix: "Open Need attention: a late follow-up, a prospect gone quiet, or a client answer that is pending.",
  },
  sales_mine: {
    title: "My follow-ups today",
    shows: "Prospects you should contact today or that are already late, and alerts from leadership.",
    from: "The next follow-up date you saved on each prospect.",
    covers: "Only your own open prospects.",
    fix: "After you speak to the client, save the next follow-up date and the line goes away.",
  },
  team_people_only: {
    title: "Own team only",
    shows: "A switch, not a number. When it is on, live staff, birthdays and anniversaries show only your own team.",
    from: "Access Control, set by leadership.",
    covers: "The people who report to you.",
    fix: "If you should see more people, ask the Super Admin to change this switch.",
  },
  live_people: {
    title: "Live now",
    shows: "Field officers on duty now, and office staff who have Radiant open now.",
    from: "Today's log in without a log out for officers. An open Radiant screen for staff.",
    covers: "Right now. Staff means people who are not billed to a client.",
    fix: "If an officer is missing, check that they logged in today.",
  },
  attendance_today: {
    title: "Today's attendance",
    shows: "How many people are present today, on duty now, or not marked yet.",
    from: "Today's log in, log out and the marks on the attendance sheet.",
    covers: "Today, for the people you are allowed to see.",
    fix: "Tap a number to see the names. Not marked means no log in and no mark so far.",
  },
  my_team: {
    title: "My Team",
    shows: "Your team today: everyone, present and absent.",
    from: "Today's log in and attendance marks.",
    covers: "The department you head, and the drivers you lead.",
    fix: "If a person is missing, ask HR to check their department or reporting manager.",
  },
  driver_team: {
    title: "Drivers on the map",
    shows: "Where drivers logged in, and how many are present or not marked.",
    from: "Today's log in and the last location sent by each phone.",
    covers: "Drivers mapped to you, for the date you choose.",
    fix: "No place on the map means the phone sent no location. Ask the driver to turn location on.",
  },
  orgs: {
    title: "Organizations",
    shows: "Companies that Radiant works for. One company can have many client sites.",
    from: "The Organizations list, active ones only.",
    covers: "Right now, not the chosen month. " + OWN_REACH,
    fix: "If the count looks wrong, open the list and check who is marked active.",
  },
  units: {
    title: "Clients",
    shows: "Client sites Radiant serves now.",
    from: "Active sites that have a live contract.",
    covers: "Right now, not the chosen month. Radiant's own offices are left out. " + OWN_REACH,
    fix: "A client that is missing here has no live contract. Check it in Clients & Contracts.",
  },
  contracts: {
    title: "Contracts",
    shows: "Live contracts with clients, and how many agreements end in the next 60 days.",
    from: "Active contracts on active client sites and their end dates.",
    covers: "Right now. Agreements without an end date are not counted as ending.",
    fix: "Open the ones ending soon and renew them before the end date.",
  },
  contract_designations: {
    title: "Contract designation",
    shows: "People working in a role that their site's contract does not have. They cannot be paid or billed at the right rate.",
    from: "Each person's role compared with the roles in the site's active contract.",
    covers: "All people you can see. Overdue means it is open for more than 7 days.",
    fix: "Open the list, then change the person's role or add the role to the contract.",
  },
  emp: {
    title: "Employees",
    shows: "People working with Radiant now.",
    from: "Employees who are active and enabled, counted once per mobile number.",
    covers: "Right now, not the chosen month. People waiting to be rehired are left out. " + OWN_REACH,
    fix: "If someone has left but is still counted, finish their exit in Employees.",
  },
  uan: {
    title: "UAN follow-up",
    shows: "Employees whose PF number (UAN) is missing or not valid.",
    from: "The UAN on each employee. A valid one has 12 digits and starts with 1.",
    covers: "All active employees you can see. Overdue means more than 7 days.",
    fix: "Open the list and add the UAN. Without it PF cannot be filed for that person.",
  },
  veh: {
    title: "Transport",
    shows: "Vehicles in the register, and what was entered for fuel and running costs.",
    from: "The vehicle register and the Fuel & Expenses entries.",
    covers: "All vehicles on record. The spend is for the chosen period and includes entries that still wait for approval.",
    fix: "Open Fuel & Expenses to check an entry that looks wrong.",
  },
  transport: {
    title: "Transport",
    shows: "Vehicles added or removed, insurance and PUC that ended or end soon, and money owed to drivers.",
    from: "The vehicle, insurance, PUC and expense registers.",
    covers: "The last 30 days for vehicles, the next 30 days for papers, and all unpaid claims.",
    fix: "Renew the papers that are marked, and review the claims that wait.",
  },
  inv: {
    title: "Inventory",
    shows: "How many different products are in the uniform list.",
    from: "The Products list.",
    covers: "All products, not the number of pieces.",
    fix: "Open Stock to see the pieces in hand.",
  },
  inventory_summary: {
    title: "Uniform",
    shows: "Pieces in stock, open requests, products running low and pieces on the way.",
    from: "Stock moves made in Uniform Manager.",
    covers: "Your branches, or all of Radiant if you can see all stock. The rupee value shows only to people allowed to see costs.",
    fix: "Open Low stock and order those products.",
  },
  att: {
    title: "Attendance",
    shows: "Sheets approved, waiting for approval, sent back, and not submitted yet.",
    from: "The status of each site's attendance sheet.",
    covers: "Client sites in the chosen window and month, when their contract covers that period. Each site uses its own payroll dates.",
    fix: "Ask the field officer to submit sheets that are still open.",
  },
  pay: {
    title: "Payroll",
    shows: "Sites with payroll processed, approved, ready to process, and still open.",
    from: "The payroll status of each site. Open means the attendance is not approved yet.",
    covers: "Client sites in the chosen window and month, when their contract covers that period.",
    fix: "Process the Ready ones. For Open ones, get the attendance approved first.",
  },
  inv2: {
    title: "Invoicing",
    shows: "Sites that are invoiced, ready to invoice, and still open.",
    from: "Attendance approval and generated invoices. Invoiced means the main invoice is generated.",
    covers: "Client sites in the chosen window and month, when their contract covers that period.",
    fix: "Generate the Ready ones. Open means the attendance is not approved yet.",
  },
  onb: {
    title: "Pending onboarding",
    shows: "Selected people whose offer still waits for an approval.",
    from: "Offers in Hiring that are not decided yet.",
    covers: "All pending offers. Only people who may onboard see this tile.",
    fix: "Open the list to see whose turn it is, and send a reminder.",
  },
  tasks: {
    title: "Tasks",
    shows: "Your tasks and the tasks you gave to others: open, done, no reply yet, and overdue.",
    from: "The Tasks page.",
    covers: "All dates. Only tasks given to you or created by you.",
    fix: "Open the overdue ones first. Ask for a new date if you need more time.",
  },
  cases: {
    title: "Case Desk",
    shows: "Legal cases: all, open, in progress, with a coming date, and high priority.",
    from: "The Case Desk register.",
    covers: "All cases you are allowed to see. Upcoming means a next date is saved for a case that is not closed.",
    fix: "If a date is wrong, add the latest hearing in the case diary. Its next date is used.",
  },
  fo: {
    title: "Field officers",
    shows: "Active field officers, who is on duty now, and the sites they visited.",
    from: "Today's log in and the visits recorded in Radar.",
    covers: "Active field officers and active client sites. Sites visited today counts each site once.",
    fix: "If a visit is missing, the officer did not check in at the site.",
  },
  people_insights: {
    title: "Birthdays and anniversaries",
    shows: "Who has a birthday or a work anniversary coming up.",
    from: "Date of birth and joining date on the employee record.",
    covers: "Active people you can see, for the next 12 months. On HR and Finance dashboards, office staff only.",
    fix: "If a date is wrong or missing, correct it on the employee record.",
  },
  employee_insights: {
    title: "People",
    shows: "The workforce, new joiners, rehires and exits at a glance, with birthdays and anniversaries.",
    from: "The status, joining date and date of birth on each employee record.",
    covers: "Right now, for the people you can see. Birthdays and anniversaries look 12 months ahead.",
    fix: "Tap a number to open the list behind it.",
  },
  contract_portfolio: {
    title: "Client Contracts",
    shows: "How many contracts are active, pending, expired or inactive, and how many end soon.",
    from: "The Clients & Contracts list. It uses the same counting rule.",
    covers: "All client contracts right now. Ending soon means within 6 months. Radiant's own offices are left out.",
    fix: "Tap a figure to open the list already filtered.",
  },
  renewals: {
    title: "Agreement Renewals",
    shows: "Active contracts that end in the next 60 days and must be renewed.",
    from: "The end date of each contract.",
    covers: "From today to 60 days ahead. Agreements without an end date are left out.",
    fix: "Open the list, agree the new term with the client, and enter the new dates.",
  },
  payroll_coverage: {
    title: "Committed vs Actual Payroll",
    shows: "The pay agreed for the full month beside the pay earned so far.",
    from: "Contract strength and pay, and saved attendance.",
    covers: "Client sites in the chosen window and month. Sites still being worked out are listed apart and not added.",
    fix: "A low site usually has missing attendance or fewer guards than agreed.",
  },
  invoice_coverage: {
    title: "Committed vs Actual Invoice",
    shows: "The billing agreed for the full month beside the billing earned so far.",
    from: "Contract strength and rates, and saved attendance.",
    covers: "Client sites in the chosen window and month. Sites still being worked out are listed apart and not added.",
    fix: "A low site usually has missing attendance, fewer guards than agreed, or a role without a rate.",
  },
  profitability: {
    title: "Client Profitability",
    shows: "What is left from each client after pay and employer contributions.",
    from: "Invoice − pay earned − employer contributions. It uses today's figures, not the printed invoice.",
    covers: "Only clients whose main invoice is generated for the chosen month and window.",
    fix: "If one client is low, open its invoice and compare the duties and rates.",
  },
  invoice_payments: {
    title: "Payment and paperwork pending",
    shows: "Generated invoices that are unpaid, part paid, fully paid, or without a copy of the real invoice.",
    from: "Generated invoices and the payments entered against them.",
    covers: "All months, not only the chosen one.",
    fix: "When money comes in, enter the payment on the invoice. Attach the real invoice where it is missing.",
  },
  duty_shortfall: {
    title: "Sites short on duty",
    shows: "Client sites with 10% or more fewer duties than agreed.",
    from: "People in the contract × billing days, beside the duties billed from attendance.",
    covers: "The chosen month and window. A running period counts only the days passed so far. Sites with no attendance are listed apart.",
    fix: "Send guards to the site, or mark the attendance that is missing.",
  },
  rate_revisions: {
    title: "Rate revisions & arrears",
    shows: "New rates being agreed with clients, and arrears that still have to be billed or paid.",
    from: "Rate revisions that are not finished, and arrears that are not settled.",
    covers: "All clients and all months until they are settled.",
    fix: "Open a client and choose how to settle: a separate arrears invoice, or a line on the next invoice.",
  },
  commercial: {
    title: "Payroll, invoice & profit",
    shows: "The month and window used by the money cards below it.",
    from: "Saved totals of each site. They are worked out again after attendance, contracts or pay change.",
    covers: "Client sites in the chosen month and window. Billing and profit show only to people allowed to see them.",
    fix: "Press Refresh if you just changed something. A site that stays unavailable shows its reason.",
  },
  my_brief: {
    title: "My brief",
    shows: "Your own work for today: what waits for you, and which of your sites are late.",
    from: "Your pending list, attendance, payroll, invoices and agreement dates.",
    covers: "Only your own sites, or all clients if you work on all of them. You see only the parts you may open.",
    fix: "Start with the oldest line. Tap it to open the page.",
  },
  morning_brief: {
    title: "Morning brief",
    shows: "What is late, which money is stuck, who must act, and what may go wrong soon.",
    from: "Attendance, invoices, payments, approvals, tasks and agreement dates.",
    covers: "The whole company. Work is called late after 3 days.",
    fix: "Go to Who must act and send that person a reminder.",
  },
  radar: {
    title: "Field team live now",
    shows: "Field officers on duty, where they are, and whose phone is sending a location.",
    from: "Today's log in, site check-ins and the location sent by each phone.",
    covers: "Field officers you can see, today.",
    fix: "No signal usually means the location or the internet is off on the phone. Call the officer.",
  },
  visit_progress: {
    title: "Site visits",
    shows: "Visits that are finished, visits still going on, and the average rating from clients.",
    from: "Check-ins and check-outs that officers make at sites.",
    covers: "Field officers you can see, for the dates chosen on the card.",
    fix: "A visit that stays in progress has no check-out. Ask the officer to end it.",
  },
  client_locations: {
    title: "Client footprint",
    shows: "Where Radiant works, by city or by state.",
    from: "The city and state saved on each site.",
    covers: "Active sites, right now.",
    fix: "If a site is under the wrong city, correct the address on the client.",
  },
  officer_units: {
    title: "Field officers and their sites",
    shows: "Each field officer with the sites they look after.",
    from: "The site mapping on each field officer.",
    covers: "Active field officers, right now.",
    fix: "If a site has the wrong officer, change the mapping in Employees.",
  },
  fo_mapping: {
    title: "Deployments",
    shows: "Which field officer looks after which client site, and sites that have no officer.",
    from: "The site mapping on each field officer.",
    covers: "Active sites, right now.",
    fix: "For a site without an officer, map one in Employees.",
  },
  org_tree: {
    title: "Organizational tree",
    shows: "Who reports to whom.",
    from: "The reporting manager saved on each employee.",
    covers: "Active staff, right now.",
    fix: "If a person sits in the wrong place, ask HR to correct their reporting manager.",
  },
  document_followup: {
    title: "Documents",
    shows: "People whose documents or details are still missing, and how many are overdue.",
    from: "The document list that Recruitment keeps, compared with files and details received.",
    covers: "Active people. Pending exits are counted apart.",
    fix: "Open the list and ask for the missing papers. A rejected file still counts as missing.",
  },
} as const satisfies Record<string, CardHelp>;

export type CardKey = keyof typeof CARD_HELP;

/** The "i" at the top of a list page explains its whole band of figures. Keyed by address. */
export const PAGE_HELP: Record<string, CardHelp> = {
  /* Clients and contracts */
  "/admin/customers/customer-manager": {
    title: "Organizations",
    shows: "Parent companies. Each one has one or more client sites.",
    from: "The organizations saved here.",
    covers: "The Active tab counts live companies. Inactive ones are kept for the record.",
    fix: "If a company is here twice, keep one and move its sites under it.",
  },
  "/admin/customers/unit-manager": {
    title: "Clients",
    shows: "Client sites: the places where our people work and that we bill.",
    from: "The sites saved here. Active is the status on the site itself.",
    covers: "All sites you can see, today. The dashboard counts fewer, because there a site also needs a live contract.",
    fix: "Open the site and press Edit to correct its details.",
  },
  "/admin/customers/branch-manager": {
    title: "Branches",
    shows: "Radiant branches and the states that belong to them.",
    from: "The branches saved here.",
    covers: "All branches. States available means no branch uses that state yet.",
    fix: "Edit the branch to change its states.",
  },
  "/admin/customers/state-manager": {
    title: "States",
    shows: "States used in Radiant, and which ones belong to a branch.",
    from: "The states saved here and the branch mapping.",
    covers: "Available means no branch uses that state yet.",
    fix: "Map a state to a branch in Branch Manager.",
  },
  "/admin/contracts/client-contracts": {
    title: "Clients & Contracts",
    shows: "Every client contract with its roles, rates and dates, by status.",
    from: "Contracts saved here. Active means approved and live.",
    covers: "All contracts and drafts, today. An active contract past its end date stays active until it is renewed or closed.",
    fix: "Open the contract to see its rates. If you cannot edit, press Edit to ask leadership.",
  },
  "/admin/sales/clients": {
    title: "Clients",
    shows: "Client sites, the strength agreed with them, and agreements that end in 60 days.",
    from: "Active contracts. People deployed is the agreed number, not today's attendance.",
    covers: "All client sites, today.",
    fix: "To change a rate or a role, open the client and press Edit. Leadership allows it first.",
  },
  "/admin/sales/prospects": {
    title: "Prospects",
    shows: "Companies the sales team is talking to, their monthly value, and deals won this month.",
    from: "Prospects saved here. The value is what the sales person expects.",
    covers: "Your own prospects, or everyone's if you may see the whole team.",
    fix: "Need attention means a late follow-up or no news for some time. Contact the client and save the next date.",
  },
  "/admin/sales/dashboard": {
    title: "Sales Dashboard",
    shows: "How prospects move from first talk to a won deal, and how each sales person is doing.",
    from: "Prospects, proposals and calls saved in Sales.",
    covers: "Won, lost and calls are for this month. The stages show all open prospects.",
    fix: "If a number looks low, check that the prospect was moved to the right stage.",
  },

  /* Month work */
  "/admin/attendance": {
    title: "Attendance",
    shows: "One sheet for each client site: open, submitted or approved.",
    from: "The attendance sheets of the chosen payroll window.",
    covers: "Sites whose contract covers the period. " + OWN_REACH,
    fix: "Open a site to mark or correct its sheet. After approval, ask to reopen it.",
  },
  "/admin/payroll": {
    title: "Payroll",
    shows: "One payroll for each client site: open, ready, approved or processed.",
    from: "Approved attendance and the salary part of the contract.",
    covers: "Sites whose contract covers the chosen window and month.",
    fix: "Open means the attendance is not approved. A blocked site shows its reason when you open it.",
  },
  "/admin/invoice": {
    title: "Invoice",
    shows: "One invoice for each client site: open, ready, in progress or processed.",
    from: "Attendance and the billing part of the contract. Amounts always follow today's data.",
    covers: "Sites whose contract covers the chosen window and month.",
    fix: "If an amount looks wrong, open the site and compare its duties and rates.",
  },
  "/admin/invoice/month-check": {
    title: "Month-end check",
    shows: "Attendance, payroll, invoice and the client's own file side by side, with every difference.",
    from: "The same calculations as the payroll and invoice pages.",
    covers: "Clients in the month you choose. Values are before GST.",
    fix: "Open a client to see the reason and the page where it can be corrected.",
  },
  "/admin/payroll/bank-file": {
    title: "Bank file",
    shows: "Pay that is ready to send to the bank, client by client.",
    from: "Processed payroll, less what was already paid.",
    covers: "The month you choose. A client appears as ready only after its payroll is processed.",
    fix: "If a person is missing, check their bank details and that their payroll is processed.",
  },
  "/admin/payroll/held-pay": {
    title: "Allowance payable",
    shows: "Money Radiant keeps for employees and pays later, such as a yearly bonus.",
    from: "The part set aside in every processed payslip, less what was already paid.",
    covers: "All sites and all open pay cycles. People who left are marked for their final settlement.",
    fix: "If a line looks wrong, open the payslip of the month where it was set aside.",
  },
  "/admin/payroll/owed-to-us": {
    title: "Penalties & recoveries",
    shows: "Money employees owe Radiant: uniform, advances, loans and fines.",
    from: "Deductions entered, less what payslips have already taken.",
    covers: "All open amounts, for the people you can see.",
    fix: "If an amount is wrong, correct the entry in Deductions.",
  },
  "/admin/additions": {
    title: "Additions",
    shows: "Extra pay for employees, such as an incentive or an allowance.",
    from: "Entries made here. They are paid with the payroll of their month.",
    covers: "All entries, by status. The list opens on the active ones.",
    fix: "Correct an entry before that month's payroll is processed. A processed payslip does not change.",
  },
  "/admin/deductions": {
    title: "Deductions",
    shows: "Money to be taken from pay, by type.",
    from: "Entries made here, and lines written when payroll is processed.",
    covers: "Entries dated in the month you choose, and one site if you pick a site.",
    fix: "To see what is still to be recovered, open Penalties & recoveries.",
  },
  "/admin/employer-contributions": {
    title: "Employer Contributions",
    shows: "What Radiant pays on top of salary, such as PF and ESIC.",
    from: "Saved when payroll is processed.",
    covers: "Only processed payrolls that match the filters.",
    fix: "If a site is missing, its payroll is not processed yet.",
  },
  "/admin/compliance": {
    title: "Compliance",
    shows: "The month's PF, ESIC, professional tax and labour welfare work, with due dates and files.",
    from: "Processed payslips of the month.",
    covers: "Payroll periods that end in the chosen month. Open payrolls are not in the amounts yet.",
    fix: "Process the open payrolls first, then make the files.",
  },

  /* People */
  "/admin/employees": {
    title: "Employees",
    shows: "Everyone employed by Radiant, active and inactive.",
    from: "Employee records. Billable people work at a client; non-billable people work for Radiant.",
    covers: "The people you can see, today.",
    fix: "Open a person to check the record. Changes to bank or ID details need an approval.",
  },
  "/admin/hr/joiners": {
    title: "New joiners & rehire",
    shows: "People being added: pending, saved as a draft, or sent back.",
    from: "Joining forms filled by field officers and HR.",
    covers: "Only people who are not employees yet, and rehires.",
    fix: "Sent back means something is missing. Read the note, correct it and submit again.",
  },
  "/admin/hr/recruitment/dashboard": {
    title: "Hiring overview",
    shows: "Openings, applicants at each stage, joiners and coming interviews.",
    from: "Openings, applicants and interviews saved in Hiring.",
    covers: "Closure rate is for this month. The stages count applicants still in progress.",
    fix: "If a stage looks full, open Applicants and move or close the old ones.",
  },
  "/admin/hr/recruitment/openings": {
    title: "Openings",
    shows: "Jobs set up for hiring, by status.",
    from: "Openings saved here or accepted from a department's request.",
    covers: "All openings, any date.",
    fix: "Close an opening when it is filled, so people stop referring for it.",
  },
  "/admin/hr/recruitment/candidates": {
    title: "Applicants",
    shows: "Everyone who applied or was referred, and their stage.",
    from: "Applicants saved in Hiring.",
    covers: "All applicants on file, any date.",
    fix: "Open an applicant to plan the next interview or to close them with a reason.",
  },
  "/admin/hr/recruitment/interviews": {
    title: "My Interviews",
    shows: "Interviews given to you: upcoming, completed and rejected.",
    from: "Interview rounds where you are the interviewer.",
    covers: "Only yours, any date.",
    fix: "After the interview, save the result so the applicant can move on.",
  },
  "/admin/hr/recruitment/onboarding": {
    title: "Offer approvals",
    shows: "Offers that wait for approval, and whose turn it is.",
    from: "Offers sent from Hiring and the steps set in Workflow Manager.",
    covers: "All offers not decided yet.",
    fix: "No approver set means the step has nobody. Ask the Super Admin to set one.",
  },
  "/admin/hr/recruitment/documents": {
    title: "Joining & exit documents",
    shows: "People with papers or details still missing.",
    from: "The list of documents Radiant asks for, compared with what was received.",
    covers: "Active people, or people leaving if you choose exits.",
    fix: "Ask the person to upload it from their phone. A rejected file counts as missing.",
  },
  "/admin/live-staff": {
    title: "Staff Attendance",
    shows: "Who is present, late, or not in yet.",
    from: "Log in and log out from the phone or computer.",
    covers: "The day you choose, for the people you can see. Late follows the office hours of each role.",
    fix: "If someone forgot to log in, their manager can correct the attendance sheet.",
  },
  "/admin/my-attendance": {
    title: "My Attendance",
    shows: "Your own present, absent and leave days, and overtime.",
    from: "Your log in and log out, and the marks on the attendance sheet.",
    covers: "Only you, for the month you choose.",
    fix: "If a day is wrong, tell your field officer or manager. Only they can correct the sheet.",
  },
  "/admin/approvals": {
    title: "Approvals",
    shows: "Requests by status: waiting, approved and rejected.",
    from: "Requests sent for approval anywhere in Radiant.",
    covers: "The latest 500 requests you are allowed to see.",
    fix: "Open Waiting for me to decide yours. Use Remind for the others.",
  },
  "/admin/tasks": {
    title: "Tasks",
    shows: "Work given to you and work you gave to others.",
    from: "Tasks created here.",
    covers: "All dates. Overdue means the due date has passed and it is not done.",
    fix: "If you need more time, ask for a new date and write the reason.",
  },
  "/admin/cases": {
    title: "Case Desk",
    shows: "Legal cases, notices and advocates.",
    from: "Cases and notices saved here.",
    covers: "All cases you may see. Needs next date means an open case has no coming date.",
    fix: "Add the last hearing in the case diary with its next date.",
  },
  "/admin/notifications": {
    title: "Notifications",
    shows: "Your notices: new, important and done.",
    from: "Notices Radiant sends to you when something needs you or has changed.",
    covers: "Only you, for the last 60 days.",
    fix: "Open a notice to go to the page it is about.",
  },
  "/admin/my-training": {
    title: "Training",
    shows: "Videos and guides you can open.",
    from: "Training files added by the office.",
    covers: "All files made for your role.",
    fix: "Use the ? button if you cannot find a guide.",
  },
  "/admin/my-inventory": {
    title: "My Uniform",
    shows: "Uniform pieces with you, hand-overs that wait for your code, and your requests.",
    from: "Hand-overs you confirmed with your code.",
    covers: "Only you, today.",
    fix: "If a piece is wrong, tell your field officer before you give the code.",
  },

  /* Field work */
  "/admin/field-sense/team": {
    title: "Day Patrol",
    shows: "What each field officer is doing: on duty, in a meeting, travelling, or duty ended.",
    from: "Log in, site check-ins and the location from their phones.",
    covers: "The date and state you choose, for the officers you can see.",
    fix: "Duty not ended means there is no log out. Ask the officer to log out.",
  },
  "/admin/field-sense/expenses": {
    title: "Field distance",
    shows: "Kilometres travelled by each field officer.",
    from: "Log in, site check-ins and the location points sent by their phones.",
    covers: "The dates you choose.",
    fix: "If the distance is too low, the phone's location was off for part of the day.",
  },
  "/admin/field-sense/reports": {
    title: "Visit reports",
    shows: "Site visits: finished and still in progress.",
    from: "Check-ins and check-outs made at sites.",
    covers: "The dates you choose, for the officers you can see.",
    fix: "A visit in progress has no check-out. Ask the officer to end it.",
  },
  "/admin/field-sense/presence-checks": {
    title: "Presence checks",
    shows: "Surprise checks sent to guards: answered on site, answered elsewhere, or missed.",
    from: "The guard's selfie and location when the phone rings.",
    covers: "The dates you choose, for the sites you can see.",
    fix: "For a missed check, call the guard first. The phone may have been off.",
  },

  /* Transport */
  "/admin/vehicles": {
    title: "Transport",
    shows: "Vehicles ready for the road, papers that need renewal, and this month's spend.",
    from: "The vehicle, insurance, PUC, service and expense registers.",
    covers: "Vehicles in use today. Spend is for this month.",
    fix: "Open the vehicle under Needs attention and add the renewed paper.",
  },
  "/admin/vehicles/trips": {
    title: "Trips",
    shows: "Trips booked for drivers: today, waiting for the driver, on the way, or declined.",
    from: "Trips saved here and the driver's answer on the phone.",
    covers: "Today counts today's trips without the cancelled ones. The others count the dates shown.",
    fix: "A declined trip needs another driver. Open it and reassign.",
  },
  "/admin/vehicles/expense-manager": {
    title: "Fuel & Expenses",
    shows: "Claims to review, money owed to drivers, and spend in the chosen period.",
    from: "Expenses sent by drivers and field officers with their proof photos.",
    covers: "To review and Owed count all dates. Spend and Paid back count the chosen period.",
    fix: "Open a claim, check its photos, then approve or reject it.",
  },
  "/admin/vehicles/inventory": {
    title: "Vehicles",
    shows: "All vehicles, those in use, and those removed from use.",
    from: "The vehicle register.",
    covers: "Today. A removed vehicle stays here so its history is kept.",
    fix: "Open the vehicle to correct its details or papers.",
  },
  "/admin/vehicles/drivers": {
    title: "Drivers",
    shows: "Drivers, who is present, who is on a trip, and money owed to them.",
    from: "Employees with the driver role, today's log in, trips and approved expenses.",
    covers: "Today. Money owed counts all dates.",
    fix: "If a driver is missing, ask HR to check their designation.",
  },
  "/admin/vehicles/fastags": {
    title: "FASTag",
    shows: "Tags, tags with a low balance, recharge requests and expired tags.",
    from: "The balance and dates saved here. It is not read live from the bank.",
    covers: "All tags, today.",
    fix: "Recharge the low ones and enter the new balance.",
  },
  "/admin/vehicles/insurances": {
    title: "Insurance",
    shows: "Insurance policies: active, ending in 60 days, and expired.",
    from: "The end date on each policy.",
    covers: "All policies saved, today. Old policies of a renewed vehicle still count as expired.",
    fix: "Renew the policy, then add the new one with its paper.",
  },
  "/admin/vehicles/pucs": {
    title: "PUC",
    shows: "Pollution certificates: active, ending in 60 days, and expired.",
    from: "The end date on each certificate.",
    covers: "All certificates saved, today. Old ones of a renewed vehicle still count as expired.",
    fix: "Get a new certificate and add it here.",
  },
  "/admin/vehicles/service-manager": {
    title: "Service History",
    shows: "Vehicles due for service, and services done this month with their cost.",
    from: "Service records and the latest meter reading.",
    covers: "Done and cost are for this month. Due is as of today.",
    fix: "After a service, add it here with the bill and a photo of the meter.",
  },

  /* Assets */
  "/admin/assets/inventory": {
    title: "Asset Inventory",
    shows: "Company properties, their value, loans still to pay, and spend this year.",
    from: "Properties, loans and expenses saved in Assets.",
    covers: "Properties in use. Spend counts from 1 April.",
    fix: "Open a property to correct its value or papers.",
  },
  "/admin/assets/loan-manager": {
    title: "Loan Manager",
    shows: "Property loans, monthly EMI, and EMIs due in 7 days.",
    from: "Loans and the payments recorded here.",
    covers: "Running loans, today.",
    fix: "After paying an EMI, record it here so the balance goes down.",
  },
  "/admin/assets/expense-manager": {
    title: "Asset Expenses",
    shows: "Money spent on properties this month and this year.",
    from: "Expenses saved here.",
    covers: "The year counts from 1 April.",
    fix: "Add the receipt to entries counted under No receipt.",
  },
  "/admin/asset-manager": {
    title: "Asset Manager",
    shows: "Items such as laptops and phones, who holds them, and items still with people who left.",
    from: "Hand-overs and returns recorded here.",
    covers: "All items, today.",
    fix: "For items with leavers, record the return or the loss in their exit.",
  },

  /* Uniform */
  "/admin/inventory/items": {
    title: "Products",
    shows: "Uniform products and their groups.",
    from: "The products saved here.",
    covers: "All products. This is not the number of pieces in stock.",
    fix: "Open Stock to see the pieces in hand.",
  },
  "/admin/inventory/vendors": {
    title: "Vendors",
    shows: "Companies we buy uniform from.",
    from: "The vendors saved here.",
    covers: "All vendors. Products with prices shows only to people allowed to see costs.",
    fix: "Edit the vendor to correct its details.",
  },
  "/admin/inventory/warehouses": {
    title: "Warehouses",
    shows: "Places where uniform is stored.",
    from: "The warehouses saved here.",
    covers: "All warehouses, in use and switched off.",
    fix: "Move the stock out before you switch a warehouse off.",
  },
  "/admin/inventory/purchase-orders": {
    title: "Purchase orders",
    shows: "Orders to vendors: waiting for approval, waiting for delivery, and delivered.",
    from: "Orders made here and the deliveries received against them.",
    covers: "All orders, any date.",
    fix: "When goods arrive, record the delivery on the order.",
  },
  "/admin/inventory/demands": {
    title: "Requests",
    shows: "Uniform asked for by guards, officers and branches.",
    from: "Requests sent in Radiant. Each goes one level up until someone has the stock.",
    covers: "Requests you can see. Done counts this month only.",
    fix: "Waiting with me is your turn. Send the uniform or pass the request up.",
  },
  "/admin/inventory/goods-receipts": {
    title: "Deliveries",
    shows: "Uniform received from vendors, pieces accepted, and pieces sent back.",
    from: "Deliveries recorded against purchase orders.",
    covers: "All deliveries on record.",
    fix: "Record damaged pieces as rejected, so they are not added to the stock.",
  },
  "/admin/inventory/transfers": {
    title: "Transfers",
    shows: "Uniform sent from one place to another: on the way, received, or partly refused.",
    from: "Transfers made here and the receiver's answer.",
    covers: "The latest 300 transfers. Received counts this month.",
    fix: "If it stays On the way, ask the receiver to count the pieces and accept.",
  },
  "/admin/inventory/issuances": {
    title: "Give to guard",
    shows: "Uniform hand-overs: waiting for the guard's code, and done.",
    from: "Hand-overs you start here. They finish only when the guard's code is typed in.",
    covers: "Recent hand-overs you can see.",
    fix: "Ask the guard to open My Uniform and tap Show my code.",
  },
  "/admin/inventory/collections": {
    title: "Collections",
    shows: "Guards who hold uniform, and leavers who must give it back.",
    from: "Pieces handed over and not returned.",
    covers: "Guards you can collect from, today.",
    fix: "Collect the pieces and record the return. What is not returned stays against the person.",
  },
  "/admin/inventory/stock": {
    title: "Stock",
    shows: "Pieces in hand, who holds them, and products running low at HQ.",
    from: "All stock moves added up.",
    covers: "Right now, for the places you can see.",
    fix: "If the count does not match the shelf, check Who got what for that place.",
  },
  "/admin/inventory/stock-ledger": {
    title: "Who got what",
    shows: "Every move of uniform, with pieces received, given and still in hand.",
    from: "Purchases, transfers, hand-overs and returns.",
    covers: "Received and given count the chosen dates. Holding now is as of today.",
    fix: "Choose the place or person to follow one item.",
  },
  "/admin/inventory/distribution": {
    title: "State-wise distribution",
    shows: "Uniform sent to branches, given to officers and received by guards, state by state.",
    from: "Transfers and hand-overs. Received means the guard confirmed with a code.",
    covers: "The dates you choose. A guard is counted under the branch of the person who gave the uniform.",
    fix: "Open a state to see the guards who have no uniform yet.",
  },
  "/admin/inventory/rate-cards": {
    title: "Vendor price lists",
    shows: "Prices agreed with vendors.",
    from: "Prices saved here.",
    covers: "Active prices only. Only people allowed to see costs can open this page.",
    fix: "Add a price for products that have none, so orders fill in on their own.",
  },
  "/admin/inventory/caps": {
    title: "Uniform Cap",
    shows: "Branches and field officers with a limit on pieces, and who has reached it.",
    from: "The limits set here and the pieces they hold now.",
    covers: "Right now.",
    fix: "When a limit is reached, give the pieces out or send them back.",
  },
  "/admin/inventory/money": {
    title: "Money",
    shows: "What uniform cost, what staff were charged, and what is left.",
    from: "Deliveries, hand-overs and the transport and other costs entered.",
    covers: "The dates you choose. Only people allowed to see costs can open this page.",
    fix: "If the profit looks too high, check that transport and other costs are entered.",
  },

  /* Control */
  "/admin/control-center": {
    title: "Control Center",
    shows: "The settings you are allowed to open, by section.",
    from: "Your access.",
    covers: "Only the settings switched on for you.",
    fix: "If a setting is missing, ask the Super Admin for access.",
  },
  "/admin/esic-branch-manager": {
    title: "ESIC Branches",
    shows: "ESIC branches that clients can be linked to.",
    from: "The branches saved here.",
    covers: "All of them, in use and switched off.",
    fix: "If a client has no ESIC branch, choose one on the client.",
  },
  "/admin/system-logs": {
    title: "System Logs",
    shows: "Who did what in Radiant, and whether it worked.",
    from: "Radiant writes a line for each important action.",
    covers: "The dates you choose, up to the latest 1,000 lines.",
    fix: "Search by person or page to find one action.",
  },
};

/** Text for a list page, or null (no "i" is drawn). Sub-pages without their own text get none. */
export function pageHelp(pathname: string): CardHelp | null {
  return PAGE_HELP[pathname.replace(/\/+$/, "")] ?? null;
}

/** Dashboard tile key ("contract-designations", "fo-live") → its text. */
export function tileHelpKey(key: string): CardKey | undefined {
  if (key === "docs") return "document_followup";
  if (["fo-live", "sites-today", "most-visited", "least-visited"].includes(key)) return "fo";
  const k = key.replace(/-/g, "_");
  return k in CARD_HELP ? (k as CardKey) : undefined;
}

/** The same shape every reason pop-up uses, so there is one look for "!" and "i". */
export function helpAsWhy(h: CardHelp): Why {
  return {
    title: h.title,
    why: h.shows,
    facts: [
      { label: "Where it comes from", text: h.from },
      { label: "What it counts", text: h.covers },
    ],
    fix: h.fix,
    fixLabel: "If it looks wrong",
    tone: "info",
  };
}
