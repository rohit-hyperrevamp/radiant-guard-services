import { EditButton, EditSwitch } from "@/components/EditControls";
import { matchesSearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useDeferredValue, useMemo, useState } from "react";
import { Download, Plus, Search, Network } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { EmployeePicker } from "@/components/EmployeePicker";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { MasterFormDialog, MasterRowActions } from "@/components/MasterFormDialog";
import { FormField } from "@/components/FormField";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

export const Route = createFileRoute("/admin/department-manager")({
  component: DepartmentManagerPage,
  head: () => ({
    meta: [
      { title: "Department Manager | Radiant Control Center" },
      { name: "description", content: "Create and manage company departments used across employee records and designations." },
      { property: "og:title", content: "Department Manager | Radiant Control Center" },
      { property: "og:description", content: "Create and manage company departments used across employee records and designations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

type Department = { id: string; name: string; enabled: boolean; head_candidate_id: string | null };

const QK = ["admin", "departments"] as const;
const MODULE = "Department Manager";
const ENTITY = "departments";

function useDepartments() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<Department[]> => {
      const { data, error } = await supabase
        .from("departments" as never)
        .select("id,name,enabled,head_candidate_id")
        .order("name", { ascending: true });
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        name: String(r.name ?? ""),
        enabled: Boolean(r.enabled ?? true),
        head_candidate_id: r.head_candidate_id ? String(r.head_candidate_id) : null,
      }));
    },
  });

  const invalidate = async () => { await Promise.all([qc.invalidateQueries({ queryKey: QK }), qc.invalidateQueries({ queryKey: ['department-team'] })]); };
  type Payload = Omit<Department, "id">;
  const toRow = (p: Payload) => ({ name: p.name.trim(), enabled: p.enabled, head_candidate_id: p.head_candidate_id });

  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      if (!p.name.trim()) throw new Error("Name is required");
      const { error } = await supabase.from("departments" as never).insert(toRow(p) as never);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "create", entityType: ENTITY, entityLabel: p.name, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });

  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      const { error } = await supabase.from("departments" as never).update(toRow(p) as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "update", entityType: ENTITY, entityId: id, entityLabel: p.name, details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });

  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase.from("departments" as never).update({ enabled } as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: enabled ? "enable" : "disable", entityType: ENTITY, entityId: id, details: { enabled } });
    },
    onSuccess: invalidate,
  });

  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("departments" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: MODULE, action: "delete", entityType: ENTITY, entityId: id });
    },
    onSuccess: invalidate,
  });

  return { items, addMut, updateMut, toggleMut, deleteMut };
}

function DepartmentManagerPage() {
  const { items, addMut, updateMut, toggleMut, deleteMut } = useDepartments();
  const [query, setQuery] = useSessionState("admin.department-manager:query", "");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Department | null>(null);
  const [deleting, setDeleting] = useState<Department | null>(null);

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => matchesSearch(q, [i.name]));
  }, [items, deferredQuery]);

  const pg = usePagination(filtered);

  return (
    <div>
      <PageHeader
        title="Departments"
        description="Manage company departments used across employee records and designations."
        crumbs={[{ label: "Control Center", to: "/admin/control-center" }, { label: "Departments" }]}
      />

      <div className="mobile-directory-toolbar mobile-glass-surface mb-3 flex flex-col gap-2 rounded-xl border border-border/60 bg-card/70 p-2 sm:mb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:rounded-2xl sm:p-2.5">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search department…"
            className="h-10 rounded-xl border-transparent bg-card/80 pl-9 shadow-sm focus-visible:border-accent/30"
          />
        </div>
        <div className="flex gap-2">
          <EditButton onClick={() => setAddOpen(true)} className="h-10 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/90">
            <Plus className="mr-1.5 h-4 w-4" />
            Add New
          </EditButton>
          <Button
            variant="outline"
            disabled={filtered.length === 0}
            onClick={() =>
              downloadCsv(
                "departments",
                filtered.map((i) => ({ name: i.name, enabled: i.enabled ? "Yes" : "No" })),
                [{ key: "name", header: "Department" }, { key: "enabled", header: "Enabled" }],
              )
            }
            className="h-10 rounded-lg"
          >
            <Download className="mr-1.5 h-4 w-4" />
            Export
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border bg-accent/10 px-5 py-2.5 text-xs font-medium text-foreground">
          <span className="inline-flex items-center gap-2">
            <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-bold text-primary-foreground">{filtered.length}</span>
            <span className="uppercase tracking-[0.14em] text-muted-foreground">Total {filtered.length === 1 ? "row" : "rows"}</span>
          </span>
        </div>
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="bg-secondary/60 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <tr>
                <th className="px-5 py-3">Department</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((i) => (
                <tr key={i.id} className="hover:bg-secondary/30">
                  <td className="px-5 py-3 font-medium text-foreground">
                    <span className="inline-flex items-center gap-2">
                      <Network className="h-4 w-4 text-muted-foreground" />
                      {i.name}
                    </span>
                  </td>
                  <td className="px-5 py-3">
                    <EditSwitch
                      checked={i.enabled}
                      aria-label={`${i.name} enabled`}
                      onCheckedChange={(v) =>
                        toggleMut.mutate(
                          { id: i.id, enabled: v },
                          {
                            onSuccess: () => toast.success(v ? "Enabled" : "Disabled"),
                            onError: (e) => toast.error(errorText(e, "Update failed")),
                          },
                        )
                      }
                    />
                  </td>
                  <td className="px-5 py-3 text-right">
                    <MasterRowActions name={i.name} record={i} viewTitle="Department details" onEdit={() => setEditing(i)} onDelete={() => setDeleting(i)} />
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-5 py-12 text-center text-sm text-muted-foreground">No departments found.</td>
                </tr>
              )}
            </tbody>
          </table>
          <DataPagination {...pg} />
        </div>
      </div>

      <MasterFormDialog
        open={addOpen || !!editing}
        onOpenChange={(o) => {
          if (o) return;
          setAddOpen(false);
          setEditing(null);
        }}
        noun="department"
        editing={!!editing}
        initial={{ name: editing?.name ?? "", enabled: editing?.enabled ?? true, head_candidate_id: editing?.head_candidate_id ?? null }}
        description="Departments group designations and employees across the org."
        name={{ placeholder: "e.g. Operations" }}
        extra={({ values, set }) => (
          <FormField label="Department head" optional>
            <EmployeePicker value={values.head_candidate_id ?? ""} onChange={(id) => set({ head_candidate_id: id || null })} activeOnly placeholder="Select department head" />
          </FormField>
        )}
        onSubmit={async (p) => {
          try {
            if (editing) await updateMut.mutateAsync({ id: editing.id, p });
            else await addMut.mutateAsync(p);
            toast.success(editing ? "Department updated" : "Department added");
            return null;
          } catch (e) {
            return errorText(e, editing ? "Could not update department" : "Could not add department");
          }
        }}
      />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete department?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && <span className="font-semibold text-foreground">{deleting.name}</span>}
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
                  toast.success("Department deleted");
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
