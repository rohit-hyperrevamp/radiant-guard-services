/**
 * Page identity: every module gets its own colour and its own signature chart, so people
 * recognise where they are from the shape and colour alone (before reading a title).
 *
 * The admin shell writes `data-page-identity` on <main>; styles.css maps each key to
 * `--page` / `--page-soft` / `--page-strong`. PageHeader's insight band draws the signature
 * chart named here from the page's own stat values.
 */
export type SignatureViz =
  | "dots" // dot matrix (attendance)
  | "squares" // square matrix (my attendance calendar feel)
  | "people" // pill waffle (employees, hiring)
  | "waves" // layered waves (payroll, sales)
  | "iso" // pill columns, solid + striped (invoice)
  | "cubes" // segmented pill columns (inventory, assets)
  | "orbit" // concentric slit rings (organizations, clients, live staff)
  | "dial" // slit half dial (contracts)
  | "lanes" // slit lanes (vehicles, transport)
  | "ring" // segmented ring (tasks, cases)
  | "steps"; // stepped pill bars (compliance, notifications, training)

export type PageIdentity = { key: string; viz: SignatureViz };

const RULES: Array<[RegExp, PageIdentity]> = [
  [/^\/admin\/morning-brief/, { key: "tasks", viz: "ring" }],
  [/^\/admin\/my-attendance/, { key: "my-attendance", viz: "squares" }],
  [/^\/admin\/(attendance|staff-attendance|live-staff)/, { key: "attendance", viz: "dots" }],
  [/^\/admin\/(payroll|additions|deductions|employer-contributions)/, { key: "payroll", viz: "waves" }],
  [/^\/admin\/invoice/, { key: "invoice", viz: "iso" }],
  [/^\/admin\/(employees|hr|candidates|approvals|my-reportees|company-documents)/, { key: "people", viz: "people" }],
  [/^\/admin\/(organizations|customers|[a-z-]+-manager)/, { key: "org", viz: "orbit" }],
  [/^\/admin\/contracts/, { key: "contracts", viz: "dial" }],
  [/^\/admin\/(inventory|assets|my-inventory)/, { key: "inventory", viz: "cubes" }],
  [/^\/admin\/vehicles/, { key: "transport", viz: "lanes" }],
  [/^\/admin\/(tasks|cases|hearing-alerts)/, { key: "tasks", viz: "ring" }],
  [/^\/admin\/compliance/, { key: "compliance", viz: "steps" }],
  [/^\/admin\/(field-sense|field-dashboard)/, { key: "field", viz: "orbit" }],
  [/^\/admin\/(training|my-training)/, { key: "training", viz: "steps" }],
  [/^\/admin\/sales/, { key: "sales", viz: "waves" }],
  [/^\/admin\/notifications/, { key: "notifications", viz: "steps" }],
  [/^\/admin\/(profile|org-settings|platform-settings|rbac|system-)/, { key: "profile", viz: "orbit" }],
];

export function pageIdentityFor(pathname: string): PageIdentity {
  for (const [re, id] of RULES) if (re.test(pathname)) return id;
  return { key: "home", viz: "orbit" };
}
