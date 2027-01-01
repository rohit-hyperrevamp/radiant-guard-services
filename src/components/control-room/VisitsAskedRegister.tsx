import { useDeferredValue, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CharterPagination } from "@/components/CharterPagination";
import { ClientVisitsDialog } from "@/components/control-room/ClientVisitsDialog";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cancelFieldVisitRequest } from "@/lib/field-visit-requests";
import { fetchVisitsAsked, visitAskedState, VISITS_ASKED, type ClientVisitRow, type VisitAsked } from "@/lib/deployments";
import { pollMs } from "@/lib/device-perf";
import { errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";

const TONE = { wait: "bg-amber-500/15 text-amber-800 dark:text-amber-300", bad: "bg-destructive/15 text-destructive", go: "bg-blue-500/15 text-blue-800 dark:text-blue-300", done: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300", off: "bg-secondary text-muted-foreground" };
const at = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");
const Chip = ({ v }: { v: VisitAsked }) => { const s = visitAskedState(v); return <span className={cn("inline-block rounded-full px-2.5 py-1 text-[12px] font-medium", TONE[s.tone])}>{s.label}</span>; };
const proofOf = (v: VisitAsked) => ({ id: v.unit_id, code: v.unit_code ?? null, name: v.site }) as ClientVisitRow;

/** Visits that were asked for: who answered, who is there, and the proof afterwards. */
export function VisitsAskedRegister({ canSend, onAgain }: { canSend: boolean; onAgain: (v: VisitAsked) => void }) {
  const [show, setShow] = useState("open");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [one, setOne] = useState<VisitAsked | null>(null);
  const [proof, setProof] = useState<VisitAsked | null>(null);
  const s = useDeferredValue(search.trim());
  const q = useQuery({ queryKey: [VISITS_ASKED, show, s, page], placeholderData: keepPreviousData, refetchInterval: () => pollMs(20_000), queryFn: () => fetchVisitsAsked(show, s, page) });
  const qc = useQueryClient();
  const [why, setWhy] = useState<string | null>(null); // the cancel box is open
  const cancel = useMutation({
    mutationFn: (v: VisitAsked) => cancelFieldVisitRequest(v.id, why ?? ""),
    onSuccess: () => { toast.success("Visit cancelled. The officer is told."); setWhy(null); setOne(null); void qc.invalidateQueries({ queryKey: [VISITS_ASKED] }); },
    onError: (e) => { toast.error(errorText(e, "Could not cancel. Try again.")); void qc.invalidateQueries({ queryKey: [VISITS_ASKED] }); },
  });
  const c = q.data?.counts;
  const total = c?.[show as keyof typeof c] ?? 0;
  const again = (v: VisitAsked) => canSend && (v.grp === "refused" || (v.grp === "open" && !!v.no_answer_at));
  const facts: Array<[string, string | undefined]> = one ? [["Sent to", [one.name, one.code].filter(Boolean).join(" · ")], ["Reason", one.reason], ["Sent", `${at(one.created_at)}${one.asked_by ? ` by ${one.asked_by}` : ""}`], ["Accepted", at(one.answered_at)], ["Reached", at(one.reached_at)], ["Finished", at(one.done_at)], [one.grp === "cancelled" ? "Why cancelled" : "Why refused", one.decline_reason]] : [];
  return (
    <>
      <RegisterCard title="Visits asked" subtitle={c ? `${c.open} open, ${c.done} done` : "Loading…"}
        tabs={<RegisterTabs label="Visits" value={show} onChange={(v) => { setShow(v); setPage(1); }} items={[{ value: "open", label: "Open", count: c?.open }, { value: "refused", label: "Refused", count: c?.refused }, { value: "done", label: "Done", count: c?.done }, { value: "cancelled", label: "Cancelled", count: c?.cancelled }, { value: "all", label: "All", count: c?.all }]} />}
        search={<RegisterSearch value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search person, client or CLI code" />} count={`${total.toLocaleString("en-IN")} ${total === 1 ? "visit" : "visits"}`}>
        <table className="ios-table w-full text-sm">
          <thead className="text-left text-[12px] text-muted-foreground"><tr className="border-b border-border">{["Client", "Sent to", "Reason", "Sent", "Status"].map((h) => <th key={h} className="px-5 py-3.5 font-medium">{h}</th>)}<th className="px-5 py-3.5" data-col="actions" /></tr></thead>
          <tbody className="divide-y divide-border">
            {(q.data?.rows ?? []).map((v) => (
              <tr key={v.id} className="cursor-pointer hover:bg-secondary/70" onClick={() => setOne(v)}>
                <td className="px-5 py-3" data-label="Client"><RegisterNameCell name={v.site} secondary={v.unit_code} /></td>
                <td className="px-5 py-3" data-label="Sent to">{v.name} <span className="text-muted-foreground">{v.code}</span></td>
                <td className="px-5 py-3" data-label="Reason"><span className="block truncate" title={v.reason}>{v.priority === "emergency" && <b className="text-destructive">Urgent: </b>}{v.reason}</span></td>
                <td className="px-5 py-3" data-label="Sent">{at(v.created_at)}</td>
                <td className="px-5 py-3" data-label="Status"><Chip v={v} /></td>
                <td className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                  {again(v) ? <Button size="sm" className="rounded-full" onClick={() => onAgain(v)}>Send to someone else</Button> : <Button size="sm" variant="outline" className="rounded-full" onClick={() => (v.grp === "done" ? setProof(v) : setOne(v))}>{v.grp === "done" ? "See proof" : "View"}</Button>}
                </td>
              </tr>))}
            {!q.data?.rows.length && <tr><td colSpan={6} className="px-5 py-10 text-center text-muted-foreground">{q.isLoading ? "Loading…" : q.error ? errorText(q.error, "The list could not load.") : show === "open" ? "No open visit." : "Nothing here."}</td></tr>}
          </tbody>
        </table>
        <CharterPagination page={page - 1} pageCount={Math.max(1, Math.ceil(total / 25))} total={total} pageSize={25} onPageChange={(p) => setPage(p + 1)} noun="visits" />
      </RegisterCard>
      <Dialog open={!!one} onOpenChange={(o) => { if (!o) { setOne(null); setWhy(null); } }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle className="break-words pr-8">{one?.site}</DialogTitle><DialogDescription>{one?.unit_code}</DialogDescription></DialogHeader>
          {one && <div className="grid gap-4"><span><Chip v={one} /></span>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="whitespace-pre-line break-words">{v}</dd></div>)}</dl>
            {why !== null && <div className="grid gap-2"><label className="grid gap-1.5 text-sm">Why is it cancelled?<Textarea autoFocus rows={2} value={why} onChange={(e) => setWhy(e.target.value)} /></label>
              <div className="flex flex-wrap justify-end gap-2"><Button variant="outline" className="h-11 rounded-full" disabled={cancel.isPending} onClick={() => setWhy(null)}>Keep the visit</Button><Button variant="destructive" className="h-11 rounded-full" disabled={!why.trim() || cancel.isPending} onClick={() => cancel.mutate(one)}>{cancel.isPending ? "Cancelling…" : "Cancel visit"}</Button></div></div>}
            <div className={cn("flex flex-wrap justify-end gap-2", why !== null && "hidden")}>{canSend && one.grp === "open" && !one.reached_at && <Button variant="outline" className="h-11 rounded-full text-destructive" onClick={() => setWhy("")}>Cancel visit</Button>}{one.mobile && <Button asChild variant="outline" className="h-11 rounded-full"><a href={`tel:${one.mobile}`}>Call {one.name.split(" ")[0]}</a></Button>}
              {one.grp === "done" && <Button className="h-11 rounded-full" onClick={() => { setProof(one); setOne(null); }}>See proof</Button>}
              {again(one) && <Button className="h-11 rounded-full" onClick={() => { onAgain(one); setOne(null); }}>Send to someone else</Button>}</div></div>}
        </DialogContent>
      </Dialog>
      <ClientVisitsDialog client={proof ? proofOf(proof) : null} onClose={() => setProof(null)} />
    </>
  );
}
