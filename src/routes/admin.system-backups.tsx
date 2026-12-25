import { formatDate } from "@/lib/format";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentPermissions } from "@/lib/rbac";
import { logActivity } from "@/lib/activity-log";

export const Route = createFileRoute("/admin/system-backups")({
  head: () => ({
    meta: [
      { title: "System Backups | Radiant Guard Services" },
      { name: "description", content: "Take full system backups and restore the whole system to a saved point." },
      { property: "og:title", content: "System Backups | Radiant Guard Services" },
      { property: "og:description", content: "Take full system backups and restore the whole system to a saved point." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SystemBackups,
});

type Snap = { id: string; label: string; created_at: string; restored_at: string | null; table_count: number };

/** Word the user must type before a whole-system restore is allowed. */
const RESET_CONFIRM_WORD = "RESET";

function SystemBackups() {
  const { isSuperAdmin } = useCurrentPermissions();
  const qc = useQueryClient();
  const [label, setLabel] = useState("");
  const [pending, setPending] = useState<Snap | null>(null);
  const [typed, setTyped] = useState("");
  const list = useQuery({
    queryKey: ["system-snapshots"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("system_snapshots" as never)
        .select("id,label,created_at,restored_at,table_count")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as Snap[];
    },
  });
  const create = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("create_system_snapshot" as never, { _label: label } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Backup saved");
      void logActivity({ module: "System Backups", action: "create", description: `Backup ${label}` } as never);
      setLabel("");
      void qc.invalidateQueries({ queryKey: ["system-snapshots"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const restore = useMutation({
    mutationFn: async (s: Snap) => {
      const { error } = await supabase.rpc("restore_system_snapshot" as never, { _id: s.id } as never);
      if (error) throw error;
      return s;
    },
    onSuccess: (s) => {
      setPending(null);
      toast.success(`Restored to "${s.label}". Reloading…`);
      setTimeout(() => window.location.reload(), 1200);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!isSuperAdmin) return <p className="p-6 text-muted-foreground">Only Super Admin can use backups.</p>;

  return (
    <div className="space-y-4">
      <PageHeader
        title="System Backups"
        description="Save the whole system and restore it to a saved point."
        crumbs={[{ label: "Control Center", to: "/admin/control-center" } as never, { label: "System Backups" }]}
      />
      <div className="flex gap-2 rounded-xl border border-border bg-card p-4">
        <Input aria-label="Backup name" placeholder="Backup name" value={label} onChange={(e) => setLabel(e.target.value)} />
        <Button disabled={create.isPending || !label.trim()} onClick={() => create.mutate()}>
          {create.isPending ? "Saving… (a few minutes)" : "Take backup now"}
        </Button>
      </div>
      <div className="space-y-2">
        {list.isLoading && <p className="text-sm text-muted-foreground">Loading backups…</p>}
        {list.isError && (
          <p role="alert" className="text-sm text-destructive">
            Could not load backups. Refresh the page to try again.
          </p>
        )}
        {list.isSuccess && list.data.length === 0 && (
          <p className="text-sm text-muted-foreground">No backups yet. Take one before making large changes.</p>
        )}
        {(list.data ?? []).map((s) => (
          <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-4">
            <div>
              <div className="font-medium text-foreground">{s.label}</div>
              <div className="text-sm text-muted-foreground">
                Saved {formatDate(s.created_at, true)}
                {s.restored_at ? ` · last restored ${formatDate(s.restored_at, true)}` : ""}
              </div>
            </div>
            <Button
              variant="destructive"
              disabled={restore.isPending}
              onClick={() => {
                setTyped("");
                setPending(s);
              }}
            >
              {restore.isPending && restore.variables?.id === s.id ? "Restoring…" : "Restore to this point"}
            </Button>
          </div>
        ))}
      </div>

      <AlertDialog open={!!pending} onOpenChange={(o) => { if (!o && !restore.isPending) setPending(null); }}>
        <AlertDialogContent className="sm:max-w-md" data-no-confirm="true">
          <AlertDialogHeader>
            <AlertDialogTitle>Restore the whole system?</AlertDialogTitle>
            <AlertDialogDescription>
              Everything will be put back to <span className="font-semibold text-foreground">“{pending?.label}”</span>
              {pending ? ` (saved ${formatDate(pending.created_at, true)})` : ""}. All data entered after that
              point will be permanently lost for every user.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="reset-confirm" className="text-sm">
              Type <span className="font-mono font-semibold">{RESET_CONFIRM_WORD}</span> to confirm
            </Label>
            <Input
              id="reset-confirm"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={RESET_CONFIRM_WORD}
              className="font-mono"
            />
          </div>
          <AlertDialogFooter className="gap-2 sm:gap-2">
            <AlertDialogCancel className="mt-0" disabled={restore.isPending}>
              Cancel
            </AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={typed.trim() !== RESET_CONFIRM_WORD || restore.isPending || !pending}
              onClick={() => pending && restore.mutate(pending)}
            >
              {restore.isPending ? "Restoring…" : "Restore system"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
