import { describe, expect, it } from "vitest";
import {
  actionsFor, allowedUsed, clearUsed, contractHit, extraPages, invoiceTerm, matchActions, matchPages, mostUsedOf, orderGroups, pagesOf, personSites,
  rankSites, readUsed, recentOf, recordUse, siteDuties, siteTabsFor, USED_KEY, writeUsed, type QuickAccess, type QuickSite, type UsedItem,
} from "./quick-search";

const groups = [
  { label: "Dashboard", to: "/d" },
  { label: "Payroll", to: "/p", children: [{ label: "Payroll register", to: "/p" }, { label: "Allowance payable", to: "/p/held" }] },
  { label: "Again", to: "/d" },
];
/** Access with only these modules / switches on. */
const access = (modules: string[], subs: string[] = [], more: Partial<QuickAccess> = {}): QuickAccess => ({
  can: (m) => modules.includes(m), canSub: (m, s) => subs.includes(`${m}.${s}`), canAction: (m, s) => subs.includes(`${m}.${s}`),
  canSwitch: (m, s) => modules.includes(m) || subs.includes(`${m}.${s}`), canExplicit: (m, s) => subs.includes(`${m}.${s}`),
  governance: false, canProcessPayroll: false, ...more,
});
const site = (id: string, code: string, name: string, more: Partial<QuickSite> = {}): QuickSite => ({ id, code, name, ...more });
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

describe("pages and actions", () => {
  it("lists each page of the menu once, extra pages after", () => {
    expect(pagesOf(groups, [{ label: "Dup", group: "", to: "/p/held" }, { label: "New", group: "", to: "/n" }]).map((p) => p.to)).toEqual(["/d", "/p", "/p/held", "/n"]);
  });
  it("finds a page by its own name, its menu or everyday words", () => {
    const pages = pagesOf(groups, [{ label: "Penalties & recoveries", group: "Payroll", to: "/o", words: "advance fine" }]);
    expect(matchPages(pages, "payable")[0].to).toBe("/p/held");
    expect(matchPages(pages, "payroll").map((p) => p.to)).toContain("/p/held");
    expect(matchPages(pages, "advance")[0].to).toBe("/o");
    expect(matchPages(pages, "zzz")).toEqual([]);
  });
  it("offers only pages the person may open", () => {
    const modules = [{ key: "control_center", label: "Control Center", subModules: [{ key: "states", label: "States", path: "/s" }, { key: "sw", label: "Switch", path: "/s#x" }] }];
    const to = (a: QuickAccess) => extraPages(a, modules).map((p) => p.to);
    expect(to(access([]))).toEqual(["/admin/approvals", "/admin/profile"]);
    expect(to(access(["payroll"]))).toContain("/admin/additions");
    expect(to(access(["payroll"]))).not.toContain("/admin/payroll/held-pay");
    expect(to(access(["payroll"]))).not.toContain("/admin/payroll/bank-file");
    expect(to(access([], ["control_center.states"]))).toContain("/s");
    expect(to(access([], ["control_center.sw"]))).not.toContain("/s#x");
    expect(to(access(["payroll"]))).not.toContain("/admin/rbac");
    expect(to(access([], [], { governance: true }))).toContain("/admin/rbac");
  });
  it("offers only actions the person may do", () => {
    const keys = (a: QuickAccess, fieldOfficer = false) => actionsFor(a, { dark: false, fieldOfficer }).map((x) => x.key);
    expect(keys(access([]))).toEqual(["theme", "help"]);
    expect(keys(access([], ["employees.joiners"]))).not.toContain("add-employee");
    expect(keys(access([], ["employees.joiners", "employees.create"]))).toContain("add-employee");
    expect(keys(access([]), true)).toContain("assign-duty");
    expect(matchActions(actionsFor(access([], ["employees.joiners", "employees.create"]), { dark: true, fieldOfficer: false }), "hire")[0].key).toBe("add-employee");
  });
});

describe("sites", () => {
  const rows = [
    site("a", "CLI10", "Test Bank Pune", { customer_name: "Test Bank" }), site("b", "CLI100", "Alpha Works", { location: "Akola", contract_codes: ["CON555"] }),
    site("c", "CLI7", "Akola Mill"), site("o", "UN1", "Akola Office", { own_company: true }),
  ];
  it("exact code first, sites in the exact place typed next, name before place, own offices last", () => {
    expect(rankSites(rows, "CLI10")[0].id).toBe("a");
    expect(rankSites(rows, "akola").map((r) => r.id)).toEqual(["b", "c", "o"]);
    expect(rankSites(rows, "akol").map((r) => r.id)).toEqual(["c", "b", "o"]);
    expect(rankSites(rows, "pune bank").map((r) => r.id)).toEqual(["a"]);
  });
  it("finds a site by its contract number and says so", () => {
    expect(rankSites(rows, "con555").map((r) => r.id)).toEqual(["b"]);
    expect(contractHit(rows[1], "con555")).toBe("CON555");
    expect(contractHit(rows[1], "akola")).toBeNull();
  });
  it("shows only the switches the person may open", () => {
    expect(siteTabsFor(access([]))).toEqual([]);
    expect(siteTabsFor(access(["attendance"]))).toEqual(["attendance", "employees"]);
    expect(siteTabsFor(access(["contracts"]))).toEqual(["client", "contract"]);
    expect(siteTabsFor(access(["payroll"]))).not.toContain("invoice");
  });
});

describe("invoice numbers", () => {
  it("asks only for something that can be a number, with filter characters removed", () => {
    expect(invoiceTerm("mh-dec26")).toBe("MH-DEC26");
    expect(invoiceTerm("akola")).toBeNull();
    expect(invoiceTerm("12")).toBeNull();
    expect(invoiceTerm("a%1_2,(3)")).toBe("A123");
  });
});

describe("group order", () => {
  const none = { sites: [], people: [], invoices: [], actions: [], pages: [] };
  it("puts the group with the best hit first and drops empty ones", () => {
    expect(orderGroups("payroll", { ...none, sites: [["CLI1", "North payroll yard"]], pages: [["Payroll"]] })).toEqual(["pages", "sites"]);
    expect(orderGroups("cli1", { ...none, sites: [["CLI1", "X"]], pages: [["Clients cli1 list"]] })).toEqual(["sites", "pages"]);
  });
  it("keeps the usual order when all are equally good", () => {
    expect(orderGroups("ab", { ...none, pages: [["ab"]], people: [["ab"]], sites: [["ab"]] })).toEqual(["sites", "people", "pages"]);
  });
});

describe("recent and most used", () => {
  const page = (id: string) => ({ kind: "page" as const, id, label: id, note: "" });
  it("newest first, no repeats, counted", () => {
    let list: UsedItem[] = [];
    ["/a", "/b", "/a"].forEach((id, i) => { list = recordUse(list, page(id), i); });
    expect(recentOf(list).map((x) => [x.id, x.n])).toEqual([["/a", 2], ["/b", 1]]);
  });
  it("most used needs three openings and never repeats a recent one", () => {
    let list: UsedItem[] = [];
    for (let i = 0; i < 3; i++) list = recordUse(list, page("/often"), i);
    expect(mostUsedOf(list)).toEqual([]);
    for (let i = 0; i < 5; i++) list = recordUse(list, page(`/x${i}`), 10 + i);
    expect(mostUsedOf(list).map((x) => x.id)).toEqual(["/often"]);
  });
  it("stores a person as an id only", () => {
    const [x] = recordUse([], { kind: "person", id: "p1", label: "Some Name", note: "50001" }, 1);
    expect(x).toMatchObject({ id: "p1", label: "", note: "" });
  });
  it("another user's list is wiped, never shown", () => {
    const s = memory();
    writeUsed(s, "one", recordUse([], page("/a"), 1));
    expect(readUsed(s, "one")).toHaveLength(1);
    expect(readUsed(s, "two")).toEqual([]);
    expect(s.m.has(USED_KEY)).toBe(false);
    writeUsed(s, "one", recordUse([], page("/a"), 1));
    clearUsed(s);
    expect(readUsed(s, "one")).toEqual([]);
  });
  it("survives broken storage and removes the old list", () => {
    const s = memory();
    s.setItem(USED_KEY, "{bad");
    s.setItem("radiant.quicksearch.recent", "[]");
    expect(readUsed(s, "one")).toEqual([]);
    expect(s.m.has("radiant.quicksearch.recent")).toBe(false);
  });
  it("drops what may no longer be opened", () => {
    const list = [recordUse([], page("/a"), 1)[0], recordUse([], page("/gone"), 1)[0], recordUse([], { kind: "person", id: "p", label: "", note: "" }, 1)[0]];
    expect(allowedUsed(list, { pages: new Set(["/a"]), sites: true, people: false }).map((x) => x.id)).toEqual(["/a"]);
  });
});

describe("figures", () => {
  it("adds duties as marked, half days and OT included, blanks skipped", () => {
    const e = (candidate_id: string, entry_date: string, code: string | null, ot_hours: number | string | null) => ({ candidate_id, entry_date, code, ot_hours });
    const d = siteDuties([e("a", "2026-12-01", "P", 0), e("a", "2026-12-02", "HD", "1"), e("b", "2026-12-03", "A", 0), e("c", "2026-12-04", "", 0)], (c) => (c === "P" ? 1 : c === "HD" ? 0.5 : 0));
    expect(d).toMatchObject({ duties: 2.5, present: 1.5, ot: 1, people: 2, lastDay: "2026-12-03" });
  });
  it("lists worked sites by duties, then sites only posted", () => {
    const w = (unitId: string, duties: number) => ({ unitId, code: unitId, name: unitId, duties, regular: duties, overtime: 0 });
    const out = personSites([w("u1", 2), w("u2", 9)], [{ id: "u2", code: "u2", name: "u2" }, { id: "u3", code: "u3", name: "u3" }]);
    expect(out.map((x) => [x.unitId, x.duties, x.posted])).toEqual([["u2", 9, true], ["u1", 2, false], ["u3", null, true]]);
  });
});
