import { useDeferredValue, useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Eye, MapPin, Phone } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { EmployeeRecordView } from "@/components/EmployeeRecordView";
import { PersonPhoto } from "@/components/control-room/PersonPhoto";
import { Button } from "@/components/ui/button";
import { fetchPeople, startLabel, type PeopleRow } from "@/lib/control-room";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useAuth } from "@/lib/auth";
import { pollMs } from "@/lib/device-perf";
import { clockIST } from "@/lib/radar-status";
import { errorMessage } from "@/lib/form-copy";
import { cn } from "@/lib/utils";

const PAGE = 50;
const STATE: Record<PeopleRow["state"], { label: string; cls: string }> = {
  on: { label: "On duty", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  missing: { label: "Not in yet", cls: "bg-amber-500/20 text-amber-800 dark:text-amber-300" },
  off: { label: "Off duty", cls: "bg-secondary text-muted-foreground" },
};
const times = (r: PeopleRow) =>
  r.state === "on" ? `Since ${clockIST(r.in_at)}`
    : r.state === "missing" ? (r.cannot_come ? "Cannot come" : r.starts ? `Due ${startLabel(r.starts)}` : "")
      : r.in_at && r.out_at ? `${clockIST(r.in_at)} to ${clockIST(r.out_at)}` : "";

/** Employees for the control room: field officers, guards and operations managers, with Call and the map one tap away. */
export function ControlRoomPeople() {
  const ready = useHasSupabaseSession();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [view, setView] = useState<string | null>(null);
  const deferred = useDeferredValue(query.trim());
  const [search, setSearch] = useState("");
  // One request once typing stops, not one per letter.
  useEffect(() => {
    const t = setTimeout(() => { setSearch(deferred); setPage(0); }, 250);
    return () => clearTimeout(t);
  }, [deferred]);
  const q = useQuery({
    queryKey: ["control-room-people", user?.phone, kind, status, search, page],
    enabled: ready,
    placeholderData: keepPreviousData,
    staleTime: 25_000,
    refetchInterval: () => pollMs(60_000),
    queryFn: () => fetchPeople(kind, status, search, page),
  });
  const d = q.data;
  const rows = d?.rows ?? [];
  const pages = Math.max(1, Math.ceil((d?.total ?? 0) / PAGE));
  const set = (f: () => void) => { f(); setPage(0); };
  return (
    <div className="space-y-4 pb-14">
      <PageHeader title="Employees" description="Field officers, guards and operations managers" />
      <RegisterCard
        title="People"
        tabs={<RegisterTabs label="Who" value={kind} onChange={(v) => set(() => setKind(v))} items={[
          { value: "all", label: "Everyone", count: d?.kinds.all },
          { value: "field_officer", label: "Field officers", count: d?.kinds.field_officer },
          { value: "guard", label: "Guards", count: d?.kinds.guard },
          { value: "ops", label: "Operations managers", count: d?.kinds.ops },
        ]} />}
        filters={<RegisterTabs label="Duty" value={status} onChange={(v) => set(() => setStatus(v))} items={[
          { value: "all", label: "Any time" },
          { value: "on", label: "On duty", count: d?.states.on },
          { value: "missing", label: "Not in yet", count: d?.states.missing },
          { value: "off", label: "Off duty", count: d?.states.off },
        ]} />}
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search name, ID, mobile or site" />}
        count={d ? `${d.total.toLocaleString("en-IN")} ${d.total === 1 ? "person" : "people"}` : undefined}
      >
        <div className="ios-table-wrap overflow-x-auto">
          <table data-stable-directory="" className="ios-table w-full text-sm">
            <thead><tr><th>Name</th><th>Role</th><th>Site</th><th>Status</th><th className="hidden min-[1440px]:table-cell">Duty time</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className={cn(q.isPlaceholderData && "opacity-60")}>
              {rows.map((r) => (
                <tr key={r.id} className="cursor-pointer" onClick={(e) => { if (!(e.target as HTMLElement).closest("a,button")) setView(r.id); }}>
                  <td data-label="Name"><RegisterNameCell name={r.name} secondary={r.code ? `ID ${r.code}` : undefined} avatar={<PersonPhoto id={r.id} name={r.name} src={r.photo} />} /></td>
                  <td data-label="Role">{r.role ?? "Not set"}</td>
                  <td data-label="Site"><span className="truncate" title={r.site}>{r.site ?? "No site"}</span></td>
                  <td data-label="Status"><span title={times(r) || undefined} className={cn("inline-flex rounded-full px-2.5 py-1 text-[12px] font-medium", STATE[r.state].cls)}>{STATE[r.state].label}</span></td>
                  <td data-label="Duty time" className="hidden min-[1440px]:table-cell tabular-nums text-muted-foreground">{times(r) || "No duty today"}</td>
                  <td data-label="Actions" className="lg:!min-w-[272px] lg:!max-w-none">
                    <div className="flex items-center justify-end gap-1.5">
                      {r.mobile ? <Button asChild size="sm" className="rounded-full"><a href={`tel:${r.mobile}`} aria-label={`Call ${r.name}`}><Phone className="mr-1.5 h-4 w-4" />Call</a></Button> : null}
                      {r.on_map && <Button size="sm" variant="outline" className="rounded-full" onClick={() => void navigate({ to: "/admin/field-sense", search: { person: r.id, view: "map" } as never })}><MapPin className="mr-1.5 h-4 w-4" />Live location</Button>}
                      <Button size="icon" variant="ghost" className="rounded-full" aria-label={`View ${r.name}`} title="View profile" onClick={() => setView(r.id)}><Eye className="h-4 w-4" /></Button>
                    </div>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr><td colSpan={6} className="py-10 text-center text-muted-foreground">
                  {q.isLoading || !ready ? "Loading…" : q.error ? <span className="text-destructive">{errorMessage(q.error)} <button type="button" className="underline" onClick={() => void q.refetch()}>Try again</button></span> : search ? "Nobody found. Try the name, ID, mobile or site." : "Nobody here now."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-center gap-3 py-3 text-[13px]">
            <Button size="icon" variant="outline" className="rounded-full" aria-label="Page before" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
            <span className="tabular-nums">Page {page + 1} of {pages}</span>
            <Button size="icon" variant="outline" className="rounded-full" aria-label="Next page" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        )}
      </RegisterCard>
      <EmployeeRecordView contactOnly candidateId={view} onClose={() => setView(null)} />
    </div>
  );
}
