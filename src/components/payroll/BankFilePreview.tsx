import { useDeferredValue, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Download, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { BANK_FILE_QK, fetchBankPeople, recordBankFile } from "@/lib/bank-file-api";
import { PAY_MODES, bankDay, bankFileAoa, bankFileName, bankTotal, bankWorkbook, buildBankLines, monthLabel, sharedAccounts, type BankEdit, type BankPerson, type PayMode } from "@/lib/bank-file";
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

export function BankFilePreview({ runs, month, onClose, onMade }: { runs: string[]; month: string; onClose: () => void; onMade: () => void }) {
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
          <DialogTitle>Bank file · {monthLabel(`${month}-01`)}</DialogTitle>
          <DialogDescription>Check the list, change what you need, then download. The file has the same columns as your bank's upload file.</DialogDescription>
        </DialogHeader>
        {peopleQ.isLoading || orgQ.isLoading ? (
          <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the processed payrolls…</p>
        ) : peopleQ.error ? (
          <p className="py-10 text-sm text-destructive">{errorText(peopleQ.error, "Could not read the payrolls")}</p>
        ) : (
          <PreviewBody people={peopleQ.data ?? []} debit={debit} bankName={orgQ.data?.bank_name ?? ""} month={month} onMade={onMade} />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function PreviewBody({ people, debit, bankName, month, onMade }: { people: BankPerson[]; debit: string; bankName: string; month: string; onMade: () => void }) {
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
  const fix = lines.filter((l) => l.error || shared.has(l.key));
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

  const make = async () => {
    setBusy(true);
    let recorded = false;
    const ok = await runExport({ title: "Bank file" }, async (progress) => {
      await progress.step("Building the file");
      const XLSX = await import("xlsx-js-style");
      const wb = bankWorkbook(XLSX as never, bankFileAoa(lines, debit, payDate), `${month}-01`);
      if (!recorded) {
        await progress.step("Keeping the record");
        await recordBankFile({ month, payDate, fileName, lines });
        recorded = true; // Retry after a failed download never records the file twice.
      }
      await progress.step("Saving the file");
      await saveWorkbook(XLSX as never, wb as never, fileName);
      return `${included.length} people · ${fmtINR(bankTotal(included))}`;
    });
    setBusy(false);
    if (ok) { toast.success("Bank file downloaded. It is kept under Files."); onMade(); }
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
                  <td className="px-2 py-2"><Checkbox data-no-pill="" className="min-w-6 rounded-full border-foreground/30" aria-label={`Include ${id}`} checked={l.include} disabled={!!l.blocked} onCheckedChange={(v) => patch(l.key, { include: v === true })} /></td>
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
          <Button onClick={() => void make()} disabled={!!blocker || busy}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />} Download bank file</Button>
        </span>
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="min-w-0"><p className="text-[12px] text-muted-foreground">{label}</p><div className="mt-0.5 min-w-0">{children}</div></div>;
}
