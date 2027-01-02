import { useDeferredValue, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Check, Phone, Search } from "lucide-react";
import { SearchSelect } from "@/components/SearchSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ControlKind } from "@/lib/control-room";
import { fetchDeployPeople, type DeployPerson } from "@/lib/deployments";
import { errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";

const KINDS: Array<{ key: ControlKind; label: string }> = [{ key: "field_officer", label: "Field officers" }, { key: "ops", label: "Operations managers" }];
export const chip = (on: boolean) => cn("min-h-10 rounded-full border px-4 text-sm font-medium transition", on ? "border-accent bg-accent text-white" : "border-border bg-card hover:bg-secondary");

/** Somebody from another area: filter by kind, state and district, nearest to the client first. */
export function PeoplePicker({ unit, area, value, onPick, refused, cannot }: {
  unit: string; area: { state?: string | null; district?: string | null }; value: string | null; onPick: (p: DeployPerson | null) => void;
  /** Refused or did not answer this request already. */
  refused?: { id: string; text: string };
  /** Why this person cannot be chosen here. */
  cannot?: (p: DeployPerson) => string | null;
}) {
  const [kind, setKind] = useState<ControlKind>("field_officer");
  const [state, setState] = useState(area.state ?? "");
  const [district, setDistrict] = useState(area.district ?? "");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const s = useDeferredValue(q.trim());
  const list = useQuery({
    queryKey: ["deployment-people", kind, state, district, s, unit, page], staleTime: 30_000, placeholderData: keepPreviousData,
    queryFn: () => fetchDeployPeople({ kind, state, district, search: s, unit, page }),
  });
  const d = list.data;
  const pickArea = (a: string, b: string) => { setState(a); setDistrict(b); setPage(1); };
  const options = (l: Array<{ name: string; n: number }> | undefined, all: string, now: string) => [{ value: "", label: all }, ...(now && !(l ?? []).some((x) => x.name === now) ? [{ value: now, label: `${now} (0)` }] : []), ...(l ?? []).map((x) => ({ value: x.name, label: `${x.name} (${x.n})` }))];
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Kind of employee">{KINDS.map((k) => <button key={k.key} type="button" aria-pressed={kind === k.key} className={chip(kind === k.key)} onClick={() => { setKind(k.key); onPick(null); setPage(1); }}>{k.label}</button>)}</div>
      <div className="grid grid-cols-2 gap-2">
        <SearchSelect ariaLabel="State" value={state} onChange={(v) => pickArea(v, "")} options={options(d?.states, "All states", state)} className="h-11 w-full" />
        <SearchSelect ariaLabel="District" value={district} disabled={!state} onChange={(v) => pickArea(state, v)} options={options(d?.districts, "All districts", district)} className="h-11 w-full" />
      </div>
      <div className="relative"><Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name or ID" aria-label="Search name or ID" className="h-11 rounded-full !pl-10" /></div>
      <p className="text-[13px] text-muted-foreground" role="status">{list.isLoading ? "Loading…" : d ? `${d.total.toLocaleString("en-IN")} found, ${d.on_duty} on duty now` : ""}</p>
      <ul className="max-h-72 divide-y divide-border/60 overflow-y-auto rounded-2xl border border-border" data-lenis-prevent aria-label="People">
        {(d?.rows ?? []).map((p) => {
          const on = value === p.id;
          const no = refused?.id === p.id ? refused.text : cannot?.(p) ?? null;
          const said = !!no;
          return (
            <li key={p.id} className={cn("flex items-center", on && "bg-accent/10")}>
              <button type="button" aria-pressed={on} disabled={said} onClick={() => onPick(on ? null : p)} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left disabled:opacity-60">
                <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full border", on ? "border-accent bg-accent text-white" : "border-border")}>{on && <Check className="h-4 w-4" />}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2"><span className="truncate text-sm font-medium">{p.name}</span><span className="shrink-0 text-xs text-muted-foreground">{p.code}</span></span>
                  <span className="block truncate text-xs text-muted-foreground" title={p.areas}>{[p.km != null ? `${p.km} km away` : null, p.areas ?? p.site].filter(Boolean).join(" · ") || "No area saved"}</span>
                  {(said || !p.has_app || p.open_alerts > 0) && <span className="block truncate text-xs text-amber-700 dark:text-amber-400">{[no, !p.has_app && "No phone app, call too", p.open_alerts > 0 && `${p.open_alerts} open request`].filter(Boolean).join(" · ")}</span>}
                </span>
                <span className={cn("shrink-0 text-xs font-medium", p.on_duty ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>{p.on_duty ? "On duty" : "Not on duty"}</span>
              </button>
              {p.mobile && <a href={`tel:${p.mobile}`} aria-label={`Call ${p.name}`} className="mr-1 grid h-11 w-11 shrink-0 place-items-center rounded-full text-accent hover:bg-secondary"><Phone className="h-4 w-4" /></a>}
            </li>
          );
        })}
        {d && !d.rows.length && <li className="p-4 text-sm text-muted-foreground">Nobody here. Choose another district or state.</li>}
        {list.error && <li className="p-4 text-sm text-destructive">{errorText(list.error, "The list could not load.")}</li>}
      </ul>
      {d && d.total > 30 && <div className="flex items-center justify-between text-sm"><Button type="button" size="sm" variant="outline" className="rounded-full" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="tabular-nums text-muted-foreground">{page} / {Math.ceil(d.total / 30)}</span><Button type="button" size="sm" variant="outline" className="rounded-full" disabled={page * 30 >= d.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
    </div>
  );
}
