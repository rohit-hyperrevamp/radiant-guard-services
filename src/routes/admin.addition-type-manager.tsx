import { matchesSearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useMemo, useState } from "react";
import { TrendingUp, Edit2, Plus, Search, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateReference } from "@/lib/reference-data";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useSessionState } from "@/lib/use-session-state";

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
    return items.filter((i) => matchesSearch(s, [i.name, i.code]));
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
                  <Switch checked={i.is_active} onCheckedChange={(v) => updateMut.mutate({ id: i.id, p: { is_active: v } }, { onSuccess: () => toast.success(v ? "Active" : "Inactive") })} />
                </td>
                <td className="px-5 py-3 text-right">
                  <div className="inline-flex gap-1">
                    <RecordViewButton
                      record={i}
                      title="Addition Type details"
                      onEdit={() => setEditing(i)}
                    />
                    <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => setEditing(i)}><Edit2 className="h-4 w-4" /></Button>
                    <Button size="sm" variant="ghost" className="h-8 w-8 p-0 hover:text-destructive" onClick={() => setDeleting(i)}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && <tr><td colSpan={4} className="px-5 py-12 text-center text-sm text-muted-foreground">No addition types.</td></tr>}
          </tbody>
        </table>
        <DataPagination {...pg} />
      </div>

      <FormDialog
        open={addOpen} onOpenChange={setAddOpen} title="Add Addition Type"
        onSubmit={async (p) => {
          try { await addMut.mutateAsync(p); toast.success("Added"); return null; }
          catch (e) { return e instanceof Error ? e.message : "Failed"; }
        }}
      />
      <FormDialog
        open={!!editing} initial={editing} onOpenChange={(o) => !o && setEditing(null)} title="Edit Addition Type"
        onSubmit={async (p) => {
          if (!editing) return null;
          try { await updateMut.mutateAsync({ id: editing.id, p }); toast.success("Updated"); setEditing(null); return null; }
          catch (e) { return e instanceof Error ? e.message : "Failed"; }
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
                catch (e) { toast.error(e instanceof Error ? e.message : "Delete failed"); }
              }}
            >Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function FormDialog({ open, onOpenChange, title, initial, onSubmit }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string;
  initial?: AType | null;
  onSubmit: (p: { name: string; code: string; is_active: boolean }) => Promise<string | null>;
}) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState(false);
  if (open !== last) {
    setLast(open);
    if (open) {
      setName(initial?.name ?? "");
      setCode(initial?.code ?? "");
      setActive(initial?.is_active ?? true);
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Used as the Addition Type dropdown on each employee addition.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => { setName(e.target.value); if (!initial) setCode(slugify(e.target.value)); }} placeholder="e.g. Performance Bonus" />
          </div>
          <div className="grid gap-2">
            <Label>Code</Label>
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="performance_bonus" />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
            <div className="text-sm font-medium">Active</div>
            <Switch checked={active} onCheckedChange={setActive} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button disabled={saving || !name.trim() || !code.trim()} onClick={async () => {
            setSaving(true);
            const err = await onSubmit({ name: name.trim(), code: code.trim(), is_active: active });
            setSaving(false);
            if (err) toast.error(err); else onOpenChange(false);
          }}>{saving ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
