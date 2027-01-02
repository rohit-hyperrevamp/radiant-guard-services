import { confirmAction } from "@/components/ConfirmProvider";
import { FormFooter } from "@/components/FormFooter";
import { FormField } from "@/components/FormField";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cardFacets, facetLabel, matchesFacets, NO_FACETS, type CardFacet } from "@/lib/bundle-facets";
import { matchesSearch } from "@/lib/search-match";
import { ReopenRequest } from "@/components/ReopenRequest";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { bundleTabOf, type BundleTab } from "@/lib/temporary-clients";
import { RegisterTabs } from "@/components/RegisterCard";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Boxes, CheckCircle2, RotateCcw, ChevronRight, Download, Eye, FileSpreadsheet, Layers, Loader2, Pencil, Plus, Search, Trash2 } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FittedDocument } from "@/components/FittedDocument";
import { TaxInvoiceSheet, type TaxInvoiceData } from "@/components/TaxInvoiceSheet";
import { useCurrentPermissions } from "@/lib/rbac";
import { useRegisterPeriods } from "@/lib/use-register-periods";
import type { PayrollWindow } from "@/lib/payroll-period";
import type { CharterUnitRow } from "@/lib/charter-units";
import { FINAL_INVOICE_QK, generateFinalInvoice, reopenFinalInvoice, unitPeriodKey, useFinalInvoicesForUnits } from "@/lib/final-invoice";
import { BundleDocuments } from "@/components/BundleDocuments";
import { computeDashboardUnitFinance, type DashboardUnitFinance } from "@/lib/dashboard-finance";
import { loadPeriodGstOptions } from "@/lib/contract-gst";
import { finalInvoiceGrandTotal, finalInvoiceTax, invoiceCompanyState, invoiceDateLabel, isIntraStateSupply, istDateISO, sharedGstOption, taxSplit } from "@/lib/gst-tax";
import { supplierAddresses, loadGstBillingBranches, resolveGstBillingBranch } from "@/lib/gst-billing";
import { useOrgSettings } from "@/lib/org-settings";
import { fmtMoney } from "@/lib/contract-finance";
import { INVOICE_SYNC_TOLERANCE } from "@/lib/finance-totals";
import { logActivity } from "@/lib/activity-log";
import { errorText } from "@/lib/form-copy";
import { gstinStateCode, isValidGstin } from "@/lib/gstin";
import { buildTallyVoucherRows, tallyBranchName, writeTallyBillingXlsx } from "@/lib/tally-billing";
import { writeXlsx } from "@/lib/csv-export";
import { runExport } from "@/lib/export-progress";
import { saveWorkbook } from "@/lib/save-file";
import { misBillingLine } from "@/lib/mis-billing";
import { guardMisSections, guardMisWorkbook, type GuardMisInput } from "@/lib/guard-mis";
import {
  INVOICE_BUNDLES_QK, invoiceGroups, loadIssuedSites, withoutIdleOtSites, bundleAnnexureRows, bundlePartKey, bundleBlockers, bundleSiteStates, loadInvoiceBundles, summariseBundle,
  type BundleLine, type BundleSite, type InvoiceBundle,
} from "@/lib/invoice-bundles";
import { cn } from "@/lib/utils";
import { ReadFailed } from "@/components/ReadFailed";
import { useSessionState } from "@/lib/use-session-state";

/** Bundles are grouped by client on screen (BFL, L&T Finance …); party name when no group was set. */
const clientOf = (b: InvoiceBundle) => b.client_group?.trim() || b.party_name?.trim() || "Other";

const db = supabase as unknown as { from: (t: string) => any };
/** The hand-picked preview is not a saved bundle: it has no documents of its own. */
const SELECTED_SITES = "selected";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dmy = (iso: string) => (iso ? iso.split("-").reverse().join("-") : "");

type Props = {
  /** Sites listed in the register for this month/window (contract covers the month). */
  units: CharterUnitRow[];
  /** Every client site (names for bundle members outside this window, adding sites). */
  allUnits: CharterUnitRow[];
  monthIdx: number;
  year: number;
  windowsByUnit: Map<string, PayrollWindow>;
  /** Open the Sites view filtered to these sites. */
  onShowSites: (unitIds: string[]) => void;
};

export function InvoiceBundlesView({ units, allUnits, monthIdx, year, windowsByUnit, onShowSites }: Props) {
  const { can, isSuperAdmin } = useCurrentPermissions();
  const canEdit = can("invoice", "edit");
  const bundlesQ = useQuery({ queryKey: INVOICE_BUNDLES_QK, queryFn: loadInvoiceBundles, staleTime: 30_000 });
  const bundles = useMemo(() => (bundlesQ.data ?? []).filter((b) => b.active), [bundlesQ.data]);
  const inMonth = useMemo(() => new Set(units.map((u) => u.id)), [units]);
  const unitById = useMemo(() => new Map(allUnits.map((u) => [u.id, u])), [allUnits]);
  const memberIds = useMemo(() => bundles.flatMap((b) => b.unitIds).filter((id) => inMonth.has(id)), [bundles, inMonth]);
  const periods = useRegisterPeriods(memberIds, year, monthIdx, windowsByUnit);
  const statuses = periods.statusesQ.data;
  const finalsQ = useFinalInvoicesForUnits(memberIds);
  const invoiceNoOf = (unitId: string, part = "main") => {
    const p = periods.periods.get(unitId);
    return p ? finalsQ.data?.get(unitPeriodKey(unitId, p.start, p.end, part))?.invoice_no ?? null : null;
  };
  const [q, setQ] = useState("");
  const [openGen, setOpenGen] = useState<{ bundle: InvoiceBundle; mode: "generate" | "issued" | "preview"; invoiceNo?: string; tally?: boolean } | null>(null);
  const [editing, setEditing] = useState<InvoiceBundle | "new" | null>(null);
  // Client first (owner 22-Dec): BFL, L&T Finance … then that client's bundles.
  const [client, setClient] = useSessionState<string | null>("invoice:bundle-client", null);

  const allCards = useMemo(() => bundles.map((b) => {
    const part = bundlePartKey(b);
    const sites = bundleSiteStates(b.unitIds, statuses, inMonth, (u) => invoiceNoOf(u, part));
    return { bundle: b, sites, sum: summariseBundle(sites) };
  }), [bundles, statuses, inMonth, finalsQ.data, periods.periods]);
  const clients = useMemo(() => {
    const m = new Map<string, { name: string; bundles: number; done: number; sites: number; invoiced: number; ready: number; pending: number }>();
    for (const c of allCards) {
      // OT cards appear only when there is OT; client tiles count the site invoices.
      if (c.bundle.kind === "ot") continue;
      const key = clientOf(c.bundle);
      const t = m.get(key) ?? { name: key, bundles: 0, done: 0, sites: 0, invoiced: 0, ready: 0, pending: 0 };
      t.bundles += 1; t.done += c.sum.stage === "done" ? 1 : 0; t.sites += c.sum.total;
      t.invoiced += c.sum.invoiced; t.ready += c.sum.ready; t.pending += c.sum.pending;
      m.set(key, t);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [allCards]);
  const openClient = client && clients.some((c) => c.name === client) ? client : null;
  // Temporary clients have their own tab (owner 28-Dec): cards, totals and exports of one tab never include the other.
  const [tab, setTab] = useSessionState<BundleTab>("invoice:bundle-tab", "regular");
  const tabCounts = useMemo(() => {
    const n: Record<BundleTab, number> = { regular: 0, temporary: 0 };
    for (const c of allCards) if (clientOf(c.bundle) === openClient && c.bundle.kind !== "ot") n[bundleTabOf(c.bundle)] += c.sum.total;
    return n;
  }, [allCards, openClient]);
  const openTab: BundleTab = tabCounts.temporary ? tab : "regular";
  const clientCards = useMemo(() => allCards.filter((c) => clientOf(c.bundle) === openClient && bundleTabOf(c.bundle) === openTab), [allCards, openClient, openTab]);
  /** The client's own categories (state, location category, permanent / temporary) as one-tap filters. */
  const [facet, setFacet] = useState<Record<CardFacet, string>>(NO_FACETS);
  const facets = useMemo(() => cardFacets(clientCards.map((c) => c.bundle)), [clientCards]);
  const cards = useMemo(() => clientCards
    .filter((c) => matchesFacets(c.bundle, facet))
    .filter((c) => !q.trim() || matchesSearch(q, [c.bundle.name, c.bundle.billing_state, c.bundle.client_gstin,
      ...c.sites.flatMap((x) => { const u = unitById.get(x.unitId); return [u?.code, u?.name]; })])),
  [clientCards, facet, q, unitById]);
  // Without the issued invoices or the sheet statuses every site would look not invoiced: nothing may be generated or exported.
  const readError = periods.statusesQ.error || finalsQ.error;
  const loading = bundlesQ.isLoading || (memberIds.length > 0 && (periods.isLoading || finalsQ.isLoading));
  const orgQ = useOrgSettings();
  const [exporting, setExporting] = useState(false);
  const sameState = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const otSeparate = (b: InvoiceBundle) => bundles.some((x) => x.kind === "ot" && clientOf(x) === clientOf(b) && sameState(x.billing_state, b.billing_state));
  /**
   * One Tally file for the whole client (owner 23-Dec): every bundle invoice of the month, state by state
   * (all Gujarat together, then Maharashtra …; in each state the site bundles, then OT). Issued invoices
   * carry their number; bundles not generated yet are added as voucher "DRAFT".
   */
  const [tallyOpen, setTallyOpen] = useState(false);
  const [tallyPick, setTallyPick] = useState<Set<string>>(new Set());
  // The client's cards in Tally order: state by state, site cards then OT.
  const tallyCards = useMemo(() => [...clientCards]
    .sort((a, b) => a.bundle.sort_order - b.bundle.sort_order || a.bundle.billing_state.localeCompare(b.bundle.billing_state)
      || Number(a.bundle.kind === "ot") - Number(b.bundle.kind === "ot")
      || a.bundle.name.localeCompare(b.bundle.name)), [clientCards]);
  /** Invoices of these cards: an issued one with the sites it was issued for (not today's card), then what is still open. */
  const exportGroups = async (list: typeof allCards) => {
    const finals = [...(finalsQ.data?.values() ?? [])];
    const idOf = new Map(finals.map((f) => [f.invoice_no, f.id]));
    const issued = await loadIssuedSites(Array.from(new Set(list.flatMap((c) => c.sum.invoiceNos).map((no) => idOf.get(no)).filter((x): x is string => !!x))));
    const all = new Map(periods.periods as Map<string, { start: string; end: string }>);
    for (const rows of issued.values()) for (const r of rows) all.set(r.unitId, { start: r.start, end: r.end });
    const groups: { bundle: InvoiceBundle; ids: string[]; invoiceNo: string | null }[] = [];
    for (const g of invoiceGroups(list, (no) => issued.get(idOf.get(no) ?? "")?.map((r) => r.unitId))) {
      const card = list.find((c) => c.bundle.id === g.cardId);
      if (card) groups.push({ bundle: card.bundle, ids: g.ids, invoiceNo: g.invoiceNo });
    }
    return { groups, periods: all };
  };
  const exportClientTally = async (pick: Set<string>) => {
    if (!openClient || !pick.size) return;
    setExporting(true);
    await runExport({ title: `Tally file · ${openClient}` }, async (progress) => {
      await progress.step("Working out the invoices");
      const list = allCards
        .filter((c) => clientOf(c.bundle) === openClient && pick.has(c.bundle.id))
        .sort((a, b) => a.bundle.sort_order - b.bundle.sort_order || a.bundle.billing_state.localeCompare(b.bundle.billing_state)
          || Number(a.bundle.kind === "ot") - Number(b.bundle.kind === "ot")
          || a.bundle.name.localeCompare(b.bundle.name));
      const { groups, periods: exportPeriods } = await exportGroups(list);
      const allIds = Array.from(new Set(groups.flatMap((g) => g.ids)));
      if (!allIds.length) { toast.info("No sites of this client this month"); return false; }
      const calc = await loadBundleCalc(allIds, exportPeriods);
      const rows: Record<string, unknown>[] = [];
      let vouchers = 0, drafts = 0;
      for (const [i, g] of groups.entries()) {
        await progress.step("Adding invoices", { done: i, total: groups.length });
        const built = buildBundleInvoice({ bundle: g.bundle, ids: g.ids, calc, periods: exportPeriods, org: orgQ.data ?? null, issued: !!g.invoiceNo, otBillsSeparately: otSeparate(g.bundle) });
        if (!built.lines.length) continue;
        const issuedOn = [...(finalsQ.data?.values() ?? [])].find((f) => g.invoiceNo && f.invoice_no === g.invoiceNo)?.invoice_date ?? null;
        if (rows.length) rows.push({}); // blank line between invoices
        rows.push(...bundleTallyRows({ bundle: g.bundle, built, org: orgQ.data ?? null, invoiceNo: g.invoiceNo, invoiceDate: issuedOn }));
        vouchers += 1; if (!g.invoiceNo) drafts += 1;
      }
      if (!rows.length) { toast.info("Nothing to export"); return false; }
      await progress.step("Saving the file");
      await writeTallyBillingXlsx(`Tally Billing_${openClient}${openTab === "temporary" ? " Temporary" : ""}_${MONTHS[monthIdx]} ${year}`, rows);
      return `${vouchers} invoice${vouchers === 1 ? "" : "s"}, state by state${drafts ? ` (${drafts} not generated yet — voucher "DRAFT")` : ""}`;
    });
    setExporting(false);
  };

  /**
   * One MIS file for the client (owner 23-Dec): one line per guard per branch, in L&T's own column order,
   * state by state with a total per invoice and a Summary sheet. Amounts are the invoices' own (drafts = "DRAFT").
   */
  const [misOpen, setMisOpen] = useState(false);
  const [misPick, setMisPick] = useState<Set<string>>(new Set());
  const exportClientMis = async (pick: Set<string>) => {
    if (!openClient || !pick.size) return;
    setExporting(true);
    await runExport({ title: `MIS · ${openClient}` }, async (progress) => {
      await progress.step("Working out the invoices");
      const { groups, periods: exportPeriods } = await exportGroups(tallyCards.filter((x) => pick.has(x.bundle.id)));
      const allIds = Array.from(new Set(groups.flatMap((g) => g.ids)));
      if (!allIds.length) { toast.info("No sites of this client this month"); return false; }
      const calc = await loadBundleCalc(allIds, exportPeriods);
      const finals = [...(finalsQ.data?.values() ?? [])];
      const inputs: GuardMisInput[] = [];
      let invoices = 0, drafts = 0, billed = 0;
      for (const [i, g] of groups.entries()) {
        await progress.step("Adding invoices", { done: i, total: groups.length });
        const built = buildBundleInvoice({ bundle: g.bundle, ids: g.ids, calc, periods: exportPeriods, org: orgQ.data ?? null, issued: !!g.invoiceNo, otBillsSeparately: otSeparate(g.bundle) });
        if (!built.lines.length) continue;
        const issuedOn = g.invoiceNo ? finals.find((f) => f.invoice_no === g.invoiceNo)?.invoice_date ?? "" : "";
        inputs.push(guardMisInput(g.bundle, built, g.invoiceNo ?? "DRAFT", issuedOn));
        invoices += 1; billed += built.taxable; if (!g.invoiceNo) drafts += 1;
      }
      const sections = guardMisSections(inputs);
      if (!sections.length) { toast.info("Nothing to export"); return false; }
      const guards = sections.reduce((t, s) => t + s.lines.filter((l) => l.candidateId).length, 0);
      const listed = sections.reduce((t, s) => t + s.lines.reduce((x, l) => x + l.amount + l.otAmount, 0), 0);
      // The guard lines must add up to the invoices — never hand the client a sheet that does not.
      if (Math.abs(listed - billed) > 1) throw new Error(`Guard lines add up to ${fmtMoney(listed)} but the invoices are ${fmtMoney(billed)} — MIS not exported`);
      const XLSX = await import("xlsx-js-style");
      const brand = String(orgQ.data?.company_name || "Radiant").trim().split(/\s+/)[0];
      const wb = guardMisWorkbook(XLSX, { client: openClient, entity: brand[0].toUpperCase() + brand.slice(1).toLowerCase(), inputs });
      await progress.step("Saving the file");
      await saveWorkbook(XLSX, wb, `MIS_${openClient}${openTab === "temporary" ? " Temporary" : ""}_${MONTHS[monthIdx]} ${year}.xlsx`);
      return `${guards} guard line${guards === 1 ? "" : "s"} on ${invoices} invoice${invoices === 1 ? "" : "s"}${drafts ? ` (${drafts} not generated yet — "DRAFT")` : ""}`;
    });
    setExporting(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-[var(--r-card)] bg-card px-4 py-3">
        {openClient ? (
          <Button size="sm" variant="ghost" onClick={() => { setClient(null); setQ(""); setFacet(NO_FACETS); }}><ArrowLeft className="mr-1 h-4 w-4" /> All clients</Button>
        ) : <Layers className="h-5 w-5 text-[var(--page,theme(colors.blue.500))]" />}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">{openClient ? `${openClient} · ${MONTHS[monthIdx]} ${year}` : `State-wise invoices · ${MONTHS[monthIdx]} ${year}`}</div>
          <div className="text-xs text-muted-foreground">
            {openClient ? "Each bundle is one invoice. Preview it, then generate when its sites are ready." : "Clients that take one invoice for many sites. Open a client to see its invoices."}
          </div>
        </div>
        {openClient ? (
          <div className="relative max-md:w-full">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="State, site or CLI code" className="h-9 pl-8 max-md:w-full max-md:pl-10 md:w-60" />
          </div>
        ) : null}
        {openClient ? (
          <CardPicker
            label="Export Tally" title="Choose the invoices to put in one Tally file, state by state" heading="Include in the Tally file"
            cards={tallyCards} open={tallyOpen} setOpen={setTallyOpen} pick={tallyPick} setPick={setTallyPick}
            busy={exporting} disabled={loading || !!readError} onExport={(p) => void exportClientTally(p)}
          />
        ) : null}
        {openClient ? (
          <CardPicker
            label="Export MIS" title="Choose the invoices to put in one MIS file, one line per guard, state by state" heading="Include in the MIS file" icon="sheet"
            cards={tallyCards} open={misOpen} setOpen={setMisOpen} pick={misPick} setPick={setMisPick}
            busy={exporting} disabled={loading || !!readError} onExport={(p) => void exportClientMis(p)}
          />
        ) : null}
        {canEdit ? <Button size="sm" variant="outline" onClick={() => setEditing("new")}><Plus className="mr-1 h-4 w-4" /> New bundle</Button> : null}
      </div>

      {openClient && !loading && tabCounts.temporary ? (
        <RegisterTabs
          label="Regular or temporary clients"
          value={openTab}
          onChange={(v) => { setTab(v as BundleTab); setFacet(NO_FACETS); }}
          items={[
            { value: "regular", label: "Regular clients", count: tabCounts.regular },
            { value: "temporary", label: "Temporary clients", count: tabCounts.temporary },
          ]}
        />
      ) : null}

      {openClient && !loading && facets.length ? (
        <div className="flex flex-wrap items-center gap-2 rounded-[var(--r-card)] bg-card px-4 py-3">
          {facets.map((f) => (
            <div key={f.key} className="flex items-center gap-1.5 max-md:w-full max-md:overflow-x-auto max-md:[scrollbar-width:none] md:flex-wrap" role="group" aria-label={f.label}>
              {["", ...f.values].map((v) => (
                <button key={v || "all"} type="button" aria-pressed={facet[f.key] === v} onClick={() => setFacet((x) => ({ ...x, [f.key]: v }))}
                  className={cn("h-8 shrink-0 whitespace-nowrap rounded-full px-3 text-xs font-medium transition", facet[f.key] === v ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground")}>
                  {v ? facetLabel(f.key, v) : f.all}
                </button>
              ))}
              <span className="mx-1 hidden h-5 w-px bg-border last:hidden sm:block" />
            </div>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">{cards.length} of {clientCards.length} invoices</span>
        </div>
      ) : null}

      {loading ? (
        <div className="flex items-center gap-2 rounded-[var(--r-card)] bg-card px-5 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
      ) : bundlesQ.error ? (
        <div className="rounded-[var(--r-card)] bg-card px-5 py-10 text-sm text-destructive">{errorText(bundlesQ.error, "Could not load bundles")}</div>
      ) : readError ? (
        <ReadFailed className="rounded-[var(--r-card)] bg-card px-5 py-10" what="The issued invoices and sheet statuses" onRetry={() => { void periods.statusesQ.refetch(); void finalsQ.refetch(); }} />
      ) : !openClient ? (
        clients.length === 0 ? (
          <div className="rounded-[var(--r-card)] bg-card px-5 py-10 text-center text-sm text-muted-foreground">No bundled clients yet{canEdit ? " — press New bundle to club sites onto one invoice." : "."}</div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {clients.map((c) => {
              const live = c.invoiced + c.ready + c.pending;
              const pct = (n: number) => (live ? `${(n / live) * 100}%` : "0%");
              return (
                <button key={c.name} type="button" data-bundle-client onClick={() => { setClient(c.name); setQ(""); setFacet(NO_FACETS); }}
                  className="flex flex-col gap-3 rounded-[var(--r-card)] bg-card p-5 text-left transition hover:ring-2 hover:ring-[var(--page,theme(colors.blue.500))]/40">
                  <div className="flex items-center gap-3">
                    <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--page,theme(colors.blue.500))]/15 text-base font-bold text-[var(--page,theme(colors.blue.600))]">{c.name.slice(0, 1)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-lg font-semibold">{c.name}</div>
                      <div className="text-xs text-muted-foreground">{c.bundles} invoice{c.bundles === 1 ? "" : "s"} · {c.sites} sites</div>
                    </div>
                    <ChevronRight className="h-5 w-5 text-muted-foreground" />
                  </div>
                  <div className="flex h-2 overflow-hidden rounded-full bg-muted">
                    <div className="bg-emerald-500" style={{ width: pct(c.invoiced) }} />
                    <div className="bg-sky-500" style={{ width: pct(c.ready) }} />
                    <div className="bg-amber-500" style={{ width: pct(c.pending) }} />
                  </div>
                  <div className="text-xs"><b>{c.done}</b> of {c.bundles} invoices done · <span className="text-sky-600">{c.ready} sites ready</span> · <span className="text-amber-700 dark:text-amber-300">{c.pending} pending</span></div>
                </button>
              );
            })}
          </div>
        )
      ) : cards.length === 0 ? (
        <div className="rounded-[var(--r-card)] bg-card px-5 py-10 text-center text-sm text-muted-foreground">No invoice matches this search or filter.</div>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {cards.map(({ bundle, sites, sum }) => (
            <OtGate key={bundle.id} bundle={bundle} sites={sites} sum={sum} periods={periods.periods}>{(sites, sum) => (
            <BundleCard
              key={bundle.id}
              bundle={bundle}
              sites={sites}
              sum={sum}
              canEdit={canEdit}
              nameOf={(id) => unitById.get(id)?.name || unitById.get(id)?.code || id}
              onShowSites={onShowSites}
              onGenerate={() => setOpenGen({ bundle, mode: "generate" })}
              onPreview={() => setOpenGen({ bundle, mode: "preview" })}
              onOpenIssued={(no) => setOpenGen({ bundle, mode: "issued", invoiceNo: no })}
              onTally={(no) => setOpenGen({ bundle, mode: "issued", invoiceNo: no, tally: true })}
              onEdit={() => setEditing(bundle)}
            />
            )}</OtGate>
          ))}
        </div>
      )}

      {openGen ? (
        <BundleInvoiceDialog
          bundle={openGen.bundle}
          mode={openGen.mode}
          invoiceNo={openGen.invoiceNo}
          autoTally={!!openGen.tally}
          otBillsSeparately={otSeparate(openGen.bundle)}
          sites={allCards.find((c) => c.bundle.id === openGen.bundle.id)?.sites ?? []}
          periods={periods.periods}
          issuedOn={openGen.invoiceNo ? [...(finalsQ.data?.values() ?? [])].find((f) => f.invoice_no === openGen.invoiceNo)?.invoice_date ?? null : null}
          issuedTaxable={openGen.invoiceNo ? [...(finalsQ.data?.values() ?? [])].find((f) => f.invoice_no === openGen.invoiceNo)?.taxable_value ?? null : null}
          issuedId={openGen.invoiceNo ? [...(finalsQ.data?.values() ?? [])].find((f) => f.invoice_no === openGen.invoiceNo)?.id ?? null : null}
          canEdit={canEdit}
          canReopen={canEdit}
          siteInfo={(id) => { const u = unitById.get(id); return u ? { code: u.code ?? "", name: u.name ?? "" } : undefined; }}
          onClose={() => setOpenGen(null)}
          onIssued={(no) => setOpenGen({ bundle: openGen.bundle, mode: "issued", invoiceNo: no })}
        />
      ) : null}
      {editing ? (
        <BundleEditorDialog
          bundle={editing === "new" ? null : editing}
          defaultClient={openClient ?? ""}
          allUnits={allUnits}
          bundles={bundlesQ.data ?? []}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

/**
 * No blank OT card (owner 23-Dec): a state's OT card shows only when one of its sites has OT this month
 * (worked out with the same engine as the invoice) or an OT invoice was already issued.
 */
function OtGate({ bundle, sites, sum, periods, children }: {
  bundle: InvoiceBundle; sites: BundleSite[]; sum: ReturnType<typeof summariseBundle>;
  periods: Map<string, { start: string; end: string }>; children: (sites: BundleSite[], sum: ReturnType<typeof summariseBundle>) => React.ReactNode;
}) {
  const isOt = bundle.kind === "ot";
  const ids = useMemo(() => sites.filter((x) => x.state !== "not_this_month" && !x.invoiceNo).map((x) => x.unitId), [sites]);
  const q = useQuery({
    queryKey: ["ot-bundle-has-ot", bundle.id, ids.join(","), ids.map((id) => periods.get(id)?.end ?? "").join(",")],
    enabled: isOt && ids.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const calc = await loadBundleCalc(ids, periods);
      return ids.filter((id) => (calc.engine.get(id)?.parts.find((p) => p.key === "ed")?.taxable ?? 0) > 0);
    },
  });
  if (!isOt) return <>{children(sites, sum)}</>;
  // Approved sites without any OT are not waiting for an OT invoice: the card is done without them.
  const shown = q.data ? withoutIdleOtSites(sites, new Set(q.data)) : sites;
  if (!sum.invoiceNos.length && !q.data?.length) return null;
  return <>{children(shown, q.data ? summariseBundle(shown) : sum)}</>;
}

function BundleCard({ bundle, sites, sum, canEdit, nameOf, onShowSites, onGenerate, onPreview, onOpenIssued, onTally, onEdit }: {
  bundle: InvoiceBundle; sites: BundleSite[]; sum: ReturnType<typeof summariseBundle>; canEdit: boolean;
  nameOf: (id: string) => string; onShowSites: (ids: string[]) => void; onGenerate: () => void; onPreview: () => void; onOpenIssued: (no: string) => void; onTally: (no: string) => void; onEdit: () => void;
}) {
  const isOt = bundle.kind === "ot";
  const live = sum.total - sum.notThisMonth;
  const pct = (n: number) => (live ? `${(n / live) * 100}%` : "0%");
  const pendingIds = sites.filter((s) => s.state === "pending").map((s) => s.unitId);
  const readyIds = sites.filter((s) => s.state === "ready").map((s) => s.unitId);
  const stageLabel = { empty: "No sites this month", pending: "Waiting on attendance", ready: "Ready to generate", partial: "Partly invoiced", done: "Invoiced" }[sum.stage];
  return (
    <div className="flex flex-col gap-3 rounded-[var(--r-card)] bg-card p-4" data-bundle-card>
      <div className="flex items-start gap-3">
        <div className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", isOt ? "bg-orange-500/15 text-orange-600" : "bg-[var(--page,theme(colors.blue.500))]/15 text-[var(--page,theme(colors.blue.600))]")}><Boxes className="h-5 w-5" /></div>
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold" title={bundle.name}>{bundle.name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {isOt ? "OT duties of every site in this state · " : ""}{bundle.party_name || "Client"} · {bundle.billing_state}{bundle.client_gstin ? ` · GSTIN ${bundle.client_gstin}` : ""} · {sum.total} site{sum.total === 1 ? "" : "s"}
          </div>
        </div>
        <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium",
          sum.stage === "done" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
            : sum.stage === "ready" ? "bg-sky-500/15 text-sky-700 dark:text-sky-300"
            : sum.stage === "partial" ? "bg-violet-500/15 text-violet-700 dark:text-violet-300"
            : "bg-amber-500/15 text-amber-800 dark:text-amber-300")}>{stageLabel}</span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-label={`${sum.invoiced} invoiced, ${sum.ready} ready, ${sum.pending} pending`}>
        <div className="bg-emerald-500" style={{ width: pct(sum.invoiced) }} />
        <div className="bg-sky-500" style={{ width: pct(sum.ready) }} />
        <div className="bg-amber-500" style={{ width: pct(sum.pending) }} />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span><b className="text-emerald-600">{sum.invoiced}</b> invoiced</span>
        <button type="button" className="hover:underline" disabled={!readyIds.length} onClick={() => onShowSites(readyIds)}><b className="text-sky-600">{sum.ready}</b> ready</button>
        <button type="button" className={cn(sum.pending ? "font-medium text-amber-700 hover:underline dark:text-amber-300" : "")} disabled={!sum.pending} onClick={() => onShowSites(pendingIds)} title={sum.pending ? sites.filter((s) => s.state === "pending").map((s) => `${nameOf(s.unitId)} — ${s.reason}`).join("\n") : undefined}>
          <b>{sum.pending}</b> pending{sum.pending ? " → open them" : ""}
        </button>
        {sum.notThisMonth ? <span className="text-muted-foreground">{sum.notThisMonth} {isOt ? "without OT or contract this month" : "no contract this month"}</span> : null}
      </div>
      {sum.invoiceNos.length > 3 ? (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">
            {sum.invoiceNos.length} separate invoices this month (sites invoiced one by one) — show
          </summary>
          <div className="mt-1.5 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
            {sum.invoiceNos.map((no) => (
              <button key={no} type="button" onClick={() => onOpenIssued(no)} className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-800 hover:bg-emerald-500/20 dark:text-emerald-200">{no}</button>
            ))}
          </div>
        </details>
      ) : sum.invoiceNos.length ? (
        <div className="flex flex-wrap gap-1.5">
          {sum.invoiceNos.map((no) => (
            <span key={no} className="inline-flex overflow-hidden rounded-full border border-emerald-500/40 bg-emerald-500/10 font-mono text-[11px] text-emerald-800 dark:text-emerald-200">
              <button type="button" onClick={() => onOpenIssued(no)} className="px-2.5 py-1 hover:bg-emerald-500/20">{no} · print / annexure</button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="mt-auto flex flex-wrap justify-end gap-2">
        {canEdit ? <Button size="sm" variant="ghost" onClick={onEdit}><Pencil className="mr-1 h-3.5 w-3.5" /> Sites & details</Button> : null}
        {live > 0 ? <Button size="sm" variant="outline" onClick={onPreview}><Eye className="mr-1 h-4 w-4" /> View</Button> : null}
        {canEdit && sum.ready > 0 ? (
          <Button size="sm" onClick={onGenerate}><CheckCircle2 className="mr-1 h-4 w-4" /> {isOt ? "Generate OT invoice" : "Generate invoice"} ({sum.ready} site{sum.ready === 1 ? "" : "s"})</Button>
        ) : null}
      </div>
    </div>
  );
}

function statusChip(s: BundleSite | undefined) {
  if (!s) return null;
  const [label, cls] = s.state === "invoiced" ? [`Invoiced ${s.invoiceNo ?? ""}`, "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"]
    : s.state === "ready" ? ["Ready", "bg-sky-500/15 text-sky-700 dark:text-sky-300"]
    : ["Pending", "bg-amber-500/15 text-amber-800 dark:text-amber-300"];
  return <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", cls)} title={s.reason || undefined}>{label}</span>;
}

type UnitDetail = {
  id: string; code: string | null; name: string | null; customer_id: string | null; billing_state: string | null; gst_number?: string | null;
  branch_sap_code: string | null; zone: string | null; client_district: string | null; client_pincode: string | null; client_address: string | null;
  billing_address1: string | null; billing_address2: string | null; billing_city: string | null; billing_pincode: string | null;
};

type BundleCalc = Awaited<ReturnType<typeof loadBundleCalc>>;
type BuiltBundle = NonNullable<ReturnType<typeof buildBundleInvoice>>;

/** Every site's live invoice for a bundle (same engine as the site's own invoice page). */
async function loadBundleCalc(ids: string[], periods: Map<string, { start: string; end: string }>) {
  const { data: u, error } = await db.from("units")
    .select("id, code, name, customer_id, billing_state, gst_number, branch_sap_code, zone, client_district, client_pincode, client_address, billing_address1, billing_address2, billing_city, billing_pincode")
    .in("id", ids);
  if (error) throw new Error(error.message);
  const details = new Map(((u ?? []) as UnitDetail[]).map((x) => [x.id, x]));
  const map = new Map(ids.filter((id) => periods.has(id)).map((id) => [id, { start: periods.get(id)!.start, end: periods.get(id)!.end }]));
  const engine = new Map<string, DashboardUnitFinance>();
  const batches = Array.from({ length: Math.ceil(map.size / 25) }, (_, i) => new Map([...map].slice(i * 25, i * 25 + 25)));
  for (const b of batches) for (const [k, v] of await computeDashboardUnitFinance(b)) engine.set(k, v);
  const gstOptions = await loadPeriodGstOptions([...map].map(([unitId, p]) => ({ unitId, periodStart: p.start, periodEnd: p.end })));
  const { data: arr, error: arrError } = await db.from("contract_rate_arrears").select("unit_id, period_end, amount, deferrals").eq("status", "pending").in("unit_id", ids);
  // Not known = not "no arrears": the invoice must not go out without them.
  if (arrError) throw new Error(arrError.message);
  const branches = await loadGstBillingBranches();
  return { details, engine, gstOptions, arrears: (arr ?? []) as { unit_id: string; period_end: string; amount: number; deferrals: { invoice_period_end: string }[] | null }[], branches };
}

/** The part of a site's invoice a bundle bills: OT part for an OT bundle, else the main invoice. */
function bundlePartOf(bundle: InvoiceBundle, f: DashboardUnitFinance) {
  const partKey = bundlePartKey(bundle);
  return partKey !== "main" ? f.parts.find((x) => x.key === partKey) ?? null : f.parts.find((x) => x.key === "main") ?? f.parts[0] ?? null;
}

/** One bundle invoice from the live calculation: site lines, tax, total and what blocks generating it. */
function buildBundleInvoice({ bundle, ids, calc: c, periods, org, issued, otBillsSeparately }: {
  bundle: InvoiceBundle; ids: string[]; calc: BundleCalc; periods: Map<string, { start: string; end: string }>;
  org: ReturnType<typeof useOrgSettings>["data"] | null; issued: boolean; otBillsSeparately?: boolean;
}) {
  const partKey = bundlePartKey(bundle);
  const isOt = partKey !== "main";
  const partOf = (f: DashboardUnitFinance) => bundlePartOf(bundle, f);
  const mode = issued ? "issued" : "preview";
  const lines: BundleLine[] = [];
  const extra: { unitId: string; name: string; reason: string }[] = [];
  for (const id of ids) {
    const d = c.details.get(id);
    const f = c.engine.get(id);
    const p = periods.get(id);
    const name = d?.name || d?.code || id;
    if (!d || !f || !p) { extra.push({ unitId: id, name, reason: "Could not be calculated" }); continue; }
    const part = partOf(f);
    const taxable = part ? part.taxable : 0;
    // An OT bundle lists only the sites that have OT this month.
    if (isOt && !(taxable > 0)) continue;
    if (mode !== "issued") {
      if (f.unbilled.length) extra.push({ unitId: id, name, reason: `Duties without a contract rate (would bill 0): ${f.unbilled.map((x) => `${x.name} · ${x.designation}`).join("; ")}` });
      // Main and OT are both billed by this client's state cards (site card = main, OT card = OT).
      const billedHere = new Set(isOt ? [partKey, "main"] : [part?.key ?? "main", ...(otBillsSeparately ? ["ed"] : [])]);
      if (f.parts.some((x) => x.taxable > 0 && !billedHere.has(x.key))) extra.push({ unitId: id, name, reason: "This site's contract splits its invoice into parts — invoice it on its own page" });
      if (!isOt && !(taxable > 0)) extra.push({ unitId: id, name, reason: "Nothing billable" });
      const owed = c.arrears.filter((a) => a.unit_id === id && a.period_end < p.start && !(a.deferrals ?? []).some((x) => x.invoice_period_end === p.end));
      if (owed.length) extra.push({ unitId: id, name, reason: `Pending arrears ${fmtMoney(owed.reduce((t, a) => t + Number(a.amount), 0))} — add or skip them on the site's invoice page` });
    }
    lines.push({
      unitId: id, code: d.code ?? "", name, sapCode: d.branch_sap_code ?? "", district: d.client_district ?? "",
      state: d.billing_state ?? bundle.billing_state, pincode: d.client_pincode ?? "", address: d.client_address ?? "",
      strength: f.actual_strength || f.committed_strength || 0,
      duties: Math.round((f.parts.length > 1 && part ? part.mis.reduce((t, m) => t + (m.billedDays || 0), 0) : f.billed_duties) * 10000) / 10000,
      taxable: Math.round(taxable * 100) / 100,
      gstOption: c.gstOptions.get(id), periodStart: p.start, periodEnd: p.end,
    });
  }
  lines.sort((a, b) => a.name.localeCompare(b.name));
  const gstChoice = sharedGstOption(lines.map((l) => l.gstOption));
  const supplier = resolveGstBillingBranch(c.branches, bundle.billing_state, org, gstChoice);
  const intra = isIntraStateSupply(bundle.billing_state, invoiceCompanyState(supplier?.stateName, org?.company_state), gstChoice);
  const taxable = Math.round(lines.reduce((t, l) => t + l.taxable, 0) * 100) / 100;
  const tax = finalInvoiceTax(lines.map((l) => ({ taxableValue: l.taxable, gstOption: l.gstOption })), intra);
  const blockers = bundleBlockers(lines, extra);
  return { lines, supplier, intra, taxable, tax, total: finalInvoiceGrandTotal(taxable, tax), blockers, details: c.details, engine: c.engine };
}

function bundlePartyAddress(bundle: InvoiceBundle, built: BuiltBundle): string[] {
  if (bundle.party_address.trim()) return bundle.party_address.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const first = built.details.get(built.lines[0]?.unitId ?? "");
  return [first?.billing_address1, first?.billing_address2, [first?.billing_city, first?.billing_pincode].filter(Boolean).join(" - ")].filter((x): x is string => !!x && !!x.trim());
}

/** A bundle invoice's guards for the client MIS, from the same calculation that prices the invoice. */
function guardMisInput(bundle: InvoiceBundle, built: BuiltBundle, invoiceNo: string, invoiceDate: string): GuardMisInput {
  const isOt = bundlePartKey(bundle) !== "main";
  return {
    kind: isOt ? "ot" : "main", bundleName: bundle.name, bundleState: bundle.billing_state, invoiceNo, invoiceDate,
    periodStart: built.lines[0].periodStart, periodEnd: built.lines[0].periodEnd, intraState: built.intra,
    sites: built.lines.map((l) => {
      const f = built.engine.get(l.unitId);
      const part = f ? bundlePartOf(bundle, f) : null;
      return {
        unitId: l.unitId, name: l.name, state: l.state, sapCode: l.sapCode, zone: built.details.get(l.unitId)?.zone ?? "", gstOption: l.gstOption,
        extraCharges: part?.extraCharges ?? [],
        guards: [
          ...(part?.mis ?? []).map((m) => ({ m, zeroLine: false })),
          // Guards whose duties here are all on the OT invoice still show on the main sheet, with 0 days.
          ...(isOt ? [] : (f?.parts ?? []).filter((x) => x.key === "ed" && x !== part).flatMap((x) => x.mis)
            .filter((m) => !(part?.mis ?? []).some((k) => k.candidateId === m.candidateId)).map((m) => ({ m, zeroLine: true }))),
        ].map(({ m, zeroLine }) => {
          const x = misBillingLine({ perDay: m.perDay, billedDays: m.billedDays, otDays: m.otDays, total: m.actual, intraState: built.intra, gstOption: l.gstOption, maxWorkingDays: m.maxWorkingDays, extraDutyRate: m.extraDutyRate });
          const base = {
            candidateId: m.candidateId, employeeCode: m.employeeCode, name: m.name, joiningDate: m.joiningDate, isRegular: m.isRegular, designation: m.designation, shiftHours: m.shiftHours,
            contracted: m.contracted, perDay: m.perDay, billingDays: m.perDay > 0 ? Math.round((m.contracted / m.perDay) * 100) / 100 : null,
            otHourly: Math.round(((m.extraDutyRate ?? m.perDay) / (m.extraDutyHours > 0 ? m.extraDutyHours : 8)) * 100) / 100,
          };
          return zeroLine
            ? { ...base, zeroLine, workingDays: 0, edDays: 0, edAmount: 0, duties: 0, amount: 0 }
            : { ...base, workingDays: x.workingDays, edDays: x.otDays, edAmount: x.otAmount, duties: m.billedDays, amount: m.actual };
        }),
      };
    }),
  };
}

/** Header export button with a tick-list of the client's state cards (all ticked when opened). */
function CardPicker({ label, title, heading, icon, cards, open, setOpen, pick, setPick, busy, disabled, onExport }: {
  label: string; title: string; heading: string; icon?: "sheet";
  cards: { bundle: InvoiceBundle; sites: unknown[] }[];
  open: boolean; setOpen: (o: boolean) => void; pick: Set<string>; setPick: (fn: Set<string> | ((prev: Set<string>) => Set<string>)) => void;
  busy: boolean; disabled: boolean; onExport: (pick: Set<string>) => void;
}) {
  const Icon = icon === "sheet" ? FileSpreadsheet : Download;
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setPick(new Set(cards.map((c) => c.bundle.id))); }}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" disabled={busy || disabled} title={title}>
          {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Icon className="mr-1 h-4 w-4" />} {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2 text-xs">
          <span className="font-semibold">{heading}</span>
          <span className="flex gap-2">
            <button type="button" className="text-primary hover:underline" onClick={() => setPick(new Set(cards.map((c) => c.bundle.id)))}>All</button>
            <button type="button" className="text-primary hover:underline" onClick={() => setPick(new Set())}>None</button>
          </span>
        </div>
        <div className="max-h-80 overflow-y-auto py-1" data-lenis-prevent>
          {cards.map((c) => (
            <label key={c.bundle.id} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted/50">
              <Checkbox
                checked={pick.has(c.bundle.id)}
                onCheckedChange={(v) => setPick((prev) => { const n = new Set(prev); if (v) n.add(c.bundle.id); else n.delete(c.bundle.id); return n; })}
              />
              <span className="min-w-0 flex-1 truncate">{c.bundle.name}</span>
              <span className="text-[11px] text-muted-foreground">{c.sites.length}</span>
            </label>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
          <span className="text-[11px] text-muted-foreground">{pick.size} of {cards.length} selected · not generated yet = "DRAFT"</span>
          <Button size="sm" disabled={!pick.size || busy} onClick={() => { setOpen(false); onExport(pick); }}>Export</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** One Tally voucher (rows) for a bundle invoice; an invoice not yet issued is voucher "DRAFT". */
function bundleTallyRows({ bundle, built, org, invoiceNo, invoiceDate }: { bundle: InvoiceBundle; built: BuiltBundle; org: ReturnType<typeof useOrgSettings>["data"] | null; invoiceNo: string | null; invoiceDate?: string | null }) {
  const isOt = bundlePartKey(bundle) !== "main";
  const lines = built.lines.flatMap((l) => {
    const f = built.engine.get(l.unitId);
    const part = f ? bundlePartOf(bundle, f) : null;
    const branch = tallyBranchName(l.name, clientOf(bundle));
    return part ? part.tallyLines.map((x) => ({ ...x, branch })) : [];
  });
  const extraCharges = built.lines.flatMap((l) => { const f = built.engine.get(l.unitId); return (f ? bundlePartOf(bundle, f)?.extraCharges : null) ?? []; });
  const addr = bundlePartyAddress(bundle, built);
  return buildTallyVoucherRows({
    unit: { customer_name: bundle.party_name, name: "", gstin: bundle.client_gstin ?? "", billing_state: bundle.billing_state, billing_address1: addr[0] ?? "", billing_address2: addr[1] ?? "", billing_city: addr[2] ?? "", billing_pincode: /\b\d{6}\b/.exec([...addr].reverse().join(" "))?.[0] ?? "" },
    companyState: invoiceCompanyState(built.supplier?.stateName, org?.company_state),
    periodStart: built.lines[0].periodStart, periodEnd: built.lines[0].periodEnd,
    serviceTypeName: "Security", ot: isOt, narrationPrefix: isOt ? "OT" : /additional/i.test(bundle.name) ? "Additional" : "Regular",
    voucherDate: invoiceNo ? invoiceDate : null, lines, extraCharges,
    gstOption: built.lines.every((l) => l.gstOption === "none") ? "none" : null,
    intraState: built.intra, grandTotal: built.total,
    voucherNo: invoiceNo ?? "DRAFT", partyName: bundle.party_name || bundle.name,
  });
}

function BundleInvoiceDialog({ bundle, mode, invoiceNo, sites, periods: monthPeriods, issuedOn, issuedId, canEdit, canReopen, siteInfo, issuedTaxable, onClose, onIssued, autoTally, otBillsSeparately }: {
  bundle: InvoiceBundle; mode: "generate" | "issued" | "preview"; invoiceNo?: string; sites: BundleSite[]; issuedOn?: string | null;
  /** The issued final invoice (Reopen, Super Admin only — checked again in reopen_final_invoice). */
  issuedId?: string | null; canEdit?: boolean; canReopen?: boolean;
  /** Taxable value the invoice was issued at — the document below follows today's attendance and rates. */
  issuedTaxable?: number | null;
  siteInfo?: (unitId: string) => { code: string; name: string } | undefined;
  periods: Map<string, { start: string; end: string }>; onClose: () => void; onIssued: (no: string) => void;
  /** Download the Tally file as soon as the invoice is worked out (card's Tally button). */
  autoTally?: boolean;
  /** This client/state has an OT bundle, so a site's OT part is billed there, not here. */
  otBillsSeparately?: boolean;
}) {
  const partKey = bundlePartKey(bundle);
  const isOt = partKey !== "main";
  const qc = useQueryClient();
  const orgQ = useOrgSettings();
  // An issued invoice prints the sites it was issued for, also when a site has moved to another card since.
  const issuedQ = useQuery({
    queryKey: [FINAL_INVOICE_QK, "sites", issuedId ?? ""],
    enabled: mode === "issued" && !!issuedId,
    queryFn: async () => (await loadIssuedSites([issuedId!])).get(issuedId!) ?? [],
  });
  const ids = useMemo(
    () => mode === "issued" ? (issuedQ.data ?? []).map((r) => r.unitId)
      : sites.filter((s) => (mode === "generate" ? s.state === "ready" : s.state !== "not_this_month")).map((s) => s.unitId),
    [sites, mode, issuedQ.data],
  );
  const periods = useMemo(() => {
    if (!issuedQ.data?.length) return monthPeriods;
    const m = new Map(monthPeriods);
    for (const r of issuedQ.data) m.set(r.unitId, { start: r.start, end: r.end });
    return m;
  }, [monthPeriods, issuedQ.data]);
  const pendingCount = sites.filter((s) => s.state === "pending").length;
  const [invoiceDate, setInvoiceDate] = useState(() => istDateISO());
  const [readyOnly, setReadyOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  // Documents of this card are kept per month: the latest period end among its sites.
  const docSites = useMemo(() => ids.flatMap((id) => {
    const p = periods.get(id);
    const u = siteInfo?.(id);
    return p ? [{ unitId: id, code: u?.code ?? "", name: u?.name ?? id, start: p.start, end: p.end }] : [];
  }).sort((a, b) => a.code.localeCompare(b.code)), [ids, periods, siteInfo]);
  const docPeriodEnd = useMemo(() => sites.map((s) => periods.get(s.unitId)?.end ?? "").filter(Boolean).sort().at(-1) ?? "", [sites, periods]);

  const calcQ = useQuery({
    queryKey: ["invoice-bundle-calc", bundle.id, mode, invoiceNo ?? "", ids.join(",")],
    enabled: ids.length > 0,
    staleTime: 0,
    queryFn: () => loadBundleCalc(ids, periods),
  });

  const built = useMemo(
    () => (calcQ.data ? buildBundleInvoice({ bundle, ids, calc: calcQ.data, periods, org: orgQ.data ?? null, issued: mode === "issued", otBillsSeparately }) : null),
    [calcQ.data, ids, mode, periods, bundle, orgQ.data, otBillsSeparately],
  );

  const partyAddress = (): string[] => (built ? bundlePartyAddress(bundle, built) : []);

  const generate = async () => {
    if (!built || built.blockers.length || !built.lines.length) return;
    setBusy(true);
    try {
      const first = built.details.get(built.lines[0].unitId);
      const res = await generateFinalInvoice({
        unitIds: built.lines.map((l) => l.unitId),
        periodStart: built.lines[0].periodStart,
        periodEnd: built.lines[0].periodEnd,
        invoiceDate,
        billingState: bundle.billing_state,
        clientToken: bundle.client_token,
        customerId: bundle.customer_id ?? first?.customer_id ?? null,
        partyName: bundle.party_name || bundle.name,
        taxableValue: built.taxable,
        taxTotal: built.tax,
        totalValue: built.total,
        partKey,
        partLabel: isOt ? "OT" : null,
      });
      void logActivity({ module: "Invoicing", action: "create", entityType: "final_invoice", entityId: res.final_invoice_id, entityLabel: res.invoice_no,
        details: { bundle: bundle.name, sites: built.lines.length, period: `${built.lines[0].periodStart} to ${built.lines[0].periodEnd}`, invoice_date: invoiceDate } });
      toast.success(`Invoice ${res.invoice_no} generated for ${built.lines.length} sites`);
      await qc.invalidateQueries({ queryKey: [FINAL_INVOICE_QK] });
      await qc.invalidateQueries({ queryKey: ["period-status-v1"] });
      await qc.invalidateQueries({ queryKey: ["invoice-number-series"] });
      onIssued(res.invoice_no);
    } catch (e) {
      toast.error(errorText(e, "Could not generate the invoice"));
    } finally {
      setBusy(false);
    }
  };

  const issuedDate = mode === "issued" && issuedOn ? issuedOn : invoiceDate;
  const sheet: TaxInvoiceData | null = built && orgQ.data ? (() => {
    const org = orgQ.data!;
    const s = built.supplier;
    const split = built.lines.reduce((t, l) => { const x = taxSplit(l.taxable, built.intra, l.gstOption); return { cgst: t.cgst + x.cgst, sgst: t.sgst + x.sgst, igst: t.igst + x.igst }; }, { cgst: 0, sgst: 0, igst: 0 });
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return {
      invoiceNumber: mode !== "issued" ? "DRAFT (number given on Generate)" : invoiceNo ?? "", invoiceDate: invoiceDateLabel(issuedDate),
      periodLabel: built.lines.length ? `${dmy(built.lines[0].periodStart)} To ${dmy(built.lines[0].periodEnd)}` : "",
      company: {
        name: org.company_name ?? "", ...supplierAddresses(s, org),
        gstin: s?.gstin ?? org.company_gstin ?? "", stateName: s?.stateName ?? org.company_state ?? "", stateCode: s?.stateCode ?? org.company_state_code ?? "",
        cin: org.cin ?? "", pan: org.pan ?? "", email: org.email ?? "", phone: org.phone ?? "", bankName: org.bank_name ?? "", bankAccountNo: org.bank_account_no ?? "",
        bankBranch: org.bank_branch ?? "", bankIfsc: org.bank_ifsc ?? "", supplierType: org.supplier_type ?? "", msmeUdyamNo: org.msme_udyam_no ?? "",
        pfNumber: org.pf_number ?? "", esicNumber: org.esic_number ?? "", declaration: org.invoice_declaration ?? "", note: org.invoice_note ?? "",
      },
      party: (() => {
        const gstin = bundle.client_gstin ?? built.details.get(built.lines[0]?.unitId ?? "")?.gst_number ?? "";
        return { name: bundle.party_name || bundle.name, addressLines: partyAddress(), gstin, stateName: bundle.billing_state, stateCode: gstinStateCode(gstin) };
      })(),
      lines: built.lines.map((l) => ({
        id: l.unitId,
        description: `Security services${isOt ? " — OT" : ""} — ${l.name}${l.sapCode ? ` (${l.sapCode})` : ""}`,
        hsnSac: org.default_hsn_sac || "998525",
        quantityLabel: `${l.duties.toFixed(2)} Duty`,
        rate: l.duties ? Math.round((l.taxable / l.duties) * 100) / 100 : l.taxable,
        per: "Duty",
        amount: l.taxable,
      })),
      totalQuantityLabel: `${Math.round(built.lines.reduce((t, l) => t + l.duties, 0) * 10000) / 10000} Duty`,
      taxableValue: built.taxable,
      gstEnabled: built.lines.some((l) => l.gstOption !== "none"),
      cgstRate: built.intra ? 9 : 0, sgstRate: built.intra ? 9 : 0, cgst: r2(split.cgst), sgst: r2(split.sgst),
      igstRate: built.intra ? 0 : 18, igst: r2(split.igst),
      roundingOff: r2(built.total - (built.taxable + built.tax)), grandTotal: built.total,
      banner: mode !== "issued" ? `DRAFT PREVIEW — not issued · ${built.lines.length} sites` : `${built.lines.length} sites · site-wise annexure attached`,
    } satisfies TaxInvoiceData;
  })() : null;

  const downloadAnnexure = async () => {
    if (!built) return;
    await runExport({ title: "Site-wise annexure" }, async (progress) => {
      const rows = bundleAnnexureRows({ bundle, lines: built.lines, supplierGstin: built.supplier?.gstin ?? orgQ.data?.company_gstin ?? "", invoiceNo: invoiceNo ?? "", invoiceDate: dmy(issuedDate), intraState: built.intra });
      const columns = Object.keys(rows[0] ?? {}).map((k) => ({ key: k, header: k }));
      await writeXlsx({ filename: `Annexure_${invoiceNo ?? bundle.name}`, rows, columns }, progress);
    });
  };
  const downloadTally = async () => {
    if (!built || !built.lines.length) return;
    await runExport({ title: "Tally file" }, () => {
      const rows = bundleTallyRows({ bundle, built, org: orgQ.data ?? null, invoiceNo: invoiceNo ?? null, invoiceDate: issuedDate });
      return writeTallyBillingXlsx(`Tally Billing_${invoiceNo ?? `${bundle.name} DRAFT`}`, rows);
    });
  };
  const tallied = useRef(false);
  useEffect(() => {
    if (!autoTally || tallied.current || !built || !built.lines.length) return;
    tallied.current = true;
    void downloadTally();
  }, [autoTally, built]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-workspace="" className="max-h-[94vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {mode === "generate" ? `Generate invoice — ${bundle.name}` : mode === "preview" ? bundle.name : `Invoice ${invoiceNo} — ${bundle.name}`}
            {mode === "issued" ? <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />Generated — complete</span> : null}
          </DialogTitle>
          <DialogDescription>
            {mode === "preview"
              ? "This month's attendance and invoice documents, then the invoice as it will look: every site on its own row, added up to one total. Nothing is issued and no invoice number is used."
              : mode === "generate"
              ? "Check the document below — this is exactly how the invoice will print. Generate issues it on one invoice number and completes it; after that it changes only when leadership agrees to reopen it."
              : "Amounts are live (they follow any correction since issue). Print the invoice, download the site-wise annexure or the Tally file."}
          </DialogDescription>
        </DialogHeader>
        {mode !== "generate" && docPeriodEnd && bundle.id !== SELECTED_SITES ? <BundleDocuments bundleId={bundle.id} bundleName={bundle.name} periodEnd={docPeriodEnd} canEdit={!!canEdit} sites={docSites} /> : null}
        {issuedQ.error ? (
          <ReadFailed what="The sites of this invoice" onRetry={() => void issuedQ.refetch()} />
        ) : issuedQ.data && !issuedQ.data.length ? (
          <div className="py-6 text-sm text-destructive">This invoice is not issued any more (it was reopened). Close this window and refresh.</div>
        ) : calcQ.error ? (
          <div className="py-6 text-sm text-destructive">{errorText(calcQ.error, "Could not calculate")}</div>
        ) : calcQ.isLoading || !built ? (
          <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Calculating {ids.length} sites…</div>
        ) : isOt && !built.lines.length ? (
          <div className="py-6 text-sm text-muted-foreground">No OT duties at these sites this month — nothing to bill on the OT invoice.</div>
        ) : (
          <div className="space-y-4">
            {mode === "generate" ? (
              <>
                {built.blockers.length ? (
                  <div className="space-y-1 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm">
                    <div className="font-medium text-destructive">Fix these before generating:</div>
                    <ul className="list-disc pl-5 text-xs">{built.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
                  </div>
                ) : null}
                {pendingCount > 0 ? (
                  <label className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                    <input type="checkbox" className="mt-0.5 h-4 w-4" checked={readyOnly} onChange={(e) => setReadyOnly(e.target.checked)} />
                    <span>{pendingCount} site{pendingCount === 1 ? " is" : "s are"} still pending. Generate now for the {built.lines.length} ready site{built.lines.length === 1 ? "" : "s"} only — the pending ones will go on a second invoice of this bundle when they are ready.</span>
                  </label>
                ) : null}
                <div className="flex flex-wrap items-end gap-3">
                  <div><Label className="text-xs">Invoice date</Label><Input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className="h-9 w-44" /></div>
                  <div className="text-sm">Supplier GSTIN <b className="font-mono">{built.supplier?.gstin ?? "—"}</b> · {built.intra ? "CGST + SGST" : "IGST"}</div>
                </div>
              </>
            ) : null}
            {mode === "issued" && issuedTaxable != null && Math.abs(built.taxable - Number(issuedTaxable)) >= INVOICE_SYNC_TOLERANCE ? (
              <div role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                Updated since issue: {invoiceNo} was issued at {fmtMoney(Number(issuedTaxable))} (taxable); today&apos;s attendance and rates give {fmtMoney(built.taxable)}. Reopen the invoice if the client&apos;s copy must change; it keeps its number.
              </div>
            ) : null}
            {mode === "preview" && built.blockers.length ? (
              <div className="space-y-1 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                <div className="font-medium">To fix before this can be generated:</div>
                <ul className="list-disc pl-5 text-xs">{built.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
              </div>
            ) : null}
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-left text-xs uppercase text-muted-foreground">
                  <tr><th className="px-3 py-2">#</th><th className="px-3 py-2">Site</th>{mode === "preview" ? <th className="px-3 py-2">Status</th> : null}<th className="px-3 py-2">Period</th><th className="px-3 py-2 text-right">Duties</th><th className="px-3 py-2 text-right">Amount</th></tr>
                </thead>
                <tbody>
                  {built.lines.map((l, i) => (
                    <tr key={l.unitId} className="border-t">
                      <td className="px-3 py-1.5 tabular-nums text-muted-foreground" data-label="#">{i + 1}</td>
                      <td className="px-3 py-1.5" data-label="Site">{l.code} · {l.name}</td>
                      {mode === "preview" ? <td className="px-3 py-1.5" data-label="Status">{statusChip(sites.find((x) => x.unitId === l.unitId))}</td> : null}
                      <td className="px-3 py-1.5 whitespace-nowrap" data-label="Period">{dmy(l.periodStart)} → {dmy(l.periodEnd)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums" data-label="Duties">{l.duties}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums" data-label="Amount">{fmtMoney(l.taxable)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t bg-muted/20 text-sm">
                  <tr><td className="px-3 py-1.5" colSpan={mode === "preview" ? 5 : 4}>Taxable value ({built.lines.length} sites)</td><td className="px-3 py-1.5 text-right font-medium tabular-nums">{fmtMoney(built.taxable)}</td></tr>
                  <tr><td className="px-3 py-1.5" colSpan={mode === "preview" ? 5 : 4}>GST</td><td className="px-3 py-1.5 text-right tabular-nums">{fmtMoney(built.tax)}</td></tr>
                  <tr><td className="px-3 py-1.5 font-semibold" colSpan={mode === "preview" ? 5 : 4}>Invoice total</td><td className="px-3 py-1.5 text-right font-semibold tabular-nums">{fmtMoney(built.total)}</td></tr>
                </tfoot>
              </table>
            </div>
            {mode !== "generate" ? (
              <>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => void downloadAnnexure()}><FileSpreadsheet className="mr-1.5 h-4 w-4" /> Site-wise annexure (Excel)</Button>
                  <Button variant="outline" size="sm" disabled={!built.lines.length} onClick={() => void downloadTally()}><Download className="mr-1.5 h-4 w-4" /> {mode === "issued" ? "Tally file (one voucher)" : "Tally file (draft, no number)"}</Button>
                </div>
                {sheet ? <FittedDocument><TaxInvoiceSheet data={sheet} /></FittedDocument> : null}
              </>
            ) : sheet && !built.blockers.length && built.lines.length ? (
              <div className="rounded-xl border-2 border-dashed border-primary/40 p-2">
                <div className="px-1 pb-2 text-xs font-semibold uppercase tracking-[0.16em] text-primary">Preview — the document that will be issued</div>
                <FittedDocument><TaxInvoiceSheet data={sheet} /></FittedDocument>
              </div>
            ) : null}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
          {mode === "issued" && canReopen && issuedId && ids[0] && periods.get(ids[0]) ? (
            <ReopenRequest target="invoice" unitId={ids[0]} start={periods.get(ids[0])!.start} end={periods.get(ids[0])!.end}
              invoiceNo={invoiceNo} finalInvoiceId={issuedId} onDone={onClose} />
          ) : null}
          {mode === "generate" ? (
            <Button disabled={busy || !built || !!built.blockers.length || !built.lines.length || (pendingCount > 0 && !readyOnly)} onClick={() => void generate()}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-4 w-4" />}
              Generate one invoice{built ? ` · ${fmtMoney(built.total)}` : ""}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BundleEditorDialog({ bundle, allUnits, bundles, defaultClient, onClose }: {
  bundle: InvoiceBundle | null; allUnits: CharterUnitRow[]; bundles: InvoiceBundle[]; defaultClient: string; onClose: () => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    client_group: bundle?.client_group ?? defaultClient, name: bundle?.name ?? "", party_name: bundle?.party_name ?? "", party_address: bundle?.party_address ?? "",
    client_gstin: bundle?.client_gstin ?? "", billing_state: bundle?.billing_state ?? "", deployment: bundle?.deployment ?? "",
    location_category: bundle?.location_category ?? "", notes: bundle?.notes ?? "",
  });
  const [members, setMembers] = useState<string[]>(bundle?.unitIds ?? []);
  /** Made by an earlier try of this window: saving again must go on with it, not add a second empty bundle. */
  const madeId = useRef<string | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const unitById = useMemo(() => new Map(allUnits.map((u) => [u.id, u])), [allUnits]);
  const ownerOf = useMemo(() => {
    const m = new Map<string, InvoiceBundle>();
    for (const b of bundles) if (b.id !== bundle?.id) for (const u of b.unitIds) m.set(u, b);
    return m;
  }, [bundles, bundle?.id]);
  const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
  const deferredQ = useDeferredValue(q);
  const candidates = useMemo(() => {
    const term = deferredQ.trim().toLowerCase();
    if (!term) return [];
    return allUnits
      .filter((u) => !members.includes(u.id) && norm(u.billing_state) === norm(form.billing_state))
      .filter((u) => matchesSearch(term, [u.code, u.name, u.customer_name]))
      .slice(0, 30);
  }, [deferredQ, allUnits, members, form.billing_state]);
  const states = useMemo(() => Array.from(new Set(allUnits.map((u) => (u.billing_state ?? "").trim()).filter(Boolean))).sort(), [allUnits]);
  const gstOk = !form.client_gstin.trim() || isValidGstin(form.client_gstin);
  const valid = form.client_group.trim() && form.name.trim() && form.billing_state.trim() && gstOk;

  const save = async () => {
    setBusy(true);
    try {
      const row = {
        client_group: form.client_group.trim(), name: form.name.trim(), party_name: form.party_name.trim(), party_address: form.party_address.trim(),
        client_gstin: form.client_gstin.trim().toUpperCase() || null, billing_state: form.billing_state.trim(),
        deployment: form.deployment || null, location_category: form.location_category.trim() || null, notes: form.notes.trim(),
      };
      let id = bundle?.id ?? madeId.current ?? undefined;
      if (id) {
        const { error } = await db.from("invoice_bundles").update(row).eq("id", id);
        if (error) throw new Error(error.message);
      } else {
        const { data, error } = await db.from("invoice_bundles").insert(row).select("id").single();
        if (error) throw new Error(error.message);
        id = (data as { id: string }).id;
        madeId.current = id;
      }
      const before = new Set(bundle?.unitIds ?? []);
      const removed = [...before].filter((u) => !members.includes(u));
      const added = members.filter((u) => !before.has(u));
      if (removed.length) {
        const { error } = await db.from("invoice_bundle_units").delete().eq("bundle_id", id).in("unit_id", removed);
        if (error) throw new Error(error.message);
      }
      if (added.length) {
        // A site moved from another bundle leaves that one (one bundle per site).
        const { error } = await db.from("invoice_bundle_units").upsert(added.map((unit_id) => ({ unit_id, bundle_id: id })), { onConflict: "unit_id" });
        if (error) throw new Error(error.message);
      }
      toast.success(bundle ? "Bundle saved" : "Bundle created");
      await qc.invalidateQueries({ queryKey: INVOICE_BUNDLES_QK });
      onClose();
    } catch (e) {
      toast.error(errorText(e, "Could not save the bundle"));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!bundle) return;
    const ok = await confirmAction({ title: "Switch off this bundle?", description: "Its sites go back to their own invoices. Invoices already generated stay as they are.", confirmText: "Switch off bundle", destructive: true });
    if (!ok) return;
    setBusy(true);
    const { error } = await db.from("invoice_bundles").update({ active: false }).eq("id", bundle.id);
    setBusy(false);
    if (error) return toast.error(error.message);
    await db.from("invoice_bundle_units").delete().eq("bundle_id", bundle.id);
    toast.success("Bundle switched off — its sites go back to their own invoices");
    await qc.invalidateQueries({ queryKey: INVOICE_BUNDLES_QK });
    onClose();
  };

  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-workspace="" className="max-h-[94vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{bundle ? `Bundle — ${bundle.name}` : "New invoice bundle"}</DialogTitle>
          <DialogDescription>Sites in a bundle are billed on one invoice each month. A site can be in one bundle only, and only with sites of its own billing state.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Client" hint="Groups the bundles on screen." required><Input value={form.client_group} onChange={(e) => set("client_group")(e.target.value)} placeholder="e.g. the client's short name" list="bundle-clients" />
            <datalist id="bundle-clients">{Array.from(new Set(bundles.map((b) => b.client_group).filter(Boolean))).map((c) => <option key={c} value={c} />)}</datalist></FormField>
          <FormField label="Bundle name" required><Input value={form.name} onChange={(e) => set("name")(e.target.value)} placeholder="e.g. Maharashtra · Permanent · SGL" /></FormField>
          <FormField label="Billing state" required hint={!!bundle && members.length > 0 && "Remove the sites first to change the state."}>
            <Select value={form.billing_state || undefined} disabled={!!bundle && members.length > 0} onValueChange={(v) => { if (v !== form.billing_state) setMembers([]); set("billing_state")(v); }}>
              <SelectTrigger><SelectValue placeholder="Choose…" /></SelectTrigger>
              <SelectContent className="max-h-72">{states.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
            </Select>
          </FormField>
          <FormField label="Client GSTIN on the invoice" error={!gstOk && "Not a valid GSTIN"}><Input value={form.client_gstin} onChange={(e) => set("client_gstin")(e.target.value.toUpperCase())} placeholder="27AABCB1518L1ZS" /></FormField>
          <FormField label="Invoice party name"><Input value={form.party_name} onChange={(e) => set("party_name")(e.target.value)} placeholder="Name printed on the invoice" /></FormField>
          <div className="grid grid-cols-2 gap-2">
            <FormField label="Deployment">
              <Select value={form.deployment || "any"} onValueChange={(v) => set("deployment")(v === "any" ? "" : v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any</SelectItem><SelectItem value="permanent">Permanent</SelectItem><SelectItem value="temporary">Temporary</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            <FormField label="Location category"><Input value={form.location_category} onChange={(e) => set("location_category")(e.target.value)} placeholder="SGL / Non-GL" /></FormField>
          </div>
          <FormField label="Invoice party address" hint="Blank = the first site's billing address." className="sm:col-span-2"><Textarea rows={2} value={form.party_address} onChange={(e) => set("party_address")(e.target.value)} /></FormField>
          <FormField label="Notes" optional className="sm:col-span-2"><Input value={form.notes} onChange={(e) => set("notes")(e.target.value)} /></FormField>
        </div>
        {bundle?.kind === "ot" ? (
          <div className="rounded-xl border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">OT invoice: it bills the OT duties of every site in this client's {bundle.billing_state} bundles — add or move sites in those bundles.</div>
        ) : <div className="space-y-2">
          <div className="text-sm font-semibold">Sites ({members.length})</div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={form.billing_state ? `Add a ${form.billing_state} site — search name or CLI code` : "Choose the billing state first"} disabled={!form.billing_state} className="pl-8" />
          </div>
          {candidates.length ? (
            <div className="max-h-48 overflow-y-auto rounded-xl border">
              {candidates.map((u) => {
                const other = ownerOf.get(u.id);
                return (
                  <button key={u.id} type="button" className="flex w-full items-center gap-2 border-b px-3 py-1.5 text-left text-sm last:border-b-0 hover:bg-muted/40" onClick={() => setMembers((m) => [...m, u.id])}>
                    <Plus className="h-3.5 w-3.5" /> <span className="min-w-0 flex-1 truncate">{u.code} · {u.name}</span>
                    {other ? <span className="shrink-0 text-[11px] text-amber-700">moves from {other.name}</span> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
          <div className="max-h-72 overflow-y-auto rounded-xl border">
            {members.length === 0 ? <div className="px-3 py-4 text-sm text-muted-foreground">No sites yet.</div> : members.map((id) => {
              const u = unitById.get(id);
              return (
                <div key={id} className="flex items-center gap-2 border-b px-3 py-1.5 text-sm last:border-b-0">
                  <span className="min-w-0 flex-1 truncate">{u ? `${u.code} · ${u.name}` : "Site not active"}</span>
                  <button type="button" className="text-muted-foreground hover:text-destructive" onClick={() => setMembers((m) => m.filter((x) => x !== id))} aria-label="Remove site"><Trash2 className="h-4 w-4" /></button>
                </div>
              );
            })}
          </div>
        </div>}
        <FormFooter
          start={bundle && <Button variant="ghost" className="text-destructive" disabled={busy} onClick={() => void remove()}>Switch off bundle</Button>}
          onCancel={onClose}
          onSubmit={() => void save()}
          submitLabel={bundle ? "Save changes" : "Add bundle"}
          saving={busy}
          disabledReason={!valid && (gstOk ? "Enter the client, bundle name and billing state." : "Correct the client GSTIN.")}
        />
      </DialogContent>
    </Dialog>
  );
}

/** Sites view: preview the one invoice the picked sites would make (nothing issued). */
export function SelectedSitesInvoicePreview({ targets, onClose }: {
  targets: { unitId: string; customerId: string | null; customerName: string | null; billingState: string | null; periodStart: string; periodEnd: string }[];
  onClose: () => void;
}) {
  const first = targets[0];
  const bundle: InvoiceBundle = {
    id: SELECTED_SITES, client_group: "", name: `${targets.length} selected site${targets.length === 1 ? "" : "s"}`, customer_id: first?.customerId ?? null,
    party_name: first?.customerName ?? "", party_address: "", client_gstin: null, billing_state: first?.billingState ?? "",
    deployment: null, location_category: null, client_token: null, notes: "", active: true, sort_order: 0, unitIds: targets.map((t) => t.unitId),
  };
  const sites: BundleSite[] = targets.map((t) => ({ unitId: t.unitId, state: "ready", reason: "Attendance approved", invoiceNo: null }));
  const periods = new Map(targets.map((t) => [t.unitId, { start: t.periodStart, end: t.periodEnd }]));
  return <BundleInvoiceDialog bundle={bundle} mode="preview" sites={sites} periods={periods} onClose={onClose} onIssued={() => undefined} />;
}
