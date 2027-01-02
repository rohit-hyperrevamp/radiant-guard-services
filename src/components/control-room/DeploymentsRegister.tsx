import { useDeferredValue, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Phone, Send, Siren, XCircle } from "lucide-react";
import { toast } from "sonner";
import { CharterPagination } from "@/components/CharterPagination";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { RaiseRequestDialog, type RequestStart } from "@/components/control-room/RaiseRequestDialog";
import { useMobileApp } from "@/components/mobile/mobile-app";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cancelDeployment, DEPLOYMENTS, deploymentState, deploymentWhen, fetchDeployments, needText, type Deployment, type DeploymentShow } from "@/lib/deployments";
import { pollMs } from "@/lib/device-perf";
import { errorText } from "@/lib/form-copy";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { cn } from "@/lib/utils";

const TONE = {
  wait: "bg-amber-500/15 text-amber-800 dark:text-amber-300", bad: "bg-destructive/15 text-destructive", go: "bg-blue-500/15 text-blue-800 dark:text-blue-300",
  done: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300", off: "bg-secondary text-muted-foreground",
};
const at = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");
const ASKED = { call: "Phone call", email: "Email", other: "Other" };
export const DeploymentChip = ({ d }: { d: Deployment }) => { const s = deploymentState(d); return <span className={cn("inline-block rounded-full px-2.5 py-1 text-[12px] font-medium", TONE[s.tone])}>{s.label}</span>; };

export function useDeployments(show: DeploymentShow, search = "", page = 1) {
  const ready = useHasSupabaseSession();
  return useQuery({ queryKey: [DEPLOYMENTS, show, search, page], enabled: ready, placeholderData: keepPreviousData, refetchInterval: () => pollMs(20_000), queryFn: () => fetchDeployments(show, search, page) });
}

/** Every alert the control room sent: who answered, the reply, the guards placed. */
export function DeploymentsRegister({ openId, onOpenId, canSend }: { openId?: string; onOpenId: (id: string | null) => void; canSend: boolean }) {
  const phone = useMobileApp();
  const [show, setShow] = useState<DeploymentShow>("open");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [send, setSend] = useState<RequestStart | null>(null);
  const [stop, setStop] = useState<Deployment | null>(null);
  const q = useDeployments(show, useDeferredValue(search.trim()), page);
  const one = useQuery({ queryKey: [DEPLOYMENTS, "one", openId], enabled: !!openId, refetchInterval: 20_000, queryFn: () => fetchDeployments("all", "", 1, openId) });
  const c = q.data?.counts;
  const total = c?.[show] ?? 0;
  const change = (fn: () => void) => { fn(); setPage(1); };
  const again = (d: Deployment) => { onOpenId(null); setSend({ kind: "deploy", again: d }); };
  const canAgain = (d: Deployment) => canSend && !d.sent_again && (d.status === "declined" || (d.status === "sent" && !!d.no_answer_at));
  return (
    <>
      {/* On phones a card's actions fold into "⋯"; the main button stays in the page. */}
      {phone && canSend && <Button size="lg" className="mb-3 h-12 w-full rounded-full" onClick={() => setSend({ kind: "deploy" })}><Siren className="h-5 w-5" />Send alert</Button>}
      <RegisterCard title="Temporary deployments" subtitle={c ? `${c.waiting} waiting for an answer, ${c.accepted} accepted, ${c.done_today} done today` : "Loading…"}
        actions={canSend && !phone ? <Button className="h-10 rounded-full" onClick={() => setSend({ kind: "deploy" })}><Siren className="h-4 w-4" />Send alert</Button> : undefined}
        tabs={<RegisterTabs label="Deployments" value={show} onChange={(v) => change(() => setShow(v as DeploymentShow))} items={[
          { value: "open", label: "Open", count: c?.open }, { value: "declined", label: "Refused", count: c?.declined }, { value: "done", label: "Done", count: c?.done }, { value: "cancelled", label: "Cancelled", count: c?.cancelled }, { value: "all", label: "All", count: c?.all }]} />}
        search={<RegisterSearch value={search} onChange={(v) => change(() => setSearch(v))} placeholder="Search person, client or CLI code" />} count={`${total.toLocaleString("en-IN")} ${total === 1 ? "alert" : "alerts"}`}>
        <table className="ios-table w-full text-sm">
          <thead className="text-left text-[12px] text-muted-foreground"><tr className="border-b border-border">
            {["Client", "Sent to", "Needed", "When", "Status", "Reply"].map((h) => <th key={h} className="px-5 py-3.5 font-medium">{h}</th>)}<th className="px-5 py-3.5" data-col="actions" /></tr></thead>
          <tbody className="divide-y divide-border">
            {(q.data?.rows ?? []).map((d) => (
              <tr key={d.id} className="cursor-pointer hover:bg-secondary/70" onClick={() => onOpenId(d.id)}>
                <td className="px-5 py-3" data-label="Client"><RegisterNameCell name={d.place ? `${d.site}, ${d.place}` : d.site} secondary={d.unit_code} /></td>
                <td className="px-5 py-3" data-label="Sent to">{d.name} <span className="text-muted-foreground">{d.code}</span></td>
                <td className="px-5 py-3 " data-label="Needed"><span className="block truncate" title={needText(d)}>{needText(d)}</span></td>
                <td className="px-5 py-3" data-label="When">{deploymentWhen(d)}</td>
                <td className="px-5 py-3" data-label="Status"><DeploymentChip d={d} /></td>
                <td className="px-5 py-3" data-label="Reply"><span className="block truncate" title={d.reply ?? d.done_note}>{d.reply ?? d.done_note ?? <span className="text-muted-foreground">None</span>}</span></td>
                <td className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                  <span className="inline-flex items-center gap-1">
                    {canAgain(d) ? <Button size="sm" className="rounded-full" onClick={() => again(d)}>Send to someone else</Button> : <Button size="sm" variant="outline" className="rounded-full" onClick={() => onOpenId(d.id)}>View</Button>}
                    <RowActionsMenu actions={[{ label: "View", onClick: () => onOpenId(d.id) }, { label: "Cancel alert", icon: XCircle, destructive: true, hidden: !canSend || !["sent", "accepted"].includes(d.status), onClick: () => setStop(d) }]} />
                  </span>
                </td>
              </tr>
            ))}
            {!q.data?.rows.length && <tr><td colSpan={7} className="px-5 py-10 text-center text-muted-foreground">{q.isLoading ? "Loading…" : q.error ? errorText(q.error, "The list could not load.") : show === "open" ? "No open alert." : "Nothing here."}</td></tr>}
          </tbody>
        </table>
        <CharterPagination page={page - 1} pageCount={Math.max(1, Math.ceil(total / 25))} total={total} pageSize={25} onPageChange={(p) => setPage(p + 1)} noun="alerts" />
      </RegisterCard>
      <DeploymentView d={openId ? one.data?.rows[0] ?? null : null} loading={!!openId && one.isLoading} failed={!!openId && (one.isError || (one.isSuccess && !one.data.rows.length))} onClose={() => onOpenId(null)} canSend={canSend} again={canAgain} onAgain={again} onStop={setStop} />
      <RaiseRequestDialog start={send} onClose={() => setSend(null)} />
      <StopDialog d={stop} onClose={() => setStop(null)} />
    </>
  );
}

function DeploymentView({ d, loading, failed, onClose, canSend, again, onAgain, onStop }: { d: Deployment | null; loading: boolean; failed: boolean; onClose: () => void; canSend: boolean; again: (d: Deployment) => boolean; onAgain: (d: Deployment) => void; onStop: (d: Deployment) => void }) {
  const facts: Array<[string, string | undefined]> = d ? [
    ["Area", [d.district, d.state].filter(Boolean).join(", ")], ["Needed", needText(d)], ["Place", d.place ? [d.place, d.address].filter(Boolean).join(", ") : "The client's own site"], ["When", deploymentWhen(d)], ["Client asked by", ASKED[d.asked_by]], ["Sent by", `${d.sent_by}, ${at(d.created_at)}`],
    ["Answered", at(d.responded_at)], ["Reply", d.reply], ["Billed as", d.temp_code ? `${d.temp_code}, separate temporary client` : undefined], ["Rang", d.status === "sent" ? `${d.rings} of 4 times` : undefined], ["Done", d.done_at ? `${at(d.done_at)}, ${d.placed} of ${d.people_needed} placed` : undefined], ["Cancelled", at(d.cancelled_at)], ["Note", d.done_note]] : [];
  return (
    <Dialog open={!!d || loading || failed} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{d ? d.site : "Temporary deployment"}</DialogTitle><DialogDescription>{d ? [d.unit_code, `sent to ${d.name}`, d.code].filter(Boolean).join(" · ") : failed ? "This alert cannot be shown. Check the internet and open it again." : "Loading…"}</DialogDescription></DialogHeader>
        {d && (
          <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-2"><DeploymentChip d={d} />{d.mobile && <Button asChild size="sm" variant="outline" className="rounded-full"><a href={`tel:${d.mobile}`}><Phone className="h-4 w-4" />Call {d.name.split(" ")[0]}</a></Button>}</div>
            <p className="whitespace-pre-line break-words rounded-2xl bg-muted p-3 text-sm">“{d.message}”</p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-words">{v}</dd></div>)}</dl>
            <div><h3 className="text-sm font-semibold">Guards added ({d.people.length})</h3>
              {d.people.length ? <ul className="mt-1 divide-y divide-border/60 text-sm">{d.people.map((p, i) => <li key={`${p.name}${i}`} className="flex justify-between gap-3 py-2"><span className="min-w-0 truncate">{p.name}{p.code ? ` · ${p.code}` : ""}</span><span className="shrink-0 text-muted-foreground">{p.how === "temporary" ? "Temporary guard" : "Our guard"}, {p.state === "ready" ? "ready" : p.state === "sent_back" ? "sent back" : "waiting"}</span></li>)}</ul>
                : <p className="mt-1 text-sm text-muted-foreground">{d.status === "accepted" ? "Nobody added yet." : "None."}</p>}</div>
            {canSend && <div className="flex flex-wrap justify-end gap-2">
              {["sent", "accepted"].includes(d.status) && <Button variant="outline" className="rounded-full" onClick={() => { onClose(); onStop(d); }}>Cancel alert</Button>}
              {again(d) && <Button className="rounded-full" onClick={() => onAgain(d)}><Send className="h-4 w-4" />Send to someone else</Button>}</div>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function StopDialog({ d, onClose }: { d: Deployment | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [why, setWhy] = useState("");
  const run = useMutation({ mutationFn: () => cancelDeployment(d!.id, why.trim()), onSuccess: () => { toast.success("Alert cancelled. The person is told."); setWhy(""); void qc.invalidateQueries({ queryKey: [DEPLOYMENTS] }); onClose(); }, onError: (e) => toast.error(errorText(e, "Could not cancel. Try again.")) });
  return (
    <Dialog open={!!d} onOpenChange={(o) => { if (!o && !run.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Cancel this alert?</DialogTitle><DialogDescription>{d ? `${d.name} is told that ${d.site} does not need it any more.` : ""}</DialogDescription></DialogHeader>
        <Textarea aria-label="Why is it cancelled?" rows={2} maxLength={300} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why is it cancelled?" />
        <div className="flex justify-end gap-2"><Button variant="outline" className="rounded-full" onClick={onClose}>Back</Button><Button variant="destructive" data-no-confirm="true" className="rounded-full" disabled={!why.trim() || run.isPending} onClick={() => run.mutate()}>{run.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Cancel alert</Button></div>
      </DialogContent>
    </Dialog>
  );
}

/** Leadership's dashboard and the control room dashboard: how the alerts stand now. */
export function DeploymentsCard({ onOpen, className }: { onOpen: (id?: string) => void; className?: string }) {
  const { isSuperAdmin, canExplicit } = useCurrentPermissions();
  const allowed = isSuperAdmin || canExplicit("field_sense", "deployments");
  return allowed ? <DeploymentsCardBody onOpen={onOpen} className={className} /> : null;
}
function DeploymentsCardBody({ onOpen, className }: { onOpen: (id?: string) => void; className?: string }) {
  const q = useDeployments("all");
  const c = q.data?.counts;
  const now = (q.data?.rows ?? []).slice(0, 5);
  return (
    <section className={cn("rounded-[var(--r-card)] bg-card p-4 shadow-sm sm:p-5", className)} aria-label="Temporary deployments">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h2 className="flex items-center gap-2 text-base font-semibold"><Siren className="h-5 w-5 text-destructive" />Temporary deployments</h2>
          <p className="text-[13px] text-muted-foreground">Sent by the control room when a client needs guards.</p></div>
        <Button size="sm" variant="outline" className="rounded-full" onClick={() => onOpen()}>Open all</Button>
      </div>
      {q.error ? <p role="alert" className="mt-3 text-sm text-destructive">{errorText(q.error, "The list could not load.")}</p> : <>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([["Waiting", c?.waiting, "text-amber-700 dark:text-amber-400"], ["Accepted", c?.accepted, "text-blue-700 dark:text-blue-400"], ["Refused", c?.declined_open, "text-destructive"], ["Done today", c?.done_today, "text-emerald-700 dark:text-emerald-400"]] as const).map(([l, n, tone]) => (
            <div key={l} className="rounded-2xl bg-muted px-3 py-2.5"><p className={cn("text-2xl font-semibold tabular-nums", n ? tone : "text-foreground")}>{n ?? "…"}</p><p className="text-[12px] text-muted-foreground">{l}</p></div>))}
        </div>
        {now.length ? <ul className="mt-3 divide-y divide-border/60">{now.map((d) => <li key={d.id}><button type="button" data-panel="true" onClick={() => onOpen(d.id)} className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left">
          <span className="min-w-0"><span className="block truncate text-sm font-medium">{d.site}</span><span className="block truncate text-xs text-muted-foreground">{d.name}, {deploymentWhen(d)}{d.reply ? `: ${d.reply}` : ""}</span></span><span className="shrink-0"><DeploymentChip d={d} /></span></button></li>)}</ul>
          : q.isSuccess && <p className="mt-3 text-sm text-muted-foreground">No alert has been sent yet.</p>}
      </>}
    </section>
  );
}
