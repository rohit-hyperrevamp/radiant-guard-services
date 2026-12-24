// Quick search (⌘K / Ctrl+K, or the magnifier in the top bar): jump to any page, client site or employee by name,
// code or mobile. Rules and "recent" live in src/lib/quick-search.ts; every result is limited to what the person may open.
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Building2, Clock3, LayoutGrid, Search, UserRound } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { CHARTER_UNITS_LITE_QK, fetchCharterUnitsLite, filterCharterUnitsBySearch } from "@/lib/charter-units";
import { matchPages, pagesOf, pushRecent, type NavGroupLike, type RecentItem } from "@/lib/quick-search";
import { rankBySearch, serverSearchWords } from "@/lib/search-match";
import { useCurrentPermissions } from "@/lib/rbac";

const OPEN_EVENT = "radiant:quick-search";
const RECENT_KEY = "radiant.quicksearch.recent";
const ICON = { page: LayoutGrid, site: Building2, person: UserRound } as const;
type Person = { id: string; full_name: string | null; employee_code: string | null; mobile: string | null; is_enabled: boolean | null; status: string | null };

function loadRecent(): RecentItem[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as RecentItem[]; } catch { return []; }
}

export function QuickSearchButton({ className, wide }: { className?: string; wide?: boolean }) {
  return (
    <button type="button" data-no-pill aria-label="Search" title="Search (Ctrl or ⌘ + K)" onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))} className={className}>
      <Search className="h-[18px] w-[18px] shrink-0" />
      {wide && <><span className="hidden 2xl:inline">Search</span><kbd className="hidden rounded-md border border-border/70 px-1.5 font-sans text-[10px] text-muted-foreground 2xl:inline">⌘K</kbd></>}
    </button>
  );
}

export function QuickSearch({ groups }: { groups: readonly NavGroupLike[] }) {
  const router = useRouter();
  const { can } = useCurrentPermissions();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const q = useDeferredValue(text.trim());
  const canSites = can("attendance");
  const canPeople = can("employees");

  useEffect(() => {
    const show = () => { setText(""); setRecent(loadRecent()); setOpen(true); };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); show(); }
    };
    window.addEventListener(OPEN_EVENT, show);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener(OPEN_EVENT, show); window.removeEventListener("keydown", onKey); };
  }, []);

  const [settled, setSettled] = useState("");
  useEffect(() => { const t = window.setTimeout(() => setSettled(q), 250); return () => window.clearTimeout(t); }, [q]);

  const sitesQ = useQuery({ queryKey: CHARTER_UNITS_LITE_QK, queryFn: fetchCharterUnitsLite, enabled: open && canSites, staleTime: 5 * 60_000 });
  const peopleQ = useQuery({
    queryKey: ["quick-search", "people", settled],
    enabled: open && canPeople && settled.length >= 2,
    staleTime: 60_000,
    queryFn: async () => {
      let req = supabase.from("candidates").select("id, full_name, employee_code, mobile, is_enabled, status");
      for (const w of serverSearchWords(settled)) req = req.or(`full_name.ilike.%${w}%,employee_code.ilike.%${w}%,mobile.ilike.%${w}%`);
      const { data, error } = await req.limit(30);
      if (error) throw error;
      return rankBySearch((data ?? []) as Person[], settled, (p) => [p.employee_code, p.full_name, p.mobile], (p) => (p.is_enabled && p.status === "active" ? 0 : 1)).slice(0, 6);
    },
  });

  const allPages = useMemo(() => pagesOf(groups), [groups]);
  const pages = q ? matchPages(allPages, q) : [];
  const sites = q && canSites ? filterCharterUnitsBySearch(sitesQ.data?.units ?? [], q).slice(0, 6) : [];
  const people = q.length >= 2 && canPeople ? peopleQ.data ?? [] : [];
  const busy = (canSites && sitesQ.isLoading) || (canPeople && q.length >= 2 && (peopleQ.isFetching || settled !== q));

  const go = (item: RecentItem) => {
    const next = pushRecent(loadRecent(), item);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* private mode */ }
    setOpen(false);
    router.history.push(item.href);
  };
  const row = (item: RecentItem) => {
    const Icon = ICON[item.kind];
    return (
      <CommandItem key={item.href} value={item.href} onSelect={() => go(item)} className="gap-3 rounded-xl px-3 py-2.5">
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm">{item.label}</span>
        <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{item.note}</span>
      </CommandItem>
    );
  };
  const what = ["page", canSites && "client", canPeople && "employee"].filter(Boolean).join(", ");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="overflow-hidden p-0 sm:max-w-xl" data-quick-search>
        <DialogTitle className="sr-only">Search</DialogTitle>
        <DialogDescription className="sr-only">Find a {what} and open it</DialogDescription>
        <Command shouldFilter={false} className="bg-transparent">
          <CommandInput autoFocus value={text} onValueChange={setText} placeholder={`Search ${what}…`} className="h-14 rounded-none border-0 bg-transparent text-base shadow-none outline-none ring-0 focus:border-0 focus:shadow-none focus:outline-none focus:ring-0 focus-visible:shadow-none focus-visible:outline-none focus-visible:ring-0" />
          <CommandList className="max-h-[min(60dvh,26rem)] p-2">
            {!q && recent.length > 0 && <CommandGroup heading="Recent">{recent.map(row)}</CommandGroup>}
            {!q && recent.length === 0 && (
              <p className="flex items-center justify-center gap-2 px-3 py-8 text-sm text-muted-foreground"><Clock3 className="h-4 w-4" /> Type a name, code or mobile number</p>
            )}
            {sites.length > 0 && <CommandGroup heading="Clients">{sites.map((u) => row({ kind: "site", label: u.name || u.code, note: [u.code, u.location].filter(Boolean).join(" · "), href: `/admin/attendance/${u.id}` }))}</CommandGroup>}
            {people.length > 0 && <CommandGroup heading="Employees">{people.map((p) => row({ kind: "person", label: p.full_name ?? "", note: `${p.employee_code ?? ""}${p.is_enabled && p.status === "active" ? "" : " · inactive"}`, href: `/admin/candidates/${p.id}/details` }))}</CommandGroup>}
            {pages.length > 0 && (
              <CommandGroup heading="Pages">
                {pages.map((p) => {
                  const qs = new URLSearchParams(Object.entries(p.search ?? {}).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString();
                  return row({ kind: "page", label: p.label, note: p.group, href: qs ? `${p.to}?${qs}` : p.to });
                })}
              </CommandGroup>
            )}
            {q && !sites.length && !people.length && !pages.length && <CommandEmpty>{busy ? "Searching…" : peopleQ.isError || sitesQ.isError ? "Search did not load. Please try again." : "Nothing found"}</CommandEmpty>}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
