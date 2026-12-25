import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { TrendingUp, Plus, Search } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateReference } from "@/lib/reference-data";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { toast } from "sonner";
import { MasterFormDialog, MasterRowActions } from "@/components/MasterFormDialog";
import { PageHeader } from "@/components/PageHeader";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/addition-type-manager")({
  component: AdditionTypeManagerPage,
});

type AType = { id: string; name: string; code: string; is_active: boolean; sort_order: number };

const QK = ["admin", "addition-types"] as const;

function slugify(s: string) {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function AdditionTypeManagerPage() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<AType[]> => {
      const { data, error } = await supabase
        .from("addition_types" as never)
        .select("id,name,code,is_active,sort_order")
        .order("sort_order");
      if (error) throw error;
      return (data as unknown) as AType[];
    },
  });

  const inv = () => {
    invalidateReference(qc, "additionTypes");
    return qc.invalidateQueries({ queryKey: QK });
  };

  const addMut = useMutation({
    mutationFn: async (p: { name: string; code: string; is_active: boolean }) => {
      const { error } = await supabase.from("addition_types" as never).insert(p as never);
      if (error) throw error;
      void logActivity({ module: "Addition Type Manager", action: "create", entityType: "addition_types", entityLabel: p.name });
    },
    onSuccess: inv,
  });
  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Partial<AType> }) => {
      const { error } = await supabase.from("addition_types" as never).update(p as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Addition Type Manager", action: "update", entityType: "addition_types", entityId: id });
    },
    onSuccess: inv,
  });
  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("addition_types" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Addition Type Manager", action: "delete", entityType: "addition_types", entityId: id });
    },
    onSuccess: inv,
  });

  const [q, setQ] = useSessionState("admin.addition-type-manager:q", "");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<AType | null>(null);
  const [deleting, setDeleting] = useState<AType | null>(null);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return items;
    return rankBySearch(items, s, (i) => [i.name, i.code]);
  }, [items, q]);

  const pg = usePagination(filtered);

  return (
    <div>
      <PageHeader
        title="Addition Types"
        description="Catalog of addition categories used when recording employee additions."
        crumbs={[{ label: "Control Center", to: "/admin/control-center" }, { label: "Addition Types" }]}
      />
      <div className="mobile-directory-toolbar mobile-glass-surface mb-3 flex flex-col gap-2 rounded-xl border border-border/60 bg-card/70 p-2 sm:mb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:rounded-2xl sm:p-2.5">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-10 rounded-xl border-transparent bg-card/80 pl-9 shadow-sm focus-visible:border-accent/30" />
        </div>
        <Button onClick={() => setAddOpen(true)} className="h-10 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/90">
          <Plus className="mr-1.5 h-4 w-4" /> Add Addition Type
        </Button>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <table className="ios-table w-full text-sm">
          <thead className="bg-secondary/60 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            <tr>
              <th className="px-5 py-3">Name</th>
              <th className="px-5 py-3">Code</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3 text-right" data-col="actions">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pg.pageRows.map((i) => (
              <tr key={i.id} className="hover:bg-secondary/30">
                <td className="px-5 py-3 font-medium"><span className="inline-flex items-center gap-2"><TrendingUp className="h-4 w-4 text-muted-foreground" />{i.name}</span></td>
                <td className="px-5 py-3 font-mono text-xs text-muted-foreground">{i.code}</td>
                <td className="px-5 py-3">
                  <Switch aria-label={`${i.name} active`} checked={i.is_active} onCheckedChange={(v) => updateMut.mutate({ id: i.id, p: { is_active: v } }, { onSuccess: () => toast.success(v ? "Active" : "Inactive") })} />
                </td>
                <td className="px-5 py-3 text-right">
                  <MasterRowActions name={i.name} record={i} viewTitle="Addition Type details" onEdit={() => setEditing(i)} onDelete={() => setDeleting(i)} />
                </td>
              </tr>
            ))}
            {filtered.length === 0 && <tr><td colSpan={4} className="px-5 py-12 text-center text-sm text-muted-foreground">No addition types.</td></tr>}
          </tbody>
        </table>
        <DataPagination {...pg} />
      </div>

      <MasterFormDialog
        open={addOpen || !!editing}
        onOpenChange={(o) => {
          if (o) return;
          setAddOpen(false);
          setEditing(null);
        }}
        noun="addition type"
        editing={!!editing}
        initial={{ name: editing?.name ?? "", code: editing?.code ?? "", enabled: editing?.is_active ?? true }}
        description="Used as the Addition Type dropdown on each employee addition."
        name={{ placeholder: "e.g. Performance Bonus" }}
        code={{ placeholder: "performance_bonus", follow: slugify, }}
        enabled={{ label: "Active", hint: "Show in dropdowns" }}
        onSubmit={async (v) => {
          const p = { name: v.name.trim(), code: v.code.trim(), is_active: v.enabled };
          try {
            if (editing) await updateMut.mutateAsync({ id: editing.id, p });
            else await addMut.mutateAsync(p);
            toast.success(editing ? "Addition type updated" : "Addition type added");
            return null;
          } catch (e) {
            return errorText(e, "Could not save the addition type");
          }
        }}
      />
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete addition type?</AlertDialogTitle>
            <AlertDialogDescription>{deleting?.name}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleting) return;
                try { await deleteMut.mutateAsync(deleting.id); toast.success("Deleted"); setDeleting(null); }
                catch (e) { toast.error(errorText(e, "Delete failed")); }
              }}
            >Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
