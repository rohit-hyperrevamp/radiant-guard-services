import { useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Download, Eye, FileArchive, FileSpreadsheet, FileText, Loader2, Lock, Pencil, Send, Stamp as StampIcon, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { confirmAction } from "@/components/ConfirmProvider";
import { openFileInViewer } from "@/components/FileViewer";
import { ClosedNote, complianceKeys, openStoredFile, useCanEditCompliance, useMonthBoard } from "@/components/ComplianceChallans";
import { ComplianceRegisterEditor } from "@/components/ComplianceRegisterEditor";
import { CLIENT_DOCS, DEFAULT_DOCS, filesForState, KIND_LABEL, monthTitle, type ClientDoc, type DocGroup, type FileKind, type PaperKind } from "@/lib/compliance-pack";
import { buildClientPack, isRegister, loadClientData, type ClientPack } from "@/lib/compliance-client-pack";
import { loadRegisterEdits, loadStamp, markClient, recordDownload, removeComplianceFile, saveClientDocs, saveClientPaper, saveStamp, type ComplianceClient, type FileRow, type loadMonthRecords } from "@/lib/compliance-pack-load";
import { editCount, type RegisterDoc } from "@/lib/compliance-registers";
import { downloadBytes } from "@/lib/csv-export";
import { errorText } from "@/lib/form-copy";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

export const CLIENT_DOCS_KEY = ["compliance-client-docs"] as const;
const editsKey = (unit: string, ym: string) => ["compliance-register-edits", unit, ym] as const;
const COLUMNS: DocGroup[][] = [["Wages and attendance", "Client's own papers", "Government files"], ["Registers"]];
const KINDS: Partial<Record<ClientDoc, FileKind[]>> = { pf: ["pf_challan", "pf_trrn", "pf_ecr"], esic: ["esic_challan", "esic_ecr"], pt: ["pt_challan", "pt_return"], gst: ["gst_return", "gst_challan"] };
const VIA = ["Email", "WhatsApp", "Client's website", "By hand", "Courier"];
const dmy = (iso: string) => iso.split("-").reverse().join("-");
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const government = (doc: ClientDoc) => !!KINDS[doc];
type Records = Awaited<ReturnType<typeof loadMonthRecords>>;

/** One client's pack for the month: tick, view, fill in, check, download, mark as sent. */
export function ComplianceClientDialog({ client, clients, ym, records, initial, onClose }: { client: ComplianceClient; clients: ComplianceClient[]; ym: string; records: Records | undefined; initial: ClientDoc[]; onClose: () => void }) {
  const qc = useQueryClient();
  const canEdit = useCanEditCompliance();
  // Super Admin and admin: the same people the database lets change the stamp.
  const { canExport, canExplicit, isSuperAdmin } = useCurrentPermissions();
  const mayDownload = isSuperAdmin || canExport("compliance") || canExport("payroll");
  const showHidden = canExplicit("employees", "view_sensitive");
  const [docs, setDocs] = useState<ClientDoc[]>(initial);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<{ doc?: ClientDoc; text: string } | null>(null);
  const [pack, setPack] = useState<ClientPack | null>(null);
  const [editing, setEditing] = useState<RegisterDoc | null>(null);
  const [via, setVia] = useState(VIA[0]);
  const [to, setTo] = useState("");
  const edits = useQuery({ queryKey: editsKey(client.id, ym), queryFn: () => loadRegisterEdits(client.id, ym) });
  const stamp = useQuery({ queryKey: ["compliance-stamp"], queryFn: loadStamp, staleTime: 5 * 60_000 });

  const board = useMonthBoard(ym);
  // Payroll first, then the government files, then this client's file (the database refuses the same way).
  const payrollDone = board.data?.units[client.id] === "approved";
  const needFiles = board.data?.files_missing ?? [];
  const why = !board.data ? "" : !payrollDone
    ? board.data.units[client.id] === "waiting" ? `Payroll of this client is not approved yet for ${monthTitle(ym)}.` : `There is no payroll for this client in ${monthTitle(ym)}.`
    : "";
  const files = useMemo(() => records?.files ?? [], [records]);
  const status = records?.statuses.get(client.id);
  const nameOf = (id: string | null | undefined) => (id && records?.names.get(id)) || "";
  const mine = useMemo(() => (records?.downloads ?? []).filter((d) => d.head === "client" && d.unit_id === client.id), [records, client.id]);
  const whole = mine.find((d) => d.format === "zip");
  const lastOf = (doc: ClientDoc) => mine.find((d) => d.note.split(", ").includes(doc))?.created_at;
  const changedAfter = !!whole && !!edits.data?.at && edits.data.at > whole.created_at;
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: complianceKeys.records(ym) }), qc.invalidateQueries({ queryKey: editsKey(client.id, ym) }), qc.invalidateQueries({ queryKey: ["compliance-month-board", ym] })]);

  const setTicks = async (next: ClientDoc[]) => {
    const before = docs;
    setDocs(next);
    setPack(null);
    if (!canEdit) return;
    try {
      await saveClientDocs(client.id, next);
      qc.setQueryData<Map<string, string[]>>(CLIENT_DOCS_KEY, (m) => new Map(m).set(client.id, next));
      setSaved(true);
    } catch (e) {
      setDocs(before);
      toast.error(errorText(e, "Could not save the ticks"));
    }
  };
  const run = async (text: string, work: () => Promise<void>, doc?: ClientDoc) => {
    try {
      setBusy({ doc, text });
      await work();
    } catch (e) {
      toast.error(errorText(e, "That did not work"));
    } finally {
      setBusy(null);
    }
  };
  const make = (list: ClientDoc[], doc?: ClientDoc) => buildClientPack({ ym, client, clients, docs: list, files, status, showHidden, onStep: (text) => setBusy({ doc, text }) });
  const record = async (format: "zip" | "pdf", list: ClientDoc[], people: number) => {
    await recordDownload({ ym, head: "client", format, from: client.start, to: client.end, unitId: client.id, clients: 1, people, amount: 0, note: list.join(", ") });
    await refresh();
  };
  const downloadAll = () => run("Starting", async () => {
    setPack(null);
    const p = await make(docs);
    setPack(p);
    if (!p.files.length) { toast.error("Nothing to put in the file yet"); return; }
    // Recorded first: the database refuses a client whose payroll is not approved.
    await record("zip", docs, p.people);
    await downloadBytes(p.zip, p.name, "application/zip");
    toast.success(`${client.name}: file downloaded`);
  });
  const one = (doc: ClientDoc, how: "view" | "download") => run("Making it", async () => {
    const p = await make([doc], doc);
    if (!p.files.length) { toast.error(p.missing[0] ?? "Nothing to show yet"); return; }
    if (how === "view") { view(p.files.find((f) => f.name.endsWith(".pdf")) ?? p.files[0]); if (p.missing.length) toast.warning(p.missing[0]); return; }
    if (!government(doc)) await record("pdf", [doc], p.people);
    if (p.files.length === 1) await downloadBytes(p.files[0].bytes, p.files[0].name, "application/pdf");
    else await downloadBytes(p.zip, p.name.replace(/\.zip$/, ` - ${CLIENT_DOCS.find((d) => d.key === doc)!.label}.zip`), "application/zip");
  }, doc);
  const check = () => run("Checking", async () => {
    const d = await loadClientData(ym, client, clients, [], showHidden);
    if (!(await confirmAction({ title: "Mark this file as checked?", description: `You confirm the registers of ${client.name} for ${monthTitle(ym)} are right.${stamp.data ? " The company stamp and signature are then printed on them." : ""}`, confirmText: "Yes, checked" }))) return;
    await markClient(client.id, ym, "check", { figures: d.figures });
    await refresh();
    toast.success("Marked as checked");
  });
  const upload = (kind: PaperKind, list: FileList | null) => run("Uploading", async () => {
    for (const f of Array.from(list ?? [])) await saveClientPaper(ym, client.id, kind, f);
    await refresh();
    toast.success("Uploaded");
  });
  const removePaper = async (f: FileRow) => {
    if (!(await confirmAction({ title: "Remove this file?", description: `${f.file_name} will not go to the client. It stays in the history.`, confirmText: "Yes, remove" }))) return;
    await run("Removing", async () => { await removeComplianceFile(f.id); await refresh(); });
  };

  const live = files.filter((f) => !f.removed_at);
  const papers = (kind: PaperKind | undefined) => live.filter((f) => f.unit_id === client.id && (f.kind as string) === kind);
  const note = (key: ClientDoc, paper?: PaperKind): { ok: boolean; text: string } | null => {
    if (paper) { const n = papers(paper).length; return n ? { ok: true, text: `${n} file${n > 1 ? "s" : ""} uploaded` } : { ok: false, text: "Not uploaded" }; }
    const kinds = KINDS[key];
    if (kinds) {
      const own = key === "pt" ? filesForState(live, kinds, client.state) : live;
      const left = kinds.filter((k) => !own.some((f) => f.kind === k));
      return left.length ? { ok: false, text: `Not uploaded: ${left.map((k) => KIND_LABEL[k]).join(", ")}` } : { ok: true, text: "Uploaded" };
    }
    const n = editCount(edits.data?.own.get(key));
    return n ? { ok: true, text: `Edited (${n})` } : null;
  };

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent data-workspace="" className="max-h-[94vh] content-start overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{client.name}</DialogTitle>
          <DialogDescription>{[client.code, client.state, `${monthTitle(ym)} (${dmy(client.start)} to ${dmy(client.end)})`].filter(Boolean).join(" · ")}</DialogDescription>
        </DialogHeader>

        {board.error && <p role="alert" className="rounded-[var(--r-inner)] bg-destructive/10 px-3 py-2 text-[13px] text-destructive">Could not read the payroll status, so this file stays closed. {errorText(board.error, "")}</p>}
        {why && <ClosedNote why={why} ym={ym} className="mt-0" />}
        {!why && needFiles.length > 0 && (
          <p role="status" className="flex items-start gap-2 rounded-[var(--r-inner)] bg-warning/12 px-3 py-2.5 text-[13px] text-foreground"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-warning" /><span><b className="font-medium">First finish Monthly Challan.</b> Upload {needFiles.map((k) => KIND_LABEL[k as FileKind]).join(", ")} for {monthTitle(ym)}. You can already view and edit the registers here; the full file opens after that.</span></p>
        )}
        <div data-no-dirty="" className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <Step n={1} title="Checked" done={!!status?.checked_at} text={status?.checked_at ? `${when(status.checked_at)}${nameOf(status.checked_by) ? ` by ${nameOf(status.checked_by)}` : ""}` : "Look at the documents, then confirm they are right."}>
            {status?.checked_at
              ? <Button data-no-confirm="true" size="sm" variant="ghost" disabled={!!busy || !canEdit} onClick={() => void run("Saving", async () => { await markClient(client.id, ym, "uncheck"); await refresh(); })}>Undo</Button>
              : <Button data-no-confirm="true" size="sm" variant="outline" disabled={!!busy || !canEdit || !payrollDone} onClick={() => void check()}><Check className="mr-1.5 h-3.5 w-3.5" />Mark as checked</Button>}
            {isSuperAdmin && <StampButton has={!!stamp.data} busy={!!busy} onPick={(f) => void run("Saving the stamp", async () => { await saveStamp(f); await qc.invalidateQueries({ queryKey: ["compliance-stamp"] }); toast.success("Company stamp saved"); })} />}
          </Step>
          <Step n={2} title="Downloaded" done={!!whole && !changedAfter} text={whole ? `${when(whole.created_at)}${nameOf(whole.created_by) ? ` by ${nameOf(whole.created_by)}` : ""}${changedAfter ? ". Something was edited after this: download again." : ""}` : "Not downloaded yet."}>
            <Button data-no-confirm="true" size="sm" disabled={!!busy || !docs.length || !mayDownload || !payrollDone || needFiles.length > 0} onClick={() => void downloadAll()}>{busy && !busy.doc ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <FileArchive className="mr-1.5 h-3.5 w-3.5" />}Generate file ({docs.length} documents)</Button>
          </Step>
          <Step n={3} title="Sent to client" done={!!status?.sent_at} text={status?.sent_at ? `${when(status.sent_at)}${status.sent_via ? ` by ${status.sent_via}` : ""}${status.sent_to ? ` to ${status.sent_to}` : ""}${nameOf(status.sent_by) ? `. Marked by ${nameOf(status.sent_by)}` : ""}` : whole ? "After you send it, mark it here." : "Download the file first."}>
            {status?.sent_at
              ? <Button data-no-confirm="true" size="sm" variant="ghost" disabled={!!busy || !canEdit} onClick={() => void run("Saving", async () => { await markClient(client.id, ym, "unsent"); await refresh(); })}>Undo</Button>
              : whole && (
                <div className="flex w-full flex-wrap items-center gap-2">
                  <Select value={via} onValueChange={setVia}><SelectTrigger className="h-9 w-[8.5rem]" aria-label="How it was sent"><SelectValue /></SelectTrigger><SelectContent>{VIA.map((v) => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent></Select>
                  <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="Sent to (name)" aria-label="Sent to" className="h-9 min-w-[8rem] flex-1" maxLength={200} />
                  <Button data-no-confirm="true" size="sm" variant="outline" disabled={!!busy || !canEdit} onClick={() => void run("Saving", async () => { await markClient(client.id, ym, "sent", { via, to }); await refresh(); toast.success("Marked as sent"); })}><Send className="mr-1.5 h-3.5 w-3.5" />Mark as sent</Button>
                </div>
              )}
          </Step>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto text-[15px] font-medium text-foreground">Documents ({docs.length} of {CLIENT_DOCS.length} ticked)</h3>
          <Button data-no-confirm="true" size="sm" variant="ghost" disabled={!!busy} onClick={() => void setTicks(CLIENT_DOCS.map((d) => d.key))}>Tick all</Button>
          <Button data-no-confirm="true" size="sm" variant="ghost" disabled={!!busy} onClick={() => void setTicks(DEFAULT_DOCS)}>Usual set</Button>
          <Button data-no-confirm="true" size="sm" variant="ghost" disabled={!!busy} onClick={() => void setTicks([])}>Clear</Button>
        </div>
        <p role="status" className="-mt-2 min-h-[18px] text-[12px] text-muted-foreground">{busy?.text || (!mayDownload ? "Your access does not include downloads for Compliance." : !canEdit ? "Ticks are used now but not saved: that needs edit access." : saved ? "Ticks saved for the next months." : "")}</p>

        <div data-no-dirty="" className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          {COLUMNS.map((groups) => <div key={groups[0]} className="flex min-w-0 flex-col gap-4">{groups.map((g) => (
            <section key={g} className="min-w-0 rounded-[var(--r-inner)] bg-secondary/50 p-3">
              <h4 className="px-1 pb-1 text-[13px] font-medium text-muted-foreground">{g}</h4>
              <ul className="divide-y divide-border">
                {CLIENT_DOCS.filter((d) => d.group === g).map((d) => {
                  const on = docs.includes(d.key), s = note(d.key, d.paper), at = lastOf(d.key), wait = busy?.doc === d.key;
                  return (
                    <li key={d.key} className="py-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 px-1">
                          <Checkbox checked={on} disabled={!!busy} onCheckedChange={(v) => void setTicks(CLIENT_DOCS.map((x) => x.key).filter((k) => (k === d.key ? v === true : docs.includes(k))))} className="mt-0.5" aria-label={d.label} />
                          <span className="min-w-0">
                            <span className="block text-[14px] font-medium text-foreground">{d.label}</span>
                            <span className="block text-[12px] text-muted-foreground">{d.hint}</span>
                            {(s || at) && <span className="mt-0.5 flex flex-wrap gap-x-3 text-[12px]">{s && <span className={s.ok ? "text-success" : "text-warning"}>{s.text}</span>}{at && <span className="text-muted-foreground">Downloaded {when(at)}</span>}</span>}
                          </span>
                        </label>
                        {wait && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />}
                        <span className="flex shrink-0 items-center">
                          {isRegister(d.key) && <IconButton label={`${canEdit ? "Edit" : "Open"} ${d.label}`} disabled={!!busy || !payrollDone} onClick={() => setEditing(d.key as RegisterDoc)}><Pencil className="h-4 w-4" /></IconButton>}
                          {d.paper && canEdit && <PickFile label={`Upload ${d.label}`} disabled={!!busy} onPick={(l) => void upload(d.paper!, l)} />}
                          {!d.paper && <IconButton label={`View ${d.label}`} disabled={!!busy || !payrollDone} onClick={() => void one(d.key, "view")}><Eye className="h-4 w-4" /></IconButton>}
                          {mayDownload && <IconButton label={`Download ${d.label}`} disabled={!!busy || !payrollDone} onClick={() => void one(d.key, "download")}><Download className="h-4 w-4" /></IconButton>}
                        </span>
                      </div>
                      {papers(d.paper).map((f) => (
                        <div key={f.id} className="ml-8 flex min-w-0 items-center gap-1 text-[12px] text-foreground">
                          <span className="min-w-0 flex-1 truncate" title={f.file_name}>{f.file_name}</span>
                          <IconButton label={`View ${f.file_name}`} onClick={() => void openStoredFile(f)}><Eye className="h-3.5 w-3.5" /></IconButton>
                          {canEdit && <IconButton label={`Remove ${f.file_name}`} disabled={!!busy} onClick={() => void removePaper(f)}><Trash2 className="h-3.5 w-3.5" /></IconButton>}
                        </div>
                      ))}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}</div>)}
        </div>
        {!showHidden && <p className="text-[12px] text-muted-foreground">Birth dates, UAN, ESIC and bank numbers are masked: your access does not show hidden details.</p>}

        {pack && (
          <section className="rounded-[var(--r-inner)] bg-secondary/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-medium text-foreground">In the file ({pack.files.length})</h3>
              {pack.files.length > 0 && <Button data-no-confirm="true" size="sm" variant="outline" onClick={() => void downloadBytes(pack.zip, pack.name, "application/zip")}><Download className="mr-1.5 h-3.5 w-3.5" />Download again</Button>}
            </div>
            {status?.checked_at && !pack.stamped && <p className="mt-2 rounded-[var(--r-inner)] bg-warning/12 px-3 py-2 text-[12px] text-foreground">{stamp.data ? "The wages or attendance changed after this file was checked, so the wage documents carry no stamp. Check it again." : "No company stamp is uploaded yet, so the documents are without a stamp."}</p>}
            <ul className="mt-2 divide-y divide-border">
              {pack.files.map((f) => (
                <li key={f.name} className="flex min-w-0 items-center gap-3 py-1.5">
                  {f.name.endsWith(".pdf") ? <FileText className="h-4 w-4 shrink-0 text-muted-foreground" /> : <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />}
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground" title={f.name}>{f.name}</span>
                  <IconButton label={`View ${f.name}`} onClick={() => view(f)}><Eye className="h-4 w-4" /></IconButton>
                </li>
              ))}
            </ul>
            {pack.missing.length > 0 && (
              <div className="mt-3 rounded-[var(--r-inner)] bg-warning/12 p-3">
                <p className="flex items-center gap-1.5 text-[13px] font-medium text-foreground"><AlertTriangle className="h-4 w-4 text-warning" />Look at these before sending</p>
                <ul className="mt-1 space-y-1 text-[12px] text-foreground">{pack.missing.map((m) => <li key={m}>{m}</li>)}</ul>
              </div>
            )}
          </section>
        )}
      </DialogContent>
      {editing && <ComplianceRegisterEditor doc={editing} client={client} clients={clients} ym={ym} canEdit={canEdit} showHidden={showHidden} checked={!!status?.checked_at} onClose={() => setEditing(null)} onSaved={async () => { setPack(null); await refresh(); }} />}
    </Dialog>
  );
}

function view(f: { name: string; bytes: Uint8Array }) {
  const mime = f.name.endsWith(".pdf") ? "application/pdf" : XLSX_MIME;
  const url = URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: mime }));
  openFileInViewer({ url, name: f.name, mime });
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
}
function IconButton({ label, children, ...rest }: { label: string; children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return <Button type="button" data-no-confirm="true" size="icon" variant="ghost" className="h-9 w-9" aria-label={label} title={label} {...rest}>{children}</Button>;
}
function PickFile({ label, disabled, onPick }: { label: string; disabled: boolean; onPick: (l: FileList | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" multiple accept="application/pdf,image/png,image/jpeg" className="sr-only" tabIndex={-1} aria-label={label} onChange={(e) => { const l = e.target.files; if (l?.length) onPick(l); e.target.value = ""; }} />
      <IconButton label={label} disabled={disabled} onClick={() => input.current?.click()}><Upload className="h-4 w-4" /></IconButton>
    </>
  );
}
function StampButton({ has, busy, onPick }: { has: boolean; busy: boolean; onPick: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" accept="image/png" className="sr-only" tabIndex={-1} aria-label="Company stamp picture" onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(f); e.target.value = ""; }} />
      <Button data-no-confirm="true" size="sm" variant="ghost" disabled={busy} onClick={() => input.current?.click()}><StampIcon className="mr-1.5 h-3.5 w-3.5" />{has ? "Change stamp" : "Add company stamp"}</Button>
    </>
  );
}
function Step({ n, title, done, text, children }: { n: number; title: string; done: boolean; text: string; children: ReactNode }) {
  return (
    <section className={cn("flex min-w-0 flex-col gap-2 rounded-[var(--r-inner)] p-4", done ? "bg-success/10" : "bg-secondary/60")}>
      <div className="flex items-center gap-2">
        <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] font-medium", done ? "bg-success text-background" : "bg-background text-muted-foreground")}>{done ? <Check className="h-3.5 w-3.5" /> : n}</span>
        <h3 className="text-[14px] font-medium text-foreground">{title}</h3>
      </div>
      <p className="text-[12px] text-muted-foreground">{text}</p>
      <div className="mt-auto flex flex-wrap items-center gap-2">{children}</div>
    </section>
  );
}
