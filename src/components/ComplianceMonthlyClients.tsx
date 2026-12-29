import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Download, Eye, FileArchive, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { openFileInViewer } from "@/components/FileViewer";
import { complianceKeys, useCanEditCompliance, useComplianceClients, useMonthRecords } from "@/components/ComplianceChallans";
import { CLIENT_DOCS, DEFAULT_DOCS, filesForState, KIND_LABEL, monthTitle, type ClientDoc, type FileKind } from "@/lib/compliance-pack";
import { buildClientPack, type ClientPack } from "@/lib/compliance-client-pack";
import { loadClientDocs, recordDownload, saveClientDocs, type ComplianceClient, type FileRow } from "@/lib/compliance-pack-load";
import { downloadBytes } from "@/lib/csv-export";
import { errorText } from "@/lib/form-copy";
import { useCurrentPermissions } from "@/lib/rbac";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { rankBySearch } from "@/lib/search-match";
import { cn } from "@/lib/utils";

const STEP = 100;
const DOCS_KEY = ["compliance-client-docs"] as const;
const clean = (docs: string[] | undefined): ClientDoc[] => (docs ? CLIENT_DOCS.map((d) => d.key).filter((k) => docs.includes(k)) : DEFAULT_DOCS);
const dmy = (iso: string) => iso.split("-").reverse().join("-");

/** Monthly Compliances: every active client; open one, tick its documents, generate its file. */
export function ComplianceMonthlyClients({ ym }: { ym: string }) {
  const clients = useComplianceClients(ym);
  const records = useMonthRecords(ym);
  const docs = useQuery({ queryKey: DOCS_KEY, queryFn: loadClientDocs, staleTime: 60_000 });
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q);
  const [tab, setTab] = useState("all");
  const [shown, setShown] = useState(STEP);
  const [open, setOpen] = useState<ComplianceClient | null>(null);
  useEffect(() => setShown(STEP), [dq, tab, ym]);

  const made = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of records.data?.downloads ?? []) if (d.head === "client" && d.unit_id && !m.has(d.unit_id)) m.set(d.unit_id, d.created_at);
    return m;
  }, [records.data]);
  const all = useMemo(() => (clients.data ?? []).filter((c) => !c.own), [clients.data]);
  const list = useMemo(() => rankBySearch(all.filter((c) => tab === "all" || (tab === "done") === made.has(c.id)), dq, (c) => [c.code, c.name, c.alias, c.organisation, c.state]), [all, dq, tab, made]);
  const doneCount = all.filter((c) => made.has(c.id)).length;

  return (
    <>
      <RegisterCard
        title={`Client compliance files · ${monthTitle(ym)}`}
        subtitle="Open a client, tick what it needs and generate one file. Your ticks are remembered for the next month."
        tabs={<RegisterTabs label="Client files" value={tab} onChange={setTab} items={[{ value: "all", label: "All clients", count: all.length }, { value: "todo", label: "Not generated", count: all.length - doneCount }, { value: "done", label: "Generated", count: doneCount }]} />}
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search client, ID or organisation" />}
        count={`${list.length.toLocaleString("en-IN")} clients`}
      >
        <table className="ios-table w-full">
          <thead><tr><th>Client</th><th>Client ID</th><th>Organisation</th><th>State</th><th>Payroll period</th><th>Documents</th><th>Last generated</th><th aria-label="Open" /></tr></thead>
          <tbody>
            {list.slice(0, shown).map((c) => {
              const mine = clean(docs.data?.get(c.id));
              return (
                <tr key={c.id} className="cursor-pointer" onClick={() => setOpen(c)}>
                  <td data-label="Client"><RegisterNameCell name={c.name} /></td>
                  <td data-label="Client ID" className="tabular-nums">{c.code}</td>
                  <td data-label="Organisation"><span title={c.organisation}>{c.organisation || "-"}</span></td>
                  <td data-label="State">{c.state || "-"}</td>
                  <td data-label="Payroll period" className="tabular-nums">{dmy(c.start)} to {dmy(c.end)}</td>
                  <td data-label="Documents">{mine.length} of {CLIENT_DOCS.length}</td>
                  <td data-label="Last generated">{made.has(c.id) ? new Date(made.get(c.id)!).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : <span className="text-muted-foreground">Not yet</span>}</td>
                  <td><Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setOpen(c); }}>Open</Button></td>
                </tr>
              );
            })}
            {!list.length && (
              <tr><td colSpan={8} className="py-10 text-center text-[13px] text-muted-foreground">
                {clients.isLoading ? "Loading clients…" : clients.error ? `Could not read the clients. ${errorText(clients.error, "")}` : "No client matches."}
              </td></tr>
            )}
          </tbody>
        </table>
        {list.length > shown && <button type="button" className="w-full border-t border-border px-4 py-3 text-[13px] text-accent hover:bg-secondary/40" onClick={() => setShown((n) => n + STEP)}>Show more ({(list.length - shown).toLocaleString("en-IN")} left)</button>}
      </RegisterCard>
      {open && docs.data && <ClientDialog key={open.id + ym} client={open} clients={clients.data ?? []} ym={ym} files={records.data?.files ?? []} initial={clean(docs.data.get(open.id))} onClose={() => setOpen(null)} />}
    </>
  );
}

const KINDS: Partial<Record<ClientDoc, FileKind[]>> = { pf: ["pf_challan", "pf_trrn", "pf_ecr"], esic: ["esic_challan", "esic_ecr"], pt: ["pt_challan", "pt_return"], gst: ["gst_return", "gst_challan"] };

function ClientDialog({ client, clients, ym, files, initial, onClose }: { client: ComplianceClient; clients: ComplianceClient[]; ym: string; files: FileRow[]; initial: ClientDoc[]; onClose: () => void }) {
  const qc = useQueryClient();
  const canEdit = useCanEditCompliance();
  const { canExport, canExplicit } = useCurrentPermissions();
  const { isSuperAdmin } = useCurrentUserRole();
  const mayDownload = isSuperAdmin || canExport("compliance") || canExport("payroll");
  const showHidden = canExplicit("employees", "view_sensitive");
  const [docs, setDocs] = useState<ClientDoc[]>(initial);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState("");
  const [pack, setPack] = useState<ClientPack | null>(null);

  const toggle = async (key: ClientDoc, on: boolean) => {
    const before = docs;
    const next = CLIENT_DOCS.map((d) => d.key).filter((k) => (k === key ? on : docs.includes(k)));
    setDocs(next);
    setPack(null);
    if (!canEdit) return;
    try {
      await saveClientDocs(client.id, next);
      qc.setQueryData<Map<string, string[]>>(DOCS_KEY, (m) => new Map(m).set(client.id, next));
      setSaved(true);
    } catch (e) {
      setDocs(before);
      toast.error(errorText(e, "Could not save the ticks"));
    }
  };
  const generate = async () => {
    try {
      setPack(null);
      setBusy("Starting");
      const p = await buildClientPack({ qc, ym, client, clients, docs, files, showHidden, onStep: setBusy });
      setPack(p);
      if (!p.files.length) { toast.error("Nothing to put in the file yet"); return; }
      await downloadBytes(p.zip, p.name, "application/zip");
      await recordDownload({ ym, head: "client", format: "zip", from: client.start, to: client.end, unitId: client.id, clients: 1, people: p.people, amount: 0, note: docs.join(", ") });
      await qc.invalidateQueries({ queryKey: complianceKeys.records(ym) });
      toast.success(`${client.name}: file generated`);
    } catch (e) {
      toast.error(errorText(e, "The file could not be made"));
    } finally {
      setBusy("");
    }
  };
  /** "Uploaded" / what is still missing, before anything is generated. */
  const status = (key: ClientDoc) => {
    const kinds = KINDS[key];
    if (!kinds) return null;
    const live = files.filter((f) => !f.removed_at);
    const mine = key === "pt" ? filesForState(live, kinds, client.state) : live;
    const left = kinds.filter((k) => !mine.some((f) => f.kind === k));
    return left.length ? { ok: false, text: `Not uploaded: ${left.map((k) => KIND_LABEL[k]).join(", ")}` } : { ok: true, text: "Uploaded" };
  };
  const view = (f: { name: string; bytes: Uint8Array }) => {
    const pdf = f.name.endsWith(".pdf");
    const mime = pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const url = URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: mime }));
    openFileInViewer({ url, name: f.name, mime });
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
  };

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent data-workspace="" className="max-h-[94vh] content-start overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{client.name}</DialogTitle>
          <DialogDescription>{[client.code, client.state, `${monthTitle(ym)} (${dmy(client.start)} to ${dmy(client.end)})`].filter(Boolean).join(" · ")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {CLIENT_DOCS.map((d) => {
            const on = docs.includes(d.key), s = status(d.key);
            return (
              <label key={d.key} className={cn("flex min-h-[104px] cursor-pointer items-start gap-3 rounded-[var(--r-inner)] p-4 transition-colors", on ? "bg-brand-soft" : "bg-secondary/60")}>
                <Checkbox checked={on} disabled={!!busy} onCheckedChange={(v) => void toggle(d.key, v === true)} className="mt-0.5" aria-label={d.label} />
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium text-foreground">{d.label}</span>
                  <span className="block text-[12px] text-muted-foreground">{d.hint}</span>
                  {s && <span className={cn("mt-1.5 flex items-start gap-1 text-[12px]", s.ok ? "text-success" : "text-warning")}>{s.ok ? <Check className="mt-0.5 h-3 w-3 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />}{s.text}</span>}
                </span>
              </label>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!!busy || !docs.length || !mayDownload} onClick={() => void generate()}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileArchive className="mr-2 h-4 w-4" />}Generate client compliance file</Button>
          <span role="status" className="text-[13px] text-muted-foreground">{busy || (!mayDownload ? "Your access does not include downloads for Compliance." : !canEdit ? "Ticks are used now but not saved: that needs edit access." : saved ? "Ticks saved for the next months." : "")}</span>
        </div>
        {!showHidden && (docs.includes("payslips") || docs.includes("wage_register")) && <p className="text-[12px] text-muted-foreground">UAN, ESIC and bank numbers are masked on payslips and the wage register: your access does not show hidden details.</p>}
        {pack && (
          <section className="rounded-[var(--r-inner)] bg-secondary/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-medium text-foreground">In the file ({pack.files.length})</h3>
              {pack.files.length > 0 && <Button size="sm" variant="outline" onClick={() => void downloadBytes(pack.zip, pack.name, "application/zip")}><Download className="mr-1.5 h-3.5 w-3.5" />Download again</Button>}
            </div>
            {pack.draft && <p className="mt-2 rounded-[var(--r-inner)] bg-warning/12 px-3 py-2 text-[12px] text-foreground">DRAFT: payroll for this period is not processed yet, so payslips and the wage register use live figures.</p>}
            <ul className="mt-2 divide-y divide-border">
              {pack.files.map((f) => (
                <li key={f.name} className="flex min-w-0 items-center gap-3 py-1.5">
                  {f.name.endsWith(".pdf") ? <FileText className="h-4 w-4 shrink-0 text-muted-foreground" /> : <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />}
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground" title={f.name}>{f.name}</span>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`View ${f.name}`} onClick={() => view(f)}><Eye className="h-4 w-4" /></Button>
                </li>
              ))}
            </ul>
            {pack.missing.length > 0 && (
              <div className="mt-3 rounded-[var(--r-inner)] bg-warning/12 p-3">
                <p className="flex items-center gap-1.5 text-[13px] font-medium text-foreground"><AlertTriangle className="h-4 w-4 text-warning" />Not in the file</p>
                <ul className="mt-1 space-y-1 text-[12px] text-foreground">{pack.missing.map((m) => <li key={m}>{m}</li>)}</ul>
              </div>
            )}
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
