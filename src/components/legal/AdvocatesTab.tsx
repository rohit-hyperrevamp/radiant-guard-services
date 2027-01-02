import { ReadFailed } from "@/components/ReadFailed";
import { matchesSearch } from "@/lib/search-match";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Plus, Scale } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SearchSelect } from "@/components/SearchSelect";
import { confirmAction } from "@/components/ConfirmProvider";
import { useAdvocateLog, useLegalMasters, LEGAL_MASTERS_KEY, type Advocate } from "@/lib/legal";
import { RegisterCard, RegisterNameCell, RegisterSearch, RegisterTabs } from "@/components/RegisterCard";
import { EmptyHint } from "@/components/legal/EmptyHint";
import { logActivity } from "@/lib/activity-log";

const db = supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any
const d = (v?: string | null) => (v ? format(new Date(v), "dd MMM yyyy") : "—");
const KIND = { in_house: "Our advocate", retainer: "Retainer (third-party)" } as const;

export function AdvocatesTab({
  canEdit,
  kindF,
  onKindF,
  openCaseAdvocates,
}: {
  canEdit: boolean;
  /** all | in_house | retainer | inactive — kept by the page so its tiles can switch it. */
  kindF: string;
  onKindF: (v: string) => void;
  /** Advocate ids on cases that are not closed. */
  openCaseAdvocates: Set<string>;
}) {
  const m = useLegalMasters();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Partial<Advocate> | null>(null);
  const [q, setQ] = useState("");
  const log = useAdvocateLog();
  const [open, setOpen] = useState<string | null>(null);
  const all = m.data?.advocates ?? [];
  const list = all.filter(
    (a) =>
      (kindF === "all" ? true : kindF === "inactive" ? !a.is_active : a.is_active && a.kind === kindF) &&
      matchesSearch(q, [a.name, a.firm, a.phone, a.email, a.bar_council_no]),
  );
  const save = async () => {
    const f = editing!;
    if (!f.name?.trim()) return toast.error("Enter the advocate's name");
    if (!(await confirmAction({ title: f.id ? "Save changes?" : "Add this advocate?", confirmText: "Yes, save" }))) return;
    const payload = {
      name: f.name.trim(),
      kind: f.kind ?? "retainer",
      phone: f.phone?.trim() || null,
      email: f.email?.trim() || null,
      firm: f.firm?.trim() || null,
      bar_council_no: f.bar_council_no?.trim() || null,
      address: f.address?.trim() || null,
      engaged_on: f.engaged_on || null,
      is_active: f.is_active ?? true,
      notes: f.notes ?? "",
    };
    const res = f.id
      ? await db.from("legal_advocates").update(payload).eq("id", f.id)
      : await db.from("legal_advocates").insert(payload);
    if (res.error) return toast.error(res.error.message);
    void logActivity({
      module: "Case Desk",
      action: f.id ? "update" : "create",
      entityType: "legal_advocate",
      entityId: f.id,
      entityLabel: payload.name,
      details: payload,
    });
    toast.success("Advocate saved");
    qc.invalidateQueries({ queryKey: LEGAL_MASTERS_KEY });
    setEditing(null);
  };
  const set = (k: keyof Advocate, v: unknown) => setEditing((p) => ({ ...p, [k]: v }));
  const n = (pred: (a: Advocate) => boolean) => all.filter(pred).length;
  return (
    <>
      <RegisterCard
        title="Advocates & retainers"
        subtitle="Our own advocates and outside retainers, with every case they have handled."
        actions={
          canEdit ? (
            <Button onClick={() => setEditing({ kind: "retainer", is_active: true })}>
              <Plus className="mr-1 h-4 w-4" /> Add advocate
            </Button>
          ) : undefined
        }
        tabs={
          <RegisterTabs
            label="Advocate type"
            value={kindF}
            onChange={onKindF}
            items={[
              { value: "all", label: "All", count: all.length },
              { value: "in_house", label: "Our advocates", count: n((a) => a.is_active && a.kind === "in_house") },
              { value: "retainer", label: "Retainers", count: n((a) => a.is_active && a.kind === "retainer") },
              { value: "inactive", label: "Inactive", count: n((a) => !a.is_active) },
            ]}
          />
        }
        search={<RegisterSearch value={q} onChange={setQ} placeholder="Search advocate, firm, phone, enrolment no.…" className="sm:w-96" />}
        count={`Showing ${list.length} of ${all.length}`}
      >
        {list.map((a) => {
          const used = (log.data ?? []).filter((l) => l.advocate_id === a.id);
          const caseCount = new Set(used.map((l) => l.legal_cases?.case_number ?? l.id)).size;
          const expanded = open === a.id;
          return (
            <div key={a.id} className="border-b border-border last:border-0">
              <button
                type="button"
                data-panel="true"
                aria-expanded={expanded}
                className="flex w-full flex-col gap-2 px-4 py-3 text-left hover:bg-secondary/60 sm:flex-row sm:items-center sm:gap-4 sm:px-5"
                onClick={() => setOpen(expanded ? null : a.id)}
              >
                <div className="min-w-0 flex-1">
                  <RegisterNameCell
                    name={a.name}
                    secondary={[KIND[a.kind], a.firm, a.phone, a.email, a.engaged_on ? `engaged ${d(a.engaged_on)}` : ""]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-12 sm:pl-0">
                  {openCaseAdvocates.has(a.id) && (
                    <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">On open cases</span>
                  )}
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium tabular-nums text-foreground">
                    {caseCount} case{caseCount === 1 ? "" : "s"}
                  </span>
                  {!a.is_active && (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">Inactive</span>
                  )}
                </div>
              </button>
              {expanded && (
                <div className="space-y-1.5 px-4 pb-3 text-xs sm:pl-[68px] sm:pr-5">
                  {(a.bar_council_no || a.address || a.notes) && (
                    <div className="text-muted-foreground">
                      {[a.bar_council_no && `Enrolment ${a.bar_council_no}`, a.address, a.notes].filter(Boolean).join(" · ")}
                    </div>
                  )}
                  {used.map((l) => (
                    <div key={l.id} className="rounded-lg bg-secondary/60 px-2.5 py-1.5">
                      <span className="font-medium text-foreground">{l.legal_cases?.case_number}</span> · {l.legal_cases?.title} ·{" "}
                      {d(l.from_date)} – {l.to_date ? d(l.to_date) : "now"}
                    </div>
                  ))}
                  {used.length === 0 && <div className="text-muted-foreground">Not used on any case yet.</div>}
                  {canEdit && (
                    <Button size="sm" variant="outline" className="mt-1" onClick={() => setEditing(a)}>
                      Edit details
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {m.error && !m.data && <ReadFailed what="The advocates" onRetry={() => void m.refetch()} />}
        {m.isSuccess && list.length === 0 && (
          <EmptyHint
            icon={Scale}
            title={all.length ? "No advocates match" : "No advocates yet"}
            text={
              all.length
                ? "Try another type or search."
                : "Add the advocates and retainer firms you work with — they can then be picked on a case and sign legal notices."
            }
          />
        )}
      </RegisterCard>
      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{editing.id ? "Edit advocate" : "Add advocate"}</DialogTitle>
            </DialogHeader>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input placeholder="Name *" value={editing.name ?? ""} onChange={(e) => set("name", e.target.value)} />
              <SearchSelect
                value={editing.kind ?? "retainer"}
                onChange={(v) => set("kind", v)}
                options={Object.entries(KIND).map(([value, label]) => ({ value, label }))}
              />
              <Input placeholder="Phone" value={editing.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />
              <Input placeholder="Email" value={editing.email ?? ""} onChange={(e) => set("email", e.target.value)} />
              <Input placeholder="Firm / chamber" value={editing.firm ?? ""} onChange={(e) => set("firm", e.target.value)} />
              <Input placeholder="Bar Council enrolment no." value={editing.bar_council_no ?? ""} onChange={(e) => set("bar_council_no", e.target.value)} />
              <label className="space-y-1 text-xs">
                <span className="text-muted-foreground">Engaged on</span>
                <Input type="date" value={editing.engaged_on ?? ""} onChange={(e) => set("engaged_on", e.target.value)} />
              </label>
              <SearchSelect
                value={editing.is_active === false ? "no" : "yes"}
                onChange={(v) => set("is_active", v === "yes")}
                options={[
                  { value: "yes", label: "Active" },
                  { value: "no", label: "Inactive" },
                ]}
              />
              <Input className="sm:col-span-2" placeholder="Address" value={editing.address ?? ""} onChange={(e) => set("address", e.target.value)} />
              <Textarea className="sm:col-span-2" rows={2} placeholder="Notes (fees, specialisation…)" value={editing.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              <Button data-no-confirm="true" onClick={save}>Save</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
