import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, ChevronDown, MapPin, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchClientMeetings, fetchMeetingsDue } from "@/lib/client-meetings";
import { pollMs } from "@/lib/device-perf";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

const lastWords = (iso: string | null) => (iso ? `last met ${new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}` : "no meeting yet");
const useDue = () => {
  const ready = useHasSupabaseSession();
  // Managers only: a field officer has their own list on their page.
  const { isLoading, isFieldOfficer } = useCurrentPermissions();
  return useQuery({ queryKey: ["client-meetings-due"], enabled: ready && !isLoading && !isFieldOfficer, staleTime: 60_000, refetchInterval: () => pollMs(120_000), queryFn: fetchMeetingsDue });
};

/** Red list for managers: which officer has not met which client (field officer weekly, operations manager 2 weeks). */
export function ClientMeetingsDueCard({ className }: { className?: string }) {
  const q = useDue();
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const rows = q.data ?? [];
  const sites = rows.reduce((n, r) => n + r.due, 0);
  if (q.isLoading) return null;
  if (q.error) return <p role="alert" className="rounded-2xl bg-card p-4 text-[13px] text-destructive">The client meeting list could not load.</p>;
  if (!rows.length) return <p className={cn("flex items-center gap-2 rounded-2xl bg-card p-4 text-[14px]", className)}><CheckCircle2 className="h-5 w-5 text-emerald-600" /> Every client has been met this week.</p>;
  return (
    <section className={cn("rounded-[var(--r-card)] border border-destructive/40 bg-destructive/5 p-4 sm:p-5", className)} aria-label="Client meetings due">
      <h2 className="flex items-center gap-2 text-base font-semibold text-destructive"><AlertTriangle className="h-5 w-5 shrink-0" /> Client meetings due: {sites}</h2>
      <p className="mt-0.5 text-[13px] text-muted-foreground">Field officers meet every client once a week, operations managers once in 2 weeks.</p>
      <ul className="mt-3 divide-y divide-border/60">
        {(all ? rows : rows.slice(0, 6)).map((r) => (
          <li key={r.candidate_id} className="py-1.5">
            <div className="flex items-center gap-2">
              <button type="button" data-panel="true" aria-expanded={open === r.candidate_id} onClick={() => setOpen(open === r.candidate_id ? null : r.candidate_id)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left">
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition", open === r.candidate_id && "rotate-180")} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium text-foreground">{r.name}</span>
                  <span className="block truncate text-[12px] text-muted-foreground">{[r.code, r.role_key === "operations_manager" ? "Operations manager" : "Field officer"].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="shrink-0 rounded-full bg-destructive px-2.5 py-0.5 text-[12px] font-semibold tabular-nums text-white">{r.due} of {r.sites}</span>
              </button>
              {r.mobile && <a href={`tel:${r.mobile}`} aria-label={`Call ${r.name}`} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-accent hover:bg-card"><Phone className="h-4 w-4" /></a>}
            </div>
            {open === r.candidate_id && (
              <ul className="mb-2 ml-6 max-h-64 space-y-1 overflow-y-auto text-[13px]">
                {r.due_sites.map((s) => <li key={s.unit_id} className="break-words">{s.name} <span className="text-muted-foreground">· {lastWords(s.last)}</span></li>)}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {rows.length > 6 && <Button variant="ghost" className="mt-1 h-10 rounded-full" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${rows.length} people`}</Button>}
    </section>
  );
}

/** Control room: one red button over the map; the list opens on top. */
export function ClientMeetingsDueTile({ className }: { className?: string }) {
  const q = useDue();
  const [open, setOpen] = useState(false);
  const sites = (q.data ?? []).reduce((n, r) => n + r.due, 0);
  if (!sites) return null;
  return (
    <>
      <button type="button" data-panel="true" onClick={() => setOpen(true)} className={cn("cr-glass min-w-0 rounded-2xl text-left ring-1 ring-destructive/50", className)}>
        <span className="flex items-center justify-between gap-1"><span className="text-[22px] font-medium leading-none tabular-nums text-destructive">{sites}</span><AlertTriangle className="h-4 w-4 shrink-0 text-destructive" /></span>
        <span className="mt-1.5 block truncate text-[12px] leading-tight text-muted-foreground">Meetings due</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader><DialogTitle>Client meetings due</DialogTitle></DialogHeader>
          <ClientMeetingsDueCard />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Operations manager's own clients: least met first, and the way into their own visits. */
export function MyClientMeetingsCard({ candidateId, className }: { candidateId: string; className?: string }) {
  const q = useQuery({ queryKey: ["my-client-meetings", candidateId], staleTime: 60_000, queryFn: () => fetchClientMeetings(candidateId) });
  const rows = q.data ?? [];
  const due = rows.filter((r) => r.due);
  return (
    <section className={cn("rounded-[var(--r-card)] bg-card p-4 shadow-sm sm:p-5", className)} aria-label="My client visits">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">My client visits</h2>
          <p className={cn("text-[13px]", due.length ? "font-medium text-destructive" : "text-muted-foreground")}>
            {q.isLoading ? "Loading your clients…" : q.error ? "Your clients could not load." : !rows.length ? "No clients are mapped to you yet. You can still visit any client." : due.length ? `${due.length} of ${rows.length} clients need a meeting (once in 2 weeks)` : "You met every client in the last 2 weeks."}
          </p>
        </div>
        <Button asChild className="h-11 rounded-full"><Link to="/admin/field-sense" search={{ my: "1", action: "start-visit" }}><MapPin className="mr-1.5 h-4 w-4" />Visit a client</Link></Button>
      </div>
      {due.length > 0 && (
        <ul className="mt-3 divide-y divide-border/60 text-[14px]">
          {due.slice(0, 5).map((r) => (
            <li key={r.unit_id} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0 truncate font-medium">{[r.customer_name, r.unit_name].filter(Boolean).join(" - ")}</span>
              <span className="shrink-0 text-[12px] text-destructive">{lastWords(r.last_meeting_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
