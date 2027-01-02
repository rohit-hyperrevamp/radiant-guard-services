import { FormField } from "@/components/FormField";
import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, BellRing, FileText } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { InsightStrip } from "@/components/viz/InsightStrip";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { logActivity } from "@/lib/activity-log";
import { supabase } from "@/integrations/supabase/client";
import { PENDING_QK } from "@/components/PendingTracker";
import { DocumentChecklist } from "@/components/recruitment/DocumentChecklist";
import { DOCUMENT_FOLLOWUP_QK } from "@/lib/document-followup-data";
import { useSessionState } from "@/lib/use-session-state";
import { employeeNames, fetchClientSites, fetchMasters, fetchOnboarding, fmtDateTime, inr, openResume, PAGE_SIZE, PUNE_HOME_UNIT, QK, recDb, REC_MODULE, type RecCandidate, type RecOnboarding } from "@/lib/recruitment";

export const Route = createFileRoute("/admin/hr/recruitment/onboarding")({
  head: () => ({
    meta: [
      { title: "Offer approvals — Radiant" },
      { name: "description", content: "Offers waiting for approval, step by step, before the employee ID is created." },
      { property: "og:title", content: "Offer approvals — Radiant" },
      { property: "og:description", content: "Offers waiting for approval, step by step, before the employee ID is created." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: OnboardingQueue,
});

type Row = RecOnboarding & { rec_candidates: RecCandidate | null; requested_by?: string | null };
type ChainState = {
  entity_id: string; request_id: string; step_order: number; step_name: string | null; action_label: string | null;
  step_count: number; is_last: boolean; can_act: boolean; waiting_on: string[]; since: string; last_nudged_at: string | null;
};

function OnboardingQueue() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: QK.onboarding, queryFn: fetchOnboarding });
  const mq = useQuery({ queryKey: QK.masters, queryFn: fetchMasters, staleTime: 600_000 });
  const tab = "pending" as const;
  const [savedPage, setPage] = useSessionState("admin.hr.recruitment.onboarding:page", 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [sendBack, setSendBack] = useState<Row | null>(null);
  const rows = ((q.data ?? []) as Row[]).filter((r) => tab === "pending" ? r.status === "pending" : true);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(savedPage, pages - 1);
  const pageRows = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const namesQ = useQuery({ queryKey: ["rec", "onb-names", pageRows.map((r) => r.offer?.reports_to ?? "").join(",")], queryFn: () => employeeNames(pageRows.map((r) => r.offer?.reports_to ?? "")) });
  // Each offer follows the "Recruitment onboarding" chain in Workflow Manager (e.g. Leadership).
  const chainQ = useQuery({
    queryKey: ["rec", "offer-chain"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("approval_chain_states" as never, { _workflow_key: "recruitment_onboarding" } as never);
      if (error) throw error;
      return new Map(((data ?? []) as unknown as ChainState[]).map((x) => [x.entity_id, x]));
    },
  });
  async function remind(st: ChainState) {
    const { data, error } = await supabase.rpc("pending_nudge" as never, { _kind: "approval", _id: st.request_id } as never);
    if (error) return toast.error(error.message);
    toast.success(`Reminder sent to ${Number(data) || st.waiting_on.length} ${Number(data) === 1 ? "person" : "people"}`);
    void qc.invalidateQueries({ queryKey: ["rec", "offer-chain"] });
    void qc.invalidateQueries({ queryKey: PENDING_QK });
  }
  const guardOffer = pageRows.some((r) => r.offer?.unit_id && r.offer.unit_id !== PUNE_HOME_UNIT);
  const sitesQ = useQuery({ queryKey: QK.clientSites, queryFn: fetchClientSites, enabled: guardOffer, staleTime: 600_000 });
  const nm = (list: { id: string; name: string }[] | undefined, id?: string) => (id && list?.find((x) => x.id === id)?.name) || "—";

  async function onboard(r: Row) {
    setBusy(r.id);
    try {
      const { data, error } = await recDb.rpc("rec_onboard_candidate", { _request_id: r.id });
      if (error) throw error;
      void logActivity({ module: REC_MODULE, action: "onboard", entityType: "rec_onboarding_requests", entityId: r.id, entityLabel: `${r.rec_candidates?.full_name ?? ""} → ${data}` });
      if (data === "next_step") {
        toast.success(`${r.rec_candidates?.full_name ?? "Offer"} approved — sent to the next approver`);
        await qc.invalidateQueries({ queryKey: ["rec"] });
        void qc.invalidateQueries({ queryKey: PENDING_QK });
        return;
      }
      const doj = r.offer?.joining_date;
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      toast.success(`Employee ID ${data} created — ${doj && doj > today ? `goes live on ${doj}` : "live now"}. Set up the salary next.`);
      await qc.invalidateQueries({ queryKey: ["rec"] });
      void qc.invalidateQueries({ queryKey: DOCUMENT_FOLLOWUP_QK });
      const { data: emp } = await recDb.from("rec_onboarding_requests").select("employee_candidate_id").eq("id", r.id).maybeSingle();
      const empId = (emp as { employee_candidate_id?: string } | null)?.employee_candidate_id;
      // The database tells the reporting manager ("New team member") and the recruiter; no page notices needed.
      void qc.invalidateQueries({ queryKey: PENDING_QK });
      if (empId) void navigate({ to: "/admin/employees", search: { tab: "employee", edit: empId } });
    } catch (e) {
      const err = e as { message?: string; details?: string };
      toast.error(err?.message || err?.details || "Could not onboard");
    } finally { setBusy(null); }
  }

  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Hiring" title="Offer approvals" description="Each offer goes through the approval steps set in Workflow Manager. The last step creates the employee ID; the person goes live on the joining date." icon={BadgeCheck}
        kpis={
          <>
            <PageStat label="Offers pending" value={q.isLoading ? "…" : rows.length.toLocaleString("en-IN")} sub="awaiting approval steps" />
            <PageStat label="Waiting on you" value={rows.filter((r) => chainQ.data?.get(r.id)?.can_act).length.toLocaleString("en-IN")} />
            <PageStat
              label="Waiting on others"
              value={rows.filter((r) => { const st = chainQ.data?.get(r.id); return !!st && !st.can_act && st.waiting_on.length > 0; }).length.toLocaleString("en-IN")}
            />
            <PageStat
              label="No approver set"
              value={rows.filter((r) => { const st = chainQ.data?.get(r.id); return !!st && !st.can_act && st.waiting_on.length === 0; }).length.toLocaleString("en-IN")}
            />
          </>
        }
      />
      <InsightStrip
        items={[
          { label: "Onboarded", value: ((q.data ?? []) as Row[]).filter((r) => r.status === "onboarded").length.toLocaleString("en-IN"), sub: "offers that created an employee ID" },
          { label: "Sent back", value: ((q.data ?? []) as Row[]).filter((r) => r.status !== "pending" && r.status !== "onboarded").length.toLocaleString("en-IN"), sub: "returned to HR", negative: true },
        ]}
      />
      {q.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {q.isError && <p className="text-sm text-muted-foreground">The offers could not be read. <button type="button" className="font-medium text-accent" onClick={() => void q.refetch()}>Try again</button></p>}
      {!q.isLoading && !q.isError && pageRows.length === 0 && <p className="text-sm text-muted-foreground">No requests.</p>}
      <div className="space-y-3">
        {pageRows.map((r) => {
          const c = r.rec_candidates; const o = r.offer ?? {};
          return (
            <div key={r.id} className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <Link to="/admin/hr/recruitment/candidates/$recId" params={{ recId: r.candidate_id }} className="font-display font-semibold hover:text-accent">{c?.full_name}</Link>
                  <div className="text-xs text-muted-foreground">{c?.code} · {c?.mobile} · {c?.email} · sent {fmtDateTime(r.created_at)}</div>
                  {r.status === "pending" && chainQ.data?.get(r.id) && (() => {
                    const st = chainQ.data!.get(r.id)!;
                    return (
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        <span className="flex gap-1">
                          {Array.from({ length: st.step_count }, (_, i) => (
                            <span key={i} className={`h-1.5 w-6 rounded-full ${i + 1 < st.step_order ? "bg-emerald-500" : i + 1 === st.step_order ? "bg-accent" : "bg-muted"}`} />
                          ))}
                        </span>
                        <span className="font-medium">Step {st.step_order} of {st.step_count} · {st.step_name}</span>
                        <span className="text-muted-foreground">
                          {st.can_act ? "· waiting on you" : st.waiting_on.length ? `· waiting on ${st.waiting_on.join(", ")}` : "· no approver set — fix in Workflow Manager"}
                        </span>
                      </div>
                    );
                  })()}
                </div>
                <div className="flex flex-wrap gap-2">
                  {c?.resume_path && <Button size="sm" variant="outline" onClick={() => openResume(c.resume_path).catch((e) => toast.error(e.message))}><FileText className="mr-1 h-4 w-4" />Resume</Button>}
                  {r.status === "pending" ? (() => {
                    const st = chainQ.data?.get(r.id);
                    if (st && !st.can_act) {
                      const recent = st.last_nudged_at && Date.now() - new Date(st.last_nudged_at).getTime() < 30 * 60_000;
                      return st.waiting_on.length ? (
                        <Button size="sm" variant="outline" disabled={!!recent} onClick={() => remind(st)} title="Send a reminder notification">
                          <BellRing className="mr-1 h-4 w-4" />{recent ? "Reminded" : "Remind"}
                        </Button>
                      ) : null;
                    }
                    return (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setSendBack(r)}>Send back</Button>
                        <Button size="sm" disabled={busy === r.id} onClick={() => onboard(r)}>
                          {busy === r.id ? "Saving…" : st && !st.is_last ? `${st.action_label || "Approve"} · send to next step` : "Approve & onboard"}
                        </Button>
                      </>
                    );
                  })() : r.status === "onboarded" && r.employee_candidate_id ? (
                    <Link to="/admin/candidates/$id/details" params={{ id: r.employee_candidate_id }} className="self-center text-sm font-medium text-accent">Onboarded · open employee →</Link>
                  ) : <span className="self-center text-sm text-destructive">Sent back{r.decision_note ? `: ${r.decision_note}` : ""}</span>}
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-4">
                <D k="Monthly CTC" v={inr(o.monthly_ctc)} /><D k="Monthly gross" v={inr(o.monthly_gross)} />
                <D k="Date of joining" v={o.joining_date ?? "—"} /><D k="Designation" v={nm(mq.data?.designations, o.designation_id)} />
                <D k="Department" v={nm(mq.data?.departments, o.department_id)} />
                {o.unit_id && o.unit_id !== PUNE_HOME_UNIT ? <D k="Client site" v={sitesQ.data?.find((u) => u.id === o.unit_id)?.label ?? "—"} /> : <D k="Branch" v={nm(mq.data?.branches, o.branch_id)} />}
                <D k="Reports to" v={o.reports_to ? namesQ.data?.get(o.reports_to) ?? "—" : "—"} /><D k="App role" v={(o.role_key && mq.data?.roles.find((x) => x.key === o.role_key)?.name) || "—"} />
                <D k="Experience" v={`${c?.experience_years ?? 0} yrs`} /><D k="Current CTC" v={inr(c?.current_ctc)} />
                <D k="Expected CTC" v={inr(c?.expected_ctc)} /><D k="Rounds cleared" v={`${c?.rounds_cleared ?? 0}/${c?.total_rounds ?? 0}`} />
              </dl>
              {o.notes && <p className="mt-2 rounded-lg bg-muted/40 p-2 text-sm">{o.notes}</p>}
              <DocumentChecklist recId={r.candidate_id} start={o.joining_date ?? null} />
            </div>
          );
        })}
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <span className="text-muted-foreground">Page {page + 1} of {pages}</span>
          <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
      {sendBack && <SendBackDialog row={sendBack} onClose={() => setSendBack(null)} />}
    </div>
  );
}

function D({ k, v }: { k: string; v: string }) {
  return <div className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="truncate">{v}</dd></div>;
}

function SendBackDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  async function save() {
    if (!note.trim()) return toast.error("Tell HR what to change");
    const { error } = await recDb.rpc("rec_send_back", { _request_id: row.id, _note: note.trim() });
    if (error) return toast.error(error.message);
    void logActivity({ module: REC_MODULE, action: "send_back", entityType: "rec_onboarding_requests", entityId: row.id, entityLabel: row.rec_candidates?.full_name ?? "", details: { note } });
    // The recruiter who sent the offer is told by the database ("Sent back: …").
    await qc.invalidateQueries({ queryKey: ["rec"] });
    onClose();
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Send back to HR</DialogTitle></DialogHeader>
        <FormField label="What needs to change?" required><Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={!note.trim()}>Send back</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
