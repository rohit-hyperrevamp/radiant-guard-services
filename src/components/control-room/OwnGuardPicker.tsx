import { useDeferredValue, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Search, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { chip } from "@/components/control-room/PeoplePicker";
import { FormField } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DAY_STATE_LABEL, fetchFreeGuards, shiftOfStart, type DeployLine, type Deployment, type FreeGuard, type FreeShow } from "@/lib/deployments";
import { assignDuty } from "@/lib/duty-assignments";
import { errorText } from "@/lib/form-copy";
import { indiaDate } from "@/lib/work-location";

const SHOW: Array<[FreeShow, string]> = [["available", "Available"], ["finished", "Finished duty today"], ["absent", "Absent"], ["all", "Everyone"]];

/** Send somebody we already have: who is free is first, days and time come from the request. */
export function OwnGuardPicker({ d, line, onClose }: { d: Deployment; line: DeployLine; onClose: () => void }) {
  const qc = useQueryClient();
  const today = indiaDate();
  const [show, setShow] = useState<FreeShow>("available");
  const [text, setText] = useState("");
  const [page, setPage] = useState(1);
  const [who, setWho] = useState<FreeGuard | null>(null);
  const [from, setFrom] = useState(d.start_date > today ? d.start_date : today);
  const [to, setTo] = useState(d.end_date > today ? d.end_date : today);
  const s = useDeferredValue(text.trim());
  const q = useQuery({ queryKey: ["free-guards", d.id, show, s, page], placeholderData: keepPreviousData, queryFn: () => fetchFreeGuards(d.id, show, s, page) });
  const send = useMutation({
    mutationFn: () => assignDuty({ candidateId: who!.id, unitId: d.work_unit_id!, from, to, shift: shiftOfStart(d.start_time!), start: d.start_time!, designationId: line.designation_id, dutyHours: line.hours, note: d.message }),
    onSuccess: () => { toast.success(`${who!.name} is asked. The phone shows the duty.`); void qc.invalidateQueries({ queryKey: ["free-guards"] }); onClose(); },
    onError: (e) => toast.error(errorText(e, "Could not send. Try again.")),
  });
  const total = q.data?.total ?? 0;
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !send.isPending) onClose(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{who ? who.name : "Choose a guard"}</DialogTitle><DialogDescription>{line.role}, {line.hours}-hour duty, {d.place ?? d.site}</DialogDescription></DialogHeader>
        {who ? (
          <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
            <p className="text-sm">{[who.code, who.role, who.site, DAY_STATE_LABEL[who.state]].filter(Boolean).join(" · ")}</p>
            <div className="grid grid-cols-2 gap-3">
              <FormField label="First day" required><Input type="date" className="h-11" min={today} max={d.end_date} value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></FormField>
              <FormField label="Last day" required><Input type="date" className="h-11" min={from} max={d.end_date} value={to} onChange={(e) => setTo(e.target.value)} /></FormField>
            </div>
            <p className="text-sm text-muted-foreground">The guard accepts on the phone. The regular site stays the same.</p>
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" className="h-12 rounded-full" disabled={send.isPending} onClick={() => setWho(null)}>Back</Button>
              <Button type="submit" data-no-confirm="true" className="h-12 rounded-full" disabled={send.isPending || !from || to < from}>{send.isPending ? <Loader2 className="animate-spin" /> : <UserCheck />}Send this guard</Button></div>
          </form>
        ) : (
          <div className="grid min-w-0 gap-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Show">{SHOW.map(([k, l]) => <button key={k} type="button" aria-pressed={show === k} className={chip(show === k)} onClick={() => { setShow(k); setPage(1); }}>{l}{q.data ? ` ${q.data.counts[k]}` : ""}</button>)}</div>
            <div className="relative"><Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} placeholder="Search name, ID or client" aria-label="Search guards" className="h-11 rounded-full !pl-10" /></div>
            <ul className="divide-y divide-border/60">
              {(q.data?.rows ?? []).map((g) => <li key={g.id}><button type="button" disabled={g.busy} onClick={() => setWho(g)} className="flex min-h-14 w-full items-center gap-3 py-2 text-left disabled:opacity-60">
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{g.name} <span className="font-normal text-muted-foreground">{g.code}</span></span><span className="block truncate text-xs text-muted-foreground">{[g.role, g.no_site ? "No client now" : g.site].filter(Boolean).join(" · ")}</span></span>
                <span className="shrink-0 text-xs font-medium text-muted-foreground">{g.added ? "Already asked" : g.busy ? "Has another duty" : DAY_STATE_LABEL[g.state]}</span></button></li>)}
              {!q.data?.rows.length && <li className="py-6 text-center text-sm text-muted-foreground">{q.isLoading ? "Loading…" : q.error ? errorText(q.error, "The list could not load.") : "Nobody here."}</li>}
            </ul>
            {total > 30 && <div className="flex items-center justify-between text-sm"><Button size="sm" variant="outline" className="h-10 rounded-full" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="tabular-nums text-muted-foreground">{page} / {Math.ceil(total / 30)}</span><Button size="sm" variant="outline" className="h-10 rounded-full" disabled={page * 30 >= total} onClick={() => setPage(page + 1)}>Next</Button></div>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
