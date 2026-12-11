import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Search, Download, AlertTriangle, BarChart3, Warehouse, Building2, UserCog, Shield, FileSpreadsheet, Layers, Pencil, Trash2, Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as XLSX from "xlsx";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useUserBranchScope } from "@/lib/use-user-branch-scope";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { useCurrentPermissions } from "@/lib/rbac";
import { logActivity } from "@/lib/activity-log";
import { stockCorrectionDelta } from "@/lib/stock-correction";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { useSessionState } from "@/lib/use-session-state";

export const Route = createFileRoute("/admin/inventory/stock")({
  head: () => ({ meta: [
    { title: "Uniform Stock Report — Radiant" },
    { name: "description", content: "View and correct Radiant uniform stock balances across locations." },
    { property: "og:title", content: "Uniform Stock Report — Radiant" },
    { property: "og:description", content: "View and correct Radiant uniform stock balances across locations." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }), component: StockPage,
});

type HolderType = "all" | "warehouse" | "branch" | "field_officer" | "security_guard";
type Balance = { id: string; location_type: string; location_id: string; item_id: string; size_value: string; qty: number };
type Item = { id: string; name: string; item_code: string; unit: string; default_reorder_level: number };
type Holder = { id: string; name: string; sub?: string };

const HOLDER_LABEL: Record<HolderType, string> = {
  all: "All locations",
  warehouse: "Warehouses",
  branch: "Branches",
  field_officer: "Field Officers",
  security_guard: "Security Guards",
};

function normalizeType(t: string): HolderType | null {
  if (t === "warehouse") return "warehouse";
  if (t === "branch") return "branch";
  if (t === "field_officer") return "field_officer";
  if (t === "guard" || t === "security_guard") return "security_guard";
  return null;
}

function StockPage() {
  const permissions = useCurrentPermissions();
  const qc = useQueryClient();
  const canEdit = permissions.canSub("inventory", "stock_report", "edit");
  const canDelete = permissions.canSub("inventory", "stock_report", "delete");
  const [correction, setCorrection] = useState<{ balance: Balance; label: string; remove: boolean } | null>(null);
  const [targetQty, setTargetQty] = useState("");
  const [reason, setReason] = useState("");
  const correctionMut = useMutation({
    mutationFn: async () => {
      if (!correction) throw new Error("Select a stock line");
      if (!targetQty.trim()) throw new Error("Enter the corrected quantity");
      const target = correction.remove ? 0 : Number(targetQty);
      stockCorrectionDelta(Number(correction.balance.qty), target);
      if (reason.trim().length < 3) throw new Error("Enter a correction reason");
      const { error } = await supabase.rpc("correct_inventory_stock" as never, {
        _balance_id: correction.balance.id, _expected_qty: Number(correction.balance.qty), _new_qty: target, _reason: reason.trim(),
      } as never);
      if (error) throw error;
      void logActivity({ module: "Uniform Stock Report", action: correction.remove ? "delete" : "update", entityType: "inv_stock_balances", entityId: correction.balance.id, entityLabel: correction.label,
        details: { previous_qty: Number(correction.balance.qty), corrected_qty: target, reason: reason.trim(), history_preserved: true } });
    },
    onSuccess: () => {
      toast.success(correction?.remove ? "Stock removed; history retained" : "Stock quantity corrected");
      setCorrection(null);
      void qc.invalidateQueries({ queryKey: ["inv"] });
      void qc.invalidateQueries({ queryKey: ["inv_stock_balances"] });
      void qc.invalidateQueries({ queryKey: ["inv_stock_movements"] });
    },
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : (error as { message?: string })?.message ?? "Could not correct stock"),
  });
  const { data: balances = [] } = useQuery({
    queryKey: ["inv", "stock-all"],
    queryFn: async () => {
      const { data, error } = await supabase.from("inv_stock_balances" as never).select("*");
      if (error) throw error;
      return (data as unknown as Balance[]) ?? [];
    },
  });
  const { data: items = [] } = useQuery({
    queryKey: ["inv", "items-list-full"],
    queryFn: async () => {
      const { data } = await supabase.from("inv_items" as never).select("id,name,item_code,unit,default_reorder_level");
      return (data as unknown as Item[]) ?? [];
    },
  });
  const { data: warehouses = [] } = useQuery({ queryKey: ["inv", "warehouses-list-full"], queryFn: async () => { const { data } = await supabase.from("inv_warehouses" as never).select("id,name").eq("enabled", true); return (data as unknown as { id: string; name: string }[]) ?? []; } });
  const { data: branches = [] } = useQuery({ queryKey: ["branches-full"], queryFn: async () => { const { data } = await supabase.from("branches" as never).select("id,name,code"); return (data as unknown as { id: string; name: string; code: string }[]) ?? []; } });
  const { data: candidates = [] } = useQuery({ queryKey: ["candidates-min-all"], queryFn: async () => { const { data } = await supabase.from("candidates" as never).select("id,full_name,employee_code,role_key,reports_to").eq("status", "active"); return (data as unknown as { id: string; full_name: string; employee_code: string; role_key: string; reports_to: string | null }[]) ?? []; } });

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const whMap = useMemo(() => new Map(warehouses.map((w) => [w.id, w.name])), [warehouses]);
  const brMap = useMemo(() => new Map(branches.map((b) => [b.id, b.code ? `${b.code} – ${b.name}` : b.name])), [branches]);
  const cMap = useMemo(() => new Map(candidates.map((c) => [c.id, c])), [candidates]);

  const fieldOfficers = useMemo(
    () => candidates.filter((c) => c.role_key === "field_officer").sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [candidates],
  );
  const guards = useMemo(
    () => candidates.filter((c) => c.role_key === "guard" || c.role_key === "security_guard").sort((a, b) => a.full_name.localeCompare(b.full_name)),
    [candidates],
  );

  const holderLabel = (type: HolderType, id: string): string => {
    if (type === "warehouse") return whMap.get(id) ?? "—";
    if (type === "branch") return brMap.get(id) ?? "—";
    const c = cMap.get(id);
    return c ? `${c.full_name}${c.employee_code ? ` (${c.employee_code})` : ""}` : "—";
  };

  const scope = useUserBranchScope();
  const role = useCurrentUserRole();

  // ---------- Top-level KPI counts (active across the org) ----------
  const counts = useMemo(
    () => ({
      all: warehouses.length + branches.length + fieldOfficers.length + guards.length,
      warehouse: warehouses.length,
      branch: branches.length,
      field_officer: fieldOfficers.length,
      security_guard: guards.length,
    }),
    [warehouses, branches, fieldOfficers, guards],
  );

  // ---------- Filters ----------
  const [holderType, setHolderType] = useState<HolderType>("all");
  const [holderId, setHolderId] = useState<string>("all");
  const [q, setQ] = useSessionState("admin.inventory.stock:q", "");

  const holderOptions: Holder[] = useMemo(() => {
    if (holderType === "warehouse") return warehouses.map((w) => ({ id: w.id, name: w.name }));
    if (holderType === "branch") return branches.map((b) => ({ id: b.id, name: b.code ? `${b.code} – ${b.name}` : b.name }));
    if (holderType === "field_officer") return fieldOfficers.map((f) => ({ id: f.id, name: f.full_name, sub: f.employee_code }));
    if (holderType === "security_guard") return guards.map((g) => ({ id: g.id, name: g.full_name, sub: g.employee_code }));
    return [];
  }, [holderType, warehouses, branches, fieldOfficers, guards]);

  // Apply branch-scope / FO-scope to which holders the user may see.
  const visibleHolderIds = useMemo(() => {
    if (role.isFieldOfficer && role.candidateId) {
      if (holderType === "field_officer") return new Set([role.candidateId]);
      if (holderType === "security_guard") {
        return new Set(
          candidates.filter((c) => (c.role_key === "guard" || c.role_key === "security_guard") && c.reports_to === role.candidateId).map((c) => c.id),
        );
      }
      return new Set<string>();
    }
    // Branch-scoped (non-FO) users only get their branch context — keep wide for admins.
    if (scope.isScoped && scope.branchId) {
      if (holderType === "branch") return new Set([scope.branchId]);
    }
    return null; // null => no restriction
  }, [role.isFieldOfficer, role.candidateId, scope.isScoped, scope.branchId, holderType, candidates]);

  // ---------- Filtered rows ----------
  const rows = useMemo(() => {
    const out: {
      balance: Balance;
      key: string;
      holder_type: HolderType;
      holder_id: string;
      holder_label: string;
      item_id: string;
      item_name: string;
      item_code: string;
      size_value: string;
      qty: number;
      unit: string;
      reorder: number;
      low: boolean;
    }[] = [];
    for (const b of balances) {
      const t = normalizeType(b.location_type);
      if (!t || t === "all") continue;
      if (holderType !== "all" && t !== holderType) continue;
      if (Number(b.qty) === 0) continue;
      if (visibleHolderIds && !visibleHolderIds.has(b.location_id)) continue;
      if (holderType !== "all" && holderId !== "all" && b.location_id !== holderId) continue;
      const it = itemMap.get(b.item_id);
      const label = holderLabel(t, b.location_id);
      if (q.trim()) {
        const ql = q.toLowerCase();
        const hay = `${label} ${it?.name ?? ""} ${it?.item_code ?? ""}`.toLowerCase();
        if (!hay.includes(ql)) continue;
      }
      const reorder = it?.default_reorder_level ?? 0;
      out.push({
        balance: b,
        key: `${b.location_type}-${b.location_id}-${b.item_id}-${b.size_value}`,
        holder_type: t,
        holder_id: b.location_id,
        holder_label: label,
        item_id: b.item_id,
        item_name: it?.name ?? "—",
        item_code: it?.item_code ?? "",
        size_value: b.size_value ?? "",
        qty: Number(b.qty),
        unit: it?.unit ?? "",
        reorder,
        low: Number(b.qty) > 0 && Number(b.qty) <= reorder,
      });
    }
    return out.sort((a, b) => a.holder_label.localeCompare(b.holder_label) || a.item_name.localeCompare(b.item_name));
  }, [balances, itemMap, holderType, holderId, q, visibleHolderIds]);

  // Under-stock count is computed across ALL holder types so the KPI is global.
  const lowCountGlobal = useMemo(() => {
    let n = 0;
    for (const b of balances) {
      const it = itemMap.get(b.item_id);
      const reorder = it?.default_reorder_level ?? 0;
      if (Number(b.qty) > 0 && Number(b.qty) <= reorder) n += 1;
    }
    return n;
  }, [balances, itemMap]);

  const totalQty = rows.reduce((s, r) => s + r.qty, 0);
  const pg = usePagination(rows);

  // ---------- Pretty XLSX one-click report ----------
  function downloadFullReport() {
    const wb = XLSX.utils.book_new();
    const today = new Date().toISOString().slice(0, 10);

    // ===== Summary sheet =====
    const buckets: { type: Exclude<HolderType, "all">; title: string; }[] = [
      { type: "warehouse", title: "Warehouses" },
      { type: "branch", title: "Branches" },
      { type: "field_officer", title: "Field Officers" },
      { type: "security_guard", title: "Security Guards" },
    ];
    const bucketTotals: Record<Exclude<HolderType, "all">, { holders: number; qty: number; lines: number }> = {
      warehouse: { holders: 0, qty: 0, lines: 0 },
      branch: { holders: 0, qty: 0, lines: 0 },
      field_officer: { holders: 0, qty: 0, lines: 0 },
      security_guard: { holders: 0, qty: 0, lines: 0 },
    };
    const seenHolders: Record<Exclude<HolderType, "all">, Set<string>> = {
      warehouse: new Set(), branch: new Set(), field_officer: new Set(), security_guard: new Set(),
    };
    for (const b of balances) {
      const t = normalizeType(b.location_type);
      if (!t || t === "all") continue;
      if (Number(b.qty) === 0) continue;
      bucketTotals[t].qty += Number(b.qty);
      bucketTotals[t].lines += 1;
      seenHolders[t].add(b.location_id);
    }
    for (const t of Object.keys(bucketTotals) as Exclude<HolderType, "all">[]) {
      bucketTotals[t].holders = seenHolders[t].size;
    }

    const summaryAOA: (string | number)[][] = [
      ["Radiant Guard Services — Stock Report"],
      [`Generated: ${today}`],
      [],
      ["Bucket", "Active Holders", "Holders With Stock", "Line Items", "Total Qty"],
      ...buckets.map((b) => [
        b.title,
        counts[b.type],
        bucketTotals[b.type].holders,
        bucketTotals[b.type].lines,
        bucketTotals[b.type].qty,
      ]),
      [],
      ["Under-stock lines (qty ≤ reorder level, across all buckets)", lowCountGlobal],
    ];
    const summary = XLSX.utils.aoa_to_sheet(summaryAOA);
    summary["!cols"] = [{ wch: 38 }, { wch: 18 }, { wch: 22 }, { wch: 14 }, { wch: 14 }];
    summary["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 4 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: 4 } },
    ];
    XLSX.utils.book_append_sheet(wb, summary, "Summary");

    // ===== One sheet per bucket =====
    for (const bk of buckets) {
      const bucketRows = balances
        .filter((b) => normalizeType(b.location_type) === bk.type && Number(b.qty) !== 0)
        .map((b) => {
          const it = itemMap.get(b.item_id);
          const reorder = it?.default_reorder_level ?? 0;
          return {
            holder: holderLabel(bk.type, b.location_id),
            item: it?.name ?? "—",
            code: it?.item_code ?? "",
            size: b.size_value || "—",
            qty: Number(b.qty),
            unit: it?.unit ?? "",
            reorder,
            low: Number(b.qty) > 0 && Number(b.qty) <= reorder ? "LOW" : "",
          };
        })
        .sort((a, b) => a.holder.localeCompare(b.holder) || a.item.localeCompare(b.item));

      const aoa: (string | number)[][] = [
        [`Stock at ${bk.title}`],
        [`Generated: ${today}`],
        [],
        ["Holder", "Item Code", "Item", "Size", "Qty", "Unit", "Reorder", "Status"],
        ...bucketRows.map((r) => [r.holder, r.code, r.item, r.size, r.qty, r.unit, r.reorder, r.low]),
      ];
      if (!bucketRows.length) aoa.push(["— No stock on hand —"]);
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws["!cols"] = [{ wch: 34 }, { wch: 14 }, { wch: 30 }, { wch: 10 }, { wch: 10 }, { wch: 8 }, { wch: 10 }, { wch: 10 }];
      ws["!merges"] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 7 } },
      ];
      XLSX.utils.book_append_sheet(wb, ws, bk.title.slice(0, 31));
    }

    XLSX.writeFile(wb, `stock-report-${today}.xlsx`);
  }

  // Single-bucket export (current view) as XLSX too.
  function downloadCurrentView() {
    const today = new Date().toISOString().slice(0, 10);
    const wb = XLSX.utils.book_new();
    const title = `${HOLDER_LABEL[holderType]}${holderId !== "all" ? ` — ${holderOptions.find((o) => o.id === holderId)?.name ?? ""}` : ""}`;
    const aoa: (string | number)[][] = [
      [`Stock — ${title}`],
      [`Generated: ${today}`],
      [],
      ["Holder", "Item Code", "Item", "Size", "Qty", "Unit", "Reorder", "Status"],
      ...rows.map((r) => [r.holder_label, r.item_code, r.item_name, r.size_value || "—", r.qty, r.unit, r.reorder, r.low ? "LOW" : ""]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 34 }, { wch: 14 }, { wch: 30 }, { wch: 10 }, { wch: 10 }, { wch: 8 }, { wch: 10 }, { wch: 10 }];
    ws["!merges"] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: 7 } },
    ];
    XLSX.utils.book_append_sheet(wb, ws, HOLDER_LABEL[holderType].slice(0, 31));
    XLSX.writeFile(wb, `stock-${holderType}-${today}.xlsx`);
  }

  const isFO = role.isFieldOfficer;

  // For FO: force the type filter to their own stock + their guards, and hide
  // the top-level warehouse/branch/other-FO KPIs. Everyone else sees the full
  // command-center KPI band.
  useEffect(() => {
    if (isFO && holderType !== "field_officer" && holderType !== "security_guard") {
      setHolderType("field_officer");
      setHolderId("all");
    }
  }, [isFO, holderType]);

  if (scope.isLoading || role.isLoading || permissions.isLoading) return <div className="py-6 text-muted-foreground">Loading stock…</div>;

  const holderTabs = (isFO
    ? [
        { value: "field_officer", label: "My stock" },
        { value: "security_guard", label: "My guards" },
      ]
    : [
        { value: "all", label: "All", count: counts.all },
        { value: "warehouse", label: "Warehouses", count: counts.warehouse },
        { value: "branch", label: "Branches", count: counts.branch },
        { value: "field_officer", label: "Field Officers", count: counts.field_officer },
        { value: "security_guard", label: "Security Guards", count: counts.security_guard },
      ]) as { value: string; label: string; count?: number }[];
  const underStock = isFO ? rows.filter((r) => r.low).length : lowCountGlobal;

  return (
    <div className="space-y-4">
      <PageHeader
        title={isFO ? "My Stock" : "Stock Report"}
        crumbs={[{ label: "Uniform Manager", to: "/admin/inventory" }]}
        actions={
          <>
            <Button asChild variant="outline" className="rounded-full">
              <Link to="/admin/inventory/stock-ledger">
                <FileSpreadsheet className="h-4 w-4" />
                <span className="hidden sm:inline">Stock Ledger</span>
              </Link>
            </Button>
            <Button variant="outline" className="rounded-full" disabled={!rows.length} onClick={downloadCurrentView}>
              <Download className="h-4 w-4" />Export view
            </Button>
            <Button className="rounded-full" onClick={downloadFullReport}>
              <FileSpreadsheet className="h-4 w-4" />Full report
            </Button>
          </>
        }
        kpis={
          <>
            <PageStat label="Line items" value={rows.length.toLocaleString("en-IN")} sub={HOLDER_LABEL[holderType]} />
            <PageStat label="Total qty" value={totalQty.toLocaleString("en-IN")} sub="In this view" />
            <PageStat label="Under stock" value={underStock.toLocaleString("en-IN")} tone="warning" icon={AlertTriangle} />
          </>
        }
      />

      <RegisterCard
        title="Balances"
        subtitle={`${HOLDER_LABEL[holderType]} · ${rows.length.toLocaleString("en-IN")} line items · ${totalQty.toLocaleString("en-IN")} units`}
        tabs={
          <RegisterTabs
            label="Holder type"
            items={holderTabs}
            value={holderType}
            onChange={(v) => { setHolderType(v as HolderType); setHolderId("all"); }}
          />
        }
        filters={
          holderType !== "all" ? (
            <Select value={holderId} onValueChange={setHolderId}>
              <SelectTrigger className="h-10 w-full sm:w-72 [&>span]:truncate"><SelectValue placeholder={`All ${HOLDER_LABEL[holderType].toLowerCase()}`} /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All {HOLDER_LABEL[holderType].toLowerCase()}</SelectItem>
                {holderOptions
                  .filter((o) => !visibleHolderIds || visibleHolderIds.has(o.id))
                  .map((o) => (
                    <SelectItem key={o.id} value={o.id}>{o.name}{o.sub ? ` · ${o.sub}` : ""}</SelectItem>
                  ))}
              </SelectContent>
            </Select>
          ) : undefined
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search item or holder…" />}
        count={`${rows.length.toLocaleString("en-IN")} lines`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-sm">
            <thead className="text-left text-[12px] font-medium text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-5 py-3.5 font-medium">Item</th>
                <th className="px-5 py-3.5 font-medium">Holder</th>
                <th className="px-5 py-3.5 font-medium">Size</th>
                <th className="px-5 py-3.5 text-right font-medium">Qty</th>
                <th className="px-5 py-3.5 font-medium">Client</th>
                <th className="px-5 py-3.5 text-right font-medium">Reorder</th>
                {(canEdit || canDelete) && <th className="px-5 py-3.5" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((r) => (
                <tr key={r.key} className={r.low ? "bg-warning/5" : "hover:bg-secondary/70"}>
                  <td className="px-5 py-3" data-label="Item"><RegisterNameCell name={r.item_name} secondary={r.item_code} /></td>
                  <td className="max-w-[220px] truncate px-5 py-3" data-label="Holder">{r.holder_label}</td>
                  <td className="px-5 py-3 text-xs" data-label="Size">{r.size_value || "—"}</td>
                  <td className={`px-5 py-3 text-right font-medium tabular-nums ${r.low ? "text-warning" : ""}`} data-label="Qty">{r.qty.toLocaleString("en-IN")}</td>
                  <td className="px-5 py-3 text-xs text-muted-foreground" data-label="Client">{r.unit}</td>
                  <td className="px-5 py-3 text-right text-xs text-muted-foreground tabular-nums" data-label="Reorder">{r.reorder || "—"}</td>
                  {(canEdit || canDelete) && <td data-col="actions" className="px-5 py-3"><div className="flex items-center justify-end gap-1">
                    {canEdit && <Button variant="outline" size="icon" title="Correct quantity" aria-label={`Correct quantity for ${r.item_name} at ${r.holder_label}`} onClick={() => { setCorrection({ balance: r.balance, label: `${r.item_name} · ${r.holder_label}`, remove: false }); setTargetQty(String(r.qty)); setReason(""); }}><Pencil className="h-4 w-4" /></Button>}
                    {canDelete && <RowActionsMenu label={`More actions for ${r.item_name}`} actions={[{ label: "Remove stock", icon: Trash2, destructive: true, onClick: () => { setCorrection({ balance: r.balance, label: `${r.item_name} · ${r.holder_label}`, remove: true }); setTargetQty("0"); setReason(""); } }]} />}
                  </div></td>}
                </tr>
              ))}
              {!rows.length && (
                <tr><td colSpan={canEdit || canDelete ? 7 : 6} className="px-5 py-8 text-center text-sm text-muted-foreground">
                  No stock to show for this selection.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>
      <Dialog open={!!correction} onOpenChange={(open) => { if (!open && !correctionMut.isPending) setCorrection(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{correction?.remove ? "Remove stock" : "Correct stock quantity"}</DialogTitle><DialogDescription>{correction?.label} · Size {correction?.balance.size_value || "—"}. {correction?.remove ? "The balance becomes zero; previous receipts and movements remain saved." : "Previous receipts and movements remain saved."}</DialogDescription></DialogHeader>
          <div className="space-y-4">
            <div className="text-sm">Current quantity: <strong>{Number(correction?.balance.qty ?? 0)}</strong></div>
            {!correction?.remove && <div className="space-y-2"><Label htmlFor="corrected-stock-qty">Correct quantity</Label><Input id="corrected-stock-qty" type="number" min="0" step="any" value={targetQty} onChange={(e) => setTargetQty(e.target.value)} disabled={correctionMut.isPending} /></div>}
            <div className="space-y-2"><Label htmlFor="stock-correction-reason">Reason</Label><Textarea id="stock-correction-reason" value={reason} onChange={(e) => setReason(e.target.value)} disabled={correctionMut.isPending} /></div>
          </div>
          <DialogFooter><Button variant="outline" disabled={correctionMut.isPending} onClick={() => setCorrection(null)}>Cancel</Button><Button variant={correction?.remove ? "destructive" : "default"} disabled={correctionMut.isPending || reason.trim().length < 3} onClick={() => correctionMut.mutate()}>{correctionMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{correction?.remove ? "Remove stock" : "Save correction"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function KpiCard({ icon, label, value, active, onClick }: { icon: React.ReactNode; label: string; value: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-2xl border p-4 text-left transition ${active ? "border-primary bg-primary/5 ring-1 ring-primary/40" : "border-border bg-card hover:border-primary/40 hover:bg-secondary/40"}`}
    >
      <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">{icon}{label}</div>
      <div className="mt-1 font-display text-2xl font-bold tabular-nums">{value.toLocaleString("en-IN")}</div>
    </button>
  );
}
