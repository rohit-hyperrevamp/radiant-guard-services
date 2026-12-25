import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { LongText } from "@/components/LongText";
import { MasterFormDialog, MasterRowActions } from "@/components/MasterFormDialog";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";
import { errorText } from "@/lib/form-copy";
import { confirmAction } from "@/components/ConfirmProvider";

export const Route = createFileRoute("/admin/case-type-manager")({
  head: () => ({
    meta: [
      { title: "Case Types | Radiant Guard Services" },
      { name: "description", content: "Manage the categories used to log legal cases in Case Desk." },
      { property: "og:title", content: "Case Types | Radiant Guard Services" },
      { property: "og:description", content: "Manage the categories used to log legal cases in Case Desk." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CaseTypes,
});

type T = { id: string; name: string; description: string; is_active: boolean; sort_order: number };
const db = supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any

function CaseTypes() {
  const qc = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<T | null>(null);
  const q = useQuery({
    queryKey: ["legal-case-types"],
    queryFn: async () => {
      const { data, error } = await db.from("legal_case_types").select("*").order("sort_order").order("name");
      if (error) throw error;
      return (data ?? []) as T[];
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["legal-case-types"] });

  const save = async (v: { name: string; description: string; enabled: boolean }) => {
    const row = { name: v.name.trim(), description: v.description.trim(), is_active: v.enabled };
    try {
      if (editing) {
        const { error } = await db.from("legal_case_types").update(row).eq("id", editing.id);
        if (error) throw error;
        void logActivity({ module: "Case Types", action: "update", entityType: "case_type", entityId: editing.id, entityLabel: row.name, details: row });
      } else {
        const { data, error } = await db.from("legal_case_types").insert({ ...row, sort_order: 500 }).select("id").single();
        if (error) throw error;
        void logActivity({ module: "Case Types", action: "create", entityType: "case_type", entityId: data?.id, entityLabel: row.name });
      }
    } catch (e) {
      return errorText(e, "Could not save the case type");
    }
    void refresh();
    toast.success(editing ? "Case type updated" : "Case type added");
    return null;
  };
  const toggle = async (t: T, on: boolean) => {
    const { error } = await db.from("legal_case_types").update({ is_active: on }).eq("id", t.id);
    if (error) return toast.error(error.message);
    void logActivity({ module: "Case Types", action: on ? "enable" : "disable", entityType: "case_type", entityId: t.id, entityLabel: t.name, details: { is_active: on } });
    void refresh();
    toast.success(on ? "Enabled" : "Disabled");
  };
  const remove = async (t: T) => {
    if (
      !(await confirmAction({
        title: `Delete "${t.name}"?`,
        description: "Cases using it keep their data but lose the type. Switching it off hides it from new cases instead.",
        confirmText: "Delete type",
        destructive: true,
      }))
    )
      return;
    const { error } = await db.from("legal_case_types").delete().eq("id", t.id);
    if (error) return toast.error(error.message);
    void logActivity({ module: "Case Types", action: "delete", entityType: "case_type", entityId: t.id, entityLabel: t.name });
    refresh();
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Case Types" description="Categories shown when logging a case." crumbs={[{ label: "Control Center", to: "/admin/control-center" }, { label: "Case Types" }]} />
      <div className="flex justify-end">
        <Button onClick={() => setAddOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> Add case type</Button>
      </div>
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <table className="ios-table w-full text-sm">
          <thead className="bg-secondary/60 text-left text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            <tr>
              <th className="px-5 py-3">Name</th>
              <th className="px-5 py-3">Description</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3 text-right" data-col="actions">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {(q.data ?? []).map((t) => (
              <tr key={t.id} className="hover:bg-secondary/30">
                <td data-label="Name" className="px-5 py-3 font-medium text-foreground">{t.name}</td>
                <td data-label="Description" className="px-5 py-3 text-foreground/90"><LongText text={t.description} title="Description" /></td>
                <td data-label="Status" className="px-5 py-3">
                  <Switch aria-label={`${t.name} enabled`} checked={t.is_active} onCheckedChange={(on) => void toggle(t, on)} />
                </td>
                <td data-label="Actions" data-col="actions" className="px-5 py-3 text-right">
                  <MasterRowActions name={t.name} record={t} viewTitle="Case type details" onEdit={() => setEditing(t)} onDelete={() => void remove(t)} />
                </td>
              </tr>
            ))}
            {q.data?.length === 0 && (
              <tr><td colSpan={4} className="px-5 py-12 text-center text-sm text-muted-foreground">No case types yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <MasterFormDialog
        open={addOpen || !!editing}
        onOpenChange={(o) => {
          if (o) return;
          setAddOpen(false);
          setEditing(null);
        }}
        noun="case type"
        editing={!!editing}
        initial={{ name: editing?.name ?? "", description: editing?.description ?? "", enabled: editing?.is_active ?? true }}
        description="Shown when logging a case in Case Desk."
        name={{ placeholder: "e.g. Labour court" }}
        details={{ placeholder: "Short description" }}
        onSubmit={save}
      />
    </div>
  );
}
