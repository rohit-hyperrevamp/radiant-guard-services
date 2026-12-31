import { useDeferredValue, useEffect, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, Loader2, Phone, Search, Siren } from "lucide-react";
import { toast } from "sonner";
import { FormField } from "@/components/FormField";
import { SearchSelect } from "@/components/SearchSelect";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ControlKind } from "@/lib/control-room";
import { DEPLOYMENTS, fetchDeployPeople, searchDeploySites, sendDeployment, type Deployment, type DeployPerson, type DeploySite } from "@/lib/deployments";
import { errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";
import { indiaDate } from "@/lib/work-location";

const KINDS: Array<{ key: ControlKind; label: string }> = [
  { key: "field_officer", label: "Field officers" }, { key: "ops", label: "Operations managers" }, { key: "guard", label: "Guards" }, { key: "driver", label: "Drivers" }, { key: "staff", label: "Office" },
];
const ASKED = [{ key: "call", label: "Phone call" }, { key: "email", label: "Email" }, { key: "other", label: "Other" }] as const;
const chip = (on: boolean) => cn("min-h-10 rounded-full border px-4 text-sm font-medium transition", on ? "border-accent bg-accent text-white" : "border-border bg-card hover:bg-secondary");

/** The control room sends one person to a client. `again` = a refused or unanswered alert that goes to somebody else. */
export function SendDeploymentDialog({ open, onOpenChange, again }: { open: boolean; onOpenChange: (o: boolean) => void; again?: Deployment | null }) {
  const qc = useQueryClient();
  const today = indiaDate();
  const [site, setSite] = useState<DeploySite | null>(null);
  const [siteQ, setSiteQ] = useState("");
  const [people, setPeople] = useState("1");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [time, setTime] = useState("");
  const [asked, setAsked] = useState<string>("call");
  const [message, setMessage] = useState("");
  const [kind, setKind] = useState<ControlKind>("field_officer");
  const [state, setState] = useState("");
  const [district, setDistrict] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [person, setPerson] = useState<DeployPerson | null>(null);
  const key = useRef("");
  useEffect(() => {
    if (!open) return;
    key.current = crypto.randomUUID();
    const day = indiaDate();
    setSite(again ? { id: again.unit_id, code: again.unit_code ?? null, name: again.site, state: again.state ?? null, district: again.district ?? null } : null);
    setSiteQ(""); setPeople(String(again?.people_needed ?? 1)); setTime(again?.start_time ?? ""); setAsked(again?.asked_by ?? "call"); setMessage(again?.message ?? "");
    setFrom(again && again.start_date > day ? again.start_date : day); setTo(again && again.end_date > day ? again.end_date : day);
    setKind("field_officer"); setState(again?.state ?? ""); setDistrict(again?.district ?? ""); setQ(""); setPage(1); setPerson(null);
  }, [open, again]);

  const dSite = useDeferredValue(siteQ.trim());
  const sitesQ = useQuery({ queryKey: ["deployment-sites", dSite], enabled: open && !site && dSite.length >= 2, staleTime: 60_000, queryFn: () => searchDeploySites(dSite) });
  const dQ = useDeferredValue(q.trim());
  const peopleQ = useQuery({
    queryKey: ["deployment-people", kind, state, district, dQ, site?.id ?? null, page], enabled: open, staleTime: 30_000, placeholderData: keepPreviousData,
    queryFn: () => fetchDeployPeople({ kind, state, district, search: dQ, unit: site?.id ?? null, page }),
  });
  const pickArea = (s: string, d: string) => { setState(s); setDistrict(d); setPage(1); };
  const pickSite = (s: DeploySite) => { setSite(s); pickArea(s.state ?? "", s.district ?? ""); };
  const n = Number(people);
  const missing = !site ? "Choose the client" : !(n >= 1 && n <= 50) ? "Enter how many guards" : !from || from < today || to < from ? "Check the dates" : message.trim().length < 3 ? "Write a message" : !person ? "Choose whom to send" : "";
  const send = useMutation({
    mutationFn: () => sendDeployment({ candidate: person!.id, unit: site!.id, people: n, from, to, time, askedBy: asked, message: message.trim(), replaces: again?.id, requestKey: key.current }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: [DEPLOYMENTS] });
      if (r.has_app) toast.success(`Alert sent to ${person!.name}. The phone is ringing.`);
      else toast.warning(`Alert saved, but ${person!.name} has no phone app signed in. Please also call.`, { duration: 10_000 });
      onOpenChange(false);
    },
    onError: (e) => toast.error(errorText(e, "Could not send. Try again.")),
  });
  const d = peopleQ.data;
  const area = (l: Array<{ name: string; n: number }> | undefined, all: string, now: string) => [{ value: "", label: all }, ...(now && !(l ?? []).some((x) => x.name === now) ? [{ value: now, label: `${now} (0)` }] : []), ...(l ?? []).map((x) => ({ value: x.name, label: `${x.name} (${x.n})` }))];

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!send.isPending) onOpenChange(o); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Temporary deployment alert</DialogTitle>
          <DialogDescription>{again ? `${again.name} ${again.status === "declined" ? "refused" : "did not answer"}. Choose somebody else.` : "The person gets a ringing full-screen alert on the phone and answers it."}</DialogDescription>
        </DialogHeader>
        <form className="min-w-0" onSubmit={(e) => { e.preventDefault(); if (!missing) send.mutate(); }}>
          <div className="grid gap-5 md:grid-cols-2">
          <div className="grid min-w-0 content-start gap-3">
            <h3 className="text-sm font-semibold">1. Where and what</h3>
            <FormField label="Client" required>
              {site ? (
                <div className="flex items-center gap-3 rounded-2xl bg-muted p-3">
                  <Building2 className="h-5 w-5 shrink-0 text-accent" />
                  <span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{site.name}</span><span className="block text-xs text-muted-foreground">{[site.code, site.district, site.state].filter(Boolean).join(" · ")}</span></span>
                  {!again && <Button type="button" size="sm" variant="outline" className="rounded-full" onClick={() => { setSite(null); setSiteQ(""); }}>Change</Button>}
                </div>
              ) : (
                <div className="relative"><Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input autoFocus value={siteQ} onChange={(e) => setSiteQ(e.target.value)} placeholder="Type client name or CLI code" className="h-11 !pl-10" /></div>
              )}
            </FormField>
            {!site && dSite.length >= 2 && (
              <ul className="-mt-2 max-h-52 divide-y divide-border/60 overflow-y-auto rounded-2xl border border-border" data-lenis-prevent>
                {(sitesQ.data ?? []).map((s) => <li key={s.id}><button type="button" onClick={() => pickSite(s)} className="block min-h-11 w-full px-3 py-2 text-left hover:bg-secondary"><span className="block truncate text-sm font-medium">{s.name}</span><span className="block truncate text-xs text-muted-foreground">{[s.code, s.district, s.state].filter(Boolean).join(" · ")}</span></button></li>)}
                {!sitesQ.data?.length && <li className="p-3 text-sm text-muted-foreground">{sitesQ.isFetching ? "Searching…" : sitesQ.error ? errorText(sitesQ.error, "Could not search") : "No active client found."}</li>}
              </ul>
            )}
            <div className="grid grid-cols-2 gap-3">
              <FormField label="Guards needed" required><Input inputMode="numeric" maxLength={2} value={people} onChange={(e) => setPeople(e.target.value.replace(/\D/g, ""))} className="h-11" /></FormField>
              <FormField label="Start time" optional><Input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="h-11" /></FormField>
              <FormField label="From" required><Input type="date" min={today} value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} className="h-11" /></FormField>
              <FormField label="To" required><Input type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} className="h-11" /></FormField>
            </div>
            <div className="grid gap-2" role="group" aria-label="The client asked by"><p className="text-sm font-medium">The client asked by</p>
              <div className="flex flex-wrap gap-2">{ASKED.map((a) => <button key={a.key} type="button" aria-pressed={asked === a.key} className={chip(asked === a.key)} onClick={() => setAsked(a.key)}>{a.label}</button>)}</div></div>
            <FormField label="Message" required><Textarea rows={3} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Example: 2 guards needed at the main gate tonight. Meet the site manager." /></FormField>
          </div>

          <div className="grid min-w-0 content-start gap-3">
            <h3 className="text-sm font-semibold">2. Whom to send</h3>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Kind of employee">{KINDS.map((k) => <button key={k.key} type="button" aria-pressed={kind === k.key} className={chip(kind === k.key)} onClick={() => { setKind(k.key); setPerson(null); setPage(1); }}>{k.label}</button>)}</div>
            <div className="grid grid-cols-2 gap-2">
              <SearchSelect ariaLabel="State" value={state} onChange={(v) => pickArea(v, "")} options={area(d?.states, "All states", state)} className="h-11 w-full" />
              <SearchSelect ariaLabel="District" value={district} disabled={!state} onChange={(v) => pickArea(state, v)} options={area(d?.districts, "All districts", district)} className="h-11 w-full" />
            </div>
            <div className="relative"><Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name or ID" aria-label="Search name or ID" className="h-11 rounded-full !pl-10" /></div>
            <p className="text-[13px] text-muted-foreground" role="status">{peopleQ.isLoading ? "Loading…" : d ? `${d.total.toLocaleString("en-IN")} ${d.total === 1 ? "person" : KINDS.find((k) => k.key === kind)!.label.toLowerCase()}${district || state ? ` in ${district || state}` : ""}, ${d.on_duty} on duty now` : ""}</p>
            <ul className="max-h-[21rem] divide-y divide-border/60 overflow-y-auto rounded-2xl border border-border" data-lenis-prevent aria-label="People">
              {(d?.rows ?? []).map((p) => {
                const on = person?.id === p.id;
                const said = again?.candidate_id === p.id;
                return (
                  <li key={p.id} className={cn("flex items-center", on && "bg-accent/10")}>
                    <button type="button" aria-pressed={on} disabled={said} onClick={() => setPerson(on ? null : p)} className="flex disabled:opacity-60 min-h-14 min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left">
                      <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full border", on ? "border-accent bg-accent text-white" : "border-border")}>{on && <Check className="h-4 w-4" />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2"><span className="truncate text-sm font-medium">{p.name}</span><span className="shrink-0 text-xs text-muted-foreground">{p.code}</span></span>
                        <span className="block truncate text-xs text-muted-foreground" title={p.areas}>{[p.km != null ? `${p.km} km away` : null, p.areas ?? p.site].filter(Boolean).join(" · ") || "No area saved"}</span>
                        {(said || !p.has_app || p.open_alerts > 0) && <span className="block truncate text-xs text-amber-700 dark:text-amber-400">{[said && (again?.status === "declined" ? "Refused this alert" : "Did not answer this alert"), !p.has_app && "No phone app, call too", p.open_alerts > 0 && `${p.open_alerts} open alert`].filter(Boolean).join(" · ")}</span>}
                      </span>
                      <span className={cn("shrink-0 text-xs font-medium", p.on_duty ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>{p.on_duty ? "On duty" : "Not on duty"}</span>
                    </button>
                    {p.mobile && <a href={`tel:${p.mobile}`} aria-label={`Call ${p.name}`} className="mr-1 grid h-11 w-11 shrink-0 place-items-center rounded-full text-accent hover:bg-secondary"><Phone className="h-4 w-4" /></a>}
                  </li>
                );
              })}
              {d && !d.rows.length && <li className="p-4 text-sm text-muted-foreground">Nobody here. Choose another district or state.</li>}
              {peopleQ.error && <li className="p-4 text-sm text-destructive">{errorText(peopleQ.error, "The list could not load.")}</li>}
            </ul>
            {d && d.total > 30 && <div className="flex items-center justify-between text-sm"><Button type="button" size="sm" variant="outline" className="rounded-full" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="tabular-nums text-muted-foreground">{page} / {Math.ceil(d.total / 30)}</span><Button type="button" size="sm" variant="outline" className="rounded-full" disabled={page * 30 >= d.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3 md:col-span-2">
            <span className="text-sm text-muted-foreground">{missing || `To ${person!.name}, for ${site!.name}`}</span>
            <Button type="submit" size="lg" data-no-confirm="true" className="h-12 rounded-full" disabled={!!missing || send.isPending}>{send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Siren className="h-4 w-4" />}Send alert</Button>
          </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
