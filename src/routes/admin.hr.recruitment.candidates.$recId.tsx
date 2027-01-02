import { errorText } from "@/lib/form-copy";
import { FormFooter } from "@/components/FormFooter";
import { FormField, useFormErrors } from "@/components/FormField";
import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CalendarPlus, Check, MoreHorizontal, FileText, Pause, Send, Upload, UserCheck, UserCog, UserMinus, X } from "lucide-react";
import { toast } from "sonner";
import { formatDate } from "@/lib/format";
import { PageHeader } from "@/components/PageHeader";
import { EmployeePicker } from "@/components/EmployeePicker";
import { SearchSelect } from "@/components/SearchSelect";
import { UnitDesignationSelect } from "@/components/UnitDesignationSelect";
import { InterviewResultDialog } from "@/components/recruitment/InterviewResultDialog";
import { EmployeeDetailsDialog } from "@/components/recruitment/EmployeeDetailsDialog";
import { SensitiveValue } from "@/components/SensitiveValue";
import { CandidateDocumentsSection } from "@/components/recruitment/CandidateDocumentsSection";
import { CancelInterviewDialog, InterviewResponseBadge, ReassignInterviewDialog } from "@/components/recruitment/InterviewResponse";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { createNotification } from "@/lib/notifications";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { logActivity } from "@/lib/activity-log";
import { useCurrentPermissions } from "@/lib/rbac";
import { supabase } from "@/integrations/supabase/client";
import {
  addEvent, employeeNames, interviewerCanBeNotified, fetchCandidate, fetchMasters, fetchOpenings, fmtDateTime, inr, missingEmployeeDetails, notifyEmployee,
  fetchClientSites, nextHiringStep, openResume, PUNE_HOME_UNIT, QK, recDb, REC_MODULE, stageLabel, stageTone, uploadResume,
  type RecCandidate, type RecInterview, type RecOffer,
} from "@/lib/recruitment";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/hr/recruitment/candidates/$recId")({
  head: () => ({
    meta: [
      { title: "Recruitment Candidate — Radiant" },
      { name: "description", content: "Candidate profile, interview rounds, offer and onboarding." },
      { property: "og:title", content: "Recruitment Candidate — Radiant" },
      { property: "og:description", content: "Candidate profile, interview rounds, offer and onboarding." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CandidatePage,
});

const STAGE_MOVED = "This person has moved to another stage meanwhile. The page is refreshed: please look at it again.";
const ACTIVE_FOR_SCHEDULE = ["new", "screening", "round_1", "round_2", "round_3"];

function CandidatePage() {
  const { recId } = Route.useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: QK.candidate(recId), queryFn: () => fetchCandidate(recId) });
  const oq = useQuery({ queryKey: QK.openings, queryFn: fetchOpenings });
  const mq = useQuery({ queryKey: QK.masters, queryFn: fetchMasters, staleTime: 600_000 });
  const { can, canSub } = useCurrentPermissions();
  const isRecruiter = can("recruitment");
  // Filling / changing employee details is an edit: Recruitment → Candidates (Edit).
  const canEditCandidate = canSub("recruitment", "candidates", "edit");
  const meQ = useQuery({ queryKey: ["auth", "my-candidate-id"], queryFn: async () => (await supabase.rpc("current_user_candidate_id")).data as string | null, staleTime: 300_000 });
  const c = q.data?.candidate;
  const interviews = q.data?.interviews ?? [];
  const namesQ = useQuery({
    queryKey: ["rec", "cand-names", recId, interviews.map((i) => i.interviewer_id).join(","), c?.offer?.reports_to ?? ""],
    queryFn: () => employeeNames([...interviews.map((i) => i.interviewer_id), c?.offer?.reports_to ?? ""]),
    enabled: !!c,
  });
  const [schedule, setSchedule] = useState(false);
  const [reassign, setReassign] = useState<RecInterview | null>(null);
  const [cancelI, setCancelI] = useState<RecInterview | null>(null);
  const [result, setResult] = useState<{ i: RecInterview; d: "approved" | "rejected" } | null>(null);
  const [closeAs, setCloseAs] = useState<"rejected" | "withdrawn" | null>(null);
  const [offerOpen, setOfferOpen] = useState(false);
  const [resched, setResched] = useState<RecInterview | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);

  if (q.isLoading) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  if (q.isError) return <div className="p-6 text-sm text-muted-foreground">This candidate could not be read. <button type="button" className="font-medium text-accent" onClick={() => void q.refetch()}>Try again</button></div>;
  if (!c) return <div className="p-6 text-sm text-muted-foreground">Candidate not found or you don't have access.</div>;

  const opening = (oq.data ?? []).find((o) => o.id === c.opening_id);
  const rounds = [...(opening?.rec_opening_rounds ?? [])].sort((a, b) => a.round_no - b.round_no);
  const nextRound = c.rounds_cleared + 1;
  const hasScheduledNext = interviews.some((i) => i.round_no === nextRound && i.status === "scheduled");
  const canSchedule = ACTIVE_FOR_SCHEDULE.includes(c.stage) && nextRound <= c.total_rounds && !hasScheduledNext;
  const refresh = () => qc.invalidateQueries({ queryKey: ["rec"] });
  // Only the assigned interviewer decides a round; recruiters may only reschedule/cancel.
  const current = interviews.find((i) => i.status === "scheduled" && i.interviewer_id === meQ.data);
  const pendingForOthers = !current && isRecruiter ? interviews.find((i) => i.status === "scheduled") : undefined;
  const interviewerFor = (details: string) => {
    const m = details.match(/Round (\d)/i);
    if (!m) return "";
    const iv = [...interviews].reverse().find((i) => i.round_no === Number(m[1]));
    return iv ? namesQ.data?.get(iv.interviewer_id) ?? "" : "";
  };
  const recSubject = { kind: "recruit" as const, id: c.id, name: c.full_name };
  const closed = ["onboarded", "rejected", "withdrawn", "pending_onboarding"].includes(c.stage);
  const missing = missingEmployeeDetails(c.employee_details);

  async function setStage(stage: string, extra: Partial<RecCandidate> = {}) {
    const { data: moved, error: moveError } = await recDb.from("rec_candidates").update({ stage, ...extra }).eq("id", c!.id).eq("stage", c!.stage).select("id");
    const error = moveError ?? (moved?.length ? null : new Error(STAGE_MOVED));
    if (error && !moveError) void qc.invalidateQueries({ queryKey: ["rec"] });
    if (error) return toast.error(error.message);
    void logActivity({ module: REC_MODULE, action: "stage_change", entityType: "rec_candidates", entityId: c!.id, entityLabel: c!.code, details: { from: c!.stage, to: stage } });
    await refresh();
  }

  async function onResume(file: File) {
    try { await uploadResume(c!.id, file); await addEvent(c!.id, "resume", file.name); toast.success("Resume uploaded"); await refresh(); }
    catch (e) { toast.error((e as Error).message); }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow={`Recruitment · ${c.code}`}
        title={c.full_name}
        description={[opening?.title, c.mobile, c.email].filter(Boolean).join(" · ")}
        icon={UserCheck}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("inline-flex h-9 items-center rounded-xl px-3 text-sm font-semibold", stageTone(c.stage))}>{stageLabel(c.stage)}</span>
            {current && <Button variant="outline" onClick={() => setResched(current)}><CalendarClock />Reschedule</Button>}
            {pendingForOthers && pendingForOthers.response === "declined" && (
              <Button variant="destructive" onClick={() => setReassign(pendingForOthers)}><UserCog />Interviewer declined · reassign round {pendingForOthers.round_no}</Button>
            )}
            {pendingForOthers && pendingForOthers.response !== "declined" && (
              <Button variant="outline" onClick={() => setResched(pendingForOthers)}><CalendarClock />Reschedule round {pendingForOthers.round_no}</Button>
            )}
            {canEditCandidate && c.stage === "on_hold" && <Button variant="outline" onClick={() => setStage(c.rounds_cleared ? `round_${Math.min(3, c.rounds_cleared + 1)}` : "screening")}><UserCheck />Resume hiring</Button>}
            {canEditCandidate && !closed && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="outline" aria-label="More candidate actions"><MoreHorizontal />More</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  {c.stage === "new" && <DropdownMenuItem onClick={() => setStage("screening")}><UserCheck className="mr-2 h-4 w-4" />Move to screening</DropdownMenuItem>}
                  {ACTIVE_FOR_SCHEDULE.includes(c.stage) && <DropdownMenuItem onClick={() => setStage("on_hold")}><Pause className="mr-2 h-4 w-4" />Pause hiring (on hold)</DropdownMenuItem>}
                  <DropdownMenuItem onClick={() => setCloseAs("withdrawn")}><UserMinus className="mr-2 h-4 w-4" />Candidate dropped out</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive" onClick={() => setCloseAs("rejected")}><X className="mr-2 h-4 w-4" />Reject candidate (close)</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        }
      />

      {/* Round progress strip */}
      <section className="rounded-xl border border-border bg-card p-4">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm"><span className="text-muted-foreground">Next step: </span><span className="font-semibold">{nextHiringStep(c, interviews.some((i) => i.status === "scheduled"))}</span></p>
          <div className="flex flex-wrap items-center gap-2">
            {/* The result belongs beside the step: phones fold the header's buttons away. */}
            {current && <Button size="sm" onClick={() => setResult({ i: current, d: "approved" })}><Check className="mr-1 h-4 w-4" />Approve round {current.round_no}</Button>}
            {current && <Button size="sm" variant="destructive" onClick={() => setResult({ i: current, d: "rejected" })}><X className="mr-1 h-4 w-4" />Reject</Button>}
            {canEditCandidate && canSchedule && <Button size="sm" onClick={() => setSchedule(true)}><CalendarPlus className="mr-1 h-4 w-4" />Schedule round {nextRound}</Button>}
            {canEditCandidate && c.stage === "hr_approved" && missing.length > 0 && <Button size="sm" onClick={() => setDetailsOpen(true)}><FileText className="mr-1 h-4 w-4" />Fill employee details</Button>}
            {canEditCandidate && c.stage === "hr_approved" && missing.length === 0 && <Button size="sm" onClick={() => setOfferOpen(true)}><Send className="mr-1 h-4 w-4" />Send for approval</Button>}
            <span className="text-xs text-muted-foreground">Round {Math.min(c.rounds_cleared, c.total_rounds)} of {c.total_rounds} approved</span>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: c.total_rounds }, (_, k) => k + 1).map((n) => {
            const last = interviews.filter((i) => i.round_no === n).at(-1);
            const st = last?.status ?? (n <= c.rounds_cleared ? "approved" : "pending");
            return (
              <div key={n} className={cn("flex min-w-0 items-center gap-2 rounded-xl border p-3", st === "scheduled" ? "border-accent/40 bg-accent/5" : "border-border/60 bg-muted/20")}>
                <div className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-full border text-xs font-semibold",
                  st === "approved" && "border-primary bg-primary text-primary-foreground",
                  st === "rejected" && "border-destructive bg-destructive text-destructive-foreground",
                  st === "scheduled" && "border-accent text-accent")}>
                  {st === "approved" ? <Check className="h-4 w-4" /> : st === "rejected" ? <X className="h-4 w-4" /> : n}
                </div>
                <div className="min-w-0 text-xs">
                  <div className="truncate font-medium">{rounds.find((r) => r.round_no === n)?.name ?? `Round ${n}`}</div>
                  <div className="text-muted-foreground">{st === "pending" ? "Not scheduled" : st === "scheduled" ? fmtDateTime(last?.scheduled_at) : st}</div>
                </div>
              </div>
            );
          })}
          <div className="flex items-center gap-2">
            <div className={cn("grid h-8 w-8 place-items-center rounded-full border text-xs", ["hr_approved", "pending_onboarding", "onboarded"].includes(c.stage) && "border-primary bg-primary text-primary-foreground")}><UserCheck className="h-4 w-4" /></div>
            <span className="text-xs font-medium">Approval</span>
          </div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="space-y-3 rounded-xl border border-border bg-card p-4 lg:col-span-1">
          <h2 className="font-display text-sm font-semibold">Details</h2>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
            <Item k="Location" v={c.current_location} />
            <Item k="Experience" v={`${c.experience_years} yrs`} />
            <Item k="Current CTC" v={inr(c.current_ctc)} />
            <Item k="Expected CTC" v={inr(c.expected_ctc)} />
            <Item k="Notice" v={`${c.notice_days} days`} />
            <Item k="Source" v={c.source} />
            <Item k="Referred by" v={c.referred_by} />
            <Item k="Added" v={new Date(c.created_at).toLocaleDateString("en-IN")} />
          </dl>
          {c.notes && <p className="whitespace-pre-wrap rounded-lg bg-muted/40 p-2 text-sm">{c.notes}</p>}
          {c.lost_reason && <p className="rounded-lg bg-destructive/10 p-2 text-sm text-destructive">{c.lost_reason}</p>}
          <div className="flex flex-wrap gap-2">
            {c.resume_path && <Button size="sm" variant="outline" onClick={() => openResume(c.resume_path).catch((e) => toast.error(e.message))}><FileText className="mr-1 h-4 w-4" />{c.resume_name || "Resume"}</Button>}
            {canEditCandidate && (
              <label className="inline-flex cursor-pointer items-center rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">
                <Upload className="mr-1 h-4 w-4" />{c.resume_path ? "Replace resume" : "Upload resume"}
                <input type="file" className="hidden" accept=".pdf,.doc,.docx,image/*" onChange={(e) => e.target.files?.[0] && onResume(e.target.files[0])} />
              </label>
            )}
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-card p-4 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold">Interviews</h2>
          </div>
          {interviews.length === 0 ? <p className="text-sm text-muted-foreground">No interviews yet.</p> : (
            <ul className="divide-y divide-border">
              {interviews.map((i) => (
                <li key={i.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 text-sm">
                    <div className="font-medium">Round {i.round_no}: {i.round_name} <span className={cn("ml-1 rounded-full px-2 py-0.5 text-[11px] capitalize", i.status === "approved" ? "bg-primary/15 text-primary" : i.status === "rejected" ? "bg-destructive/15 text-destructive" : "bg-accent/10 text-accent")}>{i.status}</span> <InterviewResponseBadge interview={i} /></div>
                    <div className="text-xs text-muted-foreground">{fmtDateTime(i.scheduled_at)} · {i.mode.replace("_", " ")}{i.location ? ` · ${i.location}` : ""} · {namesQ.data?.get(i.interviewer_id) ?? "Interviewer"}</div>
                    {i.status === "scheduled" && i.response === "declined" && i.response_note && <div className="mt-1 text-xs text-destructive">Can't take it: “{i.response_note}”</div>}
                    {i.feedback && <div className="mt-1 whitespace-pre-wrap text-xs">“{i.feedback}” {i.rating ? `· ${i.rating}/5` : ""}</div>}
                  </div>
                  {i.status === "scheduled" && (isRecruiter || i.interviewer_id === meQ.data) && (
                    <div className="flex shrink-0 gap-2">
                      <Button size="sm" variant="outline" onClick={() => setResched(i)}><CalendarClock className="mr-1 h-4 w-4" />Reschedule</Button>
                      {canEditCandidate && <Button size="sm" variant={i.response === "declined" ? "default" : "outline"} onClick={() => setReassign(i)}><UserCog className="mr-1 h-4 w-4" />Reassign</Button>}
                      {canEditCandidate && <Button size="sm" variant="ghost" onClick={() => setCancelI(i)}>Cancel</Button>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {canEditCandidate && <CandidateDocumentsSection candidate={c} />}

      {(c.stage === "hr_approved" || c.stage === "pending_onboarding" || c.stage === "onboarded") && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold">Offer &amp; onboarding</h2>
            <div className="flex flex-wrap gap-2">
              {canEditCandidate && c.stage === "hr_approved" && missing.length === 0 && <Button size="sm" variant="outline" onClick={() => setDetailsOpen(true)}><FileText className="mr-1 h-4 w-4" />Edit employee details</Button>}
            </div>
          </div>
          {canEditCandidate && c.stage === "hr_approved" && (
            <p className="text-sm text-muted-foreground">
              {missing.length
                ? `All rounds approved. Fill the employee details first (missing: ${missing.join(", ")}), then send the offer for approval.`
                : "Employee details complete. Send the offer for approval. The last approval creates the employee ID."}
            </p>
          )}
          {c.stage !== "hr_approved" && c.employee_details && Object.keys(c.employee_details).length > 0 && (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-4">
              <Item k="Aadhaar" v={<SensitiveValue field="aadhaar_number" value={c.employee_details.aadhaar_number} subject={recSubject} context="recruitment candidate" />} />
              <Item k="PAN" v={<SensitiveValue field="pan_number" value={c.employee_details.pan_number} subject={recSubject} context="recruitment candidate" />} />
              <Item k="Blood group" v={String(c.employee_details.blood_group ?? "")} />
              <Item k="Bank / IFSC" v={<span className="flex flex-wrap gap-x-2">
                <SensitiveValue field="bank_account_number" value={c.employee_details.bank_account_number} subject={recSubject} context="recruitment candidate" />
                <SensitiveValue field="bank_ifsc" value={c.employee_details.bank_ifsc} subject={recSubject} context="recruitment candidate" />
              </span>} />
            </dl>
          )}
          {c.offer?.monthly_ctc ? (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-4">
              <Item k="Monthly CTC" v={inr(c.offer.monthly_ctc)} />
              <Item k="Monthly gross" v={inr(c.offer.monthly_gross)} />
              <Item k="Joining" v={c.offer.joining_date ? formatDate(c.offer.joining_date) : ""} />
              <Item k="Reports to" v={c.offer.reports_to ? namesQ.data?.get(c.offer.reports_to) ?? "" : ""} />
            </dl>
          ) : null}
          {(q.data?.onboarding ?? []).filter((o) => o.status === "sent_back").slice(0, 1).map((o) => (
            <p key={o.id} className="rounded-lg bg-destructive/10 p-2 text-sm text-destructive">Sent back: {o.decision_note || "no note"}</p>
          ))}
          {c.stage === "onboarded" && c.employee_candidate_id && (
            <Link to="/admin/candidates/$id/details" params={{ id: c.employee_candidate_id }} className="inline-flex text-sm font-medium text-accent hover:underline">Open employee record →</Link>
          )}
        </section>
      )}

      <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="mb-2 font-display text-sm font-semibold">Timeline</h2>
        <ul className="space-y-2 text-sm">
          {(q.data?.events ?? []).map((e) => (
            <li key={e.id} className="flex gap-3"><span className="w-28 shrink-0 text-xs text-muted-foreground">{fmtDateTime(e.created_at)}</span><span><span className="font-medium capitalize">{e.event.replace(/_/g, " ")}</span>{e.details ? ` — ${e.details.replace(/round_(\d)/g, "Round $1").replace(/_/g, " ")}` : ""}{e.event.startsWith("interview_") && interviewerFor(e.details) ? <span className="text-muted-foreground"> · Interviewer: {interviewerFor(e.details)}</span> : null}</span></li>
          ))}
        </ul>
      </section>

      {schedule && <ScheduleDialog candidate={c} roundNo={nextRound} roundName={rounds.find((r) => r.round_no === nextRound)?.name ?? `Round ${nextRound}`} defaultInterviewer={rounds.find((r) => r.round_no === nextRound)?.default_interviewer_id || (opening?.billing_class === "billable" ? meQ.data ?? "" : "")} onClose={() => setSchedule(false)} />}
      {result && <InterviewResultDialog interview={result.i} candidateName={c.full_name} decision={result.d} onClose={() => setResult(null)} />}
      {resched && <RescheduleDialog interview={resched} candidate={c} onClose={() => setResched(null)} />}
      {reassign && <ReassignInterviewDialog interview={reassign} candidateName={c.full_name} onClose={() => setReassign(null)} />}
      {cancelI && <CancelInterviewDialog interview={cancelI} onClose={() => setCancelI(null)} />}
      {closeAs && <CloseDialog candidate={c} as={closeAs} onClose={() => setCloseAs(null)} />}
      {offerOpen && <OfferDialog candidate={c} guard={opening?.billing_class === "billable"} openingDefaults={{ designation_id: opening?.designation_id ?? "", department_id: opening?.department_id ?? "", branch_id: opening?.branch_id ?? "" }} masters={mq.data} onClose={() => setOfferOpen(false)} />}
      {detailsOpen && <EmployeeDetailsDialog candidate={c} onClose={() => setDetailsOpen(false)} />}
    </div>
  );
}

function Item({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="truncate">{v || "—"}</dd></div>;
}

function ScheduleDialog({ candidate, roundNo, roundName, defaultInterviewer, onClose }: { candidate: RecCandidate; roundNo: number; roundName: string; defaultInterviewer: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ when: "", mode: "in_person", location: "", interviewer: defaultInterviewer, name: roundName });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const form = useFormErrors({ when: !f.when ? "Choose the date and time" : new Date(f.when) < new Date() && "This time has passed — choose a later one", interviewer: !f.interviewer && "Choose the interviewer" });
  async function save() {
    if (!form.check()) return;
    setFailed(null);
    setBusy(true);
    try {
      const scheduled_at = new Date(f.when).toISOString();
      // The candidate first: closed, paused or already scheduled by a colleague meanwhile = nothing is scheduled.
      const stage = `round_${roundNo}`;
      const { data: moved, error: moveError } = await recDb.from("rec_candidates").update({ stage }).eq("id", candidate.id).eq("stage", candidate.stage).select("id");
      if (moveError) throw moveError;
      if (!moved?.length) { void qc.invalidateQueries({ queryKey: ["rec"] }); throw new Error(STAGE_MOVED); }
      const { data, error } = await recDb.from("rec_interviews").insert({ candidate_id: candidate.id, round_no: roundNo, round_name: f.name, interviewer_id: f.interviewer, scheduled_at, mode: f.mode, location: f.location }).select("id").single();
      if (error) {
        // Not scheduled: the candidate goes back to where they were.
        if (stage !== candidate.stage) await recDb.from("rec_candidates").update({ stage: candidate.stage }).eq("id", candidate.id).eq("stage", stage);
        throw error.code === "23505" ? new Error("This round is already scheduled. Refresh the page to see it") : error;
      }
      await addEvent(candidate.id, "interview_scheduled", `Round ${roundNo} (${f.name}) on ${fmtDateTime(scheduled_at)}`);
      void logActivity({ module: REC_MODULE, action: "schedule", entityType: "rec_interviews", entityId: data.id, entityLabel: `${candidate.code} round ${roundNo}` });
      void notifyEmployee(f.interviewer, "Interview assigned", `${candidate.full_name} — Round ${roundNo} (${f.name}) on ${fmtDateTime(scheduled_at)}. Please confirm.`, "/admin/hr/recruitment/interviews");
      await qc.invalidateQueries({ queryKey: ["rec"] });
      if (await interviewerCanBeNotified(f.interviewer)) toast.success("Interview scheduled — the interviewer has been asked to confirm");
      else toast.warning("Interview scheduled — but this interviewer has never logged in to Radiant, so they won't see the notice. Tell them directly.");
      onClose();
    } catch (e) { setFailed(errorText(e, "Could not schedule the interview")); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Schedule round {roundNo}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <FormField label="Round name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>
          <FormField label="Date &amp; time" required error={form.errors.when}><Input type="datetime-local" value={f.when} onChange={(e) => setF({ ...f, when: e.target.value })} /></FormField>
          <FormField label="Mode">
            <Select value={f.mode} onValueChange={(v) => setF({ ...f, mode: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="in_person">In person</SelectItem><SelectItem value="phone">Phone</SelectItem><SelectItem value="video">Video</SelectItem></SelectContent>
            </Select>
          </FormField>
          <FormField label={f.mode === "video" ? "Meeting link" : "Location"}><Input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></FormField>
          <FormField label="Interviewer" required error={form.errors.interviewer}><EmployeePicker value={f.interviewer} onChange={(id) => setF({ ...f, interviewer: id })} /></FormField>
        </div>
        <FormFooter onCancel={onClose} onSubmit={() => void save()} submitLabel="Schedule" confirms={form.valid} saving={busy} error={failed} />
      </DialogContent>
    </Dialog>
  );
}

function RescheduleDialog({ interview, candidate, onClose }: { interview: RecInterview; candidate: RecCandidate; onClose: () => void }) {
  const qc = useQueryClient();
  const [when, setWhen] = useState("");
  const [reason, setReason] = useState("");
  const [availability, setAvailability] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const form = useFormErrors({ when: !when && "Choose the new date and time", reason: !reason.trim() && "Say why it is moved" });
  async function save() {
    if (!form.check()) return;
    setFailed(null);
    setBusy(true);
    const newAt = new Date(when).toISOString();
    const { data, error } = await supabase.rpc("rec_reschedule_interview" as never, { _interview_id: interview.id, _new_at: newAt, _reason: reason, _availability: availability } as never);
    if (error) { setBusy(false); return setFailed(errorText(error, "Could not reschedule the interview")); }
    const row = (data as unknown as { interviewer_user_id: string | null; creator_user_id: string | null }[] | null)?.[0];
    const { data: me } = await supabase.auth.getUser();
    const msg = `${candidate.full_name} · Round ${interview.round_no} moved to ${fmtDateTime(newAt)}. Reason: ${reason.trim()}${availability.trim() ? `. Available: ${availability.trim()}` : ""}`;
    const link = `/admin/hr/recruitment/candidates/${candidate.id}`;
    const targets = new Set([row?.interviewer_user_id, row?.creator_user_id].filter((u): u is string => !!u && u !== me.user?.id));
    await Promise.all([...targets].map((userId) => createNotification({ userId, type: "interview_assigned", title: "Interview rescheduled", message: msg, link }).catch(() => undefined)));
    void logActivity({ module: REC_MODULE, action: "interview_rescheduled", entityType: "rec_interviews", entityId: interview.id, entityLabel: candidate.code, details: { to: newAt, reason } });
    toast.success("Interview rescheduled and notified");
    await qc.invalidateQueries({ queryKey: ["rec"] });
    onClose();
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Reschedule round {interview.round_no}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Currently {fmtDateTime(interview.scheduled_at)}. The recruiter and interviewer will be notified.</p>
          <FormField label="New date & time" required error={form.errors.when}><Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></FormField>
          <FormField label="Reason for reschedule" required error={form.errors.reason}><Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Client visit clashes with the slot" /></FormField>
          <FormField label="Interviewer available on"><Input value={availability} onChange={(e) => setAvailability(e.target.value)} placeholder="e.g. Mon–Wed after 3 pm" /></FormField>
        </div>
        <FormFooter onCancel={onClose} onSubmit={() => void save()} submitLabel="Reschedule" confirms={form.valid} saving={busy} error={failed} />
      </DialogContent>
    </Dialog>
  );
}

function CloseDialog({ candidate, as, onClose }: { candidate: RecCandidate; as: "rejected" | "withdrawn"; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const form = useFormErrors({ reason: !reason.trim() && "Enter a reason" });
  async function save() {
    if (!form.check()) return;
    setFailed(null);
    setBusy(true);
    const { data: closed, error } = await recDb.from("rec_candidates").update({ stage: as, lost_reason: reason.trim() }).eq("id", candidate.id).eq("stage", candidate.stage).select("id");
    if (error) { setBusy(false); return setFailed(errorText(error, "Could not save")); }
    if (!closed?.length) { setBusy(false); void qc.invalidateQueries({ queryKey: ["rec"] }); return setFailed(STAGE_MOVED); }
    const { error: cancelError } = await recDb.from("rec_interviews").update({ status: "cancelled" }).eq("candidate_id", candidate.id).eq("status", "scheduled");
    if (cancelError) toast.warning("The candidate is closed, but the planned interview could not be cancelled. Cancel it in Interviews");
    void logActivity({ module: REC_MODULE, action: as === "rejected" ? "reject" : "withdraw", entityType: "rec_candidates", entityId: candidate.id, entityLabel: candidate.code, details: { reason } });
    await qc.invalidateQueries({ queryKey: ["rec"] });
    onClose();
  }
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{as === "rejected" ? "Reject candidate" : "Mark as withdrawn"}</DialogTitle></DialogHeader>
        <FormField label="Reason" required error={form.errors.reason}><Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></FormField>
        <FormFooter onCancel={onClose} onSubmit={() => void save()} submitLabel={as === "rejected" ? "Reject candidate" : "Mark as withdrawn"} destructive confirms={form.valid} saving={busy} error={failed} />
      </DialogContent>
    </Dialog>
  );
}

function OfferDialog({ candidate, guard, openingDefaults, masters, onClose }: { candidate: RecCandidate; guard: boolean; openingDefaults: { designation_id: string; department_id: string; branch_id: string }; masters?: Awaited<ReturnType<typeof fetchMasters>>; onClose: () => void }) {
  const qc = useQueryClient();
  const o = candidate.offer ?? {};
  const [f, setF] = useState<Required<Pick<RecOffer, "designation_id" | "department_id" | "branch_id" | "reports_to" | "role_key" | "notes" | "joining_date">> & { monthly_ctc: string; monthly_gross: string }>({
    monthly_ctc: String(o.monthly_ctc ?? candidate.expected_ctc ?? ""), monthly_gross: String(o.monthly_gross ?? ""),
    joining_date: o.joining_date ?? "", designation_id: o.designation_id ?? openingDefaults.designation_id, department_id: o.department_id ?? openingDefaults.department_id,
    branch_id: o.branch_id ?? openingDefaults.branch_id, reports_to: o.reports_to ?? "", role_key: o.role_key ?? (guard ? "guard" : ""), notes: o.notes ?? "",
  });
  // A guard works at a client site; office staff belong to the Pune office.
  const [site, setSite] = useState(guard && o.unit_id !== PUNE_HOME_UNIT ? o.unit_id ?? "" : "");
  const sites = useQuery({ queryKey: QK.clientSites, queryFn: fetchClientSites, enabled: guard, staleTime: 600_000 });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const form = useFormErrors({
    monthly_ctc: !Number(f.monthly_ctc) && "Enter the offered monthly CTC",
    joining_date: !f.joining_date && "Enter the date of joining",
    designation_id: !f.designation_id && "Choose the designation",
    department_id: !f.department_id && "Choose the department",
    site: guard && !site && "Choose the client site",
  });
  async function send() {
    if (!form.check()) return;
    setFailed(null);
    setBusy(true);
    try {
      const offer: RecOffer = { ...f, monthly_ctc: Number(f.monthly_ctc), monthly_gross: Number(f.monthly_gross || 0), unit_id: guard ? site : PUNE_HOME_UNIT };
      const { error } = await recDb.rpc("rec_send_to_hr_head", { _candidate_id: candidate.id, _offer: offer });
      if (error) throw error;
      void logActivity({ module: REC_MODULE, action: "submit", entityType: "rec_onboarding_requests", entityId: candidate.id, entityLabel: candidate.code, details: { offer } });
      await qc.invalidateQueries({ queryKey: ["rec"] });
      toast.success("Offer sent for approval");
      onClose();
    } catch (e) {
      const err = e as { message?: string; details?: string };
      setFailed(err?.message || err?.details || "Could not send the offer");
    } finally { setBusy(false); }
  }
  const sel = (k: "designation_id" | "department_id" | "branch_id", items: { id: string; name: string }[]) => (
    <Select value={f[k] || "none"} onValueChange={(v) => setF({ ...f, [k]: v === "none" ? "" : v })}>
      <SelectTrigger><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value="none">—</SelectItem>{items.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
    </Select>
  );
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>Offer for {candidate.full_name}</DialogTitle></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          {guard && (
            <>
              <FormField label="Client site" required error={form.errors.site} className="sm:col-span-2">
                <SearchSelect value={site} onChange={setSite} disabled={sites.isLoading} className="w-full"
                  placeholder={sites.isLoading ? "Loading sites…" : sites.error ? "Sites could not be loaded" : "Choose the client site"} searchPlaceholder="Search client name or ID"
                  options={(sites.data ?? []).map((u) => ({ value: u.id, label: u.label }))} />
              </FormField>
              <FormField label="Role at this site" required error={form.errors.designation_id} className="sm:col-span-2">
                {site ? <UnitDesignationSelect unitId={site} value={f.designation_id || null} onChange={(id) => setF({ ...f, designation_id: id ?? "" })} />
                  : <p className="text-sm text-muted-foreground">Choose the client site first.</p>}
              </FormField>
            </>
          )}
          <FormField label="Monthly CTC (₹)" required error={form.errors.monthly_ctc}><Input type="number" min={0} value={f.monthly_ctc} onChange={(e) => setF({ ...f, monthly_ctc: e.target.value })} /></FormField>
          <FormField label="Monthly gross (₹)"><Input type="number" min={0} value={f.monthly_gross} onChange={(e) => setF({ ...f, monthly_gross: e.target.value })} /></FormField>
          <FormField label="Date of joining" required error={form.errors.joining_date}><Input type="date" value={f.joining_date} onChange={(e) => setF({ ...f, joining_date: e.target.value })} /></FormField>
          {!guard && <FormField label="App role">
            <Select value={f.role_key || "none"} onValueChange={(v) => setF({ ...f, role_key: v === "none" ? "" : v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="none">—</SelectItem>{(masters?.roles ?? []).filter((r) => r.key !== "super_admin").map((r) => <SelectItem key={r.key} value={r.key}>{r.name}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>}
          {!guard && <FormField label="Designation" required error={form.errors.designation_id}>{sel("designation_id", masters?.designations ?? [])}</FormField>}
          <FormField label="Department" required error={form.errors.department_id}>{sel("department_id", masters?.departments ?? [])}</FormField>
          {!guard && <FormField label="Branch">{sel("branch_id", masters?.branches ?? [])}</FormField>}
          <FormField label="Reporting manager"><EmployeePicker value={f.reports_to} onChange={(id) => setF({ ...f, reports_to: id })} /></FormField>
          {!guard && <FormField label="Home unit" className="sm:col-span-2"><Input disabled value="Radiant Guards - Pune Office (non-billable)" /></FormField>}
          <FormField label="Notes for the approver" className="sm:col-span-2"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></FormField>
        </div>
        <FormFooter onCancel={onClose} onSubmit={() => void send()} submitLabel="Send for approval" confirms={form.valid} saving={busy} error={failed} />
      </DialogContent>
    </Dialog>
  );
}
