// The search window. Level 1: type a site, person, invoice, page or action. Choosing a site or a person grows the
// same window into a panel (SitePanel / PersonPanel); Back or Esc returns one level. Rules: src/lib/quick-search.ts.
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { ArrowUpRight, Building2, ChevronRight, FileText, LayoutGrid, ListTodo, Search, UserRound, Zap, type LucideIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { useMyPendingItems } from "@/components/MyPendingItems";
import { supabase } from "@/integrations/supabase/client";
import { useCanProcessPayroll } from "@/lib/bank-file-api";
import { fetchEmployeesByIds } from "@/lib/employee-search";
import { groupMyPending, splitNotices } from "@/lib/my-pending";
import {
  actionsFor, allowedUsed, canFindPeople, contractHit, extraPages, hrefOf, invoiceTerm, matchActions, matchPages, mostUsedOf, orderGroups, pagesOf,
  readUsed, recentOf, recordUse, siteFields, siteTabsFor, writeUsed, type GroupKey, type NavGroupLike, type QuickAccess, type QuickSite, type SiteTab, type UsedItem,
} from "@/lib/quick-search";
import { isWorking, searchInvoices, searchPeople, searchSites } from "@/lib/quick-search-data";
import { RBAC_MODULES } from "@/lib/rbac-modules";
import { useCurrentPermissions } from "@/lib/rbac";
import { rankBySearch } from "@/lib/search-match";
import { GOVERNANCE_ROLES } from "@/lib/role-keys";
import { useTheme } from "@/lib/use-theme";
import { SitePanel } from "./SitePanel";
import { PersonPanel } from "./PersonPanel";

export type PanelSite = Pick<QuickSite, "id" | "code" | "name"> & { location?: string | null };
export type PanelPerson = { id: string; name: string; code: string };
export type Month = { year: number; monthIdx: number };
export type SiteLevel = { kind: "site"; site: PanelSite; tab: SiteTab; month: Month | null; find: string };
export type PersonLevel = { kind: "person"; person: PanelPerson; month: Month | null };
type Level = SiteLevel | PersonLevel;

type Row = { key: string; icon: LucideIcon; label: string; note: string; pick: () => void; open?: () => void };

const GROUP_LABEL: Record<GroupKey, string> = { sites: "Clients", people: "Employees", invoices: "Invoices", actions: "Do", pages: "Pages" };

/** Height follows the content with a spring (CSS; none with reduced motion or on light devices). */
function AutoHeight({ children }: { children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div className="qs-body" style={{ height }}><div ref={inner}>{children}</div></div>;
}

export function QuickSearchWindow({ open, onOpenChange, groups }: { open: boolean; onOpenChange: (o: boolean) => void; groups: readonly NavGroupLike[] }) {
  const router = useRouter();
  const qc = useQueryClient();
  const perms = useCurrentPermissions();
  const { can, canSub, canAction, canSwitch, canExplicit, canWidget, isSuperAdmin, isFieldOfficer, roleKey } = perms;
  const canProcess = useCanProcessPayroll();
  const { theme, toggle: toggleTheme } = useTheme();
  const access: QuickAccess = {
    can, canSub, canAction, canSwitch, canExplicit,
    governance: isSuperAdmin || (!!roleKey && GOVERNANCE_ROLES.has(roleKey)),
    canProcessPayroll: can("payroll") && canProcess.data === true,
  };
  const tabs = siteTabsFor(access);
  const canSites = tabs.length > 0;
  const canPeople = canFindPeople(access);
  const canInvoices = can("invoice");

  const [text, setText] = useState("");
  const [levels, setLevels] = useState<Level[]>([]);
  const [used, setUsed] = useState<UsedItem[]>([]);
  const [owner, setOwner] = useState<string | null>(null);
  const level = levels[levels.length - 1];

  // Every opening starts fresh, with this person's own recent list (another person's is wiped).
  useEffect(() => {
    if (!open) return;
    setText(""); setLevels([]);
    let alive = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      const uid = data.session?.user.id ?? null;
      setOwner(uid);
      setUsed(uid ? readUsed(window.localStorage, uid) : []);
    });
    return () => { alive = false; };
  }, [open]);

  const remember = (item: Pick<UsedItem, "kind" | "id" | "label" | "note">) => {
    if (!owner) return;
    const next = recordUse(readUsed(window.localStorage, owner), item, Date.now());
    writeUsed(window.localStorage, owner, next);
    setUsed(next);
  };
  const go = (href: string) => { onOpenChange(false); router.history.push(href); };
  const back = () => setLevels((l) => l.slice(0, -1));
  const push = (l: Level) => setLevels((all) => [...all, l]);
  const change = (patch: Partial<SiteLevel> & Partial<PersonLevel>) => setLevels((l) => [...l.slice(0, -1), { ...l[l.length - 1], ...patch } as Level]);

  const openSite = (s: PanelSite, note = s.code) => { remember({ kind: "site", id: s.id, label: s.name || s.code, note }); push({ kind: "site", site: s, tab: tabs[0], month: null, find: "" }); };
  const openPerson = (p: PanelPerson, month: Month | null = null) => { remember({ kind: "person", id: p.id, label: "", note: "" }); push({ kind: "person", person: p, month }); };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        id="quick-search-window" data-quick-search data-expanded={level ? "true" : "false"} data-no-dirty
        className="!block overflow-hidden p-0"
        onEscapeKeyDown={(e) => { if (level) { e.preventDefault(); back(); } }}
      >
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">Find a client, a person or a page. Esc goes back one step.</DialogDescription>
        <AutoHeight>
          {level?.kind === "site" ? (
            <div key={`site:${level.site.id}`} className="qs-step">
              <SitePanel level={level} tabs={tabs} access={access} onBack={back} onChange={change} onGo={go} onPerson={openPerson} />
            </div>
          ) : level?.kind === "person" ? (
            <div key={`person:${level.person.id}`} className="qs-step">
              <PersonPanel level={level} access={access} onBack={back} onChange={change} onGo={go} onSite={canSites ? openSite : undefined} />
            </div>
          ) : (
            <SearchLevel
              open={open} text={text} setText={setText} groups={groups} access={access} used={used} qc={qc}
              canSites={canSites} canPeople={canPeople} canInvoices={canInvoices} showPending={canWidget("my_pending")}
              dark={theme === "dark"} fieldOfficer={isFieldOfficer}
              onSite={openSite} onPerson={openPerson}
              onPage={(href, label, note) => { remember({ kind: "page", id: href, label, note }); go(href); }}
              onGo={go}
              onRun={(what) => {
                onOpenChange(false);
                if (what === "theme") toggleTheme(); else window.dispatchEvent(new Event("radiant:help-open"));
              }}
            />
          )}
        </AutoHeight>
      </DialogContent>
    </Dialog>
  );
}

function SearchLevel({ open, text, setText, groups, access, used, qc, canSites, canPeople, canInvoices, showPending, dark, fieldOfficer, onSite, onPerson, onPage, onGo, onRun }: {
  open: boolean; text: string; setText: (t: string) => void; groups: readonly NavGroupLike[]; access: QuickAccess; used: readonly UsedItem[]; qc: ReturnType<typeof useQueryClient>;
  canSites: boolean; canPeople: boolean; canInvoices: boolean; showPending: boolean; dark: boolean; fieldOfficer: boolean;
  onSite: (s: PanelSite, note?: string) => void; onPerson: (p: PanelPerson) => void; onPage: (href: string, label: string, note: string) => void;
  onGo: (href: string) => void; onRun: (what: "theme" | "help") => void;
}) {
  const q = useDeferredValue(text.trim());
  // Requests go out only when typing pauses; an older one still running is cancelled by its signal.
  const [settled, setSettled] = useState(q);
  useEffect(() => { const t = window.setTimeout(() => setSettled(q), 220); return () => window.clearTimeout(t); }, [q]);
  const asks = open && settled.length >= 2;
  const common = { staleTime: 60_000, placeholderData: keepPreviousData, retry: 1 } as const;
  const sitesQ = useQuery({ ...common, queryKey: ["quick-search", "sites", settled], enabled: asks && canSites, queryFn: ({ signal }) => searchSites(settled, qc, signal) });
  const peopleQ = useQuery({ ...common, queryKey: ["quick-search", "people", settled], enabled: asks && canPeople, queryFn: ({ signal }) => searchPeople(settled, signal) });
  const wantsInvoice = canInvoices && !!invoiceTerm(settled);
  const invoicesQ = useQuery({ ...common, queryKey: ["quick-search", "invoices", settled], enabled: asks && wantsInvoice, queryFn: ({ signal }) => searchInvoices(settled, signal) });

  const allPages = useMemo(() => pagesOf(groups, extraPages(access, RBAC_MODULES)), [groups, access]);
  const typing = q.length > 0;
  const remote = q.length >= 2;
  // While the next answer loads, the last one stays only where it still fits what is typed now, so Enter can never
  // open somebody from the search before.
  const fits = <T,>(rows: T[] | undefined, stale: boolean, fields: (r: T) => Array<string | null | undefined>) => (stale ? rankBySearch(rows ?? [], q, fields) : rows ?? []).slice(0, 6);
  const waits = settled !== q;
  const sites = remote && canSites ? fits(sitesQ.data, waits || sitesQ.isPlaceholderData, siteFields) : [];
  const people = remote && canPeople ? fits(peopleQ.data, waits || peopleQ.isPlaceholderData, (p) => [p.employee_code, p.full_name, p.mobile]) : [];
  const invoices = canInvoices && invoiceTerm(q) ? fits(invoicesQ.data, waits || invoicesQ.isPlaceholderData, (i) => [i.invoice_no]) : [];
  const pages = typing ? matchPages(allPages, q) : [];
  const actions = typing ? matchActions(actionsFor(access, { dark, fieldOfficer }), q) : [];
  const busy = remote && (waits || sitesQ.isFetching || peopleQ.isFetching || invoicesQ.isFetching);
  const failed = sitesQ.isError || peopleQ.isError || invoicesQ.isError;

  const siteRow = (u: QuickSite): Row => {
    const hit = contractHit(u, q);
    const note = [u.code, hit, u.location].filter(Boolean).join(" · ");
    const s = { id: u.id, code: u.code, name: u.name || u.code, location: u.location };
    return { key: `site:${u.id}`, icon: Building2, label: s.name, note, pick: () => onSite(s) };
  };
  const rowsOf: Record<GroupKey, Row[]> = {
    sites: sites.map(siteRow),
    people: people.map((p) => ({
      key: `person:${p.id}`, icon: UserRound, label: p.full_name ?? "", note: `${p.employee_code ?? ""}${isWorking(p) ? "" : " · inactive"}`,
      pick: () => onPerson({ id: p.id, name: p.full_name ?? "", code: p.employee_code ?? "" }),
      open: access.can("employees") ? () => onGo(`/admin/candidates/${p.id}/details`) : undefined,
    })),
    invoices: invoices.map((i) => ({
      key: `invoice:${i.id}`, icon: FileText, label: i.invoice_no, note: i.sites > 1 ? `${i.party_name ?? ""} · ${i.sites} sites` : i.party_name ?? "",
      pick: () => onGo(`/admin/invoice/${i.unitId}?start=${i.start}&end=${i.end}`),
    })),
    actions: actions.map((a) => ({ key: `action:${a.key}`, icon: Zap, label: a.label, note: a.note, pick: () => (a.run ? onRun(a.run) : onGo(hrefOf({ to: a.to!, search: a.search }))) })),
    pages: pages.map((p) => ({ key: `page:${hrefOf(p)}`, icon: LayoutGrid, label: p.label, note: p.group, pick: () => onPage(hrefOf(p), p.label, p.group) })),
  };
  const order = typing ? orderGroups(q, {
    sites: sites.map(siteFields),
    people: people.map((p) => [p.employee_code, p.full_name, p.mobile]),
    invoices: invoices.map((i) => [i.invoice_no]),
    actions: actions.map((a) => [a.label]),
    pages: pages.map((p) => [p.label]),
  }) : [];

  // ----- Nothing typed yet: what waits on me, then recent and most used -----
  const pendingQ = useMyPendingItems(open && !typing && showPending);
  const waiting = useMemo(() => splitNotices(groupMyPending(pendingQ.data ?? [], access.can)).work.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label }))).slice(0, 3), [pendingQ.data, access]);
  const allowed = useMemo(() => allowedUsed(used, { pages: new Set(allPages.map(hrefOf)), sites: canSites, people: canPeople }), [used, allPages, canSites, canPeople]);
  const recent = recentOf(allowed), often = mostUsedOf(allowed);
  const personIds = [...recent, ...often].filter((x) => x.kind === "person").map((x) => x.id).sort();
  const namesQ = useQuery({ queryKey: ["quick-search", "names", personIds], enabled: open && !typing && personIds.length > 0, staleTime: 5 * 60_000, queryFn: () => fetchEmployeesByIds(personIds) });
  const usedRow = (x: UsedItem): Row[] => {
    if (x.kind === "page") return [{ key: `page:${x.id}`, icon: LayoutGrid, label: x.label, note: x.note, pick: () => onPage(x.id, x.label, x.note) }];
    if (x.kind === "site") return [{ key: `site:${x.id}`, icon: Building2, label: x.label, note: x.note, pick: () => onSite({ id: x.id, code: x.note, name: x.label }) }];
    const p = namesQ.data?.get(x.id);
    return p ? [{ key: `person:${x.id}`, icon: UserRound, label: p.full_name, note: p.employee_code, pick: () => onPerson({ id: p.id, name: p.full_name, code: p.employee_code }) }] : [];
  };
  const homeGroups: { label: string; rows: Row[] }[] = [
    { label: "Waiting on you", rows: waiting.map((i) => ({ key: `todo:${i.item_key}`, icon: ListTodo, label: i.title, note: i.group, pick: () => onGo(i.link) })) },
    { label: "Recent", rows: recent.flatMap(usedRow) },
    { label: "Most used", rows: often.flatMap(usedRow) },
  ];
  const shown = (typing ? order.map((k) => ({ label: GROUP_LABEL[k], rows: rowsOf[k] })) : homeGroups).filter((g) => g.rows.length > 0);

  // Enter opens the best answer, also when it arrives after the pages; once the person moves with the arrows, their
  // choice stays.
  const byKey = new Map(shown.flatMap((g) => g.rows).map((r) => [r.key, r]));
  const first = shown[0]?.rows[0]?.key ?? "";
  const [selected, setSelected] = useState("");
  const movedFor = useRef<string | null>(null);
  const keep = movedFor.current === q && byKey.has(selected);
  useEffect(() => { if (!keep) setSelected(first); }, [first, q, keep]);

  const what = [canSites && "client", canPeople && "employee", canInvoices && "invoice", "page"].filter(Boolean).join(", ");
  return (
    <Command
      shouldFilter={false} value={selected} onValueChange={setSelected} label="Search" className="bg-transparent [&_[cmdk-input-wrapper]]:pr-14"
      onKeyDown={(e) => {
        if (e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End") movedFor.current = q;
        // Ctrl / ⌘ + Enter goes straight to the record, without the card in between.
        const r = byKey.get(selected);
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && r?.open) { e.preventDefault(); r.open(); }
      }}
    >
      <CommandInput autoFocus value={text} onValueChange={setText} placeholder={`Search ${what}…`} enterKeyHint="go" autoCorrect="off" autoCapitalize="off" spellCheck={false}
        className="h-14 rounded-none border-0 bg-transparent text-base shadow-none outline-none ring-0 focus:border-0 focus:shadow-none focus:outline-none focus:ring-0 focus-visible:shadow-none focus-visible:outline-none focus-visible:ring-0" />
      <CommandList className="qs-scroll p-2">
        {shown.map((g) => (
          <CommandGroup key={g.label} heading={g.label}>
            {g.rows.map((r) => {
              const Icon = r.icon;
              return (
                <CommandItem key={`${g.label}|${r.key}`} value={r.key} onSelect={r.pick} className="min-h-12 gap-3 rounded-xl px-3 py-2">
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-sm">{r.label}</span>
                  <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{r.note}</span>
                  {r.open ? (
                    <button type="button" tabIndex={-1} aria-label={`Open the full record of ${r.label}`} title="Open the full record (Ctrl or ⌘ + Enter)"
                      onClick={(e) => { e.stopPropagation(); r.open!(); }} className="-my-1 -mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-black/10">
                      <ArrowUpRight className="h-4 w-4" />
                    </button>
                  ) : r.key.startsWith("site:") ? <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" /> : null}
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
        {!shown.length && (
          <p role="status" className="flex items-center justify-center gap-2 px-3 py-8 text-center text-sm text-muted-foreground">
            {typing ? (busy ? "Searching…" : failed ? "Search did not load. Check the internet and try again." : "Nothing found")
              : <><Search className="h-4 w-4 shrink-0" /> Type a site, name, ID, mobile or invoice number</>}
          </p>
        )}
        {shown.length > 0 && typing && (busy || failed) && (
          <p role="status" className="px-3 py-2 text-xs text-muted-foreground">{busy ? "Searching…" : "Some results did not load. Check the internet and try again."}</p>
        )}
      </CommandList>
    </Command>
  );
}
