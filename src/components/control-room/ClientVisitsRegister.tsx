import { useDeferredValue, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { CharterPagination } from "@/components/CharterPagination";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { ClientVisitsDialog } from "@/components/control-room/ClientVisitsDialog";
import { SearchSelect } from "@/components/SearchSelect";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { Button } from "@/components/ui/button";
import { countWord, fetchClientVisits, moveWeek, weekLabel, type ClientVisitRow, type VisitShow } from "@/lib/deployments";
import { pollMs } from "@/lib/device-perf";
import { errorText } from "@/lib/form-copy";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

const at = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) : null);

/** Each client: site visits and client meetings in the chosen week, and the four weeks before. */
export function ClientVisitsRegister() {
  const ready = useHasSupabaseSession();
  const [week, setWeek] = useState<string | null>(null);
  const [show, setShow] = useState<VisitShow>("all");
  const [state, setState] = useState("");
  const [district, setDistrict] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<ClientVisitRow | null>(null);
  const dSearch = useDeferredValue(search.trim());
  const q = useQuery({
    queryKey: ["control-client-visits", week, show, state, district, dSearch, page], enabled: ready, staleTime: 60_000, placeholderData: keepPreviousData, refetchInterval: () => pollMs(120_000),
    queryFn: () => fetchClientVisits({ week, show, state, district, search: dSearch, page }),
  });
  const d = q.data;
  const change = (fn: () => void) => { fn(); setPage(1); };
  const phone = useMobileApp();
  const summary = d ? `${weekLabel(d.week)}: ${countWord(d.visits, "site visit")}, ${countWord(d.meetings, "client meeting")}` : "Loading…";
  const weeks = (
    <div className="flex items-center gap-1">
      <Button size="icon" variant="outline" className="h-11 w-11 rounded-full sm:h-10 sm:w-10" aria-label="Week before" disabled={!d} onClick={() => change(() => setWeek(moveWeek(d!.week, -1)))}><ChevronLeft className="h-4 w-4" /></Button>
      <span className="min-w-28 flex-1 text-center text-sm font-medium">{!d ? "…" : d.this_week ? "This week" : weekLabel(d.week)}</span>
      <Button size="icon" variant="outline" className="h-11 w-11 rounded-full sm:h-10 sm:w-10" aria-label="Week after" disabled={!d || d.this_week} onClick={() => change(() => setWeek(moveWeek(d!.week, 1)))}><ChevronRight className="h-4 w-4" /></Button>
    </div>
  );
  return (
    <>
    {/* A phone list hides card actions and the summary line, so the week stays in the page there. */}
    {phone && <div className="rounded-[var(--r-card)] bg-card p-3">{weeks}<p className="mt-1 text-center text-[13px] text-muted-foreground">{summary}</p></div>}
    <RegisterCard title="Client visits and meetings" subtitle={summary} actions={phone ? undefined : weeks}
      tabs={<RegisterTabs label="Clients" value={show} onChange={(v) => change(() => setShow(v as VisitShow))} items={[
        { value: "all", label: "All clients", count: d?.clients }, { value: "met", label: "Client met", count: d?.met }, { value: "visited", label: "Site visited", count: d?.visited }, { value: "none", label: "No visit yet", count: d?.none }, { value: "there", label: "Officer there now", count: d?.there }]} />}
      filters={<div className="flex flex-wrap gap-2">
        <SearchSelect ariaLabel="State" value={state} onChange={(v) => change(() => { setState(v); setDistrict(""); })} options={[{ value: "", label: "All states" }, ...(d?.states ?? []).map((x) => ({ value: x, label: x }))]} className="h-10 w-full rounded-full sm:w-52" />
        <SearchSelect ariaLabel="District" value={district} onChange={(v) => change(() => setDistrict(v))} options={[{ value: "", label: "All districts" }, ...(d?.districts ?? []).map((x) => ({ value: x, label: x }))]} className="h-10 w-full rounded-full sm:w-52" /></div>}
      search={<RegisterSearch value={search} onChange={(v) => change(() => setSearch(v))} placeholder="Search client, CLI code or officer" />} count={d ? `${d.total.toLocaleString("en-IN")} clients` : undefined}>
      <table className="ios-table w-full text-sm">
        <thead className="text-left text-[12px] text-muted-foreground"><tr className="border-b border-border">
          {["Client", "District", "Site visits", "Client meetings", "4 weeks before", "Last visit", "Field officer"].map((h) => <th key={h} className="px-5 py-3.5 font-medium">{h}</th>)}<th className="px-5 py-3.5" data-col="actions" /></tr></thead>
        <tbody className="divide-y divide-border">
          {(d?.rows ?? []).map((r) => (
            <tr key={r.id} className="cursor-pointer hover:bg-secondary/70" onClick={() => setOpen(r)}>
              <td className="px-5 py-3" data-label="Client"><RegisterNameCell name={r.name} secondary={r.code ?? undefined} /></td>
              <td className="px-5 py-3" data-label="District">{phone && <span>{r.meetings} client {r.meetings === 1 ? "meeting" : "meetings"}, {r.visits} site {r.visits === 1 ? "visit" : "visits"} · </span>}{r.district ?? r.state ?? "Not saved"}</td>
              <td className="px-5 py-3 tabular-nums" data-label="Site visits"><span className={cn(r.visits && "font-semibold")}>{r.visits}</span>{r.there && <span className="ml-2 text-[12px] font-medium text-emerald-700 dark:text-emerald-400">there now</span>}</td>
              <td className="px-5 py-3 tabular-nums" data-label="Client meetings"><span className={cn("inline-block min-w-8 rounded-full px-2 py-0.5 text-center font-semibold", r.meetings ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" : "bg-destructive/10 text-destructive")}>{r.meetings}</span></td>
              <td className="px-5 py-3 tabular-nums text-muted-foreground" data-label="4 weeks before" title="Client meetings in each of the 4 weeks before, oldest first">{r.past.join(" · ")}</td>
              <td className="px-5 py-3" data-label="Last visit">{at(r.last_visit) ?? <span className="text-muted-foreground">Never</span>}</td>
              <td className="px-5 py-3" data-label="Field officer"><span className="block truncate" title={r.who ? `Went this week: ${r.who}` : r.officers ?? undefined}>{r.who ?? r.officers ?? "Nobody mapped"}</span></td>
              <td className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}><Button size="sm" variant="outline" className="rounded-full" onClick={() => setOpen(r)}>View</Button></td>
            </tr>
          ))}
          {!d?.rows.length && <tr><td colSpan={8} className="px-5 py-10 text-center text-muted-foreground">{q.isLoading ? "Loading…" : q.error ? errorText(q.error, "The list could not load.") : "No client here."}</td></tr>}
        </tbody>
      </table>
      <CharterPagination page={page - 1} pageCount={Math.max(1, Math.ceil((d?.total ?? 0) / 25))} total={d?.total ?? 0} pageSize={25} onPageChange={(p) => setPage(p + 1)} noun="clients" />
    </RegisterCard>
    <ClientVisitsDialog client={open} onClose={() => setOpen(null)} />
    </>
  );
}
