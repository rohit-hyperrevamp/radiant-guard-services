import { useDeferredValue, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Building2, CalendarCheck, ChevronRight, Loader2, ScanLine, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { fetchContractSites } from "@/lib/contract-structure";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { rankBySearch } from "@/lib/search-match";

type Site = { id: string; code: string | null; name: string | null; location: string | null };

/**
 * Field officer home (owner 16-Dec): two big tiles — "Mark attendance" and "Scan sheet". Each asks which of
 * the officer's own sites (`current_user_unit_ids`, the same mapping RLS uses) and opens that site's sheet;
 * Scan opens the sheet's scan choices straight away (`?scan=1`).
 */
export function SiteAttendanceShortcuts() {
  const session = useHasSupabaseSession();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"mark" | "scan" | null>(null);
  const [q, setQ] = useState("");

  const sitesQ = useQuery({
    queryKey: ["fo-attendance-sites", "with-contract"],
    enabled: session,
    staleTime: 300_000,
    queryFn: async (): Promise<Site[]> => {
      const { data: ids, error } = await supabase.rpc("current_user_unit_ids" as never);
      if (error) throw error;
      const list = (ids as string[] | null) ?? [];
      if (!list.length) return [];
      const { data, error: e2 } = await supabase.from("units").select("id,code,name,location,status,is_billable").in("id", list.slice(0, 500));
      if (e2) throw e2;
      const active = ((data ?? []) as Array<Site & { status: string | null; is_billable: boolean | null }>).filter((u) => (u.status ?? "active") === "active");
      // Same rule as the sheet (owner 16-Dec: no dead ends): billable sites need an active client
      // contract overlapping this month; internal (non-billable) sites always open.
      try {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, "0");
        const monthStart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
        const monthEnd = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate())}`;
        const contracts = await fetchContractSites(active.map((u) => u.id));
        const covered = new Set(
          contracts
            .filter((c) => c.record_type === "client" && c.status === "active" && (c.start_date ?? "") <= monthEnd && (!c.end_date || c.end_date >= monthStart))
            .map((c) => c.unit_id),
        );
        return active.filter((u) => u.is_billable === false || covered.has(u.id));
      } catch {
        return active;
      }
    },
  });

  const deferredQ = useDeferredValue(q);
  const sites = useMemo(
    () => rankBySearch(sitesQ.data ?? [], deferredQ, (s) => [s.code, s.name, s.location]),
    [sitesQ.data, deferredQ],
  );
  const count = sitesQ.data?.length ?? 0;

  const open = (siteId: string) => {
    const scan = mode === "scan";
    setMode(null);
    setQ("");
    void navigate({ to: "/admin/attendance/$unitId", params: { unitId: siteId }, search: scan ? { scan: 1, today: 1 } : { today: 1 } });
  };
  const start = (m: "mark" | "scan") => {
    const only = sitesQ.data?.length === 1 ? sitesQ.data[0] : null;
    if (only) {
      void navigate({ to: "/admin/attendance/$unitId", params: { unitId: only.id }, search: m === "scan" ? { scan: 1, today: 1 } : { today: 1 } });
      return;
    }
    setMode(m);
  };

  if (sitesQ.isSuccess && count === 0) return null;

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => start("mark")}
          className="flex min-h-24 flex-col justify-between rounded-2xl p-3.5 text-left text-white shadow-sm transition-transform active:scale-[0.98]"
          style={{ background: "linear-gradient(135deg, #2563eb, #1d4ed8)" }}
        >
          <CalendarCheck className="h-6 w-6" />
          <span>
            <span className="block text-base font-semibold leading-tight">Mark attendance</span>
            <span className="block text-xs text-white/80">Day by day, one tap each</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => start("scan")}
          className="flex min-h-24 flex-col justify-between rounded-2xl p-3.5 text-left text-white shadow-sm transition-transform active:scale-[0.98]"
          style={{ background: "linear-gradient(135deg, #059669, #047857)" }}
        >
          <ScanLine className="h-6 w-6" />
          <span>
            <span className="block text-base font-semibold leading-tight">Scan sheet</span>
            <span className="block text-xs text-white/80">Photo of the paper muster</span>
          </span>
        </button>
      </div>

      <Dialog open={mode !== null} onOpenChange={(o) => { if (!o) { setMode(null); setQ(""); } }}>
        <DialogContent onOpenAutoFocus={(e) => e.preventDefault()} className="max-h-[85dvh] overflow-hidden p-0" style={{ width: "min(calc(100vw - 2rem), 30rem)" }}>
          <DialogHeader className="px-5 pt-5">
            <DialogTitle>{mode === "scan" ? "Scan attendance — which site?" : "Mark attendance — which site?"}</DialogTitle>
            <DialogDescription>{count} site{count === 1 ? "" : "s"} you look after</DialogDescription>
          </DialogHeader>
          {count > 6 && (
            <div className="relative px-5">
              <Search className="pointer-events-none absolute left-8 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search site or client ID" className="h-11 pl-9" />
            </div>
          )}
          <ul className="max-h-[60dvh] space-y-1 overflow-y-auto px-3 pb-5 pt-2">
            {sitesQ.isLoading ? (
              <li className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading sites…</li>
            ) : (
              sites.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => open(s.id)} className="flex w-full items-center gap-3 rounded-xl px-2.5 py-3 text-left hover:bg-muted active:bg-muted">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Building2 className="h-5 w-5" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{s.name || s.code}</span>
                      <span className="block truncate text-xs text-muted-foreground">{[s.code, s.location].filter(Boolean).join(" · ")}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))
            )}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  );
}
