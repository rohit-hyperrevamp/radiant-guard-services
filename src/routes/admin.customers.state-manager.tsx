import { matchesSearch } from "@/lib/search-match";
import { createFileRoute } from "@tanstack/react-router";
import { RecordViewButton } from "@/components/RecordViewButton";
import { useDeferredValue, useMemo, useState } from "react";
import { Download, Edit2, Link2, MapPin, Plus } from "lucide-react";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { DeleteGuardButton } from "@/components/DeleteGuardButton";
import { csvJoin, downloadCsv } from "@/lib/csv-export";
import { toast } from "sonner";
import { confirmAction } from "@/components/ConfirmProvider";
import { logActivity } from "@/lib/activity-log";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { DataPagination, usePagination } from "@/components/DataPagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Badge } from "@/components/ui/badge";
import { useBranches, useStates, type State } from "@/lib/admin-data";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/customers/state-manager")({
  head: () => ({
    meta: [
      { title: "State Manager | Radiant Guard Services" },
      { name: "description", content: "Manage service states and branch mappings." },
      { property: "og:title", content: "State Manager | Radiant Guard Services" },
      { property: "og:description", content: "Manage service states and branch mappings." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: StateManagerPage,
});

type StateTab = "all" | "mapped" | "available";

function StateManagerPage() {
  const { states, addState, updateState, deleteState } = useStates();
  const { branches } = useBranches();

  const [query, setQuery] = useSessionState("admin.customers.state-manager:query", "");
  const [statusTab, setStatusTab] = useSessionState<StateTab>("admin.customers.state-manager:status", "all");
  const [addOpen, setAddOpen] = useState(false);
  const [editing, setEditing] = useState<State | null>(null);
  const [deleting, setDeleting] = useState<State | null>(null);

  const mappedStateIds = useMemo(
    () => new Set(branches.map((b) => b.stateId)),
    [branches],
  );

  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const sorted = [...states]
      .sort((a, b) => a.name.localeCompare(b.name))
      .filter((s) =>
        statusTab === "all" ? true : statusTab === "mapped" ? mappedStateIds.has(s.id) : !mappedStateIds.has(s.id),
      );
    if (!deferredQuery.trim()) return sorted;
    const q = deferredQuery.trim().toLowerCase();
    return sorted.filter((s) => matchesSearch(q, [s.name]));
  }, [states, deferredQuery, statusTab, mappedStateIds]);

  const mappedCount = states.filter((s) => mappedStateIds.has(s.id)).length;
  const pg = usePagination(filtered);

  const exportStates = () =>
    downloadCsv(
      "states",
      states.map((s) => ({
        state: s.name,
        mappedToBranch: mappedStateIds.has(s.id) ? "Yes" : "No",
        branchCodes: csvJoin(
          branches
            .filter((b) => b.stateId === s.id)
            .map((b) => b.code),
        ),
        branchNames: csvJoin(
          branches
            .filter((b) => b.stateId === s.id)
            .map((b) => b.name || b.code),
        ),
      })),
      [
        { key: "state", header: "State" },
        { key: "mappedToBranch", header: "Mapped to branch" },
        { key: "branchCodes", header: "Mapped branch codes" },
        { key: "branchNames", header: "Mapped branch names" },
      ],
    );

  return (
    <div>
      <PageHeader
        title="State Manager"
        eyebrow="Organizations"
        icon={MapPin}
        description="Service states and branch mappings."
        crumbs={[{ label: "Organizations", to: "/admin/customers/customer-manager" }]}
        actions={
          <>
            <Button
              variant="outline"
              className="rounded-full"
              onClick={exportStates}
              disabled={states.length === 0}
            >
              <Download className="mr-1.5 h-4 w-4" />
              Export
            </Button>
            <Button className="rounded-full" onClick={() => setAddOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              Add state
            </Button>
          </>
        }
        kpis={
          <>
            <PageStat label="Total states" value={states.length} icon={MapPin} />
            <PageStat label="Mapped to branches" value={mappedCount} icon={Link2} tone="accent" />
            <PageStat
              label="Available"
              value={states.length - mappedCount}
              icon={Plus}
              tone="success"
            />
          </>
        }
      />

      <RegisterCard
        title="States"
        subtitle={`${states.length.toLocaleString("en-IN")} states · ${mappedCount.toLocaleString("en-IN")} mapped to branches`}
        tabs={
          <RegisterTabs
            label="State status"
            value={statusTab}
            onChange={(v) => setStatusTab(v as StateTab)}
            items={[
              { value: "all", label: "All", count: states.length },
              { value: "mapped", label: "Mapped", count: mappedCount },
              { value: "available", label: "Available", count: states.length - mappedCount },
            ]}
          />
        }
        search={<RegisterSearch value={query} onChange={setQuery} placeholder="Search states…" />}
        count={`${filtered.length.toLocaleString("en-IN")} ${filtered.length === 1 ? "state" : "states"}`}
      >
        <div className="overflow-x-auto">
          <table className="ios-table w-full table-fixed text-sm">
            <thead className="border-b border-border text-left text-[12px] font-medium text-muted-foreground">
              <tr>
                <th className="px-5 py-3.5 font-medium">State</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
                <th className="px-5 py-3.5 text-right font-medium" data-col="actions">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pg.pageRows.map((s) => {
                const mapped = mappedStateIds.has(s.id);
                const branchCount = branches.filter((b) => b.stateId === s.id).length;
                return (
                  <tr key={s.id} className="hover:bg-secondary/70">
                    <td data-label="State" className="px-5 py-3">
                      <RegisterNameCell
                        name={s.name}
                        secondary={mapped ? `${branchCount} ${branchCount === 1 ? "branch" : "branches"}` : "No branch yet"}
                      />
                    </td>
                    <td data-label="Status" className="px-5 py-3">
                      {mapped ? (
                        <Badge className="rounded-full bg-accent/15 font-semibold text-accent hover:bg-accent/20">
                          Mapped
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="rounded-full border-border font-semibold text-muted-foreground"
                        >
                          Available
                        </Badge>
                      )}
                    </td>
                    <td data-label="Actions" className="px-5 py-3 text-right" data-col="actions">
                      <div className="inline-flex items-center gap-1">
                        <RecordViewButton
                          record={s}
                          title="State details"
                          onEdit={() => setEditing(s)}
                        />
                        <RowActionsMenu
                          actions={[{ label: "Edit", icon: Edit2, onClick: () => setEditing(s) }]}
                        />
                        <DeleteGuardButton
                          id={s.id}
                          entityLabel="state"
                          checks={[{ table: "branches", column: "state_id", label: "branches" }]}
                          onDelete={() => setDeleting(s)}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-5 py-12 text-center text-sm text-muted-foreground">
                    No states found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <DataPagination {...pg} />
      </RegisterCard>

      <StateFormDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        title="Add state"
        onSubmit={async (name) => {
          const r = await addState(name);
          if (!r.ok) return r.error;
          void logActivity({ module: "State Manager", action: "create", entityType: "states", entityLabel: name, details: { name } });
          toast.success("State added");
          return null;
        }}
      />

      <StateFormDialog
        open={!!editing}
        initial={editing?.name}
        onOpenChange={(o) => !o && setEditing(null)}
        title="Edit state"
        onSubmit={async (name) => {
          if (!editing) return null;
          const r = await updateState(editing.id, name);
          if (!r.ok) return r.error;
          void logActivity({ module: "State Manager", action: "update", entityType: "states", entityId: editing.id, entityLabel: name, details: { name } });
          toast.success("State updated");
          setEditing(null);
          return null;
        }}
      />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete state?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove <span className="font-semibold text-foreground">{deleting?.name}</span> from the list.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async () => {
                if (!deleting) return;
                try {
                  const _delId = deleting.id;
                  const _delLabel = String((deleting as Record<string, unknown>).name ?? (deleting as Record<string, unknown>).code ?? _delId);
                  await deleteState(_delId);
                  void logActivity({ module: "State Manager", action: "delete", entityType: "states", entityId: _delId, entityLabel: _delLabel });
                  toast.success("State deleted");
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



function StateFormDialog({
  open,
  onOpenChange,
  title,
  initial,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  initial?: string;
  onSubmit: (name: string) => Promise<string | null> | string | null;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Reset when dialog opens
  useMemo(() => {
    if (open) {
      setName(initial ?? "");
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="dialog-responsive state-form-dialog sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            States feed the branch mapping dropdown — each state can be mapped to one branch.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const err = await onSubmit(name);
            if (err) setError(err);
            else {
              setName("");
              if (!initial) onOpenChange(false);
            }
          }}
          className="modern-business-form space-y-3"
        >
          <section className="modern-form-section">
            <Label htmlFor="state-name">State name</Label>
            <Input
              id="state-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              placeholder="e.g. Maharashtra"
              autoFocus
            />
            {error && <p className="text-xs font-medium text-destructive">{error}</p>}
          </section>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="bg-primary text-primary-foreground hover:bg-primary/90">
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
