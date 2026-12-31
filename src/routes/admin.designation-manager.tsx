import { EditButton, EditSwitch } from "@/components/EditControls";
import { rankBySearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useDeferredValue, useMemo, useState } from "react";
import { BadgeCheck, Download, Plus, Search } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateReference } from "@/lib/reference-data";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { MasterFormDialog, MasterRowActions } from "@/components/MasterFormDialog";
import { FormToggle } from "@/components/FormField";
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

export const Route = createFileRoute("/admin/designation-manager")({
  component: DesignationManagerPage,
});

type Designation = {
  id: string;
  name: string;
  code: string;
  enabled: boolean;
  billable: boolean;
};

const QK = ["admin", "designations"] as const;

function rowToItem(r: Record<string, unknown>): Designation {
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    code: String(r.code ?? ""),
    enabled: Boolean(r.enabled ?? true),
    billable: Boolean(r.billable ?? false),
  };
}

function useDesignations() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<Designation[]> => {
      const { data, error } = await supabase
        .from("designations" as never)
        .select("id,name,code,enabled,billable")
        .order("name", { ascending: true })
        .limit(2000);
      if (error) throw error;
      return ((data as unknown) as Record<string, unknown>[]).map(rowToItem);
    },
  });

  const invalidate = () => {
    invalidateReference(qc, "designations");
    return qc.invalidateQueries({ queryKey: QK });
  };
  type Payload = Omit<Designation, "id">;
  const toRow = (p: Payload) => ({
    name: p.name.trim(),
    code: p.code.trim(),
    enabled: p.enabled,
    billable: p.billable,
  });

  const addMut = useMutation({
    mutationFn: async (p: Payload) => {
      if (!p.name.trim()) throw new Error("Name is required");
      const { error } = await supabase.from("designations" as never).insert(toRow(p) as never);
      if (error) throw error;
    void logActivity({ module: "Designation Manager", action: "create", entityType: "designations", entityLabel: String((p as Record<string, unknown>).name ?? ""), details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });

  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Payload }) => {
      const { error } = await supabase
        .from("designations" as never)
        .update(toRow(p) as never)
        .eq("id", id);
      if (error) throw error;
    void logActivity({ module: "Designation Manager", action: "update", entityType: "designations", entityId: id, entityLabel: String((p as Record<string, unknown>).name ?? ""), details: p as Record<string, unknown> });
    },
    onSuccess: invalidate,
  });

  const toggleMut = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { error } = await supabase
        .from("designations" as never)
        .update({ enabled } as never)
        .eq("id", id);
      if (error) throw error;
    void logActivity({ module: "Designation Manager", action: enabled ? "enable" : "disable", entityType: "designations", entityId: id, details: { enabled } });
    },
    onSuccess: invalidate,
  });

  const billableMut = useMutation({
    mutationFn: async ({ id, billable }: { id: string; billable: boolean }) => {
      const { error } = await supabase
        .from("designations" as never)
        .update({ billable } as never)
        .eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Designation Manager", action: "update", entityType: "designations", entityId: id, details: { billable } });
    },
    onSuccess: invalidate,
  });

  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("designations" as never).delete().eq("id", id);
      if (error) throw error;
    void logActivity({ module: "Designation Manager", action: "delete", entityType: "designations", entityId: id });
    },
    onSuccess: invalidate,
  });

  return { items, addMut, updateMut, toggleMut, billableMut, deleteMut };
}

function DesignationManagerPage() {
  const { items, addMut, updateMut, toggleMut, billableMut, deleteMut } = useDesignations();
  const [query, setQuery] = useSessionState("admin.designation-manager:query", "");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<Designation | null>(null);
  const [deleting, setDeleting] = useState<Designation | null>(null);

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return items;
    return rankBySearch(items, q, (i) => [i.name, i.code]);
  }, [items, deferredQuery]);

  const pg = usePagination(filtered);

  return (
    <div>
      <PageHeader
        title="Designations"
        description="Manage employee designations used across rosters and payroll."
        crumbs={[
          { label: "Control Center", to: "/admin/control-center" },
          { label: "Designations" },
        ]}
      />

      <div className="mobile-directory-toolbar mobile-glass-surface mb-3 flex flex-col gap-2 rounded-xl border border-border/60 bg-card/70 p-2 sm:mb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:rounded-2xl sm:p-2.5">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search designation…"
            className="h-10 rounded-xl border-transparent bg-card/80 pl-9 shadow-sm focus-visible:border-accent/30"
          />
        </div>
        <div className="flex gap-2">
          <EditButton
            onClick={() => setAddOpen(true)}
            className="h-10 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Add New Designation
          </EditButton>
          <Button
            variant="outline"
            disabled={filtered.length === 0}
            onClick={() =>
              downloadCsv(
                "designations",
                filtered.map((i) => ({
                  name: i.name,
                  code: i.code,
                  enabled: i.enabled ? "Yes" : "No",
                  billable: i.billable ? "Yes" : "No",
                })),
                [
                  { key: "name", header: "Name" },
                  { key: "code", header: "Code" },
                  { key: "enabled", header: "Enabled" },
                  { key: "billable", header: "Billable" },
                ],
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
          <span className="inline-flex items-center gap-2"><span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-bold text-primary-foreground">{filtered.length}</span><span className="uppercase tracking-[0.14em] text-muted-foreground">Total {filtered.length === 1 ? "row" : "rows"}</span></span>
        </div>
        <div className="overflow-x-clip">
          <table className="ios-table w-full text-sm">
            <thead className="bg-secondary/60 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <tr>
                <th className="px-5 py-3">Name</th>
                <th className="px-5 py-3">Code</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Billable</th>
                <th className="px-5 py-3 text-right" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((i) => (
                <tr key={i.id} className="hover:bg-secondary/30">
                  <td className="px-5 py-3 font-medium text-foreground">
                    <span className="inline-flex items-center gap-2">
                      <BadgeCheck className="h-4 w-4 text-muted-foreground" />
                      {i.name}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-foreground/90">{i.code || "—"}</td>
                  <td className="px-5 py-3">
                    <EditSwitch
                      checked={i.enabled}
                      aria-label={`${i.name} enabled`}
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
                  <td className="px-5 py-3">
                    <EditSwitch
                      checked={i.billable}
                      aria-label={`${i.name} billable`}
                      onCheckedChange={(v) =>
                        billableMut.mutate(
                          { id: i.id, billable: v },
                          {
                            onSuccess: () => toast.success(v ? "Marked billable" : "Marked non-billable"),
                            onError: (e) =>
                              toast.error(errorText(e, "Update failed")),
                          },
                        )
                      }
                    />
                  </td>
                  <td className="px-5 py-3 text-right">
                    <MasterRowActions name={i.name} record={i} viewTitle="Designation details" onEdit={() => setEditing(i)} onDelete={() => setDeleting(i)} />
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    No designations found.
                  </td>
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
        noun="designation"
        editing={!!editing}
        initial={{ name: editing?.name ?? "", code: editing?.code ?? "", enabled: editing?.enabled ?? true, billable: editing?.billable ?? false }}
        description="Used as a dropdown across HR and roster flows."
        name={{ placeholder: "e.g. Security Guard" }}
        code={{ optional: true, placeholder: "e.g. SG" }}
        extra={({ values, set }) => (
          <FormToggle label="Billable" hint="Include in client billing" checked={values.billable} onChange={(billable) => set({ billable })} />
        )}
        onSubmit={async (p) => {
          try {
            if (editing) await updateMut.mutateAsync({ id: editing.id, p });
            else await addMut.mutateAsync(p);
            toast.success(editing ? "Designation updated" : "Designation added");
            return null;
          } catch (e) {
            return errorText(e, editing ? "Could not update designation" : "Could not add designation");
          }
        }}
      />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete designation?</AlertDialogTitle>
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
                  toast.success("Designation deleted");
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
