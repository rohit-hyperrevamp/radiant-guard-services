import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, FileCheck2, Loader2, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useCurrentPermissions } from "@/lib/rbac";
import { fetchInChunks, mapPool } from "@/lib/supabase-batch";
import { sitePeriodBatches } from "@/lib/site-period-batches";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { computeDashboardUnitFinance, type DashboardUnitFinance } from "@/lib/dashboard-finance";
import { FINAL_INVOICE_QK, generateFinalInvoice, loadFinalInvoicesForUnits, unitPeriodKey } from "@/lib/final-invoice";
import { loadPeriodGstOptions } from "@/lib/contract-gst";
import { finalInvoiceGrandTotal, finalInvoiceTax, invoiceCompanyState, isIntraStateSupply, istDateISO } from "@/lib/gst-tax";
import { loadGstBillingBranches, resolveGstBillingBranch } from "@/lib/gst-billing";
import { useOrgSettings } from "@/lib/org-settings";
import { fmtMoney } from "@/lib/contract-finance";
import { logActivity } from "@/lib/activity-log";
import { errorText } from "@/lib/form-copy";

// ---------------------------------------------------------------------------
// Bulk final invoices for sites already checked against the client's real
// invoice (invoice_generate_queue). Each site is recomputed live with the same
// engine as the invoice page and only issued when its taxable value still
// equals the checked value; numbers come from the normal generate_final_invoice
// RPC (one invoice per site, or per part on split contracts).
// ---------------------------------------------------------------------------

export const Route = createFileRoute("/admin/invoice-bulk-generate")({
  head: () => ({ meta: [{ title: "Bulk final invoices | Radiant Guard Services" }] }),
  component: BulkGeneratePage,
});

type QueueRow = {
  id: string;
  unit_id: string;
  period_start: string;
  period_end: string;
  expected_taxable: number;
  source: string | null;
  note: string | null;
  generated_invoice_nos: string | null;
};
type UnitRow = { id: string; code: string | null; name: string | null; customer_id: string | null; billing_state: string | null };
type Checked = QueueRow & {
  unit: UnitRow | null;
  engine: DashboardUnitFinance | null;
  live: number | null;
  sheet: string | null;
  finalNos: string[];
  ready: boolean;
  reason: string;
};

const tolerance = (v: number) => Math.min(50, Math.max(5, Math.abs(v) * 0.002));

/** What the list shows while the amounts are still being worked out. */
type Listed = QueueRow & { unit: UnitRow | null };

async function loadChecked(onList: (rows: Listed[]) => void): Promise<Checked[]> {
  const { data: q, error } = await supabase
    .from("invoice_generate_queue" as never)
    .select("id, unit_id, period_start, period_end, expected_taxable, source, note, generated_invoice_nos")
    .is("generated_at", null)
    .order("period_end");
  if (error) throw error;
  const queue = (q ?? []) as unknown as QueueRow[];
  if (!queue.length) return [];
  const ids = queue.map((r) => r.unit_id);
  // Everything below is independent: read side by side, amounts in batches that each read their
  // own fresh inputs, because invoices are issued from them. A failed read stops the check, so
  // nothing is ever issued on a gap.
  const unitsP = fetchInChunks<UnitRow>(ids, (chunk, a, b) =>
    supabase.from("units").select("id, code, name, customer_id, billing_state").in("id", chunk).order("id").range(a, b),
  ).then((rows) => {
    const units = new Map(rows.map((u) => [u.id, u]));
    onList(queue.map((r) => ({ ...r, unit: units.get(r.unit_id) ?? null })));
    return units;
  });
  type Sheet = { unit_id: string; period_start: string; period_end: string; status: string };
  // Pending arrears (approved closed-month rate changes) must be added on the site's invoice page first.
  type PendingArrear = { unit_id: string; period_end: string; amount: number; deferrals: { invoice_period_end: string }[] | null };
  const [units, sheetRows, finals, arrearRows, engines] = await Promise.all([
    unitsP,
    fetchInChunks<Sheet>(ids, (chunk, a, b) =>
      supabase.from("attendance_sheets").select("unit_id, period_start, period_end, status").in("unit_id", chunk).order("id").range(a, b),
    ),
    loadFinalInvoicesForUnits(ids),
    fetchInChunks<PendingArrear>(ids, (chunk, a, b) =>
      supabase.from("contract_rate_arrears" as never).select("unit_id, period_end, amount, deferrals").eq("status", "pending").in("unit_id", chunk).order("id").range(a, b),
    ),
    mapPool(sitePeriodBatches(queue, 25), 3, async (batch) => {
      const res = await computeDashboardUnitFinance(new Map(batch.map((r) => [r.unit_id, { start: r.period_start, end: r.period_end }])));
      return batch.map((r) => [r.id, res.get(r.unit_id) ?? null] as const);
    }),
  ]);
  const sheets = new Map(sheetRows.map((x) => [`${x.unit_id}|${x.period_start}|${x.period_end}`, x.status]));
  const arrears = new Map<string, PendingArrear[]>();
  for (const x of arrearRows) arrears.set(x.unit_id, [...(arrears.get(x.unit_id) ?? []), x]);
  const engine = new Map(engines.flat());
  return queue.map((r) => {
    const unit = units.get(r.unit_id) ?? null;
    const f = engine.get(r.id) ?? null;
    const live = f ? Math.round(f.invoice_amount * 100) / 100 : null;
    const sheet = sheets.get(`${r.unit_id}|${r.period_start}|${r.period_end}`) ?? null;
    const parts = f?.parts.filter((p) => p.taxable > 0) ?? [];
    const finalNos = (parts.length > 1 ? parts.map((p) => p.key) : ["main"])
      .map((k) => finals.get(unitPeriodKey(r.unit_id, r.period_start, r.period_end, k))?.invoice_no)
      .filter((x): x is string => Boolean(x));
    // A part (OT …) of a split invoice still to be made, e.g. after a break in the middle of this page's run.
    const open = finalNos.length ? parts.filter((p) => parts.length > 1 && !finals.get(unitPeriodKey(r.unit_id, r.period_start, r.period_end, p.key))) : [];
    // Arrears of earlier months not added and not skipped (with a reason) for this invoice.
    const owed = (arrears.get(r.unit_id) ?? []).filter((a) => a.period_end < r.period_start && !(a.deferrals ?? []).some((d) => d.invoice_period_end === r.period_end));
    let reason = "";
    if (!unit) reason = "Site not found";
    else if (sheet !== "approved") reason = `Attendance ${sheet ?? "missing"} (must be approved)`;
    else if (open.length) reason = `${finalNos.join(", ")} is made, ${open.map((p) => p.label || p.key).join(", ")} (${fmtMoney(open.reduce((t, p) => t + p.taxable, 0))}) is not billed yet: generate it on the site's invoice page`;
    else if (finalNos.length) reason = `Already final: ${finalNos.join(", ")}`;
    else if (live == null || live <= 0) reason = "Nothing billable";
    else if (owed.length)
      reason = `Pending arrears ${fmtMoney(owed.reduce((t, a) => t + Number(a.amount), 0))} — add them (or skip with a reason) on the site's invoice page`;
    else if (f?.unbilled.length) reason = `Duties without a contract rate (would bill 0): ${f.unbilled.map((u) => `${u.name} · ${u.designation} · ${u.duties}`).join("; ")}`;
    else if (Math.abs(live - Number(r.expected_taxable)) > tolerance(Number(r.expected_taxable)))
      reason = `Changed since the check: now ${fmtMoney(live)} vs ${fmtMoney(Number(r.expected_taxable))}`;
    return { ...r, unit, engine: f, live, sheet, finalNos, ready: !reason, reason };
  });
}

function BulkGeneratePage() {
  const { isSuperAdmin } = useCurrentPermissions();
  const hasSession = useHasSupabaseSession();
  const qc = useQueryClient();
  const orgQ = useOrgSettings();
  const [listed, setListed] = useState<Listed[]>([]);
  const checkQ = useQuery({
    queryKey: ["invoice-bulk-generate-check"],
    enabled: hasSession && isSuperAdmin,
    staleTime: 0,
    refetchOnWindowFocus: false,
    queryFn: () => loadChecked(setListed),
  });
  const rows = checkQ.data ?? [];
  // The list shows at once; amounts and "Ready" only once every check has answered.
  const shown: (Listed & Partial<Checked>)[] = checkQ.data ?? listed;
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, failed: 0, total: 0 });
  const [results, setResults] = useState<Record<string, string>>({});
  // A site invoiced in this sitting is no longer waiting; a failed one may be tried again.
  const ready = useMemo(() => rows.filter((r) => r.ready && (!results[r.id] || results[r.id].startsWith("Failed:"))), [rows, results]);
  const invoiceDate = istDateISO();
  const madeParts = useRef(new Map<string, string>());

  const runAll = async () => {
    if (!ready.length) return;
    setRunning(true);
    setProgress({ done: 0, failed: 0, total: ready.length });
    try {
      const gstBranches = await loadGstBillingBranches();
      const periods = ready.map((r) => ({ unitId: r.unit_id, periodStart: r.period_start, periodEnd: r.period_end }));
      const gstOptions = await loadPeriodGstOptions(periods);
      let done = 0;
      let failed = 0;
      for (const r of ready) {
        try {
          const unit = r.unit!;
          const f = r.engine!;
          const billable = f.parts.filter((p) => p.taxable > 0);
          const parts = billable.length > 1
            ? billable.map((p) => ({ key: p.key, label: p.label, taxable: p.taxable }))
            : [{ key: null as string | null, label: null as string | null, taxable: f.invoice_amount }];
          const supplier = resolveGstBillingBranch(gstBranches, unit.billing_state, orgQ.data ?? null, gstOptions.get(r.unit_id));
          const intra = isIntraStateSupply(unit.billing_state, invoiceCompanyState(supplier?.stateName, orgQ.data?.company_state), gstOptions.get(r.unit_id));
          const nos: string[] = [];
          for (const p of parts) {
            // Made before a break in this sitting: only the rest is generated.
            const made = madeParts.current.get(`${r.id}|${p.key ?? ""}`);
            if (made) { nos.push(made); continue; }
            const taxable = Math.round(p.taxable * 100) / 100;
            const tax = finalInvoiceTax([{ taxableValue: taxable, gstOption: gstOptions.get(r.unit_id) }], intra);
            const res = await generateFinalInvoice({
              unitIds: [r.unit_id],
              periodStart: r.period_start,
              periodEnd: r.period_end,
              invoiceDate,
              billingState: unit.billing_state,
              customerId: unit.customer_id,
              partyName: f.customer_name,
              taxableValue: taxable,
              taxTotal: tax,
              totalValue: finalInvoiceGrandTotal(taxable, tax),
              partKey: p.key,
              partLabel: p.label,
            });
            nos.push(res.invoice_no);
            madeParts.current.set(`${r.id}|${p.key ?? ""}`, res.invoice_no);
            void logActivity({
              module: "Invoicing", action: "create", entityType: "final_invoice", entityId: res.final_invoice_id, entityLabel: res.invoice_no,
              details: { party: f.customer_name, units: [unit.name || unit.code], period: `${r.period_start} to ${r.period_end}`, invoice_date: invoiceDate, bulk: true },
            });
          }
          await supabase.from("invoice_generate_queue" as never)
            .update({ generated_invoice_nos: nos.join(", "), generated_at: new Date().toISOString() } as never)
            .eq("id", r.id);
          setResults((s) => ({ ...s, [r.id]: nos.join(", ") }));
          done++;
        } catch (e) {
          failed++;
          setResults((s) => ({ ...s, [r.id]: `Failed: ${errorText(e)}` }));
        }
        setProgress({ done, failed, total: ready.length });
      }
      toast.success(`${done} final invoice${done === 1 ? "" : "s"} generated${failed ? `, ${failed} failed` : ""}`);
      await qc.invalidateQueries({ queryKey: [FINAL_INVOICE_QK] });
      await qc.invalidateQueries({ queryKey: ["invoice-number-series"] });
      await qc.invalidateQueries({ queryKey: ["period-status-v1"] });
    } finally {
      setRunning(false);
    }
  };

  if (!isSuperAdmin) {
    return <div className="p-6 text-sm text-muted-foreground">Only Super Admin can use bulk final invoices.</div>;
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={FileCheck2}
        title="Bulk final invoices"
        description="Sites checked against the client's real invoice. Each site is recalculated now and only generated if the amount is still the same. One invoice per site, invoice date today."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" disabled={checkQ.isFetching || running} onClick={() => void checkQ.refetch()}>
              <RefreshCw className="mr-1.5 h-4 w-4" /> Re-check
            </Button>
            <Button disabled={!ready.length || running || checkQ.isFetching || !orgQ.isSuccess} onClick={() => void runAll()}>
              {running ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-4 w-4" />}
              Generate {ready.length} ready invoice{ready.length === 1 ? "" : "s"}
            </Button>
          </div>
        }
      />
      {checkQ.isLoading && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Recalculating every site…</div>
      )}
      {checkQ.error && <div className="text-sm text-destructive">{String((checkQ.error as Error).message)}</div>}
      {running && (
        <div className="text-sm font-medium">Generating… {progress.done + progress.failed} / {progress.total}{progress.failed ? ` (${progress.failed} failed)` : ""}</div>
      )}
      {!checkQ.isLoading && (
        <div className="text-sm text-muted-foreground">
          {rows.length} in the list · <span className="font-semibold text-foreground">{ready.length} ready</span> · {rows.length - ready.length} held back (reason shown)
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Site</th>
              <th className="px-3 py-2">Period</th>
              <th className="px-3 py-2 text-right">Checked amount</th>
              <th className="px-3 py-2 text-right">Amount now</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className="border-t align-top">
                <td className="px-3 py-2">
                  <div className="font-medium">{r.unit?.code} · {r.unit?.name}</div>
                  {r.note && (
                    <div className={r.source === "duties-differ"
                      ? "mt-1 rounded border border-amber-500 bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"
                      : "text-xs text-muted-foreground"}>{r.note}</div>
                  )}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{r.period_start} → {r.period_end}</td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(Number(r.expected_taxable))}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.live == null ? "—" : fmtMoney(r.live)}</td>
                <td className="px-3 py-2">
                  {results[r.id]
                    ? <Badge variant={results[r.id].startsWith("Failed") ? "destructive" : "default"}>{results[r.id]}</Badge>
                    : r.ready ? <Badge variant="secondary">Ready</Badge> : <span className="text-xs text-muted-foreground">{r.reason ?? "Checking…"}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
