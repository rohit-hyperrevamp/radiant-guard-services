import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, CheckCircle2, Download, FileText, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages, fetchInChunks } from "@/lib/supabase-batch";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import { complianceMonthQuery } from "@/lib/compliance-month";
import { complianceMoney, ledgerAmount, ledgerStage, statutoryHead } from "@/lib/statutory-heads";
import {
  buildEcrRows,
  buildEsicRows,
  ecrText,
  filingDueDate,
  type FilingHead,
  type FilingPerson,
  type FilingSnapshot,
} from "@/lib/compliance-filing";
import { downloadBytes, downloadCsv } from "@/lib/csv-export";
import { useCurrentPermissions } from "@/lib/rbac";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

const HEADS: Array<{ key: FilingHead; title: string; what: string; to: string; search: (ym: string) => Record<string, string> }> = [
  { key: "epf", title: "Provident Fund (EPF)", what: "12% from the employee + employer share. Upload the ECR file on the EPFO portal, then pay the challan.", to: "/admin/compliance-ledger", search: (ym) => ({ ym, scope: "posted", head: "epf" }) },
  { key: "esic", title: "ESIC", what: "0.75% from the employee + 3.25% employer, for people earning up to ₹21,000. Upload the monthly contribution file on the ESIC portal.", to: "/admin/compliance-insurance", search: (ym) => ({ ym, scope: "posted", head: "esic" }) },
  { key: "pt", title: "Professional Tax (PT)", what: "A fixed slab per person, by work state. Pay it on the state's PT portal.", to: "/admin/compliance-pt", search: (ym) => ({ ym, scope: "posted" }) },
  { key: "lwf", title: "Labour Welfare Fund (LWF)", what: "Small employee + employer amount. Maharashtra: only June and December wages.", to: "/admin/compliance-lwf", search: (ym) => ({ ym, scope: "posted" }) },
  { key: "levy", title: "Guard Board Levy", what: "Security Guards Board levy for registered guards. Pay to the Board.", to: "/admin/compliance-ledger", search: (ym) => ({ ym, scope: "posted", head: "levy" }) },
];

type HeadTotals = { ee: number; er: number; people: number; pendingEe: number; pendingEr: number; pendingPeople: number };

function monthBounds(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, "0")}` };
}
const fmtDate = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

/** Payroll windows ending in the month: how many are processed (only processed payroll posts amounts). */
function usePayrollReadiness(ym: string) {
  return useQuery({
    queryKey: ["compliance-payroll-readiness", ym],
    staleTime: 60_000,
    queryFn: async () => {
      if (!(await supabaseSessionReady())) throw new Error("Sign in first");
      const { from, to } = monthBounds(ym);
      const runs = await fetchAllPages<{ id: string; payroll_status: string | null }>((a, b) =>
        supabase.from("payroll_runs").select("id,payroll_status").gte("period_end", from).lte("period_end", to).order("id").range(a, b),
      );
      const processed = runs.filter((r) => ["processed", "completed"].includes(String(r.payroll_status ?? "").toLowerCase()));
      return { total: runs.length, processed: processed.length, processedIds: processed.map((r) => r.id) };
    },
  });
}

async function loadFilingData(runIds: string[]) {
  const snaps = await fetchInChunks<FilingSnapshot & { payroll_run_id: string }>(runIds, (ids, a, b) =>
    supabase
      .from("payroll_run_snapshots")
      .select("payroll_run_id,candidate_id,paid_days,gross,deductions,employer_contributions")
      .in("payroll_run_id", ids)
      .order("id")
      .range(a, b),
  );
  const ids = [...new Set(snaps.map((s) => s.candidate_id))];
  const raw = await fetchInChunks<{ id: string; full_name: string | null; employee_code: string | null; compliance: Record<string, unknown> | null }>(
    ids,
    (chunk, a, b) => supabase.from("candidates").select("id,full_name,employee_code,compliance").in("id", chunk).order("id").range(a, b),
  );
  const people = new Map<string, FilingPerson>(
    raw.map((r) => [
      r.id,
      {
        id: r.id,
        full_name: r.full_name,
        employee_code: r.employee_code,
        uan: String(r.compliance?.uan ?? "") || null,
        esic_number: String(r.compliance?.esic_number ?? "") || null,
      },
    ]),
  );
  return { snaps, people };
}

export function ComplianceMonthGuide({ ym }: { ym: string }) {
  const readiness = usePayrollReadiness(ym);
  const ledger = useQuery({
    ...complianceMonthQuery(ym, "all"),
    select: ({ deds, contribs }) => {
      const t = Object.fromEntries(HEADS.map((h) => [h.key, { ee: 0, er: 0, people: 0, pendingEe: 0, pendingEr: 0, pendingPeople: 0 }])) as Record<FilingHead, HeadTotals>;
      const seen = new Map<string, Set<string>>();
      const add = (name: string | null, row: { candidate_id: string | null; status: string | null }, amount: number, side: "ee" | "er") => {
        const head = statutoryHead(name);
        if (!head || !(head in t)) return;
        const k = head as FilingHead;
        const posted = ledgerStage(row) === "posted";
        if (posted) t[k][side] += amount;
        else t[k][side === "ee" ? "pendingEe" : "pendingEr"] += amount;
        const key = `${k}:${posted ? "p" : "q"}`;
        const set = seen.get(key) ?? new Set<string>();
        if (row.candidate_id) set.add(row.candidate_id);
        seen.set(key, set);
      };
      for (const d of deds) add(d.deduction_name, d, ledgerAmount(d), "ee");
      for (const c of contribs) add(c.contribution_name, c, Number(c.amount ?? 0), "er");
      for (const h of HEADS) {
        t[h.key].people = seen.get(`${h.key}:p`)?.size ?? 0;
        t[h.key].pendingPeople = seen.get(`${h.key}:q`)?.size ?? 0;
      }
      return t;
    },
  });
  const { canExplicit } = useCurrentPermissions();
  const canIds = canExplicit("employees", "view_sensitive");
  const [busy, setBusy] = useState<FilingHead | null>(null);
  const monthLabel = new Date(ym + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const r = readiness.data;
  const allProcessed = !!r && r.total > 0 && r.processed === r.total;

  async function download(head: "epf" | "esic") {
    if (!r?.processedIds.length) return;
    setBusy(head);
    try {
      const { snaps, people } = await loadFilingData(r.processedIds);
      if (head === "epf") {
        const rows = buildEcrRows(ym, snaps, people);
        const ok = rows.filter((x) => x.problems.length === 0);
        if (ok.length) downloadBytes(new TextEncoder().encode(ecrText(rows)), `ECR-${ym}.txt`, "text/plain");
        const bad = rows.length - ok.length;
        toast[bad ? "warning" : "success"](
          bad ? `ECR has ${ok.length} members. ${bad} left out (missing/wrong UAN) — see the check sheet.` : `ECR ready: ${ok.length} members.`,
        );
        downloadCsv(`ECR-check-${ym}`, rows.map((x) => ({ ...x, problems: x.problems.join("; ") || "OK" })), [
          { key: "employeeCode", header: "Employee ID" },
          { key: "name", header: "Name" },
          { key: "uan", header: "UAN" },
          { key: "grossWages", header: "Gross wages" },
          { key: "epfWages", header: "EPF wages" },
          { key: "epsWages", header: "EPS wages" },
          { key: "edliWages", header: "EDLI wages" },
          { key: "eeShare", header: "EE share 12%" },
          { key: "epsShare", header: "EPS 8.33%" },
          { key: "erShare", header: "ER difference" },
          { key: "ncpDays", header: "NCP days" },
          { key: "problems", header: "Check" },
        ]);
      } else {
        const rows = buildEsicRows(snaps, people);
        downloadCsv(`ESIC-monthly-${ym}`, rows.map((x) => ({ ...x, reason: x.days === 0 ? "1" : "", last: "", problems: x.problems.join("; ") || "OK" })), [
          { key: "ipNumber", header: "IP Number" },
          { key: "name", header: "IP Name" },
          { key: "days", header: "No of Days for which wages paid/payable during the month" },
          { key: "wages", header: "Total Monthly Wages" },
          { key: "reason", header: "Reason Code for Zero workings days" },
          { key: "last", header: "Last Working Day" },
          { key: "eeShare", header: "EE share (check)" },
          { key: "erShare", header: "ER share (check)" },
          { key: "problems", header: "Check" },
        ]);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not build the file");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mb-4 min-w-0 rounded-[22px] bg-card p-4 sm:p-6" aria-label="Monthly compliance checklist">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-medium leading-tight text-foreground">{monthLabel} — what to pay and file</h2>
        <p className="text-[12px] text-muted-foreground">Wage month = payroll period ending in {monthLabel}</p>
      </div>

      {/* How it works, in four plain steps */}
      <ol className="mt-3 grid grid-cols-1 gap-2 text-[12px] sm:grid-cols-4">
        {[
          ["1", "Process payroll", "Each site's payroll for the month is Processed. Only then do PF, ESIC, PT and LWF amounts appear here."],
          ["2", "Check the amounts", "Totals below are employee (EE) and employer (ER) shares from processed payroll. Fix missing UAN / IP numbers."],
          ["3", "Pay the challans", "Download the ECR / ESIC file, upload on the portal and pay by the due date."],
          ["4", "Keep the proof", "Save the challan / TRRN and acknowledgement with the month's records."],
        ].map(([n, t, d]) => (
          <li key={n} className="rounded-[14px] bg-muted p-3">
            <div className="flex items-center gap-2 font-medium text-foreground">
              <span className="grid h-5 w-5 place-items-center rounded-full bg-foreground text-[11px] text-background">{n}</span>
              {t}
            </div>
            <p className="mt-1 text-muted-foreground">{d}</p>
          </li>
        ))}
      </ol>

      {/* Payroll readiness — the reason a month can look empty */}
      <div
        className={cn(
          "mt-3 flex items-start gap-2 rounded-[14px] p-3 text-[12px]",
          allProcessed ? "bg-success/10 text-foreground" : "bg-warning/12 text-foreground",
        )}
      >
        {allProcessed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />}
        <span>
          {readiness.isLoading
            ? "Checking payroll status…"
            : readiness.isError
              ? "Payroll status could not be loaded (needs Payroll view)."
              : !r || r.total === 0
                ? `No payroll periods end in ${monthLabel}.`
                : allProcessed
                  ? `Payroll processed for all ${r.total} site periods — the amounts below are complete.`
                  : `Payroll processed for ${r.processed} of ${r.total} site periods. The rest have no PF/ESIC/PT yet — process them in Payroll first, or the challans will be short.`}
        </span>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="ios-table w-full text-[12px]">
          <thead>
            <tr>
              <th className="text-left">What</th>
              <th className="text-right">Employee (EE)</th>
              <th className="text-right">Employer (ER)</th>
              <th className="text-right">People</th>
              <th className="text-left">Pay by</th>
              <th className="text-left" data-col="actions">Next step</th>
            </tr>
          </thead>
          <tbody>
            {HEADS.map((h) => {
              const t = ledger.data?.[h.key];
              const due = filingDueDate(h.key, ym);
              const nothingDue = h.key === "lwf" && !due;
              return (
                <tr key={h.key}>
                  <td data-label="What">
                    <div className="font-medium text-foreground">{h.title}</div>
                    <div className="max-w-[28rem] whitespace-normal text-[11px] text-muted-foreground">{h.what}</div>
                    {t && t.pendingPeople > 0 && (
                      <div className="text-[11px] text-warning">
                        + {complianceMoney(t.pendingEe + t.pendingEr)} for {t.pendingPeople} people not counted (payroll not processed, reopened, or imported)
                      </div>
                    )}
                  </td>
                  <td data-label="Employee (EE)" className="text-right tabular-nums">{ledger.isLoading ? "—" : complianceMoney(t?.ee ?? 0)}</td>
                  <td data-label="Employer (ER)" className="text-right tabular-nums">{ledger.isLoading ? "—" : complianceMoney(t?.er ?? 0)}</td>
                  <td data-label="People" className="text-right tabular-nums">{ledger.isLoading ? "—" : t?.people ?? 0}</td>
                  <td data-label="Pay by">{nothingDue ? "Not due this month" : due ? fmtDate(due) : "As per state calendar"}</td>
                  <td data-label="Next step" data-col="actions">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(h.key === "epf" || h.key === "esic") && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!canIds || !r?.processed || busy !== null}
                          title={!canIds ? "Needs Employees › View hidden details (UAN / IP numbers)" : !r?.processed ? "Process payroll first" : undefined}
                          onClick={() => void download(h.key as "epf" | "esic")}
                        >
                          {busy === h.key ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : h.key === "epf" ? <FileText className="mr-1 h-3.5 w-3.5" /> : <Download className="mr-1 h-3.5 w-3.5" />}
                          {h.key === "epf" ? "ECR file" : "ESIC file"}
                        </Button>
                      )}
                      <Link to={h.to} search={h.search(ym) as never} className="inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline">
                        Register <ArrowUpRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        Files are built from processed payroll only. EPF wages are read back from the 12% deducted (EPS capped at ₹15,000); ESIC wages from the 3.25% employer share. The check sheet lists anyone left out (missing UAN / IP number) — add those numbers on the employee and download again.
      </p>
    </section>
  );
}
