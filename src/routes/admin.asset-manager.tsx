import { LongText } from "@/components/LongText";
import { matchesSearch } from "@/lib/search-match";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import {
  Download,
  Edit2,
  Eye,
  HandHelping,
  Package,
  PackageOpen,
  Plus,
  Power,
  Trash2,
  Undo2,
  Users,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { PageHeader, PageStat } from "@/components/PageHeader";
import {
  RegisterCard,
  RegisterNameCell,
  RegisterSearch,
  RegisterTabs,
  RowActionsMenu,
} from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useSessionState } from "@/lib/use-session-state";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { rupee } from "@/lib/asset-finance";
import { assetErrorText, DetailRow, OnOffPill } from "@/components/assets/asset-shared";
import { IssueStatePill } from "@/components/assets/AssetsHeld";
import { EmployeePicker } from "@/components/EmployeePicker";
import {
  ASSET_ISSUES_QK,
  CONDITION_IN,
  CONDITION_LABEL,
  CONDITION_OUT,
  daysHeld,
  fetchAssetIssues,
  fmtIssueDate,
  inIssueTab,
  indiaToday,
  issueAsset,
  issueFormProblem,
  issueState,
  newRequestKey,
  returnAsset,
  returnFormProblem,
  type AssetIssue,
  type IssueTab,
} from "@/lib/asset-issues";

/**
 * Asset Manager (Control Center): the catalogue of company items handed to employees —
 * ID cards, phones, SIMs, laptops, walkie-talkies… "Issue" / "Mark returned" write dated
 * `asset_issues` rows through the `asset_issue` / `asset_return` RPCs (permission checked in
 * the database), which keep `candidates.assigned_asset_ids` in step so the employee form and
 * exit checklist agree. Who holds each item comes from `asset_holders`.
 * Uniform stock lives in Uniform Manager (inv_*), never here.
 */
export const Route = createFileRoute("/admin/asset-manager")({
  component: AssetManagerPage,
});

type Asset = {
  id: string;
  name: string;
  category: string;
  description: string;
  enabled: boolean;
  unitPrice: number;
};
type Holder = {
  asset_id: string;
  candidate_id: string;
  full_name: string;
  employee_code: string | null;
  status: string | null;
  is_enabled: boolean | null;
};

const QK = ["admin", "assets"] as const;
const HOLDERS_QK = ["admin", "asset-holders"] as const;
const MODULE = "Asset Manager";
const ENTITY = "assets";
const CATEGORIES = ["Identity", "IT", "Phone & SIM", "Equipment", "Access", "Vehicle", "General"];

function rowToItem(r: Record<string, unknown>): Asset {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    category: String(r.category ?? "General"),
    description: String(r.description ?? ""),
    enabled: r.enabled !== false,
    unitPrice: Number(r.unit_price ?? 0) || 0,
  };
}

function useAssets() {
  const qc = useQueryClient();
  const ready = useHasSupabaseSession();
  const q = useQuery({
    queryKey: QK,
    enabled: ready,
    queryFn: async (): Promise<Asset[]> => {
      const { data, error } = await supabase
        .from("assets" as never)
        .select("id,name,category,description,enabled,unit_price")
        .order("category", { ascending: true })
        .order("name", { ascending: true })
        .limit(2000);
      if (error) throw error;
      return (data as unknown as Record<string, unknown>[]).map(rowToItem);
    },
  });

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: QK });
    void qc.invalidateQueries({ queryKey: ["assets_lite_available"] });
  };
  type Payload = Omit<Asset, "id">;
  const toRow = (p: Payload) => ({
    name: p.name.trim(),
    category: p.category.trim() || "General",
    description: p.description.trim(),
    enabled: p.enabled,
    unit_price: Number(p.unitPrice) || 0,
  });

  const saveMut = useMutation({
    mutationFn: async ({
      id,
      p,
      existing,
    }: {
      id: string | null;
      p: Payload;
      existing: Asset[];
    }) => {
      const name = p.name.trim();
      if (!name) throw new Error("Name is required");
      if (p.unitPrice < 0) throw new Error("Value cannot be negative");
      if (existing.some((a) => a.id !== id && a.name.trim().toLowerCase() === name.toLowerCase()))
        throw new Error(`"${name}" is already in the list`);
      const { error } = id
        ? await supabase
            .from("assets" as never)
            .update(toRow(p) as never)
            .eq("id", id)
        : await supabase.from("assets" as never).insert(toRow(p) as never);
      if (error) throw error;
      void logActivity({
        module: MODULE,
        action: id ? "update" : "create",
        entityType: ENTITY,
        entityId: id ?? undefined,
        entityLabel: name,
      });
    },
    onSuccess: invalidate,
  });

  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled, label }: { id: string; enabled: boolean; label: string }) => {
      const { error } = await supabase
        .from("assets" as never)
        .update({ enabled } as never)
        .eq("id", id);
      if (error) throw error;
      void logActivity({
        module: MODULE,
        action: enabled ? "enable" : "disable",
        entityType: ENTITY,
        entityId: id,
        entityLabel: label,
      });
    },
    onSuccess: invalidate,
  });

  const deleteMut = useMutation({
    mutationFn: async ({ id, label }: { id: string; label: string }) => {
      const { error } = await supabase
        .from("assets" as never)
        .delete()
        .eq("id", id);
      if (error) throw error;
      void logActivity({
        module: MODULE,
        action: "delete",
        entityType: ENTITY,
        entityId: id,
        entityLabel: label,
      });
    },
    onSuccess: invalidate,
  });

  return {
    items: q.data ?? [],
    isLoading: q.isLoading,
    error: q.error,
    saveMut,
    toggleMut,
    deleteMut,
  };
}

function AssetManagerPage() {
  const { canSub, canExport, isSuperAdmin } = useCurrentPermissions();
  const canEdit = isSuperAdmin || canSub("control_center", "asset_manager", "edit");
  const canDelete = isSuperAdmin || canSub("control_center", "asset_manager", "delete");
  const ready = useHasSupabaseSession();
  const qc = useQueryClient();
  const { items, isLoading, error, saveMut, toggleMut, deleteMut } = useAssets();

  // One read for every holder (no per-row queries).
  const holdersQ = useQuery({
    queryKey: HOLDERS_QK,
    enabled: ready,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("asset_holders" as never, {} as never);
      if (error) throw error;
      return (data ?? []) as unknown as Holder[];
    },
  });
  const holdersBy = useMemo(() => {
    const m = new Map<string, Holder[]>();
    for (const h of holdersQ.data ?? []) m.set(h.asset_id, [...(m.get(h.asset_id) ?? []), h]);
    return m;
  }, [holdersQ.data]);
  const held = (id: string) => (holdersBy.get(id) ?? []).filter((h) => h.status !== "inactive");

  // Every issue record in one read; tabs, item filter and history filter in the browser.
  const issuesQ = useQuery({
    queryKey: ASSET_ISSUES_QK,
    enabled: ready,
    staleTime: 30_000,
    queryFn: () => fetchAssetIssues("all"),
  });
  const issues = useMemo(() => issuesQ.data ?? [], [issuesQ.data]);
  const openIssues = issues.filter((i) => !i.returned_on);
  const overdueCount = openIssues.filter((i) => issueState(i) === "overdue").length;
  const [issueTab, setIssueTab] = useSessionState<IssueTab>("admin.asset-manager:issueTab", "open");
  const [issueItem, setIssueItem] = useSessionState<string>("admin.asset-manager:issueItem", "all");
  const [issueQuery, setIssueQuery] = useSessionState("admin.asset-manager:issueQuery", "");
  const deferredIssueQuery = useDeferredValue(issueQuery);
  const filteredIssues = useMemo(
    () =>
      issues.filter(
        (i) =>
          inIssueTab(i, issueTab) &&
          (issueItem === "all" || i.asset_id === issueItem) &&
          matchesSearch(deferredIssueQuery, [
            i.full_name,
            i.employee_code,
            i.asset_name,
            i.serial_no,
            i.return_note,
          ]),
      ),
    [issues, issueTab, issueItem, deferredIssueQuery],
  );
  const issuePg = usePagination(filteredIssues);
  const [issuing, setIssuing] = useState<{ assetId: string } | null>(null);
  const [returning, setReturning] = useState<AssetIssue | null>(null);
  const refreshIssues = () => {
    void qc.invalidateQueries({ queryKey: ASSET_ISSUES_QK });
    void qc.invalidateQueries({ queryKey: HOLDERS_QK });
    void qc.invalidateQueries({ queryKey: ["asset-issues", "person"] });
    void qc.invalidateQueries({ queryKey: ["assets_lite_available"] });
  };

  const [query, setQuery] = useSessionState("admin.asset-manager:query", "");
  const [tab, setTab] = useSessionState<"active" | "off" | "all">(
    "admin.asset-manager:tab",
    "active",
  );
  const [categoryFilter, setCategoryFilter] = useSessionState<string>(
    "admin.asset-manager:categoryFilter",
    "all",
  );
  const deferred = useDeferredValue(query);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Asset | null>(null);
  const [viewing, setViewing] = useState<Asset | null>(null);

  const categories = useMemo(
    () => [...new Set([...CATEGORIES, ...items.map((i) => i.category)])].sort(),
    [items],
  );
  const active = items.filter((i) => i.enabled);
  const filtered = useMemo(
    () =>
      items.filter(
        (i) =>
          (tab === "all" || (tab === "active" ? i.enabled : !i.enabled)) &&
          (categoryFilter === "all" || i.category === categoryFilter) &&
          matchesSearch(deferred, [i.name, i.category, i.description]),
      ),
    [items, tab, categoryFilter, deferred],
  );
  const pg = usePagination(filtered);
  const holdersTotal = new Set(items.flatMap((i) => held(i.id).map((h) => h.candidate_id))).size;
  const leaverHolders = items.reduce(
    (s, i) => s + (holdersBy.get(i.id) ?? []).filter((h) => h.status === "inactive").length,
    0,
  );
  const n = (v: number) => (isLoading ? "…" : v.toLocaleString("en-IN"));

  async function onToggle(i: Asset) {
    if (i.enabled) {
      const ok = await confirmAction({
        title: "Switch this item off?",
        description: `"${i.name}" will no longer be offered on the employee form. People who already hold it keep it on their record.`,
        confirmText: "Switch off",
      });
      if (!ok) return;
    }
    toggleMut.mutate(
      { id: i.id, enabled: !i.enabled, label: i.name },
      {
        onSuccess: () => toast.success(i.enabled ? "Item switched off" : "Item back in use"),
        onError: (e) => toast.error(assetErrorText(e, "Could not update the item")),
      },
    );
  }
  async function onDelete(i: Asset) {
    const count = (holdersBy.get(i.id) ?? []).length;
    const ok = await confirmAction({
      title: "Delete item?",
      description: count
        ? `${count} employee record${count === 1 ? "" : "s"} still list "${i.name}". It cannot be deleted — switch it off instead.`
        : `"${i.name}" will be removed from the list.`,
      confirmText: "Delete",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteMut.mutateAsync({ id: i.id, label: i.name });
      toast.success("Item deleted");
    } catch (e) {
      toast.error(assetErrorText(e, "Could not delete the item"));
    }
  }
  function exportCsv() {
    downloadCsv(
      "asset-catalogue",
      filtered.map((i) => ({
        name: i.name,
        category: i.category,
        description: i.description,
        value: i.unitPrice,
        held_by: held(i.id).length,
        holders: held(i.id)
          .map((h) => `${h.full_name}${h.employee_code ? ` (${h.employee_code})` : ""}`)
          .join("; "),
        status: i.enabled ? "In use" : "Switched off",
      })),
      [
        { key: "name", header: "Item" },
        { key: "category", header: "Category" },
        { key: "description", header: "Description" },
        { key: "value", header: "Value (₹)" },
        { key: "held_by", header: "Held by (people)" },
        { key: "holders", header: "Holders" },
        { key: "status", header: "Status" },
      ],
    );
  }

  function exportIssuesCsv() {
    downloadCsv(
      "asset-issues",
      filteredIssues.map((i) => ({
        person: i.full_name,
        employee_id: i.employee_code ?? "",
        item: i.asset_name,
        serial: i.serial_no ?? "",
        issued_on: i.issued_on,
        condition_out: CONDITION_LABEL[i.condition_out] ?? i.condition_out,
        expected_return: i.expected_return ?? "",
        days_held: daysHeld(i.issued_on, i.returned_on),
        returned_on: i.returned_on ?? "",
        condition_in: i.condition_in ? (CONDITION_LABEL[i.condition_in] ?? i.condition_in) : "",
        note: i.return_note ?? "",
        recovery: i.recovery_amount ?? "",
        issued_by: i.issued_by_name ?? "",
      })),
      [
        { key: "person", header: "Person" },
        { key: "employee_id", header: "Employee ID" },
        { key: "item", header: "Item" },
        { key: "serial", header: "Serial no." },
        { key: "issued_on", header: "Issued on" },
        { key: "condition_out", header: "Condition at issue" },
        { key: "expected_return", header: "Expected return" },
        { key: "days_held", header: "Days held" },
        { key: "returned_on", header: "Returned on" },
        { key: "condition_in", header: "Condition at return" },
        { key: "note", header: "Return note" },
        { key: "recovery", header: "Recovery (₹)" },
        { key: "issued_by", header: "Issued by" },
      ],
    );
  }

  return (
    <div>
      <PageHeader
        title="Asset Manager"
        description="Company items handed to employees — ID cards, phones, SIMs, laptops — and who holds each one. Uniforms are in Uniform Manager."
        crumbs={[
          { label: "Control Center", to: "/admin/control-center" },
          { label: "Asset Manager" },
        ]}
        primaryAction={
          canEdit
            ? {
                label: "Add item",
                icon: Plus,
                onClick: () => {
                  setEditing(null);
                  setFormOpen(true);
                },
              }
            : undefined
        }
        actions={
          canExport("control_center") ? (
            <Button
              variant="outline"
              className="rounded-full"
              disabled={!filtered.length}
              onClick={exportCsv}
            >
              <Download className="h-4 w-4" /> Export
            </Button>
          ) : undefined
        }
        kpis={
          <>
            <PageStat
              label="Items"
              icon={PackageOpen}
              value={n(active.length)}
              sub={`${n(items.length - active.length)} switched off`}
              onClick={() => setTab("active")}
            />
            <PageStat
              label="Issued now"
              icon={HandHelping}
              value={issuesQ.isLoading ? "…" : openIssues.length.toLocaleString("en-IN")}
              sub={
                overdueCount
                  ? `${overdueCount.toLocaleString("en-IN")} past return date`
                  : "Not yet returned"
              }
              onClick={() => setIssueTab("open")}
            />
            <PageStat
              label="People holding items"
              icon={Users}
              value={holdersQ.isLoading ? "…" : holdersTotal.toLocaleString("en-IN")}
              sub="Working employees"
            />
            <PageStat
              label="With leavers"
              icon={Package}
              tone={leaverHolders ? "warning" : "default"}
              value={holdersQ.isLoading ? "…" : leaverHolders.toLocaleString("en-IN")}
              sub="Items still on exited employees"
            />
          </>
        }
      />

      <RegisterCard
        title="Item list"
        subtitle="Issue an item to a person here; open an item to see who has it and its issue history."
        tabs={
          <RegisterTabs
            label="Item status"
            value={tab}
            onChange={(v) => setTab(v as typeof tab)}
            items={[
              { value: "active", label: "In use", count: isLoading ? null : active.length },
              {
                value: "off",
                label: "Switched off",
                count: isLoading ? null : items.length - active.length,
              },
              { value: "all", label: "All", count: isLoading ? null : items.length },
            ]}
          />
        }
        filters={
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-48" aria-label="Category">
              <SelectValue placeholder="All categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search items…" />}
        count={`${filtered.length.toLocaleString("en-IN")} item${filtered.length === 1 ? "" : "s"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Item", "Category", "Description", "Value", "Held by", "Status", ""].map(
                  (h, idx) => (
                    <th
                      key={h || idx}
                      className="whitespace-nowrap px-4 py-3 font-medium"
                      data-col={h ? undefined : "actions"}
                    >
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} data-label="" className="p-8 text-center text-muted-foreground">
                    {isLoading
                      ? "Loading items…"
                      : error
                        ? `Items could not load: ${assetErrorText(error, "try again")}`
                        : items.length
                          ? "No item matches this filter."
                          : canEdit
                            ? "No items yet. Add what the company hands out — ID card, phone, SIM, laptop."
                            : "No items yet."}
                  </td>
                </tr>
              )}
              {pg.pageRows.map((i) => {
                const h = held(i.id);
                return (
                  <tr
                    key={i.id}
                    className="cursor-pointer border-t border-border transition-colors hover:bg-secondary/60"
                    onClick={() => setViewing(i)}
                  >
                    <td data-label="Item" className="px-4 py-3">
                      <RegisterNameCell name={i.name} secondary={i.category} />
                    </td>
                    <td data-label="Category" className="px-4 py-3">
                      <span className="whitespace-nowrap rounded-full bg-secondary px-2.5 py-0.5 text-[12px]">
                        {i.category}
                      </span>
                    </td>
                    <td
                      data-label="Description"
                      className="px-4 py-3"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <LongText text={i.description} title="Description" />
                    </td>
                    <td data-label="Value" className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {i.unitPrice ? rupee(i.unitPrice) : "—"}
                    </td>
                    <td data-label="Held by" className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {holdersQ.isLoading ? (
                        "…"
                      ) : h.length ? (
                        `${h.length} ${h.length === 1 ? "person" : "people"}`
                      ) : (
                        <span className="text-muted-foreground">Nobody</span>
                      )}
                    </td>
                    <td data-label="Status" className="px-4 py-3">
                      <OnOffPill on={i.enabled} />
                    </td>
                    <td
                      data-label=""
                      data-col="actions"
                      className="px-4 py-3 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1">
                        {canEdit && i.enabled ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="rounded-full"
                            onClick={() => setIssuing({ assetId: i.id })}
                          >
                            <HandHelping className="mr-1 h-3.5 w-3.5" /> Issue
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="rounded-full"
                            onClick={() => setViewing(i)}
                          >
                            <Eye className="mr-1 h-3.5 w-3.5" /> View
                          </Button>
                        )}
                        <RowActionsMenu
                          actions={[
                            {
                              label: "View",
                              icon: Eye,
                              onClick: () => setViewing(i),
                              hidden: !(canEdit && i.enabled),
                            },
                            {
                              label: "Edit",
                              icon: Edit2,
                              onClick: () => {
                                setEditing(i);
                                setFormOpen(true);
                              },
                              hidden: !canEdit,
                            },
                            {
                              label: i.enabled ? "Switch off" : "Put back in use",
                              icon: Power,
                              onClick: () => void onToggle(i),
                              hidden: !canEdit,
                            },
                            {
                              label: "Delete",
                              icon: Trash2,
                              destructive: true,
                              onClick: () => void onDelete(i),
                              hidden: !canDelete,
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      <RegisterCard
        className="mt-4"
        title="Issued items"
        subtitle="Every hand-over with its date, serial and condition. Mark an item returned when it comes back — or record it lost."
        actions={
          canExport("control_center") ? (
            <Button
              variant="outline"
              className="rounded-full"
              disabled={!filteredIssues.length}
              onClick={exportIssuesCsv}
            >
              <Download className="h-4 w-4" /> Export
            </Button>
          ) : undefined
        }
        tabs={
          <RegisterTabs
            label="Issue status"
            value={issueTab}
            onChange={(v) => setIssueTab(v as IssueTab)}
            items={[
              {
                value: "open",
                label: "Currently issued",
                count: issuesQ.isLoading ? null : openIssues.length,
              },
              {
                value: "returned",
                label: "Returned",
                count: issuesQ.isLoading ? null : issues.length - openIssues.length,
              },
              { value: "all", label: "All", count: issuesQ.isLoading ? null : issues.length },
            ]}
          />
        }
        filters={
          <Select value={issueItem} onValueChange={setIssueItem}>
            <SelectTrigger className="h-10 w-full rounded-full sm:w-56" aria-label="Item">
              <SelectValue placeholder="All items" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All items</SelectItem>
              {items.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                  {a.enabled ? "" : " (switched off)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        search={
          <RegisterSearch
            value={issueQuery}
            onChange={setIssueQuery}
            placeholder="Search person, item or serial…"
          />
        }
        count={`${filteredIssues.length.toLocaleString("en-IN")} record${filteredIssues.length === 1 ? "" : "s"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                {["Person", "Item", "Serial no.", "Issued", "Days held", "Return", ""].map(
                  (h, idx) => (
                    <th
                      key={h || idx}
                      className="whitespace-nowrap px-4 py-3 font-medium"
                      data-col={h ? undefined : "actions"}
                    >
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {filteredIssues.length === 0 && (
                <tr>
                  <td colSpan={7} data-label="" className="p-8 text-center text-muted-foreground">
                    {issuesQ.isLoading
                      ? "Loading issue records…"
                      : issuesQ.error
                        ? `Issue records could not load: ${assetErrorText(issuesQ.error, "try again")}`
                        : issues.length
                          ? "No record matches this filter."
                          : canEdit
                            ? "Nothing issued yet. Use Issue on an item above."
                            : "Nothing issued yet."}
                  </td>
                </tr>
              )}
              {issuePg.pageRows.map((r) => {
                const st = issueState(r);
                const item = items.find((a) => a.id === r.asset_id);
                return (
                  <tr
                    key={r.id}
                    className="cursor-pointer border-t border-border transition-colors hover:bg-secondary/60"
                    onClick={() => item && setViewing(item)}
                  >
                    <td data-label="Person" className="px-4 py-3">
                      <RegisterNameCell
                        name={r.full_name}
                        secondary={`${r.employee_code ? `EMP ${r.employee_code}` : "No employee ID"}${r.person_status === "inactive" ? " · Left" : ""}`}
                      />
                    </td>
                    <td data-label="Item" className="whitespace-nowrap px-4 py-3">
                      {r.asset_name}
                    </td>
                    <td
                      data-label="Serial no."
                      className="whitespace-nowrap px-4 py-3 font-mono text-[12px]"
                    >
                      {r.serial_no || "—"}
                    </td>
                    <td data-label="Issued" className="whitespace-nowrap px-4 py-3">
                      {fmtIssueDate(r.issued_on)}
                      <div className="text-[12px] text-muted-foreground">
                        {CONDITION_LABEL[r.condition_out] ?? r.condition_out}
                      </div>
                    </td>
                    <td data-label="Days held" className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {daysHeld(r.issued_on, r.returned_on).toLocaleString("en-IN")}
                    </td>
                    <td data-label="Return" className="whitespace-nowrap px-4 py-3">
                      <IssueStatePill state={st} />
                      <div className="mt-0.5 text-[12px] text-muted-foreground">
                        {r.returned_on
                          ? `${fmtIssueDate(r.returned_on)} · ${CONDITION_LABEL[r.condition_in ?? ""] ?? r.condition_in}${r.recovery_amount ? ` · recover ${rupee(r.recovery_amount)}` : ""}`
                          : r.expected_return
                            ? `Due ${fmtIssueDate(r.expected_return)}`
                            : "No return date"}
                      </div>
                    </td>
                    <td
                      data-label=""
                      data-col="actions"
                      className="px-4 py-3 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1">
                        {canEdit && !r.returned_on ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="rounded-full"
                            onClick={() => setReturning(r)}
                          >
                            <Undo2 className="mr-1 h-3.5 w-3.5" /> Mark returned
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="rounded-full"
                            disabled={!item}
                            onClick={() => item && setViewing(item)}
                          >
                            <Eye className="mr-1 h-3.5 w-3.5" /> View
                          </Button>
                        )}
                        <RowActionsMenu
                          actions={[
                            {
                              label: "View item",
                              icon: Eye,
                              onClick: () => item && setViewing(item),
                              hidden: !item || !(canEdit && !r.returned_on),
                            },
                            {
                              label: "Issue another",
                              icon: HandHelping,
                              onClick: () => setIssuing({ assetId: r.asset_id }),
                              hidden: !canEdit || !item?.enabled,
                            },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <DataPagination {...issuePg} />
      </RegisterCard>

      {viewing && (
        <Dialog open onOpenChange={(o) => !o && setViewing(null)}>
          <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{viewing.name}</DialogTitle>
              <DialogDescription>
                {viewing.category} · <OnOffPill on={viewing.enabled} />
              </DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-[minmax(100px,1fr)_minmax(0,2fr)] gap-x-4 gap-y-2 text-sm">
              <DetailRow label="Description">{viewing.description || "—"}</DetailRow>
              <DetailRow label="Value">
                {viewing.unitPrice ? rupee(viewing.unitPrice) : "—"}
              </DetailRow>
            </dl>
            <section className="space-y-2">
              <h3 className="text-sm font-medium text-foreground">Who holds it</h3>
              {holdersQ.isLoading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : (holdersBy.get(viewing.id) ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">Nobody holds this item.</p>
              ) : (
                <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-2xl border border-border">
                  {(holdersBy.get(viewing.id) ?? []).map((h) => (
                    <li
                      key={h.candidate_id}
                      className="flex items-center justify-between gap-3 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{h.full_name}</div>
                        <div className="truncate text-[12px] text-muted-foreground">
                          {h.employee_code ? `EMP ${h.employee_code}` : "No employee ID"}
                        </div>
                      </div>
                      {h.status === "inactive" ? (
                        <span className="shrink-0 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[12px] text-amber-800 dark:text-amber-300">
                          Left — collect
                        </span>
                      ) : (
                        <span className="shrink-0 text-[12px] text-muted-foreground">Working</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[12px] text-muted-foreground">
                Includes items ticked on the employee form in{" "}
                <Link to="/admin/employees" className="text-accent hover:underline">
                  Employees
                </Link>
                ; dated hand-overs are listed below.
              </p>
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-medium text-foreground">Issue history</h3>
              {issuesQ.isLoading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : issues.filter((r) => r.asset_id === viewing.id).length === 0 ? (
                <p className="text-sm text-muted-foreground">This item has not been issued yet.</p>
              ) : (
                <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-2xl border border-border">
                  {issues
                    .filter((r) => r.asset_id === viewing.id)
                    .map((r) => (
                      <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">
                            {r.full_name}
                            {r.serial_no ? (
                              <span className="font-normal text-muted-foreground">
                                {" "}
                                · {r.serial_no}
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[12px] text-muted-foreground">
                            {fmtIssueDate(r.issued_on)} →{" "}
                            {r.returned_on ? fmtIssueDate(r.returned_on) : "with them"} ·{" "}
                            {daysHeld(r.issued_on, r.returned_on)} days
                            {r.issued_by_name ? ` · issued by ${r.issued_by_name}` : ""}
                          </div>
                          {r.return_note ? (
                            <div className="text-[12px] text-muted-foreground">{r.return_note}</div>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <IssueStatePill state={issueState(r)} />
                          {canEdit && !r.returned_on && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 rounded-full px-2 text-[12px]"
                              onClick={() => {
                                setViewing(null);
                                setReturning(r);
                              }}
                            >
                              Mark returned
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                </ul>
              )}
            </section>
            <DialogFooter>
              <Button variant="outline" onClick={() => setViewing(null)}>
                Close
              </Button>
              {canEdit && viewing.enabled && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setIssuing({ assetId: viewing.id });
                    setViewing(null);
                  }}
                >
                  <HandHelping className="mr-1.5 h-4 w-4" /> Issue
                </Button>
              )}
              {canEdit && (
                <Button
                  onClick={() => {
                    setEditing(viewing);
                    setViewing(null);
                    setFormOpen(true);
                  }}
                >
                  <Edit2 className="mr-1.5 h-4 w-4" /> Edit
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {issuing && (
        <IssueDialog
          key={issuing.assetId}
          initialAssetId={issuing.assetId}
          items={active}
          onClose={() => setIssuing(null)}
          onDone={() => {
            setIssuing(null);
            refreshIssues();
          }}
        />
      )}
      {returning && (
        <ReturnDialog
          key={returning.id}
          issue={returning}
          itemValue={items.find((a) => a.id === returning.asset_id)?.unitPrice ?? 0}
          onClose={() => setReturning(null)}
          onDone={() => {
            setReturning(null);
            refreshIssues();
          }}
        />
      )}

      <AssetFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        initial={editing}
        categories={categories}
        onSubmit={async (p) => {
          try {
            await saveMut.mutateAsync({ id: editing?.id ?? null, p, existing: items });
            toast.success(editing ? "Item updated" : "Item added");
            setEditing(null);
            return null;
          } catch (e) {
            return assetErrorText(e, "Could not save the item");
          }
        }}
      />
    </div>
  );
}

function AssetFormDialog({
  open,
  onOpenChange,
  initial,
  categories,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  initial?: Asset | null;
  categories: string[];
  onSubmit: (p: Omit<Asset, "id">) => Promise<string | null>;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("General");
  const [description, setDescription] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [unitPrice, setUnitPrice] = useState<string>("");
  const [saving, setSaving] = useState(false);

  useResetOnOpen(open, () => {
    setName(initial?.name ?? "");
    setCategory(initial?.category ?? "General");
    setDescription(initial?.description ?? "");
    setEnabled(initial?.enabled ?? true);
    setUnitPrice(initial?.unitPrice ? String(initial.unitPrice) : "");
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit item" : "Add item"}</DialogTitle>
          <DialogDescription>A company item that can be issued to an employee.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4 py-2"
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            const err = await onSubmit({
              name,
              category,
              description,
              enabled,
              unitPrice: Number(unitPrice) || 0,
            });
            setSaving(false);
            if (err) toast.error(err);
            else onOpenChange(false);
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="asset-name">Name *</Label>
            <Input
              id="asset-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Walkie-talkie"
              required
            />
          </div>
          <div className="grid gap-2">
            <Label>Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="asset-desc">Description</Label>
            <Textarea
              id="asset-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Model, colour, anything that helps identify it"
              rows={3}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="asset-price">Recoverable value (₹)</Label>
            <Input
              id="asset-price"
              type="number"
              min={0}
              step="0.01"
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
              placeholder="0"
            />
            <p className="text-xs text-muted-foreground">
              Shown on the employee form as the amount recoverable if the item is not returned.
            </p>
          </div>
          <div className="flex items-center justify-between rounded-2xl border border-border px-3 py-2">
            <div>
              <div className="text-sm font-medium">In use</div>
              <div className="text-xs text-muted-foreground">Offered on the employee form</div>
            </div>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function useResetOnOpen(open: boolean, reset: () => void) {
  const [last, setLast] = useState(false);
  if (open !== last) {
    setLast(open);
    if (open) reset();
  }
}

function IssueDialog({
  initialAssetId,
  items,
  onClose,
  onDone,
}: {
  initialAssetId: string;
  items: Asset[];
  onClose: () => void;
  onDone: () => void;
}) {
  const today = indiaToday();
  const [assetId, setAssetId] = useState(initialAssetId);
  const [candidateId, setCandidateId] = useState("");
  const [serialNo, setSerialNo] = useState("");
  const [condition, setCondition] = useState<string>("good");
  const [issuedOn, setIssuedOn] = useState(today);
  const [expectedReturn, setExpectedReturn] = useState("");
  const [saving, setSaving] = useState(false);
  // One key per dialog: a double click or a retry after a lost reply records one hand-over.
  const [requestKey] = useState(newRequestKey);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = issueFormProblem({ assetId, candidateId, issuedOn, expectedReturn }, today);
    if (problem) {
      toast.error(problem);
      return;
    }
    setSaving(true);
    try {
      const res = await issueAsset({
        assetId,
        candidateId,
        serialNo,
        condition,
        issuedOn,
        expectedReturn,
        requestKey,
      });
      const name = items.find((a) => a.id === assetId)?.name ?? "Item";
      void logActivity({
        module: MODULE,
        action: "issue",
        entityType: "asset_issues",
        entityId: res.id,
        entityLabel: name,
      });
      toast.success(res.repeated ? "Already recorded" : `${name} issued`);
      onDone();
    } catch (err) {
      toast.error(assetErrorText(err, "Could not issue the item"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Issue item</DialogTitle>
          <DialogDescription>
            Record who receives the item, when, and in what condition. They get a notice on their
            phone.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4 py-2" onSubmit={submit}>
          <div className="grid gap-2">
            <Label>Item *</Label>
            <Select value={assetId} onValueChange={setAssetId}>
              <SelectTrigger aria-label="Item">
                <SelectValue placeholder="Choose item" />
              </SelectTrigger>
              <SelectContent>
                {items.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Issued to *</Label>
            <EmployeePicker
              value={candidateId}
              onChange={setCandidateId}
              placeholder="Search name, employee ID or phone"
              activeOnly
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="issue-serial">Serial / IMEI / SIM number</Label>
            <Input
              id="issue-serial"
              value={serialNo}
              onChange={(e) => setSerialNo(e.target.value)}
              placeholder="Optional — one person per serial at a time"
            />
          </div>
          <div className="grid gap-2">
            <Label>Condition at hand-over</Label>
            <Select value={condition} onValueChange={setCondition}>
              <SelectTrigger aria-label="Condition">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CONDITION_OUT.map((c) => (
                  <SelectItem key={c} value={c}>
                    {CONDITION_LABEL[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="issue-on">Issued on *</Label>
              <Input
                id="issue-on"
                type="date"
                max={today}
                value={issuedOn}
                onChange={(e) => setIssuedOn(e.target.value)}
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="issue-due">Expected return</Label>
              <Input
                id="issue-due"
                type="date"
                min={issuedOn || undefined}
                value={expectedReturn}
                onChange={(e) => setExpectedReturn(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Issue"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReturnDialog({
  issue,
  itemValue,
  onClose,
  onDone,
}: {
  issue: AssetIssue;
  itemValue: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const today = indiaToday();
  const [returnedOn, setReturnedOn] = useState(today);
  const [condition, setCondition] = useState<string>("good");
  const [note, setNote] = useState("");
  const [recovery, setRecovery] = useState("");
  const [saving, setSaving] = useState(false);
  const badOutcome = condition === "damaged" || condition === "lost";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = returnFormProblem(
      {
        issuedOn: issue.issued_on,
        returnedOn,
        condition,
        note,
        recovery: badOutcome ? recovery : "",
      },
      today,
    );
    if (problem) {
      toast.error(problem);
      return;
    }
    if (condition === "lost") {
      const ok = await confirmAction({
        title: "Record this item as lost?",
        description: `${issue.asset_name}${issue.serial_no ? ` (${issue.serial_no})` : ""} will be closed against ${issue.full_name} as lost${
          recovery.trim() && Number(recovery) > 0
            ? `, with ${rupee(Number(recovery))} to recover`
            : ""
        }. This cannot be undone.`,
        confirmText: "Record as lost",
        destructive: true,
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      await returnAsset({
        issueId: issue.id,
        returnedOn,
        condition,
        note,
        recovery: badOutcome ? recovery : "",
      });
      void logActivity({
        module: MODULE,
        action: condition === "lost" ? "lost" : "return",
        entityType: "asset_issues",
        entityId: issue.id,
        entityLabel: issue.asset_name,
      });
      toast.success(condition === "lost" ? "Recorded as lost" : "Marked returned");
      onDone();
    } catch (err) {
      toast.error(assetErrorText(err, "Could not record the return"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark returned</DialogTitle>
          <DialogDescription>
            {issue.asset_name}
            {issue.serial_no ? ` · ${issue.serial_no}` : ""} with {issue.full_name} since{" "}
            {fmtIssueDate(issue.issued_on)} ({daysHeld(issue.issued_on, null)} days).
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4 py-2" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="return-on">Returned on *</Label>
            <Input
              id="return-on"
              type="date"
              min={issue.issued_on}
              max={today}
              value={returnedOn}
              onChange={(e) => setReturnedOn(e.target.value)}
              required
            />
          </div>
          <div className="grid gap-2">
            <Label>Condition *</Label>
            <Select value={condition} onValueChange={setCondition}>
              <SelectTrigger aria-label="Condition">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CONDITION_IN.map((c) => (
                  <SelectItem key={c} value={c}>
                    {CONDITION_LABEL[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="return-note">{badOutcome ? "What happened? *" : "Note"}</Label>
            <Textarea
              id="return-note"
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                badOutcome ? "e.g. Screen cracked; phone lost while travelling" : "Optional"
              }
            />
          </div>
          {badOutcome && (
            <div className="grid gap-2">
              <Label htmlFor="return-recovery">Amount to recover (₹)</Label>
              <Input
                id="return-recovery"
                type="number"
                min={0}
                step="0.01"
                value={recovery}
                onChange={(e) => setRecovery(e.target.value)}
                placeholder={itemValue ? `Item value ${rupee(itemValue)}` : "0"}
              />
              <p className="text-xs text-muted-foreground">
                Recorded only — no deduction is made from pay here.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : condition === "lost" ? "Record as lost" : "Mark returned"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
