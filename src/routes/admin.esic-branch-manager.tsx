import { EditButton, EditSwitch } from "@/components/EditControls";
import { rankBySearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useMemo, useState } from "react";
import { Download, Edit2, Plus, Trash2, Building2 } from "lucide-react";
import { MasterFormDialog } from "@/components/MasterFormDialog";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/esic-branch-manager")({
  component: EsicBranchManagerPage,
});

type EsicBranch = {
  id: string;
  location: string;
  esic_code: string;
  enabled: boolean;
};

const QK = ["admin", "esic-branches"] as const;
const MODULE = "ESIC Branch Manager";
const ENTITY = "esic_branches";

function rowToItem(r: Record<string, unknown>): EsicBranch {
  return {
    id: String(r.id),
    location: String(r.location ?? ""),
    esic_code: String(r.esic_code ?? ""),
    enabled: Boolean(r.enabled ?? true),
  };
}

function useEsicBranches() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<EsicBranch[]> => {
      const { data, error } = await supabase
        .from("esic_branches" as never)
        .select("id,location,esic_code,enabled")
        .order("location", { ascending: true });
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
    },
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: QK });
  type Payload = Omit<EsicBranch, "id">;
  const toRow = (p: Payload) => ({
    location: p.location.trim(),
    esic_code: p.esic_code.trim(),
    enabled: p.enabled,
  });

  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      if (!p.location.trim()) throw new Error("Location is required");
      if (!p.esic_code.trim()) throw new Error("ESIC code is required");
      const { error } = await supabase.from("esic_branches" as never).insert(toRow(p) as never);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: p.location, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });

  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      const { error } = await supabase
        .from("esic_branches" as never)
        .update(toRow(p) as never)
        .eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "update", entityType: ENTITY, entityId: id, entityLabel: p.location, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });

  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase
        .from("esic_branches" as never)
        .update({ enabled } as never)
        .eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, details: { enabled } });
    },
    onSuccess: invalidate,
  });

  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("esic_branches" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });

  return { items, addMut, updateMut, toggleMut, deleteMut };
}

type EsicTab = "all" | "enabled" | "disabled";

function EsicBranchManagerPage() {
  const { items, addMut, updateMut, toggleMut, deleteMut } = useEsicBranches();
  const [query, setQuery] = useSessionState("admin.esic-branch-manager:query", "");
  const [statusTab, setStatusTab] = useSessionState<EsicTab>("admin.esic-branch-manager:status", "all");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<EsicBranch | null>(null);
  const [deleting, setDeleting] = useState<EsicBranch | null>(null);

  const enabledCount = useMemo(() => items.filter((i) => i.enabled).length, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byStatus =
      statusTab === "all" ? items : items.filter((i) => i.enabled === (statusTab === "enabled"));
    if (!q) return byStatus;
    return rankBySearch(byStatus, q, (i) => [i.location, i.esic_code]);
  }, [items, query, statusTab]);

  const pg = usePagination(filtered);

  const exportBranches = () =>
    downloadCsv(
      "esic-branches",
      filtered.map((i) => ({
        location: i.location,
        esic_code: i.esic_code,
        enabled: i.enabled ? "Yes" : "No",
      })),
      [
        { key: "location", header: "Location" },
        { key: "esic_code", header: "ESIC Code" },
        { key: "enabled", header: "Enabled" },
      ],
    );

  return (
    <div>
      <PageHeader
        title="ESIC Branches"
        description="Manage ESIC branch codes mapped to locations across zones."
        crumbs={[{ label: "Control Center", to: "/admin/control-center" }]}
        actions={
          <>
            <Button
              variant="outline"
              className="rounded-full"
              disabled={filtered.length === 0}
              onClick={exportBranches}
            >
              <Download className="mr-1.5 h-4 w-4" />
              Export
            </Button>
            <EditButton className="rounded-full" onClick={() => setAddOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              Add New
            </EditButton>
          </>
        }
        kpis={
          <>
            <PageStat label="ESIC branches" value={items.length} icon={Building2} />
            <PageStat label="Enabled" value={enabledCount} tone="success" />
            <PageStat label="Disabled" value={items.length - enabledCount} tone="warning" />
          </>
        }
      />

      <RegisterCard
        title="ESIC branch register"
        subtitle={`${items.length.toLocaleString("en-IN")} branches · ${enabledCount.toLocaleString("en-IN")} enabled`}
        tabs={
          <RegisterTabs
            label="ESIC branch status"
            value={statusTab}
            onChange={(v) => setStatusTab(v as EsicTab)}
            items={[
              { value: "all", label: "All", count: items.length },
              { value: "enabled", label: "Enabled", count: enabledCount },
              { value: "disabled", label: "Disabled", count: items.length - enabledCount },
            ]}
          />
        }
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search location or code…" />}
        count={`${filtered.length.toLocaleString("en-IN")} ${filtered.length === 1 ? "branch" : "branches"}`}
      >
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3.5 font-medium">Location</th>
                <th className="px-5 py-3.5 font-medium">Enabled</th>
                <th className="px-5 py-3.5 text-right font-medium" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((i) => (
                <tr key={i.id} className="hover:bg-secondary/70">
                  <td data-label="Location" className="px-5 py-3">
                    <RegisterNameCell name={i.location} secondary={`ESIC code ${i.esic_code}`} />
                  </td>
                  <td data-label="Enabled" className="px-5 py-3">
                    <EditSwitch
                      checked={i.enabled}
                      aria-label={`${i.location} enabled`}
                      onCheckedChange={(v) =>
                        toggleMut.mutate(
                          { id: i.id, enabled: v },
                          {
                            onSuccess: () => toast.success(v ? "Enabled" : "Disabled"),
                            onError: (e) =>
                              toast.error(errorText(e, "Update failed")),
                          },
                        )
                      }
                    />
                  </td>
                  <td data-label="Actions" className="px-5 py-3 text-right" data-col="actions">
                    <div className="inline-flex items-center gap-1">
                      <RecordViewButton
                        record={i}
                        name={i.location}
                        title="ESIC Branch details"
                        onEdit={() => setEditing(i)}
                      />
                      <RowActionsMenu
                        label={`More actions for ${i.location}`}
                        actions={[
                          { label: "Edit", icon: Edit2, onClick: () => setEditing(i) },
                          { label: "Delete", icon: Trash2, destructive: true, onClick: () => setDeleting(i) },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    No ESIC branches found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      <MasterFormDialog
        open={addOpen || !!editing}
        onOpenChange={(o) => {
          if (o) return;
          setAddOpen(false);
          setEditing(null);
        }}
        noun="ESIC branch"
        editing={!!editing}
        initial={{ name: editing?.location ?? "", code: editing?.esic_code ?? "", enabled: editing?.enabled ?? true }}
        description="ESIC branch code mapped to a location/zone."
        name={{ label: "Location", placeholder: "e.g. PUNE 1" }}
        code={{ label: "ESIC code", placeholder: "e.g. 33000326200001018", className: "font-mono" }}
        onSubmit={async (v) => {
          const p = { location: v.name, esic_code: v.code, enabled: v.enabled };
          try {
            if (editing) await updateMut.mutateAsync({ id: editing.id, p });
            else await addMut.mutateAsync(p);
            toast.success(editing ? "ESIC branch updated" : "ESIC branch added");
            return null;
          } catch (e) {
            return errorText(e, editing ? "Could not update ESIC branch" : "Could not add ESIC branch");
          }
        }}
      />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete ESIC branch?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && (
                <span className="font-semibold text-foreground">{deleting.location}</span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleting) return;
                try {
                  await deleteMut.mutateAsync(deleting.id);
                  toast.success("ESIC branch deleted");
                  setDeleting(null);
                } catch (e) {
                  toast.error(errorText(e, "Delete failed"));
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
