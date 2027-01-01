import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronRight, Clock, Loader2, Navigation, Phone, Siren, UserCheck, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { DeploymentFacts, useMyDeployments } from "@/components/control-room/DeploymentAlert";
import { OwnGuardPicker } from "@/components/control-room/OwnGuardPicker";
import { AssignDutyDialog } from "@/components/duty/AssignDutyDialog";
import { AddPersonDialog } from "@/components/employees/AddPersonDialog";
import { chip } from "@/components/control-room/PeoplePicker";
import { VisitReason } from "@/components/radar/VisitReason";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/FormField";
import { answerDeployment, deploymentState, finishDeployment, MY_DEPLOYMENTS, needText, type DeployLine, type Deployment } from "@/lib/deployments";
import { useDutyLanguage } from "@/lib/duty-language";
import { errorText } from "@/lib/form-copy";
import { useCurrentPermissions } from "@/lib/rbac";
import { addDays, MAX_TEMPORARY_DAYS, todayInIndia } from "@/lib/temporary-access";
import { navigationUrl } from "@/lib/visit-flow";

/** Both days count. */
const daysBetween = (from: string, to: string) => { let n = 1; while (n < MAX_TEMPORARY_DAYS && addDays(from, n) <= to) n += 1; return n; };

/** Home page card: only there while the control room waits for something from this person. */
export function MyDeploymentCard() {
  const open = (useMyDeployments().data ?? []).filter((d) => d.status === "sent" || d.status === "accepted");
  if (!open.length) return null;
  const d = open[0]!;
  return (
    <Link to="/admin/deployment" className="mb-3 flex min-h-16 items-center justify-between gap-3 rounded-2xl bg-destructive px-4 py-3 text-white shadow-sm">
      <Siren className="h-6 w-6 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold">Control Room Alert{open.length > 1 ? ` · ${open.length}` : ""}</span>
        <span className="mt-0.5 block break-words text-sm text-white/90">{d.site}: {d.status === "sent" ? "waiting for your answer" : `${d.people.length} of ${d.people_needed} added`}</span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0" />
    </Link>
  );
}

/** The person's own page: answer, place guards, report it done. */
export function MyDeployments() {
  const q = useMyDeployments();
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (q.error) return <p role="alert" className="text-sm text-destructive">{errorText(q.error, "Could not load. Try again.")}</p>;
  const rows = q.data ?? [];
  if (!rows.length) return <p className="rounded-[var(--r-card)] bg-card p-5 text-[15px] text-muted-foreground">No alert from the control room now.</p>;
  return <div className="grid gap-4 lg:grid-cols-2">{rows.map((d) => <DeploymentCard key={d.id} d={d} />)}</div>;
}

function DeploymentCard({ d }: { d: Deployment }) {
  const { t } = useDutyLanguage();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { roleKey, can } = useCurrentPermissions();
  const officer = roleKey === "field_officer";
  const [box, setBox] = useState<"add" | "duty" | "done" | "refuse" | null>(null);
  const [placed, setPlaced] = useState("");
  const [note, setNote] = useState("");
  // A request with roles: pick the role first (one role = nothing to pick), then our own guard or a new one.
  const lines = d.lines ?? [];
  const [line, setLine] = useState<DeployLine | null>(lines.length === 1 ? lines[0]! : null);
  const first = d.start_date > todayInIndia() ? d.start_date : todayInIndia();
  const refresh = () => void qc.invalidateQueries({ queryKey: [MY_DEPLOYMENTS] });
  const save = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: () => { setBox(null); toast.success(t("deploySaved")); refresh(); },
    onError: (e) => { toast.error(errorText(e, "Could not save. Try again.")); refresh(); },
  });
  const state = deploymentState(d);
  const count = Number(placed);
  const short = count > 0 && count < d.people_needed;
  const refuse = (
    <VisitReason choices={[t("deployWhyNoGuard"), t("visitWhyFar"), t("visitWhyEmergency")]} required busy={save.isPending} back={t("back")} submit={t("deployRefuse")}
      onBack={() => setBox(null)} onSubmit={(reason) => save.mutate(() => answerDeployment(d.id, false, reason))} />
  );
  return (
    <section className="rounded-[var(--r-card)] bg-card p-4 shadow-sm sm:p-5" aria-label={d.site}>
      <p className="mb-2 flex items-center gap-2 text-sm font-semibold">{d.status === "done" ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <Clock className="h-5 w-5 text-amber-600" />}{state.label}</p>
      <DeploymentFacts d={d} />
      {d.reply && <p className="mt-2 text-sm">Your reply: {d.reply}</p>}
      {(d.status === "sent" || d.status === "accepted") && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button asChild variant="outline" className="h-11 rounded-full"><a href={navigationUrl({ latitude: d.lat ?? null, longitude: d.lng ?? null, unit_name: d.place ?? d.site, address: d.address ?? null })} target="_blank" rel="noreferrer"><Navigation className="h-4 w-4" />Map</a></Button>
          {d.sent_by_mobile && <Button asChild variant="outline" className="h-11 rounded-full"><a href={`tel:${d.sent_by_mobile}`}><Phone className="h-4 w-4" />Call control room</a></Button>}
        </div>
      )}
      {d.people.length > 0 && (
        <ul className="mt-3 divide-y divide-border/60 rounded-2xl bg-muted px-3">
          {d.people.map((p, i) => <li key={`${p.name}${i}`} className="flex items-center justify-between gap-3 py-2 text-sm"><span className="min-w-0 truncate font-medium">{p.name}{p.code ? ` · ${p.code}` : ""}</span>
            <span className={p.state === "ready" ? "shrink-0 text-emerald-700 dark:text-emerald-400" : p.state === "sent_back" ? "shrink-0 text-destructive" : "shrink-0 text-amber-700 dark:text-amber-400"}>{p.state === "ready" ? "Ready" : p.state === "sent_back" ? "Sent back" : p.how === "duty" ? "Waiting for the guard" : "Waiting for approval"}</span></li>)}
        </ul>
      )}
      {box === "refuse" ? <div className="mt-4">{refuse}</div> : d.status === "sent" ? (
        <div className="mt-4 grid gap-2">
          <Button size="lg" data-no-confirm="true" className="h-12 rounded-full" disabled={save.isPending} onClick={() => save.mutate(() => answerDeployment(d.id, true))}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{t("deployAccept")}</Button>
          <Button size="lg" variant="outline" data-no-confirm="true" className="h-12 rounded-full" onClick={() => setBox("refuse")}>{t("deployRefuse")}</Button>
        </div>
      ) : d.status === "accepted" ? (
        <div className="mt-4 grid gap-2">
          {d.end_date < todayInIndia() && lines.length > 0 && <p className="text-sm text-muted-foreground">The days are over. Press "{t("deployDone")}".</p>}
          {lines.length > 1 && <div className="grid gap-2" role="group" aria-label="Role"><p className="text-sm font-medium">{t("deployAddPeople")}: choose the role</p><div className="flex flex-wrap gap-2">{lines.map((l) => { const on = line === l; return <button key={`${l.designation_id}${l.hours}`} type="button" aria-pressed={on} className={chip(on)} onClick={() => setLine(l)}>{l.role} ({l.hours} h)</button>; })}</div></div>}
          {(officer || lines.length > 0) && <Button size="lg" className="h-12 rounded-full" disabled={lines.length > 0 && !line} onClick={() => setBox("add")}><UserPlus className="h-5 w-5" />{t("deployAddTemp")}</Button>}
          {(officer || lines.length > 0 || can("attendance")) && <Button size="lg" variant="outline" className="h-12 rounded-full" disabled={lines.length > 0 && !line} onClick={() => setBox("duty")}><UserCheck className="h-5 w-5" />{t("deployOwnGuard")}</Button>}
          <Button size="lg" variant={d.people.length || !officer ? "default" : "outline"} className="h-12 rounded-full" onClick={() => { setPlaced(String(d.people.length || d.people_needed)); setNote(""); setBox("done"); }}><CheckCircle2 className="h-5 w-5" />{t("deployDone")}</Button>
          <Button variant="ghost" className="h-11 rounded-full" onClick={() => setBox("refuse")}>{t("deployRefuse")}</Button>
        </div>
      ) : null}

      <AddPersonDialog open={box === "add"} onOpenChange={(o) => { if (!o) { setBox(null); refresh(); } }} temporaryReady units={[{ id: d.work_unit_id ?? d.unit_id, name: d.place ? `${d.site}, ${d.place}` : d.site, code: d.temp_code ?? d.unit_code }]}
        request={line ? { designationId: line.designation_id, hours: line.hours, startDate: first, days: Math.min(MAX_TEMPORARY_DAYS, Math.max(1, daysBetween(first, d.end_date))) } : undefined} onCreated={refresh}
        onRegular={() => void navigate({ to: "/admin/hr/joiners", search: { add: 1 } as never })} />
      {box === "duty" && line && <OwnGuardPicker d={d} line={line} onClose={() => { setBox(null); refresh(); }} />}
      {box === "duty" && !lines.length && <AssignDutyDialog open onOpenChange={(o) => { if (!o) { setBox(null); refresh(); } }}
        prefill={{ site: { unit_id: d.unit_id, code: d.unit_code ?? null, name: d.site, org: null }, from: d.start_date, start: d.start_time ?? null }} />}
      <Dialog open={box === "done"} onOpenChange={(o) => { if (!o) setBox(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{t("deployDone")}</DialogTitle><DialogDescription>{t("deployDoneNote")}</DialogDescription></DialogHeader>
          <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(() => finishDeployment(d.id, count, note)); }}>
            <FormField label={t("deployPlaced")} required hint={`${needText(d)} asked`}><Input inputMode="numeric" value={placed} maxLength={2} className="h-12 text-lg" onChange={(e) => setPlaced(e.target.value.replace(/\D/g, ""))} /></FormField>
            <FormField label={short ? t("deployWhyFewer") : t("deployNoteLabel")} required={short} optional={!short}><Textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></FormField>
            <Button type="submit" size="lg" data-no-confirm="true" className="h-12 rounded-full" disabled={save.isPending || !(count >= 1 && count <= 50) || (short && !note.trim())}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{t("deploySend")}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
