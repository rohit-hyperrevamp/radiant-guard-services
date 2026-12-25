import { matchesSearch, rankBySearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { useMemo, useState } from "react";
import { Coins, Lock, Plus, Search } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { toast } from "sonner";
import { MasterFormDialog, MasterRowActions } from "@/components/MasterFormDialog";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/deduction-type-manager")({
  component: DeductionTypeManagerPage,
});

type DType = { id: string; name: string; code: string; is_active: boolean; sort_order: number };

const QK = ["admin", "deduction-types"] as const;

/** Payroll posting finds these by code (payroll-process pickDeductionTypeId) — same list as the DB guard. */
const SYSTEM_CODES = new Set([
  "epf_employee", "esi_employee", "professional_tax", "lwf_employee", "welfare_fund",
  "uniform", "gpaip", "recruitment_fee", "salary_advance", "general_deduction", "miscellaneous",
]);
const codeLocked = (t: DType, uses: number) => SYSTEM_CODES.has(t.code) || uses > 0;

function slugify(s: string) {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function DeductionTypeManagerPage() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery({
    queryKey: QK,
    queryFn: async (): Promise<DType[]> => {
      const { data, error } = await supabase
        .from("deduction_types" as never)
        .select("id,name,code,is_active,sort_order")
        .order("sort_order");
      if (error) throw error;
      return (data as unknown) as DType[];
    },
  });

  const usageQ = useQuery({
    queryKey: [...QK, "usage"],
    queryFn: async (): Promise<Map<string, number>> => {
      const { data, error } = await supabase.rpc("deduction_type_usage" as never);
      if (error) throw error;
      return new Map(((data ?? []) as { deduction_type_id: string; uses: number }[]).map((r) => [r.deduction_type_id, Number(r.uses)]));
    },
  });
  const usesOf = (id: string) => usageQ.data?.get(id) ?? 0;
  const inv = () => qc.invalidateQueries({ queryKey: ["admin", "deduction-types"] });

  const addMut = useMutation({
    mutationFn: async (p: { name: string; code: string; is_active: boolean }) => {
      const { error } = await supabase.from("deduction_types" as never).insert(p as never);
      if (error) throw error;
      void logActivity({ module: "Deduction Type Manager", action: "create", entityType: "deduction_types", entityLabel: p.name });
    },
    onSuccess: inv,
  });
  const updateMut = useMutation({
    mutationFn: async ({ id, p }: { id: string; p: Partial<DType> }) => {
      const { error } = await supabase.from("deduction_types" as never).update(p as never).eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Deduction Type Manager", action: "update", entityType: "deduction_types", entityId: id });
    },
    onSuccess: inv,
  });
  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("deduction_types" as never).delete().eq("id", id);
      if (error) throw error;
      void logActivity({ module: "Deduction Type Manager", action: "delete", entityType: "deduction_types", entityId: id });
    },
    onSuccess: inv,
  });

  const [q, setQ] = useSessionState("admin.deduction-type-manager:q", "");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<DType | null>(null);
  const [deleting, setDeleting] = useState<DType | null>(null);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return items;
    return rankBySearch(items, s, (i) => [i.name, i.code]);
  }, [items, q]);

  const pg = usePagination(filtered);

  return (
    <div>
      <PageHeader
        title="Deduction Types"
        description="Catalog of deduction categories used when recording employee deductions."
        crumbs={[{ label: "Control Center", to: "/admin/control-center" }, { label: "Deduction Types" }]}
      />
      <div className="mobile-directory-toolbar mobile-glass-surface mb-3 flex flex-col gap-2 rounded-xl border border-border/60 bg-card/70 p-2 sm:mb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:rounded-2xl sm:p-2.5">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="h-10 rounded-xl border-transparent bg-card/80 pl-9 shadow-sm focus-visible:border-accent/30" />
        </div>
        <Button onClick={() => setAddOpen(true)} className="h-10 rounded-lg bg-primary font-semibold text-primary-foreground hover:bg-primary/90">
          <Plus className="mr-1.5 h-4 w-4" /> Add Deduction Type
        </Button>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <table className="ios-table w-full text-sm">
          <thead className="bg-secondary/60 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            <tr>
              <th className="px-5 py-3">Name</th>
              <th className="px-5 py-3">Code</th>
              <th className="px-5 py-3 text-right">Used on</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3 text-right" data-col="actions">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pg.pageRows.map((i) => (
              <tr key={i.id} className="hover:bg-secondary/30">
                <td className="px-5 py-3 font-medium"><span className="inline-flex items-center gap-2"><Coins className="h-4 w-4 text-muted-foreground" />{i.name}</span></td>
                <td data-label="Code" className="px-5 py-3 font-mono text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    {i.code}
                    {SYSTEM_CODES.has(i.code) && <span title="Used by payroll — code is fixed"><Lock className="h-3 w-3" /></span>}
                  </span>
                </td>
                <td data-label="Used on" className="px-5 py-3 text-right tabular-nums text-muted-foreground">
                  {usageQ.data ? (usesOf(i.id) ? `${usesOf(i.id).toLocaleString("en-IN")} deductions` : "Not used") : "…"}
                </td>
                <td className="px-5 py-3">
                  <Switch aria-label={`${i.name} active`} checked={i.is_active} onCheckedChange={(v) => updateMut.mutate({ id: i.id, p: { is_active: v } }, { onSuccess: () => toast.success(v ? "Active" : "Inactive") })} />
                </td>
                <td className="px-5 py-3 text-right">
                  <MasterRowActions name={i.name} record={i} viewTitle="Deduction Type details" onEdit={() => setEditing(i)} onDelete={() => setDeleting(i)} />
                </td>
              </tr>
            ))}
            {filtered.length === 0 && <tr><td colSpan={5} className="px-5 py-12 text-center text-sm text-muted-foreground">No deduction types.</td></tr>}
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
        noun="deduction type"
        editing={!!editing}
        initial={{ name: editing?.name ?? "", code: editing?.code ?? "", enabled: editing?.is_active ?? true }}
        description="Used as the Deduction Type dropdown on each employee deduction."
        name={{ placeholder: "e.g. Security Deposit" }}
        code={{ placeholder: "security_deposit", follow: slugify, clean: slugify,
          locked: editing && codeLocked(editing, usesOf(editing.id))
            ? "The code is fixed because payroll or existing deductions use it. You can still rename the type."
            : undefined, }}
        enabled={{ label: "Active", hint: "Off = hidden from the dropdown; old deductions keep it." }}
        onSubmit={async (v) => {
          const p = { name: v.name.trim(), code: v.code.trim(), is_active: v.enabled };
          try {
            if (editing) await updateMut.mutateAsync({ id: editing.id, p });
            else await addMut.mutateAsync(p);
            toast.success(editing ? "Deduction type updated" : "Deduction type added");
            return null;
          } catch (e) {
            return errorText(e, "Could not save the deduction type");
          }
        }}
      />
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleting && codeLocked(deleting, usesOf(deleting.id)) ? "This type can't be deleted" : "Delete deduction type?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && SYSTEM_CODES.has(deleting.code)
                ? `“${deleting.name}” is used by payroll. Switch it off instead if you no longer want it in the list.`
                : deleting && usesOf(deleting.id) > 0
                  ? `“${deleting.name}” is used on ${usesOf(deleting.id).toLocaleString("en-IN")} deductions. Switch it off instead — it leaves the dropdown and old deductions keep their type.`
                  : <>“{deleting?.name}” is not used anywhere. Delete it?</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{deleting && codeLocked(deleting, usesOf(deleting.id)) ? "Close" : "Cancel"}</AlertDialogCancel>
            {deleting && codeLocked(deleting, usesOf(deleting.id)) ? (
              deleting.is_active && (
                <AlertDialogAction
                  onClick={() => {
                    updateMut.mutate({ id: deleting.id, p: { is_active: false } }, { onSuccess: () => toast.success("Switched off") });
                    setDeleting(null);
                  }}
                >Switch off</AlertDialogAction>
              )
            ) : (
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleting) return;
                try { await deleteMut.mutateAsync(deleting.id); toast.success("Deleted"); setDeleting(null); }
                catch (e) { toast.error(errorText(e, "Delete failed")); }
              }}
            >Delete</AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
