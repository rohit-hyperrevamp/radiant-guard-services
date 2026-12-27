// Search window (⌘K / Ctrl+K): one box for sites, people, invoices, pages and actions. Only what the person can
// already open is listed: pages come from their own menu plus the pages Access Control gives them, sites and people
// from row-secured reads. Pure rules here (tests: quick-search.test.ts); reads live in quick-search-data.ts.
import { rankBySearch, searchScore } from "@/lib/search-match";

export type QuickPage = { label: string; group: string; to: string; search?: Record<string, unknown>; words?: string };
export type NavGroupLike = {
  label: string;
  to?: string;
  children?: { label: string; to: string; search?: Record<string, unknown> }[];
};

/** The Access Control checks the search window needs (useCurrentPermissions). */
export type QuickAccess = {
  can: (module: string) => boolean;
  canSub: (module: string, sub: string, action?: "view" | "edit" | "delete" | "approve") => boolean;
  canAction: (module: string, key: string, action: "view" | "edit" | "delete" | "approve") => boolean;
  canSwitch: (module: string, key: string) => boolean;
  canExplicit: (module: string, key: string) => boolean;
  /** Super Admin, or a role Access Control governance belongs to. */
  governance: boolean;
  /** The same database check the payroll tabs use for the bank file. */
  canProcessPayroll: boolean;
};

export function hrefOf(p: Pick<QuickPage, "to" | "search">): string {
  const qs = new URLSearchParams(Object.entries(p.search ?? {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString();
  return qs ? `${p.to}?${qs}` : p.to;
}

/** Every page in the person's menu, once each. */
export function pagesOf(groups: readonly NavGroupLike[], extra: readonly QuickPage[] = []): QuickPage[] {
  const out: QuickPage[] = [];
  const seen = new Set<string>();
  const add = (p: QuickPage) => {
    const key = hrefOf(p);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };
  for (const g of groups) {
    if (g.children?.length) g.children.forEach((c) => add({ label: c.label, group: g.label, to: c.to, search: c.search }));
    else if (g.to) add({ label: g.label, group: "", to: g.to });
  }
  extra.forEach(add);
  return out;
}

/** Pages reached from inside other pages (tabs, masters): each with the check its own page makes. */
export function extraPages(a: QuickAccess, modules: readonly { key: string; label: string; subModules: readonly { key: string; label: string; path: string }[] }[]): QuickPage[] {
  const out: QuickPage[] = [];
  const add = (on: boolean, label: string, group: string, to: string, words = "") => { if (on) out.push({ label, group, to, words }); };
  add(a.can("attendance"), "Attendance by employee", "Attendance", "/admin/attendance/employee", "duties one person all sites lookup combined");
  add(a.canProcessPayroll, "Bank file", "Payroll", "/admin/payroll/bank-file", "salary transfer neft payment");
  add(a.can("payroll"), "Additions", "Payroll", "/admin/additions", "incentive bonus arrears extra pay");
  add(a.can("payroll"), "Deductions", "Payroll", "/admin/deductions", "advance fine uniform loan recovery");
  add(a.can("payroll"), "Employer contributions", "Payroll", "/admin/employer-contributions", "pf esic");
  add(a.canExplicit("payroll", "held_pay"), "Allowance payable", "Payroll", "/admin/payroll/held-pay", "held pay bonus");
  add(a.canSwitch("payroll", "owed_to_us"), "Penalties & recoveries", "Payroll", "/admin/payroll/owed-to-us", "owed to us advance fine");
  add(a.canSwitch("invoice", "month_check"), "Month-end check", "Invoice", "/admin/invoice/month-check", "mis compare");
  add(true, "Approvals", "", "/admin/approvals", "approve pending waiting");
  add(true, "My profile", "", "/admin/profile", "account photo");
  add(a.can("notification_center"), "Notifications", "", "/admin/notifications", "alerts bell");
  add(a.governance, "Access Control", "Admin", "/admin/rbac", "permissions rights roles");
  add(a.governance, "Workflow Manager", "Admin", "/admin/workflow-manager", "approvers approval steps");
  for (const m of modules) {
    if (m.key !== "control_center" && m.key !== "organizations") continue;
    for (const s of m.subModules) {
      if (!s.path || s.path.includes("#") || s.path === "/admin/workflow-manager") continue;
      add(a.canSub(m.key, s.key), s.label.replace(/ \(.*\)$/, ""), m.label, s.path);
    }
  }
  return out;
}

export type QuickAction = { key: string; label: string; note: string; words: string; to?: string; search?: Record<string, unknown>; run?: "theme" | "help" };

/** Things to DO. Each opens the page's own form (the link the dashboards already use), never a second way of doing it. */
export function actionsFor(a: QuickAccess, o: { dark: boolean; fieldOfficer: boolean }): QuickAction[] {
  const out: (QuickAction & { on: boolean })[] = [
    { on: a.canSub("employees", "joiners") && a.canAction("employees", "create", "edit"), key: "add-employee", label: "Add a new employee", note: "New joiner", words: "onboard hire guard create join", to: "/admin/hr/joiners", search: { add: 1 } },
    { on: o.fieldOfficer, key: "assign-duty", label: "Send someone on duty", note: "Duties I sent", words: "assign reliever temporary post", to: "/admin/field-dashboard", search: { duties: 1 } },
    { on: a.canSub("sales_marketing", "prospects", "edit"), key: "new-prospect", label: "Add a new client or prospect", note: "Sales", words: "lead create contract deal", to: "/admin/sales/prospects", search: { new: true } },
    { on: a.canSub("inventory", "demands", "edit"), key: "ask-stock", label: "Ask for uniform stock", note: "Uniform", words: "request demand", to: "/admin/inventory/demands", search: { new: 1 } },
    { on: a.canSub("inventory", "transfers", "edit"), key: "send-stock", label: "Send uniform stock", note: "Uniform", words: "transfer branch", to: "/admin/inventory/transfers", search: { new: 1 } },
    { on: a.canSub("inventory", "purchase_orders", "edit"), key: "order-stock", label: "Order from a vendor", note: "Uniform", words: "purchase order po buy", to: "/admin/inventory/purchase-orders", search: { new: 1 } },
    { on: true, key: "theme", label: o.dark ? "Turn on light mode" : "Turn on dark mode", note: "Display", words: "theme dark light night colour", run: "theme" },
    { on: true, key: "help", label: "Ask for help", note: "Training videos", words: "how to training video guide support", run: "help" },
  ];
  return out.filter((x) => x.on).map(({ on: _on, ...x }) => x);
}

export function matchPages(pages: readonly QuickPage[], query: string, limit = 6): QuickPage[] {
  return rankBySearch(pages, query, (p) => [p.label, p.group, p.words]).slice(0, limit);
}
export function matchActions(actions: readonly QuickAction[], query: string, limit = 4): QuickAction[] {
  return rankBySearch(actions, query, (p) => [p.label, p.words, p.note]).slice(0, limit);
}

// ---------- Sites ----------
export type QuickSite = {
  id: string; code: string; name: string; alias_name?: string | null; customer_name?: string | null; customer_code?: string | null;
  location?: string | null; contract_codes?: readonly string[] | null; own_company?: boolean;
};
export const siteFields = (u: QuickSite) => [u.code, u.name, ...(u.contract_codes ?? []), u.alias_name, u.customer_code, u.customer_name, u.location];

/** Shared search rules: best match first, clients before Radiant's own offices. */
export function rankSites<T extends QuickSite>(rows: readonly T[], query: string, limit = 8): T[] {
  return rankBySearch(rows, query, siteFields, (u) => (u.own_company ? 1 : 0)).slice(0, limit);
}
/** The contract number that was typed, when a site was found by it ("CON16096" → shown on the row). */
export function contractHit(site: QuickSite, query: string): string | null {
  const q = query.trim().toLowerCase();
  if (q.length < 3 || !/\d/.test(q)) return null;
  return (site.contract_codes ?? []).find((c) => c.toLowerCase().includes(q)) ?? null;
}

/** An invoice number has a digit; plain words never ask the invoice table. Characters a filter could misread are dropped. */
export function invoiceTerm(query: string): string | null {
  const q = query.trim().toUpperCase().replace(/[%_*,()\\"\s]/g, "");
  return q.length >= 3 && q.length <= 40 && /\d/.test(q) ? q : null;
}

// ---------- Groups ----------
export type GroupKey = "sites" | "people" | "invoices" | "actions" | "pages";
const GROUP_ORDER: GroupKey[] = ["sites", "people", "invoices", "actions", "pages"];

/**
 * Usual order, except that a group holding an exact or "starts with" hit comes before groups with looser ones:
 * "payroll" opens the Payroll page first, "CLI4213" the site, an employee ID the person.
 */
export function orderGroups(query: string, fields: Record<GroupKey, Array<Array<string | null | undefined>>>): GroupKey[] {
  const tier = (k: GroupKey) => {
    const best = Math.min(...fields[k].map((f) => searchScore(query, f)));
    return best < 10 ? 0 : best < 20 ? 1 : 2;
  };
  return GROUP_ORDER.filter((k) => fields[k].length > 0)
    .map((k, i) => ({ k, i, t: tier(k) }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.k);
}

// ---------- What a site / person may show ----------
export type SiteTab = "attendance" | "employees" | "client" | "contract" | "payroll" | "invoice";
export const SITE_TAB_LABEL: Record<SiteTab, string> = { attendance: "Attendance", employees: "Employees", client: "Client", contract: "Contract", payroll: "Payroll", invoice: "Invoice" };

/** Only the switches this person may open. */
export function siteTabsFor(a: Pick<QuickAccess, "can" | "canSub">): SiteTab[] {
  const on: Record<SiteTab, boolean> = {
    attendance: a.can("attendance"),
    employees: a.can("employees") || a.can("attendance"),
    client: a.canSub("organizations", "unit_manager") || a.can("contracts"),
    contract: a.can("contracts"),
    payroll: a.can("payroll"),
    invoice: a.can("invoice"),
  };
  return (Object.keys(SITE_TAB_LABEL) as SiteTab[]).filter((t) => on[t]);
}
export const canFindPeople = (a: Pick<QuickAccess, "can">) => a.can("employees") || a.can("attendance");

// ---------- Recent and most used, on this device ----------
/**
 * Kept per device for one signed-in user: page and site names (already in the person's menu and register) and, for
 * people, ONLY the record id. The name is read again under row security when shown, so no employee detail is stored.
 */
export type UsedItem = { kind: "page" | "site" | "person"; id: string; label: string; note: string; n: number; at: number };
export const USED_KEY = "radiant.quicksearch.v2";
const OLD_KEYS = ["radiant.quicksearch.recent"];
const USED_MAX = 40;

export function recordUse(list: readonly UsedItem[], item: Pick<UsedItem, "kind" | "id" | "label" | "note">, now: number): UsedItem[] {
  const old = list.find((x) => x.kind === item.kind && x.id === item.id);
  const next: UsedItem = {
    kind: item.kind, id: item.id, n: (old?.n ?? 0) + 1, at: now,
    label: item.kind === "person" ? "" : item.label, note: item.kind === "person" ? "" : item.note,
  };
  return [next, ...list.filter((x) => x !== old)].slice(0, USED_MAX);
}
export const recentOf = (list: readonly UsedItem[], limit = 5) => [...list].sort((a, b) => b.at - a.at).slice(0, limit);
/** Opened three times or more, most often first, without repeating the recent ones. */
export function mostUsedOf(list: readonly UsedItem[], limit = 4): UsedItem[] {
  const shown = new Set(recentOf(list));
  return list.filter((x) => x.n >= 3 && !shown.has(x)).sort((a, b) => b.n - a.n || b.at - a.at).slice(0, limit);
}
/** Drops what this person may no longer open. */
export function allowedUsed(list: readonly UsedItem[], o: { pages: ReadonlySet<string>; sites: boolean; people: boolean }): UsedItem[] {
  return list.filter((x) => (x.kind === "page" ? o.pages.has(x.id) : x.kind === "site" ? o.sites : o.people));
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function readUsed(store: Store, owner: string): UsedItem[] {
  try {
    OLD_KEYS.forEach((k) => store.removeItem(k));
    const saved = JSON.parse(store.getItem(USED_KEY) ?? "null") as { owner?: string; items?: UsedItem[] } | null;
    if (!saved) return [];
    // Another person signed in on this device: theirs is wiped, never shown.
    if (saved.owner !== owner || !Array.isArray(saved.items)) { store.removeItem(USED_KEY); return []; }
    return saved.items.filter((x) => x && typeof x.id === "string" && ["page", "site", "person"].includes(x.kind));
  } catch { return []; }
}
export function writeUsed(store: Store, owner: string, items: readonly UsedItem[]): void {
  try { store.setItem(USED_KEY, JSON.stringify({ owner, items })); } catch { /* private mode or full */ }
}
export function clearUsed(store: Store): void {
  try { [USED_KEY, ...OLD_KEYS].forEach((k) => store.removeItem(k)); } catch { /* private mode */ }
}

// ---------- Site and person figures ----------
export type SiteEntry = { candidate_id: string; entry_date: string; code: string | null; ot_hours: number | string | null };
export type SiteDuties = { duties: number; present: number; ot: number; people: number; lastDay: string | null; byPerson: Map<string, { present: number; ot: number }> };
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** Duties as marked at one site (same day value as the per-guard sheet: Present value of the code + OT duties). */
export function siteDuties(rows: readonly SiteEntry[], presentOf: (code: string) => number): SiteDuties {
  const byPerson = new Map<string, { present: number; ot: number }>();
  let lastDay: string | null = null;
  for (const r of rows) {
    const code = (r.code ?? "").trim();
    const ot = Number(r.ot_hours) || 0;
    if (!code && !ot) continue;
    const p = byPerson.get(r.candidate_id) ?? { present: 0, ot: 0 };
    byPerson.set(r.candidate_id, { present: r4(p.present + (code ? presentOf(code) : 0)), ot: r4(p.ot + ot) });
    if (!lastDay || r.entry_date > lastDay) lastDay = r.entry_date;
  }
  let present = 0, ot = 0;
  for (const p of byPerson.values()) { present += p.present; ot += p.ot; }
  return { present: r4(present), ot: r4(ot), duties: r4(present + ot), people: byPerson.size, lastDay, byPerson };
}

export type PersonSite = { unitId: string; code: string; name: string; duties: number | null; regular: number; ot: number; posted: boolean };
/** Every site of one person this month: where duties are marked, then where the person is only posted. */
export function personSites(
  worked: readonly { unitId: string; code: string; name: string; duties: number; regular: number; overtime: number }[],
  posted: readonly { id: string; code: string; name: string }[],
): PersonSite[] {
  const at = new Set(posted.map((p) => p.id));
  const out: PersonSite[] = worked.map((w) => ({ unitId: w.unitId, code: w.code, name: w.name, duties: w.duties, regular: w.regular, ot: w.overtime, posted: at.has(w.unitId) }));
  out.sort((a, b) => (b.duties ?? 0) - (a.duties ?? 0) || a.code.localeCompare(b.code));
  const have = new Set(out.map((x) => x.unitId));
  for (const p of posted) if (!have.has(p.id)) out.push({ unitId: p.id, code: p.code, name: p.name, duties: null, regular: 0, ot: 0, posted: true });
  return out;
}
