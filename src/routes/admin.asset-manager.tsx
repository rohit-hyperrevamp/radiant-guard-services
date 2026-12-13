import { LongText } from "@/components/LongText";
import { matchesSearch } from "@/lib/search-match";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { Download, Edit2, Eye, Layers, Package, PackageOpen, Plus, Power, Trash2, Users } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSessionState } from "@/lib/use-session-state";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useCurrentPermissions } from "@/lib/rbac";
import { rupee } from "@/lib/asset-finance";
import { assetErrorText, DetailRow, OnOffPill } from "@/components/assets/asset-shared";

/**
 * Asset Manager (Control Center): the catalogue of company items handed to employees —
 * ID cards, phones, SIMs, laptops, walkie-talkies… Items are issued and taken back on the
 * employee form ("Assigned assets", `candidates.assigned_asset_ids`) and on the exit
 * checklist; this page keeps the list and shows who holds each item (`asset_holders`).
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
type Holder = { asset_id: string; candidate_id: string; full_name: string; employee_code: string | null; status: string | null; is_enabled: boolean | null };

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
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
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
    mutationFn: async ({ id, p, existing }: { id: string | null; p: Payload; existing: Asset[] }) => {
      const name = p.name.trim();
      if (!name) throw new Error("Name is required");
      if (p.unitPrice < 0) throw new Error("Value cannot be negative");
      if (existing.some((a) => a.id !== id && a.name.trim().toLowerCase() === name.toLowerCase()))
        throw new Error(`"${name}" is already in the list`);
      const { error } = id
        ? await supabase.from("assets" as never).update(toRow(p) as never).eq("id", id)
        : await supabase.from("assets" as never).insert(toRow(p) as never);
      if (error) throw error;
      void logActivity({ module: MODULE, action: id ? "update" : "create", entityType: ENTITY, entityId: id ?? undefined, entityLabel: name });
    },
    onSuccess: invalidate,
  });

  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled, label }: { id: string; enabled: boolean; label: string }) => {
      const { error } = await supabase.from("assets" as never).update({ enabled } as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, entityLabel: label });
    },
    onSuccess: invalidate,
  });

  const deleteMut = useMutation({
    mutationFn: async ({ id, label }: { id: string; label: string }) => {
      const { error } = await supabase.from("assets" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id, entityLabel: label });
    },
    onSuccess: invalidate,
  });

  return { items: q.data ?? [], isLoading: q.isLoading, error: q.error, saveMut, toggleMut, deleteMut };
}

function AssetManagerPage() {
  const { canSub, canExport, isSuperAdmin } = useCurrentPermissions();
  const canEdit = isSuperAdmin || canSub("control_center", "asset_manager", "edit");
  const canDelete = isSuperAdmin || canSub("control_center", "asset_manager", "delete");
  const ready = useHasSupabaseSession();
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

  const [query, setQuery] = useSessionState("admin.asset-manager:query", "");
  const [tab, setTab] = useSessionState<"active" | "off" | "all">("admin.asset-manager:tab", "active");
  const [categoryFilter, setCategoryFilter] = useSessionState<string>("admin.asset-manager:categoryFilter", "all");
  const deferred = useDeferredValue(query);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Asset | null>(null);
  const [viewing, setViewing] = useState<Asset | null>(null);

  const categories = useMemo(() => [...new Set([...CATEGORIES, ...items.map((i) => i.category)])].sort(), [items]);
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
  const leaverHolders = items.reduce((s, i) => s + (holdersBy.get(i.id) ?? []).filter((h) => h.status === "inactive").length, 0);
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

  return (
    <div>
      <PageHeader
        title="Asset Manager"
        description="Company items handed to employees — ID cards, phones, SIMs, laptops — and who holds each one. Uniforms are in Uniform Manager."
        crumbs={[{ label: "Control Center", to: "/admin/control-center" }, { label: "Asset Manager" }]}
        primaryAction={canEdit ? { label: "Add item", icon: Plus, onClick: () => { setEditing(null); setFormOpen(true); } } : undefined}
        actions={
          canExport("control_center") ? (
            <Button variant="outline" className="rounded-full" disabled={!filtered.length} onClick={exportCsv}>
              <Download className="h-4 w-4" /> Export
            </Button>
          ) : undefined
        }
        kpis={
          <>
            <PageStat label="Items" icon={PackageOpen} value={n(active.length)} sub={`${n(items.length - active.length)} switched off`} onClick={() => setTab("active")} />
            <PageStat label="Categories" icon={Layers} value={n(new Set(active.map((i) => i.category)).size)} sub="In use" />
            <PageStat label="People holding items" icon={Users} value={holdersQ.isLoading ? "…" : holdersTotal.toLocaleString("en-IN")} sub="Working employees" />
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
        subtitle="Issue and take back items on the employee form; open an item to see who has it."
        tabs={
          <RegisterTabs
            label="Item status"
            value={tab}
            onChange={(v) => setTab(v as typeof tab)}
            items={[
              { value: "active", label: "In use", count: isLoading ? null : active.length },
              { value: "off", label: "Switched off", count: isLoading ? null : items.length - active.length },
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
                {["Item", "Category", "Description", "Value", "Held by", "Status", ""].map((h, idx) => (
                  <th key={h || idx} className="whitespace-nowrap px-4 py-3 font-medium" data-col={h ? undefined : "actions"}>
                    {h}
                  </th>
                ))}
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
                  <tr key={i.id} className="cursor-pointer border-t border-border transition-colors hover:bg-secondary/60" onClick={() => setViewing(i)}>
                    <td data-label="Item" className="px-4 py-3">
                      <RegisterNameCell name={i.name} secondary={i.category} />
                    </td>
                    <td data-label="Category" className="px-4 py-3">
                      <span className="whitespace-nowrap rounded-full bg-secondary px-2.5 py-0.5 text-[12px]">{i.category}</span>
                    </td>
                    <td data-label="Description" className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <LongText text={i.description} title="Description" />
                    </td>
                    <td data-label="Value" className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {i.unitPrice ? rupee(i.unitPrice) : "—"}
                    </td>
                    <td data-label="Held by" className="whitespace-nowrap px-4 py-3 tabular-nums">
                      {holdersQ.isLoading ? "…" : h.length ? `${h.length} ${h.length === 1 ? "person" : "people"}` : <span className="text-muted-foreground">Nobody</span>}
                    </td>
                    <td data-label="Status" className="px-4 py-3">
                      <OnOffPill on={i.enabled} />
                    </td>
                    <td data-label="" data-col="actions" className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1">
                        <Button size="sm" variant="outline" className="rounded-full" onClick={() => setViewing(i)}>
                          <Eye className="mr-1 h-3.5 w-3.5" /> View
                        </Button>
                        <RowActionsMenu
                          actions={[
                            { label: "Edit", icon: Edit2, onClick: () => { setEditing(i); setFormOpen(true); }, hidden: !canEdit },
                            { label: i.enabled ? "Switch off" : "Put back in use", icon: Power, onClick: () => void onToggle(i), hidden: !canEdit },
                            { label: "Delete", icon: Trash2, destructive: true, onClick: () => void onDelete(i), hidden: !canDelete },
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
              <DetailRow label="Value">{viewing.unitPrice ? rupee(viewing.unitPrice) : "—"}</DetailRow>
            </dl>
            <section className="space-y-2">
              <h3 className="text-sm font-medium text-foreground">Who holds it</h3>
              {holdersQ.isLoading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : (holdersBy.get(viewing.id) ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">Nobody holds this item. Issue it from the employee's form (Assigned assets).</p>
              ) : (
                <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-2xl border border-border">
                  {(holdersBy.get(viewing.id) ?? []).map((h) => (
                    <li key={h.candidate_id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{h.full_name}</div>
                        <div className="truncate text-[12px] text-muted-foreground">{h.employee_code ? `EMP ${h.employee_code}` : "No employee ID"}</div>
                      </div>
                      {h.status === "inactive" ? (
                        <span className="shrink-0 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[12px] text-amber-800 dark:text-amber-300">Left — collect</span>
                      ) : (
                        <span className="shrink-0 text-[12px] text-muted-foreground">Working</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[12px] text-muted-foreground">
                Items are issued and taken back on the employee form and the exit checklist in{" "}
                <Link to="/admin/employees" className="text-accent hover:underline">
                  Employees
                </Link>
                .
              </p>
            </section>
            <DialogFooter>
              <Button variant="outline" onClick={() => setViewing(null)}>
                Close
              </Button>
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
            const err = await onSubmit({ name, category, description, enabled, unitPrice: Number(unitPrice) || 0 });
            setSaving(false);
            if (err) toast.error(err);
            else onOpenChange(false);
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="asset-name">Name *</Label>
            <Input id="asset-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Walkie-talkie" required />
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
            <Textarea id="asset-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Model, colour, anything that helps identify it" rows={3} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="asset-price">Recoverable value (₹)</Label>
            <Input id="asset-price" type="number" min={0} step="0.01" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} placeholder="0" />
            <p className="text-xs text-muted-foreground">Shown on the employee form as the amount recoverable if the item is not returned.</p>
          </div>
          <div className="flex items-center justify-between rounded-2xl border border-border px-3 py-2">
            <div>
              <div className="text-sm font-medium">In use</div>
              <div className="text-xs text-muted-foreground">Offered on the employee form</div>
            </div>
            <Switch checked={enabled} onCheckedChange={setEnabled} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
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
