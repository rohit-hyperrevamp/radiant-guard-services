// "Client sent a correction": the client corrects attendance after it was approved (often after payroll and the
// invoice). One button on the attendance sheet and the invoice page; the approved muster stays as it is until
// leadership approves. Database rules: 20261226021000_attendance_corrections.sql.
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Clock3, Eye, FilePenLine, History, Loader2, Paperclip, Pencil, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AttendanceCompareDialog, type CompareSheet } from "@/components/AttendanceCompareDialog";
import { confirmAction } from "@/components/ConfirmProvider";
import { EmployeePicker } from "@/components/EmployeePicker";
import { FormField } from "@/components/FormField";
import { GuidedForm, useGuidedFormCloseGuard } from "@/components/GuidedForm";
import { PENDING_QK } from "@/components/PendingTracker";
import { WhyHint } from "@/components/WhyHint";
import { supabase } from "@/integrations/supabase/client";
import { applyChanges, lineKey, lineTotals, openChoices, settledText, withChange, type ChangedDay, type ClientChoice, type GuardChoice, type MusterLine } from "@/lib/attendance-correction";
import {
  CORRECTION_QK, correctionFileUrl, loadMuster, openCorrectionFile, refreshAfterCorrection, saveCorrection, saveCorrectionMoney, startCorrection, submitCorrection,
  uploadCorrectionFiles, useCorrectionState, withdrawCorrection, workOutDifference, type AppliedChange, type Correction, type CorrectionFile, type CorrectionState,
} from "@/lib/attendance-correction-api";
import { fetchContractSiteRoles } from "@/lib/contract-structure";
import { errorText } from "@/lib/form-copy";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

type Period = { unitId: string; start: string; end: string };
const signed = (n: number, show: (n: number) => string = String) => (n > 0 ? `+${show(n)}` : n < 0 ? `−${show(Math.abs(n))}` : show(0));
const mark = (code: string, ed: number) => [code, ed ? `${ed} ED` : ""].filter(Boolean).join(" + ") || "blank";
const short = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
const tone = (n: number) => (n > 0 ? "text-emerald-700 dark:text-emerald-400" : n < 0 ? "text-red-700 dark:text-red-400" : "text-muted-foreground");
const isOpen = (c: Correction) => c.status === "draft" || c.status === "submitted";

/** The one way in. Draws nothing when attendance is not approved or the person may not correct it. */
export function CorrectionButton({ unitId, start, end, siteLabel }: Period & { siteLabel: string }) {
  const { data: s } = useCorrectionState(unitId, start, end);
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!s?.can_view || !s.can_raise) return null;
  const open = s.corrections.find(isOpen);
  if (open?.status === "submitted") {
    return (
      <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
        <Clock3 className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">Client correction sent — waiting for leadership</span>
      </span>
    );
  }
  // Not approved yet: the days are simply changed on the sheet, so there is nothing to offer.
  if (!open && s.block?.startsWith("This attendance is not approved")) return null;
  const go = async () => {
    setBusy(true);
    try {
      const id = open?.id ?? await startCorrection(unitId, start, end);
      await qc.invalidateQueries({ queryKey: [CORRECTION_QK] });
      setOpenId(id);
    } catch (e) {
      toast.error(errorText(e, "Could not start the correction"));
    } finally {
      setBusy(false);
    }
  };
  const editing = openId ? s.corrections.find((c) => c.id === openId && c.status === "draft") : null;
  return (
    <>
      <Button size="sm" variant="outline" className="max-md:h-11" disabled={busy || (!!s.block && !open)} data-no-confirm="true" onClick={() => void go()}>
        {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FilePenLine className="mr-1.5 h-4 w-4" />}
        {open ? "Finish client correction" : "Client sent a correction"}
      </Button>
      {s.block && !open ? <WhyHint className="ml-0" why={{ title: "A correction cannot start now", why: s.block, tone: "warn" }} /> : null}
      {editing ? <CorrectionForm c={editing} s={s} siteLabel={siteLabel} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

const STEPS = [
  { key: "sheet", label: "Client's new sheet", caption: "The file and what was corrected" },
  { key: "days", label: "Changed days", caption: "Only the days that differ" },
  { key: "difference", label: "Difference", caption: "Duties, invoice and pay" },
  { key: "decide", label: "What to do", caption: "This invoice or the next" },
];

function CorrectionForm({ c, s, siteLabel, onClose }: { c: Correction; s: CorrectionState; siteLabel: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [step, setStep] = useState("sheet");
  const [reason, setReason] = useState(c.reason);
  const [files, setFiles] = useState<CorrectionFile[]>(c.files);
  const [changes, setChanges] = useState<ChangedDay[]>(c.changes);
  const [busy, setBusy] = useState<"" | "save" | "send" | "file">("");
  const [editor, setEditor] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const muster = useQuery({ queryKey: ["attendance-correction-muster", c.id], queryFn: () => loadMuster(c.unit_id, c.period_start, c.period_end), staleTime: 0 });
  const dirty = reason.trim() !== c.reason || JSON.stringify(files) !== JSON.stringify(c.files) || JSON.stringify(sortDays(changes)) !== JSON.stringify(sortDays(c.changes));
  const guard = useGuidedFormCloseGuard(onClose);

  const save = async (next: { files?: CorrectionFile[]; changes?: ChangedDay[] } = {}) => {
    const clean = await saveCorrection(c.id, reason, next.files ?? files, next.changes ?? changes);
    setChanges(clean);
    await qc.invalidateQueries({ queryKey: [CORRECTION_QK] });
  };
  const guarded = async (kind: "save" | "send" | "file", fn: () => Promise<void>) => {
    setBusy(kind);
    try { await fn(); } catch (e) { toast.error(errorText(e, "Could not save the correction"), { duration: 9000 }); } finally { setBusy(""); }
  };
  const goTo = (key: string) => {
    if ((key === "difference" || key === "decide") && !changes.length) { toast.info("Enter the changed days first"); setStep("days"); return; }
    if (!dirty) { setStep(key); return; }
    void guarded("save", async () => { await save(); setStep(key); });
  };
  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    void guarded("file", async () => {
      const next = [...files, ...await uploadCorrectionFiles(c.id, [...list])];
      setFiles(next);
      await save({ files: next });
    });
  };
  const send = async () => {
    if (reason.trim().length < 5) { setStep("sheet"); toast.info("Write what the client corrected first"); return; }
    if (!files.length) { setStep("sheet"); toast.info("Attach the sheet the client sent first"); return; }
    if (s.can_decide && !await confirmAction({ title: "Apply this correction now?", description: "The attendance changes and the money goes the way you chose. It cannot be undone, only corrected again.", confirmText: "Approve and apply" })) return;
    await guarded("send", async () => {
      if (dirty) await save();
      const done = await submitCorrection(c.id);
      toast.success(done === "done" ? "Correction applied" : "Sent to leadership — you will be told when they decide");
      void qc.invalidateQueries({ queryKey: PENDING_QK });
      onClose();
      await refreshAfterCorrection(qc);
    });
  };
  const drop = async () => {
    if (!await confirmAction({ title: "Drop this correction?", description: "Nothing in the attendance changes. It stays in the history as dropped.", confirmText: "Drop", destructive: true })) return;
    void guarded("save", async () => { await withdrawCorrection(c.id); onClose(); await qc.invalidateQueries({ queryKey: [CORRECTION_QK] }); });
  };
  const complete = (key: string) => key === "sheet" ? files.length > 0 && reason.trim().length >= 5
    : key === "days" ? changes.length > 0
    : key === "difference" ? !!c.duties
    : !!c.duties && !openChoices({ invoiceNo: s.see_bill ? s.invoice_no : null, paid: s.see_pay && s.payroll_paid, bill: c.bill, pay: c.pay, clientChoice: c.client_choice, guardChoices: c.guard_choices }).length;

  return (
    <Dialog open onOpenChange={guard.onOpenChange}>
      <DialogContent data-workspace="" className="overflow-hidden p-0">
        <DialogTitle className="sr-only">Client sent a correction</DialogTitle>
        <GuidedForm title="Client sent a correction" steps={STEPS} stepKey={step} onStepChange={goTo} isStepComplete={complete} onCancel={onClose} onDiscard={onClose}
          onSaveDraft={() => void guarded("save", async () => { await save(); toast.success("Draft saved"); })} savingDraft={busy === "save"} saving={busy === "send"}
          isDirty={dirty} entityLabel="correction" closeGuardRef={guard.ref} onSubmit={() => void send()} submitConfirms submitLabel={s.can_decide ? "Approve and apply" : "Send to leadership"}>
          <p className="mb-4 text-sm text-muted-foreground">{siteLabel} · {formatDate(c.period_start)} – {formatDate(c.period_end)}. The approved attendance does not change until leadership approves.</p>

          {step === "sheet" ? (
            <div className="grid gap-5">
              <FormField label="Sheet the client sent" required hint="Photo, PDF, Excel or CSV. The old sheet stays saved beside it.">
                <div className="grid gap-2">
                  {files.map((f) => (
                    <div key={f.path} className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5">
                      <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-sm" title={f.name}>{f.name}</span>
                      <FileButton file={f} />
                      <Button type="button" size="icon" variant="ghost" className="h-11 w-11" aria-label={`Remove ${f.name}`} disabled={!!busy} onClick={() => setFiles(files.filter((x) => x !== f))}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  ))}
                  <input ref={input} type="file" multiple className="hidden" accept="image/*,.pdf,.xlsx,.xls,.csv" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
                  <Button type="button" variant="outline" className="h-11 justify-self-start" disabled={!!busy} onClick={() => input.current?.click()}>
                    {busy === "file" ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Paperclip className="mr-1.5 h-4 w-4" />} {files.length ? "Add another file" : "Attach the sheet"}
                  </Button>
                </div>
              </FormField>
              <FormField label="What did the client correct?" required>
                <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: two days marked present were absent" />
              </FormField>
              <Button type="button" variant="ghost" className="h-11 justify-self-start text-muted-foreground" disabled={!!busy} onClick={() => void drop()}>Drop this correction</Button>
            </div>
          ) : null}

          {step === "days" ? (
            <div className="grid gap-4">
              <Button type="button" className="h-11 justify-self-start" disabled={!muster.data} onClick={() => setEditor(true)}>
                {muster.isLoading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Pencil className="mr-1.5 h-4 w-4" />} {changes.length ? "Change more days" : "Enter the changed days"}
              </Button>
              {muster.error ? <p className="text-sm text-red-700 dark:text-red-400">{errorText(muster.error, "The attendance could not be read")}</p> : null}
              {changes.length ? <DayList days={changes} name={(id) => nameOf(id, c, muster.data?.people)} role={(id) => (id ? muster.data?.roles.get(id) : undefined)}
                onUndo={(d) => setChanges(changes.filter((x) => x !== d))} />
                : <p className="text-sm text-muted-foreground">Opens the client's sheet with a copy of our attendance below it. Change only the days that are different.</p>}
            </div>
          ) : null}

          {step === "difference" ? <CorrectionDifference c={c} s={s} editable /> : null}
          {step === "decide" ? <CorrectionChoices c={c} s={s} editable /> : null}
        </GuidedForm>
        {editor && muster.data ? (
          <DaysEditor c={c} muster={muster.data} file={files[0] ?? null} changes={changes} onChange={setChanges}
            onClose={() => { setEditor(false); if (dirty || changes.length) void guarded("save", () => save()); }} title={siteLabel} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

const sortDays = (d: ChangedDay[]) => d.map((x) => `${lineKey(x)}|${x.date}|${x.code}|${x.ed}`).sort();
const nameOf = (id: string, c: Correction, people?: Map<string, { code: string; name: string }>) => {
  const p = people?.get(id) ?? c.people?.[id];
  return p ? [p.code, p.name].filter(Boolean).join(" · ") : "Employee";
};

function FileButton({ file }: { file: CorrectionFile }) {
  return (
    <Button type="button" size="sm" variant="ghost" className="h-11" data-no-confirm="true" onClick={() => void openCorrectionFile(file).catch((e) => toast.error(errorText(e, "Could not open the sheet")))}>
      <Eye className="mr-1 h-4 w-4" /> View
    </Button>
  );
}

function DayList({ days, name, role, onUndo }: { days: (ChangedDay & { unit_code?: string | null })[]; name: (id: string) => string; role?: (id: string | null) => string | undefined; onUndo?: (d: ChangedDay) => void }) {
  const [all, setAll] = useState(false);
  const sorted = [...days].sort((a, b) => name(a.candidate_id).localeCompare(name(b.candidate_id)) || a.date.localeCompare(b.date));
  const shown = all ? sorted : sorted.slice(0, 60);
  return (
    <div className="overflow-hidden rounded-xl border border-border/60">
      <ul className="divide-y divide-border/50">
        {shown.map((d) => (
          <li key={`${lineKey(d)}|${d.date}|${d.unit_code ?? ""}`} className="flex min-h-11 items-center gap-3 px-3 py-1.5 text-sm">
            <span className="w-14 shrink-0 text-xs tabular-nums text-muted-foreground">{short(d.date)}</span>
            <span className="min-w-0 flex-1 truncate" title={name(d.candidate_id)}>{name(d.candidate_id)}
              <span className="ml-1.5 text-xs text-muted-foreground">{[role?.(d.designation_id), d.shift_hours ? `${d.shift_hours} hrs` : "", d.is_reliever ? "Reliever" : "", d.unit_code].filter(Boolean).join(" · ")}</span></span>
            <span className="shrink-0 whitespace-nowrap tabular-nums"><span className="text-muted-foreground line-through">{mark(d.before_code, d.before_ed)}</span> → <b>{mark(d.code, d.ed)}</b></span>
            {onUndo ? <Button type="button" size="icon" variant="ghost" className="h-11 w-11 shrink-0" aria-label="Put back as approved" title="Put back as approved" onClick={() => onUndo(d)}><Undo2 className="h-4 w-4" /></Button> : null}
          </li>
        ))}
      </ul>
      {sorted.length > shown.length ? <Button type="button" variant="ghost" className="h-11 w-full" onClick={() => setAll(true)}>Show all {sorted.length} days</Button> : null}
    </div>
  );
}

/** The client's new sheet on top, a copy of our attendance below: only the copy changes. */
function DaysEditor({ c, muster, file, changes, onChange, onClose, title }: {
  c: Correction; muster: Awaited<ReturnType<typeof loadMuster>>; file: CorrectionFile | null; changes: ChangedDay[]; onChange: (c: ChangedDay[]) => void; onClose: () => void; title: string;
}) {
  const [extra, setExtra] = useState<{ line: MusterLine; code: string; name: string }[]>([]);
  const [adding, setAdding] = useState(false);
  const url = useQuery({ queryKey: ["attendance-correction-file", file?.path], enabled: !!file, staleTime: 200_000, queryFn: () => correctionFileUrl(file!) });
  const lines = useMemo(() => {
    const m = new Map<string, MusterLine>();
    for (const e of [...muster.entries, ...changes, ...extra.map((x) => x.line)]) {
      const k = lineKey(e);
      if (!m.has(k)) m.set(k, { candidate_id: e.candidate_id, designation_id: e.designation_id, shift_hours: e.shift_hours, is_reliever: e.is_reliever });
    }
    return m;
  }, [muster, changes, extra]);
  const sheet = useMemo((): CompareSheet => {
    const now = applyChanges(muster.entries, changes);
    const totals = lineTotals(now, muster.rules);
    const byLine = new Map<string, typeof now>();
    for (const e of now) byLine.set(lineKey(e), [...(byLine.get(lineKey(e)) ?? []), e]);
    const who = (id: string) => muster.people.get(id) ?? extra.find((x) => x.line.candidate_id === id) ?? { code: c.people[id]?.code ?? "", name: c.people[id]?.name ?? "" };
    return {
      dates: muster.rules.dates.map((date) => { const d = new Date(`${date}T00:00:00`); return { date, day: d.getDate(), weekday: d.toLocaleDateString("en-US", { weekday: "short" }) }; }),
      rows: [...lines].map(([key, l]) => {
        const t = totals.get(key), list = byLine.get(key) ?? [];
        return {
          key, empCode: who(l.candidate_id).code, name: who(l.candidate_id).name, designation: [l.designation_id ? muster.roles.get(l.designation_id) : "", l.shift_hours ? `${l.shift_hours} hrs` : ""].filter(Boolean).join(" · "),
          reliever: l.is_reliever, codes: Object.fromEntries(list.filter((e) => e.code).map((e) => [e.entry_date, e.code])), ed: Object.fromEntries(list.filter((e) => e.ot_hours).map((e) => [e.entry_date, e.ot_hours])),
          present: t?.present ?? 0, edDays: t?.ed ?? 0, phDays: t?.ph ?? 0, total: t?.total ?? 0,
        };
      }).sort((a, b) => a.empCode.localeCompare(b.empCode, undefined, { numeric: true })),
    };
  }, [muster, changes, lines, extra, c.people]);
  const set = async (key: string, date: string, to: { code?: string; ed?: number }) => {
    const l = lines.get(key);
    if (l) onChange(withChange(changes, muster.entries, l, date, to));
  };
  const ext = file?.name.split(".").pop()?.toLowerCase() ?? "";
  return (
    <>
      <AttendanceCompareDialog open onOpenChange={(o) => { if (!o) onClose(); }} title={`${title} — proposed copy (nothing changes until approval)`}
        card={file && url.data ? { url: url.data, name: file.name, kind: ext === "pdf" ? "pdf" : ["jpg", "jpeg", "png", "webp", "heic", "jfif"].includes(ext) ? "image" : "other" } : null}
        sheet={sheet} onSetCode={(k, d, code) => set(k, d, { code })} onSetEd={(k, d, ed) => set(k, d, { ed })} onAddEmployee={() => setAdding(true)} />
      {adding ? <AddPerson unitId={c.unit_id} roles={muster.roles} onClose={() => setAdding(false)} onAdd={(x) => { setExtra([...extra, x]); setAdding(false); }} /> : null}
    </>
  );
}

function AddPerson({ unitId, roles, onAdd, onClose }: { unitId: string; roles: Map<string, string>; onAdd: (x: { line: MusterLine; code: string; name: string }) => void; onClose: () => void }) {
  const [id, setId] = useState("");
  const [role, setRole] = useState("");
  const [busy, setBusy] = useState(false);
  const rolesQ = useQuery({
    queryKey: ["attendance-correction-roles", unitId],
    queryFn: async () => [...new Set((await fetchContractSiteRoles([unitId])).filter((r) => r.designation_id && r.shift_hours && (r.record_type ?? "client") === "client" && (r.contract_status === "active" || r.contract_status === "expired")).map((r) => `${r.designation_id}|${r.shift_hours}`))],
  });
  const add = async () => {
    setBusy(true);
    const { data, error } = await supabase.from("candidates").select("employee_code, full_name").eq("id", id).maybeSingle();
    setBusy(false);
    if (error || !data) { toast.error("This employee could not be read"); return; }
    const [designation_id, hours] = role.split("|");
    onAdd({ line: { candidate_id: id, designation_id, shift_hours: Number(hours), is_reliever: false }, code: data.employee_code ?? "", name: data.full_name ?? "" });
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Add a person to the copy</DialogTitle><DialogDescription>For someone the client lists who is not on our sheet.</DialogDescription></DialogHeader>
        <FormField label="Employee" required><EmployeePicker value={id} onChange={setId} /></FormField>
        <FormField label="Works as" required>
          <Select value={role} onValueChange={setRole}>
            <SelectTrigger className="h-11"><SelectValue placeholder="Role on the contract" /></SelectTrigger>
            <SelectContent>{(rolesQ.data ?? []).map((r) => <SelectItem key={r} value={r}>{roles.get(r.split("|")[0]) ?? "Role"} · {r.split("|")[1]} hrs</SelectItem>)}</SelectContent>
          </Select>
          {rolesQ.isError ? <button type="button" className="text-left text-xs text-destructive" onClick={() => void rolesQ.refetch()}>The roles could not be read. Try again</button> : null}
        </FormField>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button data-no-confirm="true" disabled={!id || !role || busy} onClick={() => void add()}>Add</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Before → after → difference, per guard and in total. Works it out once by itself; "Work out again" repeats it. */
function CorrectionDifference({ c, s, editable }: { c: Correction; s: CorrectionState; editable: boolean }) {
  const qc = useQueryClient();
  const missing = !c.duties || (s.see_bill && !c.has_bill) || (s.see_pay && !c.has_pay);
  const run = useQuery({
    queryKey: ["attendance-correction-difference", c.id, c.print, JSON.stringify(sortDays(c.changes))],
    // The approver always sees figures worked out now, not the ones saved when it was sent.
    enabled: editable && isOpen(c) && (missing || c.status === "submitted"),
    staleTime: Infinity, gcTime: 0, retry: false,
    queryFn: async () => {
      const d = await workOutDifference(c, { bill: s.see_bill, pay: s.see_pay, paid: s.payroll_paid });
      await qc.invalidateQueries({ queryKey: [CORRECTION_QK] });
      return d;
    },
  });
  const again = useQuery({ queryKey: ["attendance-correction-again", c.id], enabled: false, retry: false, queryFn: async () => {
    const d = await workOutDifference(c, { bill: s.see_bill, pay: s.see_pay, paid: s.payroll_paid });
    await qc.invalidateQueries({ queryKey: [CORRECTION_QK] });
    return d;
  } });
  const working = run.isFetching || again.isFetching;
  const last = again.data ?? run.data;
  const failed = again.error ?? run.error;
  const side: AppliedChange[] = c.side_changes ?? last?.side ?? [];
  const pay = new Map((c.pay?.lines ?? []).map((l) => [l.candidate_id, l]));
  const duties = c.duties ?? [];
  const total = duties.reduce((a, d) => ({ before: a.before + d.before, after: a.after + d.after, diff: a.diff + d.diff }), { before: 0, after: 0, diff: 0 });
  const r = (n: number) => Math.round(n * 100) / 100;
  const showPay = !!c.pay;
  const cell = "px-3 py-2 text-right tabular-nums";
  return (
    <div className="grid gap-4" aria-busy={working}>
      {working && !duties.length ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Working out the difference…</p> : null}
      {failed ? <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-300">{errorText(failed, "The difference could not be worked out")}</p> : null}
      {duties.length ? (
        <div className="overflow-x-auto rounded-xl border border-border/60" data-lenis-prevent>
          <table className="w-full min-w-[30rem] text-sm">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr><th className="px-3 py-2 text-left font-medium">Guard</th><th className={cn(cell, "font-medium")}>Duties before</th><th className={cn(cell, "font-medium")}>After</th><th className={cn(cell, "font-medium")}>Difference</th>{showPay ? <th className={cn(cell, "font-medium")}>Take-home</th> : null}</tr>
            </thead>
            <tbody>
              {duties.map((d) => (
                <tr key={d.candidate_id} className="border-t border-border/50">
                  <td className="max-w-[14rem] truncate px-3 py-2" title={nameOf(d.candidate_id, c)}>{nameOf(d.candidate_id, c)}</td>
                  <td className={cell}>{d.before}</td><td className={cell}>{d.after}</td><td className={cn(cell, "font-semibold", tone(d.diff))}>{signed(d.diff)}</td>
                  {showPay ? <td className={cn(cell, "font-semibold", tone(pay.get(d.candidate_id)?.net ?? 0))} title={pay.has(d.candidate_id) ? `${formatMoney(pay.get(d.candidate_id)!.before)} → ${formatMoney(pay.get(d.candidate_id)!.after)}` : undefined}>{signed(pay.get(d.candidate_id)?.net ?? 0, formatMoney)}</td> : null}
                </tr>
              ))}
              <tr className="border-t border-border font-semibold"><td className="px-3 py-2">Total</td><td className={cell}>{r(total.before)}</td><td className={cell}>{r(total.after)}</td><td className={cn(cell, tone(total.diff))}>{signed(r(total.diff))}</td>{showPay ? <td className={cn(cell, tone(c.pay!.net))}>{signed(c.pay!.net, formatMoney)}</td> : null}</tr>
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {c.bill ? <Money label="Invoice before tax" before={c.bill.before} after={c.bill.after} diff={c.bill.diff} />
          : c.has_bill || !s.see_bill ? <Note>{c.has_bill ? "The invoice difference is worked out. Only people with Invoice access see it." : "Leadership works out the invoice difference before approving."}</Note>
          : last?.billError ? <Note>Invoice difference: {last.billError}</Note> : null}
        {c.pay ? <Money label={`Take-home of ${duties.length} ${duties.length === 1 ? "guard" : "guards"}`} before={r(c.pay.lines.reduce((a, l) => a + l.before, 0))} after={r(c.pay.lines.reduce((a, l) => a + l.after, 0))} diff={c.pay.net} note={c.pay.employer ? `Radiant's PF / ESIC share: ${signed(c.pay.employer, formatMoney)}` : undefined} />
          : c.has_pay || !s.see_pay ? <Note>{c.has_pay ? "The pay difference is worked out. Only people with Payroll access see it." : "Leadership works out the pay difference before approving."}</Note>
          : last?.payError ? <Note>Pay difference: {last.payError}</Note> : null}
      </div>
      {side.length ? (
        <details className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <summary className="min-h-8 cursor-pointer font-medium">This also changes {side.length} {side.length === 1 ? "day" : "days"} at other sites (main site rule)</summary>
          <div className="mt-2"><DayList days={side} name={(id) => nameOf(id, c)} /></div>
        </details>
      ) : null}
      {editable && !working ? <Button type="button" variant="outline" className="h-11 justify-self-start" data-no-confirm="true" onClick={() => void again.refetch()}><RefreshCw className="mr-1.5 h-4 w-4" /> Work out again</Button> : null}
      {editable && working && duties.length ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Working out the difference…</p> : null}
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="rounded-xl bg-muted/60 px-3 py-3 text-sm text-muted-foreground">{children}</p>;
function Money({ label, before, after, diff, note }: { label: string; before: number; after: number; diff: number; note?: string }) {
  return (
    <div className="rounded-xl border border-border/60 px-4 py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-xl font-semibold tabular-nums", tone(diff))}>{signed(diff, formatMoney)}</div>
      <div className="text-xs tabular-nums text-muted-foreground">{formatMoney(before)} → {formatMoney(after)}</div>
      {note ? <div className="mt-1 text-xs text-muted-foreground">{note}</div> : null}
    </div>
  );
}

function Choice({ picked, onPick, disabled, title, text }: { picked: boolean; onPick: () => void; disabled?: boolean; title: string; text: string }) {
  return (
    <button type="button" role="radio" aria-checked={picked} disabled={disabled} onClick={onPick}
      className="flex min-h-11 w-full items-start gap-3 rounded-xl border border-border px-4 py-3 text-left disabled:opacity-60"
      style={picked ? { outline: "2px solid var(--accent)", outlineOffset: "-2px" } : undefined}>
      <span className={cn("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border", picked ? "border-accent bg-accent text-accent-foreground" : "border-border")}>{picked ? <Check className="h-3.5 w-3.5" /> : null}</span>
      <span className="min-w-0"><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-muted-foreground">{text}</span></span>
    </button>
  );
}

/** Money never moves by itself: a person picks what happens with the client's bill and with each guard who was paid too much. */
function CorrectionChoices({ c, s, editable }: { c: Correction; s: CorrectionState; editable: boolean }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const save = async (v: { clientChoice?: ClientChoice; guardChoices?: Record<string, GuardChoice> }) => {
    setBusy(true);
    try {
      await saveCorrectionMoney(c, v);
      await qc.invalidateQueries({ queryKey: [CORRECTION_QK] });
    } catch (e) { toast.error(errorText(e, "Could not save the choice")); } finally { setBusy(false); }
  };
  const off = !editable || busy;
  const losers = (c.pay?.lines ?? []).filter((l) => l.net < 0);
  const gainers = (c.pay?.lines ?? []).filter((l) => l.net > 0);
  const diff = c.bill?.diff ?? 0;
  return (
    <div className="grid gap-6">
      <section className="grid gap-2" role="radiogroup" aria-label="The client's invoice">
        <h4 className="text-sm font-semibold">The client's invoice</h4>
        {!s.invoice_no ? <Note>No invoice is made for this period yet. It will use the corrected days.</Note>
          : !s.see_bill ? <Note>Invoice {s.invoice_no}: leadership decides what happens with the difference.</Note>
          : !c.bill ? <Note>Work out the difference first.</Note>
          : diff === 0 ? <Note>Invoice {s.invoice_no}: the amount does not change.</Note>
          : (
            <>
              <p className="text-sm">{diff > 0 ? `The client owes ${formatMoney(diff)} more` : `The client was billed ${formatMoney(-diff)} too much`} (before tax).</p>
              <Choice picked={c.client_choice === "regenerate"} disabled={off} onPick={() => void save({ clientChoice: "regenerate" })} title="Make this invoice again now"
                text={`Invoice ${s.invoice_no} opens and is generated again with the same number.${s.invoice_sites > 1 ? ` It covers ${s.invoice_sites} sites, so all of them open.` : ""}`} />
              <Choice picked={c.client_choice === "next_invoice"} disabled={off} onPick={() => void save({ clientChoice: "next_invoice" })} title={diff > 0 ? "Add it to the next invoice" : "Take it off the next invoice"}
                text={`Invoice ${s.invoice_no} stays as it is. ${signed(diff, formatMoney)} goes on the next invoice as its own line.`} />
              <Choice picked={c.client_choice === "not_billed"} disabled={off} onPick={() => void save({ clientChoice: "not_billed" })} title={diff > 0 ? "Do not bill it" : "Do not give it back"}
                text={`Invoice ${s.invoice_no} stays as it is and nothing is added later. The difference stays in the history.`} />
            </>
          )}
      </section>
      <section className="grid gap-2">
        <h4 className="text-sm font-semibold">The guards' pay</h4>
        {!s.payroll_paid ? <Note>Payroll for this period is not processed yet. It will use the corrected days.</Note>
          : !s.see_pay ? <Note>Leadership decides what happens with the pay difference.</Note>
          : !c.pay ? <Note>Work out the difference first.</Note>
          : !c.pay.lines.length ? <Note>No guard's pay changes.</Note> : null}
        {s.payroll_paid && gainers.length ? <p className="text-sm">{gainers.length} {gainers.length === 1 ? "guard gets" : "guards get"} {formatMoney(gainers.reduce((a, l) => a + l.net, 0))} more, in the next payroll.</p> : null}
        {s.payroll_paid && losers.length ? (
          <>
            <p className="text-sm">{losers.length} {losers.length === 1 ? "guard was" : "guards were"} paid too much. Choose for each one.</p>
            <ul className="divide-y divide-border/50 rounded-xl border border-border/60">
              {losers.map((l) => (
                <li key={l.candidate_id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="min-w-0 flex-1 basis-40 truncate text-sm" title={nameOf(l.candidate_id, c)}>{nameOf(l.candidate_id, c)}</span>
                  <span className={cn("text-sm font-semibold tabular-nums", tone(l.net))}>{signed(l.net, formatMoney)}</span>
                  <span className="flex gap-1.5" role="radiogroup" aria-label={nameOf(l.candidate_id, c)}>
                    {([["recover", "Take it back"], ["leave", "Leave it"]] as const).map(([v, label]) => (
                      <Button key={v} type="button" size="sm" className="h-11" role="radio" aria-checked={c.guard_choices[l.candidate_id] === v} variant={c.guard_choices[l.candidate_id] === v ? "default" : "outline"} disabled={off}
                        data-no-confirm="true" onClick={() => void save({ guardChoices: { ...c.guard_choices, [l.candidate_id]: v } })}>{label}</Button>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">“Take it back” is deducted in the next payroll. “Leave it” keeps the payslip as it was paid.</p>
          </>
        ) : null}
      </section>
    </div>
  );
}

/** On the Approvals page: the same difference and choices, read or decided by the approver. */
export function CorrectionApproval({ payload, canAct }: { payload: Record<string, unknown> | null | undefined; canAct: boolean }) {
  const unitId = String(payload?.unit_id ?? ""), start = String(payload?.period_start ?? ""), end = String(payload?.period_end ?? "");
  const q = useCorrectionState(unitId, start, end);
  const c = q.data?.corrections?.find((x) => x.id === payload?.correction_id);
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Reading the correction…</p>;
  if (!q.data?.can_view || !c) return <Note>The correction could not be opened here. Open it from the attendance sheet.</Note>;
  const editable = canAct && c.status === "submitted" && q.data.can_decide;
  const left = c.status === "submitted" && editable ? openChoices({ invoiceNo: q.data.invoice_no, paid: q.data.payroll_paid, bill: c.bill, pay: c.pay, clientChoice: c.client_choice, guardChoices: c.guard_choices }) : [];
  return (
    <div className="grid gap-5">
      <Sheets c={c} />
      <details className="rounded-xl border border-border/60 px-3 py-2" open={c.changes.length <= 12}>
        <summary className="min-h-8 cursor-pointer text-sm font-medium">{c.changes.length} changed {c.changes.length === 1 ? "day" : "days"}</summary>
        <div className="mt-2"><DayList days={c.applied_changes ?? c.changes} name={(id) => nameOf(id, c)} /></div>
      </details>
      <CorrectionDifference c={c} s={q.data} editable={editable} />
      {c.status === "approved" ? <Outcome c={c} /> : <CorrectionChoices c={c} s={q.data} editable={editable} />}
      {left.length ? <ul className="list-disc rounded-xl bg-amber-500/10 py-2 pl-8 pr-3 text-sm text-amber-900 dark:text-amber-200" aria-label="Before approving">{left.map((x) => <li key={x}>{x}</li>)}</ul> : null}
    </div>
  );
}

function Sheets({ c }: { c: Correction }) {
  const list = [...c.files.map((f) => ({ f, label: "Client's new sheet" })), ...c.old_files.map((f) => ({ f, label: "Sheet before" }))];
  return (
    <div className="grid gap-1.5">
      {list.map(({ f, label }) => (
        <div key={f.path} className="flex items-center gap-2 rounded-lg border border-border/60 px-3 py-0.5">
          <span className="shrink-0 text-xs text-muted-foreground">{label}</span><span className="min-w-0 flex-1 truncate text-sm" title={f.name}>{f.name}</span><FileButton file={f} />
        </div>
      ))}
    </div>
  );
}

function Outcome({ c }: { c: Correction }) {
  const t = settledText(c, formatDate);
  if (!t) return null;
  const search = { start: c.period_start, end: c.period_end };
  const reopenNow = c.client_choice === "regenerate" && !c.invoice_now && !!c.invoices?.length;
  const payNow = !!c.payroll_paid && !c.pay_posted;
  const link = "inline-flex min-h-11 items-center font-medium text-accent hover:underline";
  return (
    <dl className="grid gap-1 rounded-xl bg-muted/50 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2"><dt className="text-muted-foreground">Client:</dt><dd>{t.client}</dd>{reopenNow ? <Link to="/admin/invoice/$unitId" params={{ unitId: c.unit_id }} search={search as never} className={link}>Open invoice →</Link> : null}</div>
      <div className="flex flex-wrap items-center gap-x-2"><dt className="text-muted-foreground">Guards:</dt><dd>{t.guards}</dd>{payNow ? <Link to="/admin/payroll/$unitId" params={{ unitId: c.unit_id }} search={search as never} className={link}>Open payroll →</Link> : null}</div>
    </dl>
  );
}

const ACTION: Record<string, string> = { started: "Started", saved: "Saved the changed days", money: "Worked out or chose the money", sent: "Sent for approval", sent_back: "Sent back", taken_back: "Taken back", approved: "Approved and applied", withdrawn: "Dropped" };
const STATUS: Record<Correction["status"], string> = { draft: "Not sent yet", submitted: "Waiting for leadership", approved: "Approved", withdrawn: "Dropped" };

/** Every correction of this period: who, when, why, before and after, the sheets, and what was done with the money. */
export function CorrectionHistory({ unitId, start, end }: Period) {
  const { data: s } = useCorrectionState(unitId, start, end);
  if (!s?.can_view || !s.corrections.length) return null;
  return (
    <section className="rounded-xl border border-border/60 bg-card p-3 print:hidden" aria-label="Client corrections">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><History className="h-4 w-4 text-muted-foreground" /> Client corrections</h3>
      <div className="grid gap-2">
        {s.corrections.map((c) => (
          <details key={c.id} className="rounded-xl border border-border/60 px-3 py-2" open={c.status === "approved" && s.corrections[0].id === c.id && (!!c.payroll_paid && !c.pay_posted)}>
            <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
              <b>Correction {c.correction_no}</b>
              <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", c.status === "approved" ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" : c.status === "submitted" ? "bg-amber-500/15 text-amber-900 dark:text-amber-200" : "bg-muted text-muted-foreground")}>{STATUS[c.status]}</span>
              <span className="text-xs text-muted-foreground">{formatDate(c.created_at)}{c.by ? ` · ${c.by}` : ""}{c.new_version ? ` · version ${c.base_version} → ${c.new_version}` : ""}</span>
            </summary>
            <div className="mt-2 grid gap-3 pb-1">
              {c.reason ? <p className="text-sm">{c.reason}</p> : null}
              <Sheets c={c} />
              {(c.applied_changes ?? c.changes).length ? <DayList days={c.applied_changes ?? c.changes} name={(id) => nameOf(id, c)} /> : null}
              {c.duties ? <CorrectionDifference c={c} s={s} editable={false} /> : null}
              <Outcome c={c} />
              <ol className="grid gap-1 text-xs text-muted-foreground" aria-label="Log">
                {c.events.map((e) => <li key={e.id}>{formatDate(e.at, true)} · {e.by ?? "System"} · {ACTION[e.action] ?? e.action}{e.note ? ` — “${e.note}”` : ""}</li>)}
              </ol>
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
