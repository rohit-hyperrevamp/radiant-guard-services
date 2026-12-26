import { useDeferredValue, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Download, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { BANK_FILE_QK, fetchBankPeople, fetchPayChanges, markBankFileExported, recordBankFile, useApprovedFile } from "@/lib/bank-file-api";
import { PAY_MODES, bankDate, bankDay, bankFileAoa, bankFileName, bankTotal, bankWorkbook, buildBankLines, monthLabel, sharedAccounts, type BankEdit, type BankPerson, type PayMode } from "@/lib/bank-file";
import { celebrateApproval } from "@/components/celebration/ApprovalCelebration";
import { payChangeTitle } from "@/lib/pay-change";
import { todayIST } from "@/lib/contract-renewals";
import { runExport } from "@/lib/export-progress";
import { errorText } from "@/lib/form-copy";
import { useOrgSettings } from "@/lib/org-settings";
import { fmtINR } from "@/lib/payroll-calc";
import { saveWorkbook } from "@/lib/save-file";
import { rankBySearch } from "@/lib/search-match";
import { maskSensitive } from "@/lib/sensitive";
import { cn } from "@/lib/utils";

const TH = "whitespace-nowrap px-2 py-2.5 font-medium";
const FIELD = "h-9 rounded-lg px-2 text-[13px]";
type Tab = "in" | "fix" | "out";

/** " · CLI1 Client name" when everyone is at one client. */
const oneClient = (people: readonly BankPerson[]) =>
  people.length && people.every((p) => p.unit_id === people[0].unit_id) ? ` · ${people[0].unit_code} ${people[0].unit_name}` : "";

export function BankFilePreview({ runs, month, onClose, onApproved }: { runs: string[]; month: string; onClose: () => void; onApproved: (id: string) => void }) {
  const peopleQ = useQuery({
    queryKey: [...BANK_FILE_QK, "people", [...runs].sort().join(",")],
    staleTime: 0,
    gcTime: 0, // account numbers never stay behind in memory
    refetchOnWindowFocus: false,
    queryFn: () => fetchBankPeople(runs),
  });
  const orgQ = useOrgSettings();
  const debit = (orgQ.data?.bank_account_no ?? "").replace(/\s/g, "");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-workspace="" className="flex max-h-[94vh] flex-col overflow-hidden" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Bank file{oneClient((peopleQ.data ?? []))} · {monthLabel(`${month}-01`)}</DialogTitle>
          <DialogDescription>Check the list and change what you need, then approve. After approval you can export the file for the bank.</DialogDescription>
        </DialogHeader>
        {peopleQ.isLoading || orgQ.isLoading ? (
          <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the processed payrolls…</p>
        ) : peopleQ.error ? (
          <p className="py-10 text-sm text-destructive">{errorText(peopleQ.error, "Could not read the payrolls")}</p>
        ) : (
          <PreviewBody people={peopleQ.data ?? []} debit={debit} bankName={orgQ.data?.bank_name ?? ""} month={month} onApproved={onApproved} />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function PreviewBody({ people, debit, bankName, month, onApproved }: { people: BankPerson[]; debit: string; bankName: string; month: string; onApproved: (id: string) => void }) {
  const today = todayIST();
  const [edits, setEdits] = useState<Record<string, BankEdit>>({});
  const [payDate, setPayDate] = useState(today);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<Tab>("in");
  const [busy, setBusy] = useState(false);
  const deferredQ = useDeferredValue(q);

  const lines = useMemo(() => buildBankLines(people, edits), [people, edits]);
  const included = useMemo(() => lines.filter((l) => l.include), [lines]);
  const shared = useMemo(() => sharedAccounts(lines), [lines]);
  // Why a salary moved, beside the amount. Only a help: the file can be made without it.
  const changesQ = useQuery({ queryKey: [...BANK_FILE_QK, "changes", people.map((p) => p.run_id + p.candidate_id).sort().join()], enabled: people.length > 0, gcTime: 0, retry: 1, refetchOnWindowFocus: false, queryFn: () => fetchPayChanges(people) });
  const changes = changesQ.data;
  const fix = lines.filter((l) => l.error || shared.has(l.key) || (l.include && changes?.get(l.key)?.unexplained));
  const errors = lines.filter((l) => l.error).length;
  const out = lines.filter((l) => !l.include);
  const list = tab === "in" ? included : tab === "fix" ? fix : out;
  const shown = useMemo(() => rankBySearch(list, deferredQ, (l) => [l.person.employee_code, l.name, l.person.full_name, l.person.unit_code, l.person.unit_name]), [list, deferredQ]);
  const pg = usePagination(shown, 50);
  const patch = (key: string, e: BankEdit) => setEdits((prev) => ({ ...prev, [key]: { ...prev[key], ...e } }));
  const clients = new Set(included.map((l) => l.person.unit_id)).size;
  const fileName = included.length ? bankFileName(lines, today, `${month}-01`) : "";
  const blocker = !debit ? "Add the company bank account in Company Settings first."
    : !included.length ? "Nobody is in the file."
    : errors ? `Fix ${errors} ${errors === 1 ? "row" : "rows"} first.`
    : !payDate || payDate < today ? "Choose today or a later payment date." : null;

  const approve = async () => {
    setBusy(true);
    try {
      const id = await recordBankFile({ month, payDate, fileName, lines });
      celebrateApproval("payroll");
      onApproved(id);
    } catch (e) {
      toast.error(errorText(e, "Could not approve the bank file"));
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-[var(--r-card)] border border-border px-4 py-3 text-sm sm:grid-cols-4">
        <Fact label="Total to pay"><span className="text-lg font-medium tabular-nums">{fmtINR(bankTotal(included))}</span></Fact>
        <Fact label="In the file">{included.length.toLocaleString("en-IN")} people · {clients} {clients === 1 ? "client" : "clients"}</Fact>
        <Fact label="Paid from">{debit ? `${bankName} · ${maskSensitive("bank_account_number", debit)}` : "Not set"}</Fact>
        <Fact label="Payment date"><Input type="date" aria-label="Payment date" min={today} value={payDate} onChange={(e) => setPayDate(e.target.value)} className={cn(FIELD, "w-40")} /></Fact>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <RegisterTabs label="Rows" value={tab} onChange={(v) => setTab(v as Tab)}
          items={[{ value: "in", label: "In the file", count: included.length }, { value: "fix", label: "To check", count: fix.length }, { value: "out", label: "Left out", count: out.length }]} />
        <RegisterSearch value={q} onChange={setQ} placeholder="Search employee, ID or client…" />
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-[var(--r-card)] border border-border" data-lenis-prevent>
        <table className="w-full min-w-[66rem] text-[13px]">
          <thead className="sticky top-0 z-10 bg-muted text-left text-[12px] text-muted-foreground">
            <tr>
              <th className={cn(TH, "w-10")}><span className="sr-only">In the file</span></th>
              <th className={TH}>Employee ID</th><th className={TH}>Beneficiary name</th><th className={TH}>Account no.</th><th className={TH}>IFSC</th>
              <th className={TH}>Amount</th><th className={TH}>Pay mode</th><th className={TH}>Client</th><th className={TH}>Remarks</th><th className={TH}><span className="sr-only">Undo</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pg.pageRows.map((l) => {
              const e = edits[l.key];
              const id = l.person.employee_code || "employee";
              const warn = l.blocked ?? l.error ?? (shared.has(l.key) ? "Same bank account as another person in this file" : l.inFile ? `Already in the bank file of ${bankDay(l.inFile)}` : null);
              return (
                <tr key={l.key} className={cn(l.error && "bg-destructive/5")}>
                  <td className="px-2 py-2"><Checkbox data-no-pill="" className="h-6! min-h-6! min-w-6 rounded-full border-foreground/30" aria-label={`Include ${id}`} checked={l.include} disabled={!!l.blocked} onCheckedChange={(v) => patch(l.key, { include: v === true })} /></td>
                  <td className="whitespace-nowrap px-2 py-2">
                    <Link to="/admin/candidates/$id/details" params={{ id: l.person.candidate_id }} target="_blank" className="text-accent hover:underline" title={`${l.person.full_name} — open record`}>{id}</Link>
                  </td>
                  <td className="px-2 py-2">
                    <Input aria-label={`Beneficiary name of ${id}`} value={l.name} disabled={!l.include} onChange={(ev) => patch(l.key, { name: ev.target.value })} className={cn(FIELD, "w-52")} />
                    {warn && <p className={cn("mt-1 flex items-center gap-1 text-[12px]", l.error ? "text-destructive" : "text-amber-700 dark:text-amber-300")}><AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {warn}</p>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{maskSensitive("bank_account_number", l.person.account_number) || "—"}</td>
                  <td className="whitespace-nowrap px-2 py-2">{l.person.ifsc || "—"}</td>
                  <td className="px-2 py-2">
                    <Input inputMode="decimal" aria-label={`Amount for ${id}`} value={l.amountText} disabled={!l.include} onChange={(ev) => patch(l.key, { amount: ev.target.value })} className={cn(FIELD, "w-24 text-right tabular-nums", l.changedAmount && "border-amber-500")} />
                    {!l.blocked && changes?.get(l.key) && (() => {
                      const c = changes.get(l.key)!;
                      return (
                        <div className="mt-1 w-56 whitespace-normal text-[12px] leading-snug text-muted-foreground">
                          <p className={cn("font-medium", c.unexplained ? "text-amber-700 dark:text-amber-300" : "text-foreground")}>{payChangeTitle(c)}</p>
                          {c.reasons.slice(0, 3).map((r) => <p key={r}>{r}</p>)}
                          {c.reasons.length > 3 && <p>and {c.reasons.length - 3} smaller {c.reasons.length === 4 ? "change" : "changes"}</p>}
                          {c.unexplained && <p className="text-amber-700 dark:text-amber-300">Check the rate or the additions.</p>}
                        </div>
                      );
                    })()}
                    {l.include && l.changedAmount && (
                      <>
                        <p className="mt-1 text-[12px] text-muted-foreground">Payroll: {fmtINR(l.person.net_pay)}</p>
                        <Input aria-label={`Reason for ${id}`} placeholder="Why changed?" value={l.note} onChange={(ev) => patch(l.key, { note: ev.target.value })} className={cn(FIELD, "mt-1 w-32")} />
                      </>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <Select value={l.mode} disabled={!l.include} onValueChange={(v) => patch(l.key, { mode: v as PayMode })}>
                      <SelectTrigger aria-label={`Pay mode for ${id}`} className={cn(FIELD, "w-28")}><SelectValue /></SelectTrigger>
                      <SelectContent>{PAY_MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </td>
                  <td className="px-2 py-2 text-muted-foreground"><span className="block w-36 truncate" title={`${l.person.unit_code} · ${l.person.unit_name}`}>{l.person.unit_code} · {l.person.unit_name}</span></td>
                  <td className="px-2 py-2"><Input aria-label={`Remarks for ${id}`} value={l.remarks} disabled={!l.include} onChange={(ev) => patch(l.key, { remarks: ev.target.value })} className={cn(FIELD, "w-44")} /></td>
                  <td className="px-2 py-2">
                    {e && <Button size="sm" variant="ghost" onClick={() => setEdits((prev) => { const n = { ...prev }; delete n[l.key]; return n; })}><RotateCcw className="mr-1 h-3.5 w-3.5" /> Undo</Button>}
                  </td>
                </tr>
              );
            })}
            {!shown.length && (
              <tr><td colSpan={10} className="px-3 py-12 text-center text-muted-foreground">{q ? "Nobody found." : tab === "fix" ? "Nothing to check." : tab === "out" ? "Nobody is left out." : "Nobody is in the file."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <DataPagination {...pg} label="people" />
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <p className="min-w-0 flex-1 text-[12px] text-muted-foreground">
          <span className="block truncate" title={fileName}>{fileName}</span>
          Wrong account number or IFSC? Click the employee ID and correct the record, then open this preview again.
        </p>
        <span className="flex items-center gap-3">
          {blocker && <span className="text-[13px] text-destructive">{blocker}</span>}
          <Button onClick={() => void approve()} disabled={!!blocker || busy}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-4 w-4" />} Approve</Button>
        </span>
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0"><p className="text-[12px] text-muted-foreground">{label}</p><div className="mt-0.5 min-w-0">{children}</div></div>;
}

/** An approved file: read only, with Export. It can be exported again; to change it, cancel it and approve a new one. */
export function ApprovedBankFile({ id, onClose, onExported, onCancel }: { id: string; onClose: () => void; onExported: () => void; onCancel: () => void }) {
  const fileQ = useApprovedFile(id);
  const orgQ = useOrgSettings();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const deferredQ = useDeferredValue(q);
  const debit = (orgQ.data?.bank_account_no ?? "").replace(/\s/g, "");
  const lines = useMemo(() => fileQ.data?.lines ?? [], [fileQ.data]);
  const shown = useMemo(() => rankBySearch(lines, deferredQ, (l) => [l.person.employee_code, l.name, l.person.full_name, l.person.unit_code, l.person.unit_name]), [lines, deferredQ]);
  const pg = usePagination(shown, 50);
  const file = fileQ.data?.file;
  const problems = fileQ.data?.problems;
  const month = file?.period_end ?? todayIST();
  const blocker = !file ? null : file.cancelled_at ? "This file is cancelled."
    : problems?.size ? `${problems.size} ${problems.size === 1 ? "person has" : "people have"} changed since approval. Cancel this file and approve a new one.`
    : !debit ? "Add the company bank account in Company Settings first." : null;
  const late = !!file && file.pay_date < todayIST();

  const exportFile = async () => {
    if (!file) return;
    setBusy(true);
    const ok = await runExport({ title: "Bank file" }, async (progress) => {
      await progress.step("Checking the file");
      await markBankFileExported(id);
      const XLSX = await import("xlsx-js-style");
      const wb = bankWorkbook(XLSX as never, bankFileAoa(lines, debit, file.pay_date), month);
      await progress.step("Saving the file");
      await saveWorkbook(XLSX as never, wb as never, file.file_name);
      return `${lines.length} people · ${fmtINR(bankTotal(lines))}`;
    });
    setBusy(false);
    if (ok) onExported();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-workspace="" className="flex max-h-[94vh] flex-col overflow-hidden">
        <DialogHeader>
          <DialogTitle>Bank file{oneClient(lines.map((l) => l.person))} · {monthLabel(month)}</DialogTitle>
          <DialogDescription>
            {file ? `Approved ${bankDay(file.approved_at)}${file.approved_by_name ? ` by ${file.approved_by_name}` : ""}${file.exported_at ? ` · last exported ${bankDay(file.exported_at)}` : " · not exported yet"}` : "Approved bank file"}
          </DialogDescription>
        </DialogHeader>
        {fileQ.isLoading || orgQ.isLoading ? (
          <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Opening the file…</p>
        ) : !file ? (
          <p className="py-10 text-sm text-destructive">{errorText(fileQ.error, "Could not open the file")}</p>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-[var(--r-card)] border border-border px-4 py-3 text-sm sm:grid-cols-4">
              <Fact label="Total to pay"><span className="text-lg font-medium tabular-nums">{fmtINR(bankTotal(lines))}</span></Fact>
              <Fact label="In the file">{lines.length.toLocaleString("en-IN")} people · {new Set(lines.map((l) => l.person.unit_id)).size} {new Set(lines.map((l) => l.person.unit_id)).size === 1 ? "client" : "clients"}</Fact>
              <Fact label="Paid from">{debit ? `${orgQ.data?.bank_name ?? ""} · ${maskSensitive("bank_account_number", debit)}` : "Not set"}</Fact>
              <Fact label="Payment date">{bankDate(file.pay_date)}</Fact>
            </div>
            <RegisterSearch value={q} onChange={setQ} placeholder="Search employee, ID or client…" />
            <div className="min-h-0 flex-1 overflow-auto rounded-[var(--r-card)] border border-border" data-lenis-prevent>
              <table className="w-full min-w-[60rem] text-[13px]">
                <thead className="sticky top-0 z-10 bg-muted text-left text-[12px] text-muted-foreground">
                  <tr><th className={TH}>Employee ID</th><th className={TH}>Beneficiary name</th><th className={TH}>Account no.</th><th className={TH}>IFSC</th>
                    <th className={cn(TH, "text-right")}>Amount</th><th className={TH}>Pay mode</th><th className={TH}>Client</th><th className={TH}>Remarks</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pg.pageRows.map((l) => (
                    <tr key={l.key}>
                      <td className="whitespace-nowrap px-2 py-2.5">{l.person.employee_code}</td>
                      <td className="px-2 py-2.5">{l.name}{problems?.get(l.key) && <p className="mt-0.5 text-[12px] text-destructive">{problems.get(l.key)}</p>}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 tabular-nums">{maskSensitive("bank_account_number", l.person.account_number) || "—"}</td>
                      <td className="whitespace-nowrap px-2 py-2.5">{l.person.ifsc}</td>
                      <td className="px-2 py-2.5 text-right tabular-nums">{fmtINR(l.amount)}{l.changedAmount && <p className="mt-0.5 text-[12px] text-muted-foreground">Payroll {fmtINR(l.person.net_pay)} · {l.note}</p>}</td>
                      <td className="whitespace-nowrap px-2 py-2.5">{PAY_MODES.find((m) => m.value === l.mode)?.label}</td>
                      <td className="px-2 py-2.5 text-muted-foreground"><span className="block w-44 truncate" title={`${l.person.unit_code} · ${l.person.unit_name}`}>{l.person.unit_code} · {l.person.unit_name}</span></td>
                      <td className="px-2 py-2.5 text-muted-foreground">{l.remarks}</td>
                    </tr>
                  ))}
                  {!shown.length && <tr><td colSpan={8} className="px-3 py-12 text-center text-muted-foreground">Nobody found.</td></tr>}
                </tbody>
              </table>
            </div>
            <DataPagination {...pg} label="people" />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
              <p className="min-w-0 flex-1 text-[12px] text-muted-foreground">
                <span className="block truncate" title={file.file_name}>{file.file_name}</span>
                {blocker ? <span className="text-destructive">{blocker}</span>
                  : file.exported_at ? <span className="text-amber-700 dark:text-amber-300">Already exported. Do not upload it to the bank twice.</span>
                  : late ? <span className="text-amber-700 dark:text-amber-300">The payment date has passed. To change it, cancel this file and approve a new one.</span> : null}
              </p>
              <span className="flex items-center gap-2">
                {!file.cancelled_at && <Button variant="outline" onClick={onCancel} disabled={busy}>Cancel file</Button>}
                <Button onClick={() => void exportFile()} disabled={!!blocker || busy}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />} {file.exported_at ? "Export again" : "Export"}</Button>
              </span>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
