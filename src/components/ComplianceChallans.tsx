import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, Download, Eye, FileSpreadsheet, FileText, HeartPulse, History, Landmark, Loader2, Lock, PiggyBank, Receipt, Trash2, Upload } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MultiSelectFilter } from "@/components/MultiSelectFilter";
import { SlitRing } from "@/components/viz/Viz";
import { openFileInViewer } from "@/components/FileViewer";
import { useConfirm } from "@/components/ConfirmProvider";
import { downloadBytes } from "@/lib/csv-export";
import { filingDueDate } from "@/lib/compliance-filing";
import { fileProblem, gstFor, gstTables, HEADS, headOf, KIND_LABEL, monthTitle, summaryTables, type FileKind, type Head, type MonthSlip, type SummaryTable } from "@/lib/compliance-pack";
import {
  inspectFile, loadComplianceClients, loadGstInvoices, loadMonthRecords, loadMonthBoard, loadMonthSlips, monthDate, monthLast, recordDownload, removeComplianceFile, saveComplianceFile, signedFileUrl,
  type ComplianceClient, type FileRow, type ReadyFile,
} from "@/lib/compliance-pack-load";
import { summaryPdf, summaryXlsx } from "@/lib/compliance-pack-docs";
import { errorText } from "@/lib/form-copy";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentPermissions } from "@/lib/rbac";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { maskSensitive } from "@/lib/sensitive";
import { complianceMoney as formatINR } from "@/lib/statutory-heads";
import { cn } from "@/lib/utils";

const ICON: Record<Head, typeof PiggyBank> = { pf: PiggyBank, esic: HeartPulse, pt: Landmark, gst: Receipt };
export const complianceKeys = {
  records: (ym: string) => ["compliance-month-records", ym] as const,
  clients: (ym: string) => ["compliance-month-clients", ym] as const,
};
const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });
export const useMonthRecords = (ym: string) => useQuery({ queryKey: complianceKeys.records(ym), queryFn: () => loadMonthRecords(ym), staleTime: 30_000 });
export const useComplianceClients = (ym: string) => useQuery({ queryKey: complianceKeys.clients(ym), queryFn: () => loadComplianceClients(ym), staleTime: 5 * 60_000 });
export const useMonthBoard = (ym: string) => useQuery({ queryKey: ["compliance-month-board", ym], queryFn: () => loadMonthBoard(ym), staleTime: 15_000, refetchOnWindowFocus: true, refetchOnMount: "always" });
/** Files and ticks are changed only with Payroll or Compliance edit. */
export function useCanEditCompliance() {
  const { can } = useCurrentPermissions();
  const { isSuperAdmin } = useCurrentUserRole();
  return isSuperAdmin || can("payroll", "edit") || can("compliance", "edit");
}
export async function openStoredFile(f: FileRow) {
  try {
    const url = await signedFileUrl(f.storage_path);
    if (!openFileInViewer({ url, name: f.file_name })) window.open(url, "_blank", "noopener");
  } catch (e) {
    toast.error(errorText(e, "Could not open the file"));
  }
}

/** Monthly Challan: one card each for PF, ESIC, PT and GST; a card opens its summary, uploads and history. */
export function ComplianceChallans({ ym }: { ym: string }) {
  const records = useMonthRecords(ym);
  const [open, setOpen] = useState<Head | null>(null);
  const live = records.data?.files.filter((f) => !f.removed_at) ?? [];
  const board = useMonthBoard(ym);
  return (
    <>
      {board.data?.closed && <ClosedNote why={board.data.closed} ym={ym} className="mb-4 mt-0" />}
      {board.error && <p role="alert" className="mb-4 rounded-[var(--r-inner)] bg-destructive/10 px-3 py-2 text-[13px] text-destructive">Could not read the payroll status, so PF, ESIC and PT stay closed. {errorText(board.error, "")}</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {HEADS.map((h) => {
          const Icon = ICON[h.key];
          const downloaded = records.data?.downloads.some((d) => d.head === h.key) ?? false;
          const have = h.files.filter((k) => live.some((f) => f.kind === k));
          const steps = h.files.length + 1, done = have.length + (downloaded ? 1 : 0);
          const due = h.key === "pf" ? filingDueDate("epf", ym) : h.key === "esic" ? filingDueDate("esic", ym) : null;
          return (
            <button key={h.key} type="button" data-panel="true" onClick={() => setOpen(h.key)}
              className="group flex min-h-[230px] min-w-0 flex-col rounded-[var(--r-card)] bg-card p-5 text-left outline-none transition-transform hover:-translate-y-0.5 focus-visible:ring-4 focus-visible:ring-accent/25">
              <span className="flex w-full items-start justify-between gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-brand-soft text-accent"><Icon className="h-5 w-5" /></span>
                <SlitRing value={done} max={steps} size={56} segments={28}><span className="text-[12px] tabular-nums text-foreground">{records.isLoading ? "…" : `${done}/${steps}`}</span></SlitRing>
              </span>
              <span className="mt-3 block text-2xl font-medium leading-none text-foreground">{h.label}</span>
              <span className="mt-1 block text-[13px] text-muted-foreground">{h.full}</span>
              <span className="mt-4 flex flex-wrap gap-1.5">
                <Step on={downloaded} label="Summary" />
                {h.files.map((k) => <Step key={k} on={have.includes(k)} label={KIND_LABEL[k].replace(/^\w+ /, "")} />)}
              </span>
              <span className="mt-auto flex w-full items-center justify-between pt-4 text-[12px] text-muted-foreground">
                <span className="flex items-center gap-1.5">{board.data?.closed && h.key !== "gst" ? <><Lock className="h-3.5 w-3.5" />Opens after payroll</> : due ? `Pay by ${day(due)}` : monthTitle(ym)}</span>
                <ArrowUpRight className="h-4 w-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
              </span>
            </button>
          );
        })}
      </div>
      {records.error && <p role="alert" className="mt-3 text-[13px] text-destructive">Could not read this month's files. {errorText(records.error, "")}</p>}
      {open && <ChallanDialog key={`${open}${ym}`} head={open} ym={ym} onClose={() => setOpen(null)} />}
    </>
  );
}
/** Closed until payroll is done, with the way there. */
export function ClosedNote({ why, ym, className }: { why: string; ym: string; className?: string }) {
  const { can } = useCurrentPermissions();
  return (
    <div role="status" className={cn("mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--r-inner)] bg-warning/12 px-3 py-2.5 text-[13px] text-foreground", className)}>
      <Lock className="h-4 w-4 shrink-0 text-warning" />
      <span className="min-w-0 flex-1"><b className="font-medium">Closed right now.</b> {why} It opens when payroll is approved and processed.</span>
      {can("payroll") && <Button asChild size="sm" variant="outline"><Link to="/admin/payroll" search={{ dashboard: true, month: Number(ym.slice(5)) - 1, year: Number(ym.slice(0, 4)) } as never}>Open payroll</Link></Button>}
    </div>
  );
}
function Step({ on, label }: { on: boolean; label: string }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px]", on ? "bg-success/15 text-success" : "bg-secondary text-muted-foreground")}>
      {on && <Check className="h-3 w-3" />}{label}
    </span>
  );
}

/* ------------------------------------------------------------------ one head */

function ChallanDialog({ head, ym, onClose }: { head: Head; ym: string; onClose: () => void }) {
  const h = headOf(head);
  const qc = useQueryClient();
  const records = useMonthRecords(ym);
  const clients = useComplianceClients(ym);
  const { canExport, canExplicit } = useCurrentPermissions();
  const { isSuperAdmin } = useCurrentUserRole();
  const mayDownload = isSuperAdmin || canExport("compliance") || canExport("payroll");
  const canEdit = useCanEditCompliance();
  const showHidden = canExplicit("employees", "view_sensitive");
  const Icon = ICON[head];

  const [from, setFrom] = useState(monthDate(ym));
  const [to, setTo] = useState(monthLast(ym));
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<{ tables: SummaryTable[]; warnings: string[] } | null>(null);
  const cache = useRef(new Map<string, Promise<MonthSlip[]>>());

  const downloads = records.data?.downloads.filter((d) => d.head === head) ?? [];
  const files = records.data?.files.filter((f) => f.head === head) ?? [];
  const unlocked = downloads.length > 0;
  const board = useMonthBoard(ym);
  const closed = head === "gst" ? null : board.data?.closed ?? null, waitBoard = head !== "gst" && !board.data;
  const own = useMemo(() => (clients.data ?? []).filter((c) => !c.own), [clients.data]);
  const options = useMemo(() => own.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` })), [own]);

  const download = async (format: "xlsx" | "pdf") => {
    if (!clients.data || busy) return;
    if (!from || !to || from > to) { toast.error("The From date must be before the To date."); return; }
    try {
      setBusy("Reading payroll");
      const org = await supabase.from("org_settings").select("company_name").limit(1).maybeSingle();
      const company = org.data?.company_name || "Radiant Guard Services";
      const title = `${h.summary} - ${from === monthDate(ym) && to === monthLast(ym) ? monthTitle(ym) : `${day(from)} to ${day(to)}`}`;
      const warnings: string[] = [];
      let tables: SummaryTable[], people = 0, clientCount = 0, amount = 0;
      if (head === "gst") {
        const list = gstFor(await loadGstInvoices(from, to), picked);
        tables = gstTables(list);
        clientCount = new Set(list.flatMap((i) => i.units)).size;
        people = list.length;
        amount = list.reduce((s, i) => s + i.cgst + i.sgst + i.igst, 0);
        if (!list.length) warnings.push("No final invoice is dated in this period.");
      } else {
        const all = await slipsBetween(from, to);
        const wanted = new Set(picked.length ? picked : own.map((c) => c.id));
        // An old payslip of a client that has since closed still belongs to that month's return.
        const slips = all.filter((s) => s.end >= from && s.end <= to && (wanted.has(s.unitId) || !picked.length));
        tables = summaryTables(head, slips, (f, v) => (showHidden ? v : maskSensitive(f, v)));
        const first = tables[0];
        const total = (name: string) => Number(tables.find((t) => t.kind === "total")?.rows.find((r) => r[0] === name)?.[1]) || 0;
        clientCount = total("Total Client");
        people = total("Total Employee");
        amount = total(head === "pt" ? "Professional Tax Amount" : "Total Contribution");
        const col = head === "pf" ? "UAN No" : "ESI No";
        const at = first.heads.indexOf(col);
        const blank = at < 0 ? 0 : first.rows.filter((r) => !r[at]).length;
        if (blank) warnings.push(`${blank} line${blank === 1 ? " has" : "s have"} no ${col}. Fill it in the employee record before filing.`);
        if (at >= 0 && !showHidden) warnings.push(`${col} is masked: your access does not show hidden details.`);
        if (!first.rows.length) warnings.push(`No ${h.label} deduction was found in this period.`);
      }
      setNote({ tables, warnings });
      if (!tables[0].rows.length) return;
      setBusy(`Making the ${format === "pdf" ? "PDF" : "Excel"} (${tables[0].rows.length.toLocaleString("en-IN")} lines)`);
      await new Promise((r) => setTimeout(r, 30));
      const bytes = format === "xlsx" ? await summaryXlsx(company, title, "", tables) : await summaryPdf(company, title, "", tables);
      // Recorded first: the database refuses a month whose payroll is not finished.
      await recordDownload({ ym, head, format, from, to, clients: clientCount, people, amount, note: picked.length ? "Selected clients" : "All active clients" });
      await downloadBytes(bytes, `${title}.${format}`, format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      await Promise.all([qc.invalidateQueries({ queryKey: complianceKeys.records(ym) }), qc.invalidateQueries({ queryKey: ["compliance-month-board", ym] })]);
      toast.success(`${h.summary} downloaded`);
    } catch (e) {
      toast.error(errorText(e, "Could not make the summary"));
    } finally {
      setBusy("");
    }
  };
  /** Payslips of every month the range touches, kept while the window is open so PDF after Excel is instant. */
  const slipsBetween = async (a: string, b: string): Promise<MonthSlip[]> => {
    const out: MonthSlip[] = [];
    for (let m = a.slice(0, 7); m <= b.slice(0, 7); m = nextYm(m)) {
      const why = (await loadMonthBoard(m)).closed;
      if (why) throw new Error(why);
      let p = cache.current.get(m);
      if (!p) {
        p = (m === ym ? Promise.resolve(clients.data!) : loadComplianceClients(m)).then((list) => loadMonthSlips(m, list.filter((c) => !c.own)));
        cache.current.set(m, p);
        p.catch(() => cache.current.delete(m));
      }
      out.push(...(await p));
    }
    return out;
  };

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent data-workspace="" className="max-h-[94vh] content-start overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-soft text-accent"><Icon className="h-5 w-5" /></span>
            {h.full} · {monthTitle(ym)}
          </DialogTitle>
          <DialogDescription>Download the {h.summary}, pay on the government site, then upload what it gives you.</DialogDescription>
        </DialogHeader>

        <section className="rounded-[var(--r-inner)] bg-secondary/50 p-4">
          <StepTitle n={1} done={unlocked}>Download the {h.summary}</StepTitle>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Field label="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="h-10 w-[150px]" /></Field>
            <Field label="To"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="h-10 w-[150px]" /></Field>
            <Field label="Clients" className="min-w-[220px] flex-1">
              <MultiSelectFilter options={options} selected={picked} onChange={setPicked} allLabel={clients.data ? `All active clients (${own.length.toLocaleString("en-IN")})` : "Loading clients…"} placeholder="Search client or ID" className="h-10 w-full" />
            </Field>
            <Button disabled={!mayDownload || !!busy || !clients.data || !!closed || waitBoard} onClick={() => void download("xlsx")}><FileSpreadsheet className="mr-2 h-4 w-4" />Excel</Button>
            <Button variant="outline" disabled={!mayDownload || !!busy || !clients.data || !!closed || waitBoard} onClick={() => void download("pdf")}><FileText className="mr-2 h-4 w-4" />PDF</Button>
          </div>
          {closed && <ClosedNote why={closed} ym={ym} />}
          {board.error && head !== "gst" && <p role="alert" className="mt-2 text-[12px] text-destructive">Could not read the payroll status. {errorText(board.error, "")}</p>}
          {!mayDownload && <p className="mt-2 text-[12px] text-muted-foreground">Your access does not include downloads for Compliance.</p>}
          {clients.error && <p role="alert" className="mt-2 text-[12px] text-destructive">Could not read the clients. {errorText(clients.error, "")}</p>}
          {busy && <p role="status" className="mt-3 flex items-center gap-2 text-[13px] text-foreground"><Loader2 className="h-4 w-4 animate-spin" />{busy}</p>}
          {note && !busy && (
            <div className="mt-3 space-y-2">
              {note.tables[0].rows.length > 0 && <Totals head={head} tables={note.tables} />}
              {note.warnings.map((w) => <p key={w} className="rounded-[var(--r-inner)] bg-warning/12 px-3 py-2 text-[12px] text-foreground">{w}</p>)}
            </div>
          )}
        </section>

        <section className="rounded-[var(--r-inner)] bg-secondary/50 p-4">
          <StepTitle n={2} done={h.files.every((k) => files.some((f) => f.kind === k && !f.removed_at))}>Upload the government files</StepTitle>
          {!unlocked && !records.isLoading && <p className="mt-2 flex items-center gap-2 text-[13px] text-muted-foreground"><Lock className="h-4 w-4" />Opens after the {h.summary} of {monthTitle(ym)} is downloaded.</p>}
          <div className={cn("mt-3 grid grid-cols-1 gap-3", h.files.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2")}>
            {h.files.map((k) => <UploadBox key={k} head={head} kind={k} ym={ym} files={files.filter((f) => f.kind === k && !f.removed_at)} locked={!unlocked} canEdit={canEdit} clients={own} />)}
          </div>
        </section>

        <section>
          <h3 className="flex items-center gap-2 text-[15px] font-medium text-foreground"><History className="h-4 w-4 text-muted-foreground" />History</h3>
          <HistoryList head={head} ym={ym} />
        </section>
      </DialogContent>
    </Dialog>
  );
}
const nextYm = (ym: string) => { const [y, m] = ym.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; };

function StepTitle({ n, done, children }: { n: number; done: boolean; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-2.5 text-[15px] font-medium text-foreground">
      <span className={cn("grid h-6 w-6 place-items-center rounded-full text-[12px]", done ? "bg-success text-white" : "bg-accent text-accent-foreground")}>{done ? <Check className="h-3.5 w-3.5" /> : n}</span>
      {children}
    </h3>
  );
}
function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return <label className={cn("block min-w-0", className)}><span className="mb-1 block text-[12px] text-muted-foreground">{label}</span>{children}</label>;
}
function Totals({ head, tables }: { head: Head; tables: SummaryTable[] }) {
  const t = tables[0], all = tables.find((x) => x.kind === "total");
  const sum = (name: string) => Number(all?.rows.find((r) => r[0] === name)?.[1]) || 0;
  const at = (name: string) => Number(t.totals[t.heads.indexOf(name)]) || 0;
  const tiles: [string, string][] = head === "gst"
    ? [["Invoices", t.rows.length.toLocaleString("en-IN")], ["Taxable value", formatINR(at("Taxable Value"))], ["CGST + SGST", formatINR(at("CGST") + at("SGST"))], ["IGST", formatINR(at("IGST"))]]
    : [["Clients", sum("Total Client").toLocaleString("en-IN")], ["Employees", sum("Total Employee").toLocaleString("en-IN")],
      ...(head === "pf" ? [["Employee share", formatINR(sum("Employee PF Contribution"))], ["Total to pay", formatINR(sum("Total Contribution"))]] : head === "esic" ? [["Employee share", formatINR(sum("Employee Contribution"))], ["Total to pay", formatINR(sum("Total Contribution"))]] : [["Professional tax", formatINR(sum("Professional Tax Amount"))]]) as [string, string][]];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {tiles.map(([l, v]) => <div key={l} className="min-w-0 rounded-[var(--r-inner)] bg-card px-3 py-2.5"><p className="truncate text-[12px] text-muted-foreground">{l}</p><p className="truncate text-[15px] font-medium tabular-nums text-foreground" title={v}>{v}</p></div>)}
    </div>
  );
}

/* ------------------------------------------------------------------ upload */

const ALL = "__all";
function UploadBox({ head, kind, ym, files, locked, canEdit, clients }: { head: Head; kind: FileKind; ym: string; files: FileRow[]; locked: boolean; canEdit: boolean; clients: ComplianceClient[] }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState<ReadyFile | null>(null);
  const [scope, setScope] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const isReturn = kind.endsWith("_ecr");
  const scopes = useMemo(() => [...new Set(clients.map((c) => (head === "esic" ? c.esicCode : c.state)).filter(Boolean))].sort(), [clients, head]);
  const replaced = files.filter((f) => f.scope === scope);

  const choose = async (file: File | undefined) => {
    if (input.current) input.current.value = "";
    if (!file) return;
    setError("");
    setReady(null);
    try {
      setBusy("Checking the file");
      const r = await inspectFile(file);
      const problem = fileProblem(r.facts, head, kind, ym);
      if (problem) { setError(problem); return; }
      setScope(head === "pf" ? "" : r.facts.scope);
      setReady(r);
    } catch (e) {
      setError(errorText(e, "This file could not be read."));
    } finally {
      setBusy("");
    }
  };
  const save = async () => {
    if (!ready) return;
    try {
      setBusy(isReturn ? "Reading every page" : "Uploading");
      const members = await saveComplianceFile(ym, head, kind, scope, ready, replaced.map((f) => f.id), (n, of) => setBusy(n === of ? "Uploading" : `Reading page ${n} of ${of}`));
      toast.success(members ? `${KIND_LABEL[kind]} uploaded, ${members.toLocaleString("en-IN")} guards read` : `${KIND_LABEL[kind]} uploaded`);
      setReady(null);
      await Promise.all([qc.invalidateQueries({ queryKey: complianceKeys.records(ym) }), qc.invalidateQueries({ queryKey: ["compliance-month-board", ym] })]);
    } catch (e) {
      setError(errorText(e, "The upload did not finish."));
    } finally {
      setBusy("");
    }
  };
  const remove = async (f: FileRow) => {
    if (!(await confirm({ title: `Remove ${f.file_name}?`, description: "It leaves every client's file for this month and stays in the history.", confirmText: "Remove", destructive: true }))) return;
    try {
      await removeComplianceFile(f.id);
      await Promise.all([qc.invalidateQueries({ queryKey: complianceKeys.records(ym) }), qc.invalidateQueries({ queryKey: ["compliance-month-board", ym] })]);
      toast.success("File removed");
    } catch (e) {
      toast.error(errorText(e, "Could not remove the file"));
    }
  };

  return (
    <div className="flex min-w-0 flex-col rounded-[var(--r-inner)] bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[14px] font-medium text-foreground">{KIND_LABEL[kind]}</p>
        {files.length > 0 && <span className="grid h-5 w-5 place-items-center rounded-full bg-success text-white"><Check className="h-3 w-3" /></span>}
      </div>
      <p className="mt-0.5 text-[12px] text-muted-foreground">{isReturn ? "Each client gets the first page and only the pages with its guards, highlighted." : head === "esic" ? "One for each ESIC branch code." : head === "pf" ? "The same file goes to every client." : "Goes to the clients of its state."}</p>
      <ul className="mt-2 space-y-1.5">
        {files.map((f) => (
          <li key={f.id} className="flex min-w-0 items-center gap-1 rounded-[var(--r-inner)] bg-secondary/60 py-1 pl-3 pr-1">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] text-foreground" title={f.file_name}>{f.file_name}</span>
              <span className="block truncate text-[11px] text-muted-foreground">{[f.scope || (head === "pf" ? "" : "All clients"), `${f.pages} page${f.pages === 1 ? "" : "s"}`, f.facts.members && `${f.facts.members.toLocaleString("en-IN")} guards`, f.facts.trrn && `TRRN ${f.facts.trrn}`].filter(Boolean).join(" · ")}</span>
            </span>
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`View ${f.file_name}`} onClick={() => void openStoredFile(f)}><Eye className="h-4 w-4" /></Button>
            {canEdit && <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Remove ${f.file_name}`} onClick={() => void remove(f)}><Trash2 className="h-4 w-4" /></Button>}
          </li>
        ))}
      </ul>
      {ready && (
        <div className="mt-3 rounded-[var(--r-inner)] border border-border p-3">
          <p className="truncate text-[13px] text-foreground" title={ready.file.name}>{ready.file.name}</p>
          <p className="text-[12px] text-muted-foreground">{ready.facts.kind ? `Recognised as ${KIND_LABEL[ready.facts.kind]}${ready.facts.month ? `, ${monthTitle(ready.facts.month)}` : ""}` : "A scan or photo: please check it is the right file."}</p>
          {head !== "pf" && (
            <div className="mt-2">
              <Select value={scope || ALL} onValueChange={(v) => setScope(v === ALL ? "" : v)} disabled={isReturn}>
                <SelectTrigger className="h-9" aria-label={headOf(head).scopeLabel}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>{head === "esic" ? "All branches" : "All states"}</SelectItem>
                  {[...new Set([...scopes, scope])].filter(Boolean).map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          {replaced.length > 0 && <p className="mt-2 text-[12px] text-foreground">Replaces {replaced.map((f) => f.file_name).join(", ")}.</p>}
          <div className="mt-3 flex gap-2">
            <Button size="sm" disabled={!!busy} onClick={() => void save()}>Upload</Button>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setReady(null)}>Cancel</Button>
          </div>
        </div>
      )}
      {busy && <p role="status" className="mt-2 flex items-center gap-2 text-[12px] text-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />{busy}</p>}
      {error && <p role="alert" className="mt-2 text-[12px] text-destructive">{error}</p>}
      {canEdit && !ready && (
        <div className="mt-auto pt-3">
          <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label={`${KIND_LABEL[kind]} file`} accept={isReturn ? ".pdf,application/pdf" : ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"} onChange={(e) => void choose(e.target.files?.[0])} />
          <Button type="button" size="sm" variant="outline" disabled={locked || !!busy} onClick={() => input.current?.click()}>
            {locked ? <Lock className="mr-1.5 h-3.5 w-3.5" /> : <Upload className="mr-1.5 h-3.5 w-3.5" />}{files.length ? (head === "pf" ? "Replace" : "Add another") : "Upload"}
          </Button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ history */

function HistoryList({ head, ym }: { head: Head; ym: string }) {
  const { data, isLoading } = useMonthRecords(ym);
  const rows = useMemo(() => {
    if (!data) return [];
    const by = (id: string | null) => (id ? data.names.get(id) ?? "" : "");
    return [
      ...data.downloads.filter((d) => d.head === head).map((d) => ({ id: d.id, at: d.created_at, icon: Download, text: `${headOf(head).summary} downloaded (${d.format === "xlsx" ? "Excel" : "PDF"})`, detail: [d.clients && `${d.clients.toLocaleString("en-IN")} clients`, d.amount && formatINR(Number(d.amount)), d.range_from && d.range_to && `${day(d.range_from)} to ${day(d.range_to)}`, d.note].filter(Boolean).join(" · "), by: by(d.created_by), file: null as FileRow | null })),
      ...data.files.filter((f) => f.head === head).flatMap((f) => [
        { id: f.id, at: f.created_at, icon: Upload, text: `${KIND_LABEL[f.kind]} uploaded`, detail: [f.file_name, f.scope].filter(Boolean).join(" · "), by: by(f.created_by), file: f as FileRow | null },
        ...(f.removed_at ? [{ id: `${f.id}-x`, at: f.removed_at, icon: Trash2, text: `${KIND_LABEL[f.kind]} removed or replaced`, detail: f.file_name, by: by(f.removed_by), file: null }] : []),
      ]),
    ].sort((a, b) => b.at.localeCompare(a.at));
  }, [data, head]);
  if (isLoading) return <p className="mt-2 text-[13px] text-muted-foreground">Loading…</p>;
  if (!rows.length) return <p className="mt-2 text-[13px] text-muted-foreground">Nothing downloaded or uploaded for {monthTitle(ym)} yet.</p>;
  return (
    <ul className="mt-2 divide-y divide-border">
      {rows.map((r) => (
        <li key={r.id} className="flex min-w-0 items-center gap-3 py-2">
          <r.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] text-foreground">{r.text}</span>
            <span className="block truncate text-[12px] text-muted-foreground" title={r.detail}>{r.detail}</span>
          </span>
          <span className="shrink-0 text-right text-[12px] text-muted-foreground">{r.by && <span className="block text-foreground">{r.by}</span>}{when(r.at)}</span>
          {r.file && <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`View ${r.file.file_name}`} onClick={() => void openStoredFile(r.file!)}><Eye className="h-4 w-4" /></Button>}
        </li>
      ))}
    </ul>
  );
}
