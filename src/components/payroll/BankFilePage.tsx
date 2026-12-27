import { PageFlag } from "@/components/PageFlag";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Ban, Eye, Landmark, Lock } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { PayrollTabs } from "@/components/PayrollTabs";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { LabeledMultiSelectFilter } from "@/components/MultiSelectFilter";
import { MonthYearPicker } from "@/components/MonthYearPicker";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ApprovedBankFile, BankFilePreview } from "@/components/payroll/BankFilePreview";
import { BANK_FILE_QK, cancelBankFile, useBankClients, useBankFiles, useCanProcessPayroll, type BankClient, type BankClientStage, type BankFileRecord } from "@/lib/bank-file-api";
import { bankDate, bankDay, monthLabel } from "@/lib/bank-file";
import { todayIST } from "@/lib/contract-renewals";
import { errorText } from "@/lib/form-copy";
import { fmtINR } from "@/lib/payroll-calc";
import { rankBySearch } from "@/lib/search-match";
import { useSessionState } from "@/lib/use-session-state";
import { cn } from "@/lib/utils";

const STAGE_TEXT: Record<BankClientStage, string> = {
  processed: "Processed", approved: "Approved, not processed", submitted: "Waiting for approval", draft: "Draft", not_started: "Not started",
};
type View = "ready" | "done" | "pending" | "files";

/** Everyone who can be paid is already in a bank file. */
const isDone = (c: BankClient) => c.stage === "processed" && c.people > 0 && c.in_file >= c.people;
const isReady = (c: BankClient) => c.stage === "processed" && !isDone(c);
const TH = "px-5 py-3.5 font-medium";

export function BankFilePage({ run, month: monthParam }: { run?: string; month?: string }) {
  const can = useCanProcessPayroll();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [month, setMonth] = useSessionState<string>("payroll.bank-file:month", todayIST().slice(0, 7));
  const [view, setView] = useSessionState<View>("payroll.bank-file:view", "ready");
  const [q, setQ] = useSessionState("payroll.bank-file:q", "");
  const [orgs, setOrgs] = useSessionState<string[]>("payroll.bank-file:orgs", []);
  const [states, setStates] = useSessionState<string[]>("payroll.bank-file:states", []);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [preview, setPreview] = useState<string[] | null>(null);
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);

  useEffect(() => {
    if (!run && !monthParam) return;
    if (monthParam) setMonth(monthParam);
    if (run) { setPicked(new Set([run])); setPreview([run]); }
    // Applied once; the address is cleaned so Back and refresh do not open it again.
    void navigate({ to: ".", search: {} as never, replace: true });
  }, [run, monthParam]); // eslint-disable-line react-hooks/exhaustive-deps

  const clientsQ = useBankClients(month, can.data === true);
  const filesQ = useBankFiles(month, can.data === true);
  const clients = useMemo(() => clientsQ.data ?? [], [clientsQ.data]);
  const files = filesQ.data ?? [];
  const deferredQ = useDeferredValue(q);

  const matching = useMemo(() => rankBySearch(
    clients.filter((c) => (!orgs.length || orgs.includes(c.customer_id ?? "")) && (!states.length || states.includes(c.state))),
    deferredQ, (c) => [c.code, c.name, c.alias_name, c.customer_name, c.state],
  ), [clients, orgs, states, deferredQ]);
  const groups = useMemo(() => ({
    ready: matching.filter(isReady), done: matching.filter(isDone), pending: matching.filter((c) => c.stage !== "processed"),
  }), [matching]);
  const shown = view === "files" ? [] : groups[view];
  const pg = usePagination(shown, 50);

  const orgOptions = useMemo(() => [...new Map(clients.map((c) => [c.customer_id ?? "", c.customer_name || "—"])).entries()]
    .map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)), [clients]);
  const stateOptions = useMemo(() => [...new Set(clients.map((c) => c.state).filter(Boolean))].sort().map((s) => ({ value: s, label: s })), [clients]);

  const pickedClients = clients.filter((c) => c.run_id && picked.has(c.run_id) && c.stage === "processed");
  const totals = {
    ready: clients.filter(isReady),
    done: clients.filter(isDone).length,
    pending: clients.filter((c) => c.stage !== "processed").length,
  };
  const selectable = shown.filter((c) => c.run_id && c.stage === "processed");
  const allOn = selectable.length > 0 && selectable.every((c) => picked.has(c.run_id!));
  const someOn = selectable.some((c) => picked.has(c.run_id!));
  const toggle = (ids: string[], on: boolean) => setPicked((prev) => {
    const next = new Set(prev);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    return next;
  });

  const refresh = () => void qc.invalidateQueries({ queryKey: BANK_FILE_QK });
  const crumbs = [{ label: "Payroll", to: "/admin/payroll" }];
  if (can.isSuccess && !can.data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Bank file" crumbs={crumbs} tabs={<PayrollTabs />} />
        <div className="flex items-center gap-2 rounded-xl border p-6 text-sm text-muted-foreground">
          <Lock className="h-4 w-4" /> The bank file is only for people who may process payroll (Access Control › Payroll › Process payroll &amp; bank file).
        </div>
      </div>
    );
  }
  const loading = clientsQ.isLoading || can.isLoading;
  const emptyText = view === "ready"
    ? (matching.length ? "No client is ready to pay with these filters." : "No client found.") + " A client comes here once its payroll is processed."
    : view === "done" ? "No bank file approved for these clients yet." : "Every client's payroll is processed.";

  return (
    <div className="space-y-4">
      <PageHeader
        tabs={<PayrollTabs />}
        title="Bank file"
        description="Click View on a client to check its people, approve, then export the salary file for the bank."
        crumbs={crumbs}
        actions={<MonthYearPicker className="rounded-full" value={month} onChange={(ym) => { setMonth(ym); setPicked(new Set()); }} />}
        kpis={
          <>
            <PageStat label="Ready to pay" value={loading ? "…" : fmtINR(totals.ready.reduce((s, c) => s + c.due, 0))}
              sub={`${totals.ready.length.toLocaleString("en-IN")} ${totals.ready.length === 1 ? "client" : "clients"}`} onClick={() => setView("ready")} active={view === "ready"} />
            <PageStat label="Approved" value={loading ? "…" : totals.done.toLocaleString("en-IN")} sub="Clients" onClick={() => setView("done")} active={view === "done"} />
            <PageStat label="Payroll not processed" value={loading ? "…" : totals.pending.toLocaleString("en-IN")} sub="Clients" onClick={() => setView("pending")} active={view === "pending"} />
          </>
        }
      />

      <RegisterCard
        className={pickedClients.length > 0 ? "mb-24" : undefined}
        title={`Salary for ${monthLabel(`${month}-01`)}`}
        subtitle="Payrolls whose period ends in this month"
        tabs={
          <RegisterTabs label="Bank file status" value={view} onChange={(v) => setView(v as View)}
            items={[
              { value: "ready", label: "Ready to pay", count: groups.ready.length },
              { value: "done", label: "Approved", count: groups.done.length },
              { value: "pending", label: "Not processed", count: groups.pending.length },
              { value: "files", label: "Files", count: files.length },
            ]} />
        }
        filters={view === "files" ? undefined : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:max-w-2xl">
            <LabeledMultiSelectFilter label="Organization" selected={orgs} onChange={setOrgs} options={orgOptions} allLabel={`All organizations (${orgOptions.length})`} />
            <LabeledMultiSelectFilter label="State" selected={states} onChange={setStates} options={stateOptions} allLabel="All states" />
          </div>
        )}
        search={view === "files" ? undefined : <RegisterSearch value={q} onChange={setQ} placeholder="Search client, code or organization…" />}
        count={view === "files" ? `${files.length} ${files.length === 1 ? "file" : "files"}` : `${shown.length.toLocaleString("en-IN")} ${shown.length === 1 ? "client" : "clients"}`}
      >
        {view === "files" ? (
          <FilesTable files={files} loading={filesQ.isLoading} error={filesQ.error} onView={setOpenFile} onCancel={setCancelling} />
        ) : (
          <>
            <table className="ios-table w-full text-sm">
              <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
                <tr>
                  {view !== "pending" && (
                    <th className="w-12 px-5 py-3.5">
                      <Checkbox data-no-pill="" className="min-w-6 rounded-full border-foreground/30" aria-label="Select every client shown" checked={allOn ? true : someOn ? "indeterminate" : false} disabled={!selectable.length}
                        onCheckedChange={(v) => toggle(selectable.map((c) => c.run_id!), v === true)} />
                    </th>
                  )}
                  <th className={TH}>Client</th><th className={TH}>State</th><th className={TH}>Payroll period</th>
                  {view === "pending" ? <th className={TH}>Payroll</th> : <><th className={cn(TH, "text-right")}>People</th><th className={cn(TH, "text-right")}>Net pay</th><th className={TH}>Status</th><th className={cn(TH, "text-right")} data-col="actions">Actions</th></>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pg.pageRows.map((c) => (
                  <tr key={c.run_id ?? c.unit_id} className={cn("hover:bg-secondary/70", view !== "pending" && "cursor-pointer", c.run_id && picked.has(c.run_id) && "bg-brand-soft/50")}
                    onClick={view === "pending" ? undefined : () => toggle([c.run_id!], !picked.has(c.run_id!))}>
                    {view !== "pending" && (
                      <td data-label="Select" className="px-5 py-3" onClick={(e) => e.stopPropagation()}>
                        <Checkbox data-no-pill="" className="min-w-6 rounded-full border-foreground/30" aria-label={`Select ${c.name}`} checked={picked.has(c.run_id!)} onCheckedChange={(v) => toggle([c.run_id!], v === true)} />
                      </td>
                    )}
                    <td data-label="Client" className="px-5 py-3"><RegisterNameCell name={<span title={c.customer_name}>{c.name}</span>} avatarText={c.name} secondary={c.code} /></td>
                    <td data-label="State" className="px-5 py-3 text-muted-foreground">{c.state || "—"}</td>
                    <td data-label="Payroll period" className="px-5 py-3 text-muted-foreground">{c.period_start && c.period_end ? `${bankDate(c.period_start)} – ${bankDate(c.period_end)}` : "—"}</td>
                    {view === "pending" ? (
                      <td data-label="Payroll" className="px-5 py-3">
                        <span className={cn("rounded-md px-2 py-0.5 text-[11px] font-semibold", c.stage === "approved" ? "bg-sky-500/15 text-sky-800 dark:text-sky-300" : c.stage === "submitted" ? "bg-amber-500/15 text-amber-800 dark:text-amber-300" : "bg-secondary text-muted-foreground")}>{STAGE_TEXT[c.stage]}</span>
                      </td>
                    ) : (
                      <>
                        <td data-label="People" className="px-5 py-3 text-right tabular-nums">{c.people}</td>
                        <td data-label="Net pay" className="px-5 py-3 text-right font-medium tabular-nums">{fmtINR(c.payable)}</td>
                        <td data-label="Status" className="px-5 py-3">
                          {isDone(c)
                            ? <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">{c.exported_at ? `Exported ${bankDay(c.exported_at)}` : "Approved"}</span>
                            : <span className="text-muted-foreground">{c.in_file ? `${c.in_file} of ${c.people} approved` : "Ready"}</span>}
                        </td>
                        <td data-label="Actions" className="px-5 py-3 text-right" data-col="actions" onClick={(e) => e.stopPropagation()}>
                          <Button size="sm" variant="outline" aria-label={`View bank file of ${c.name}`} onClick={() => (isDone(c) && c.file_id ? setOpenFile(c.file_id) : setPreview([c.run_id!]))}><Eye className="mr-1.5 h-4 w-4" /> View</Button>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
                {!shown.length && (
                  <tr><td colSpan={8} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    {loading ? "Loading clients…" : clientsQ.error ? errorText(clientsQ.error, "Could not load the clients") : emptyText}
                  </td></tr>
                )}
              </tbody>
            </table>
            <DataPagination {...pg} label="clients" />
          </>
        )}
      </RegisterCard>

      {pickedClients.length > 0 && view !== "files" && !preview && createPortal(
        <div data-bottom-bar className="fixed left-1/2 bottom-[calc(var(--dock-h,0px)+var(--dock-gap,0px)+var(--safe-bottom)+0.75rem)] z-40 flex w-[min(48rem,calc(100vw-2rem))] -translate-x-1/2 lg:bottom-5 flex-wrap items-center justify-between gap-3 rounded-[var(--r-card)] border border-border bg-popover px-4 py-3 shadow-xl ring-1 ring-foreground/10" role="status">
          <PageFlag name="data-has-bottom-bar" />
          <span className="text-sm">
            <b className="font-medium">{pickedClients.length} {pickedClients.length === 1 ? "client" : "clients"}</b>
            <span className="text-muted-foreground"> · {pickedClients.reduce((s, c) => s + c.people - c.in_file, 0).toLocaleString("en-IN")} people to pay · </span>
            <b className="font-medium tabular-nums">{fmtINR(pickedClients.reduce((s, c) => s + c.due, 0))}</b>
          </span>
          <span className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setPicked(new Set())}>Clear</Button>
            <Button size="sm" onClick={() => setPreview(pickedClients.map((c) => c.run_id!))}><Eye className="mr-1.5 h-4 w-4" /> View bank file</Button>
          </span>
        </div>,
        document.body,
      )}

      {preview && (
        <BankFilePreview runs={preview} month={month} onClose={() => setPreview(null)}
          onApproved={(id) => { setPreview(null); setPicked(new Set()); setOpenFile(id); refresh(); }} />
      )}
      {openFile && !cancelling && <ApprovedBankFile id={openFile} onClose={() => setOpenFile(null)} onExported={refresh} onCancel={() => setCancelling(openFile)} />}
      {cancelling && <CancelFile id={cancelling} onClose={() => setCancelling(null)} onDone={() => { setCancelling(null); setOpenFile(null); refresh(); }} />}
    </div>
  );
}

function FilesTable({ files, loading, error, onView, onCancel }: { files: BankFileRecord[]; loading: boolean; error: unknown; onView: (id: string) => void; onCancel: (id: string) => void }) {
  return (
    <table className="ios-table w-full text-sm">
      <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
        <tr><th className={TH}>Approved on</th><th className={TH}>Clients</th><th className={cn(TH, "text-right")}>People</th><th className={cn(TH, "text-right")}>Total</th>
          <th className={TH}>Payment date</th><th className={TH}>Approved by</th><th className={TH}>Status</th><th className={cn(TH, "text-right")} data-col="actions">Actions</th></tr>
      </thead>
      <tbody className="divide-y divide-border">
        {files.map((f) => (
          <tr key={f.id} className={cn("hover:bg-secondary/70", f.cancelled_at && "opacity-60")}>
            <td data-label="Approved on" className="px-5 py-3">{bankDay(f.created_at)}</td>
            <td data-label="Clients" className="px-5 py-3"><span className="block truncate" title={f.client_names ?? ""}>{f.clients > 1 ? `${f.clients} clients · ` : ""}{f.client_names}</span></td>
            <td data-label="People" className="px-5 py-3 text-right tabular-nums">{f.people}</td>
            <td data-label="Total" className="px-5 py-3 text-right font-medium tabular-nums">{fmtINR(f.total)}</td>
            <td data-label="Payment date" className="px-5 py-3 text-muted-foreground">{bankDate(f.pay_date)}</td>
            <td data-label="Approved by" className="px-5 py-3 text-muted-foreground">{f.created_by_name || "—"}</td>
            <td data-label="Status" className="px-5 py-3">
              {f.cancelled_at
                ? <span className="block truncate text-muted-foreground" title={f.cancel_reason ?? ""}>Cancelled · {f.cancel_reason}</span>
                : <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">{f.exported_at ? `Exported ${bankDay(f.exported_at)}` : "Approved"}{f.changed ? ` · ${f.changed} changed` : ""}</span>}
            </td>
            <td data-label="Actions" className="px-5 py-3 text-right" data-col="actions">
              <span className="inline-flex items-center gap-1">
                <Button size="sm" variant="outline" onClick={() => onView(f.id)}><Eye className="mr-1.5 h-4 w-4" /> View</Button>
                {!f.cancelled_at && <RowActionsMenu actions={[{ label: "Cancel file", icon: Ban, destructive: true, onClick: () => onCancel(f.id) }]} />}
              </span>
            </td>
          </tr>
        ))}
        {!files.length && (
          <tr><td colSpan={8} className="px-5 py-12 text-center text-sm text-muted-foreground">
            {loading ? "Loading files…" : error ? errorText(error, "Could not load the files") : <span className="inline-flex items-center gap-2"><Landmark className="h-4 w-4" /> No bank file approved for this month yet.</span>}
          </td></tr>
        )}
      </tbody>
    </table>
  );
}

function CancelFile({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await cancelBankFile(id, reason);
      toast.success("File cancelled. Its people are ready to pay again.");
      onDone();
    } catch (e) {
      toast.error(errorText(e, "Could not cancel the file"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel this bank file?</DialogTitle>
          <DialogDescription>
            Cancel only if this file was not uploaded or the bank refused it. Radiant cannot stop a payment at the bank.
          </DialogDescription>
        </DialogHeader>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is it cancelled?" aria-label="Reason" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Keep file</Button>
          <Button variant="destructive" onClick={() => void go()} disabled={busy || !reason.trim()}>Cancel file</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
