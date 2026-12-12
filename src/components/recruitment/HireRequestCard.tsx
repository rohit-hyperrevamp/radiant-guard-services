import { useDeferredValue, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMe } from "@/lib/use-me";
import { useCurrentPermissions } from "@/lib/rbac";
import { serverSearchWords } from "@/lib/search-match";
import { errorText } from "@/lib/form-copy";
import { fetchMasters, QK as REC_QK } from "@/lib/recruitment";
import { HIRE_REQUEST_STATUS, cancelHireRequest, fetchHireRequests, requestHire, type HireRequest } from "@/lib/hire-requests";
import { cn } from "@/lib/utils";

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "");
const TONE: Record<HireRequest["status"], string> = {
  requested: "bg-warning/15 text-warning", accepted: "bg-success/15 text-success", declined: "bg-destructive/15 text-destructive", cancelled: "text-muted-foreground",
};

/**
 * Manager dashboards: ask Recruitment for a new hire (e.g. a driver for the transport team) or to rehire a former
 * employee, and follow the answer. People who can add joiners themselves also get the Hiring hub shortcut.
 */
export function HireRequestCard({ defaultDesignation }: { defaultDesignation?: string }) {
  const me = useMe();
  const { canSub } = useCurrentPermissions();
  const canAddJoiners = canSub("employees", "joiners", "edit");
  const [open, setOpen] = useState<"new" | "rehire" | null>(null);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["rec", "hire-requests", "mine", me.id],
    enabled: !!me.id,
    queryFn: () => fetchHireRequests({ mine: me.id }),
    refetchInterval: 60_000,
  });
  const cancel = useMutation({
    mutationFn: cancelHireRequest,
    onSuccess: () => { toast.success("Request cancelled"); void qc.invalidateQueries({ queryKey: ["rec", "hire-requests"] }); },
    onError: (e) => toast.error(errorText(e, "Could not cancel")),
  });
  const rows = (q.data ?? []).slice(0, 5);
  return (
    <section data-testid="hire-requests" className="rounded-3xl border border-border/70 bg-card p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-brand-soft text-accent"><UserPlus className="h-5 w-5" /></span>
          <div>
            <h2 className="text-base font-medium">Hiring for my team</h2>
            <p className="text-[12px] text-muted-foreground">Ask Recruitment for a new person, or to bring back someone who left.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" className="rounded-full" onClick={() => setOpen("new")}><UserPlus className="mr-1.5 h-4 w-4" />Request new hire</Button>
          <Button size="sm" variant="outline" className="rounded-full" onClick={() => setOpen("rehire")}><History className="mr-1.5 h-4 w-4" />Request rehire</Button>
          {canAddJoiners && (
            <Button size="sm" variant="outline" className="rounded-full" asChild><Link to="/admin/hr/joiners">Add joiner myself</Link></Button>
          )}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-2xl bg-muted/40 px-4 py-3 text-sm text-muted-foreground">No requests yet. Recruitment gets a notice the moment you send one.</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">
                  {r.kind === "rehire" ? `Rehire ${r.former?.full_name ?? ""}` : `${r.positions} × ${r.designation?.name ?? "Staff"}`}
                  <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">{r.request_no} · {fmt(r.created_at)}</span>
                </div>
                <div className="truncate text-[12px] text-muted-foreground">{r.status === "declined" && r.decision_note ? `Reason: ${r.decision_note}` : r.reason}</div>
              </div>
              <Badge variant="secondary" className={cn("whitespace-nowrap font-normal", TONE[r.status])}>{HIRE_REQUEST_STATUS[r.status]}</Badge>
              {r.status === "requested" && (
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Cancel request" title="Cancel request" disabled={cancel.isPending} onClick={() => cancel.mutate(r.id)}>
                  <X className="h-4 w-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && <HireRequestDialog kind={open} defaultDesignation={defaultDesignation} onClose={() => setOpen(null)} />}
    </section>
  );
}

type Former = { id: string; full_name: string; employee_code: string | null; designation_id: string | null; no_hire: boolean | null };

function HireRequestDialog({ kind, defaultDesignation, onClose }: { kind: "new" | "rehire"; defaultDesignation?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const masters = useQuery({ queryKey: REC_QK.masters, queryFn: fetchMasters, staleTime: 600_000 });
  const designations = masters.data?.designations ?? [];
  const branches = masters.data?.branches ?? [];
  const preset = designations.find((d) => d.name.toLowerCase() === (defaultDesignation ?? "").toLowerCase())?.id ?? "";
  const [designation, setDesignation] = useState("");
  const [positions, setPositions] = useState("1");
  const [branch, setBranch] = useState("");
  const [neededBy, setNeededBy] = useState("");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [search, setSearch] = useState("");
  const deferred = useDeferredValue(search);
  const [former, setFormer] = useState<Former | null>(null);
  const formerQ = useQuery({
    queryKey: ["rec", "former-employees", deferred],
    enabled: kind === "rehire" && deferred.trim().length >= 2,
    queryFn: async () => {
      const words = serverSearchWords(deferred);
      let q = supabase.from("candidates").select("id,full_name,employee_code,designation_id,no_hire,is_enabled,status")
        .or("is_enabled.eq.false,status.eq.inactive").limit(8);
      for (const w of words) q = q.or(`full_name.ilike.*${w}*,employee_code.ilike.*${w}*`);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as Former[];
    },
  });
  const chosenDesignation = designation || (kind === "rehire" ? former?.designation_id ?? "" : preset);
  const send = useMutation({
    mutationFn: () => requestHire({
      kind, designationId: chosenDesignation || null, positions: Math.max(1, Number(positions) || 1), reason: reason.trim(), notes: notes.trim(),
      neededBy: neededBy || null, branchId: branch || null, rehireCandidateId: former?.id ?? null,
    }),
    onSuccess: () => {
      toast.success("Request sent to Recruitment");
      void qc.invalidateQueries({ queryKey: ["rec", "hire-requests"] });
      onClose();
    },
    onError: (e) => toast.error(errorText(e, "Could not send the request")),
  });
  const ready = reason.trim() && chosenDesignation && (kind === "new" || former);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{kind === "new" ? "Request a new hire" : "Request a rehire"}</DialogTitle>
          <DialogDescription>
            {kind === "new" ? "Recruitment turns this into an opening and finds the person." : "Recruitment / HR check the person and start the rehire approval."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {kind === "rehire" && (
            <div className="grid gap-1.5">
              <Label htmlFor="hr-former">Former employee</Label>
              {former ? (
                <div className="flex items-center justify-between rounded-xl border border-border px-3 py-2 text-sm">
                  <span className="truncate">{former.full_name} <span className="text-muted-foreground">· {former.employee_code ?? ""}</span></span>
                  <Button size="sm" variant="ghost" onClick={() => setFormer(null)}>Change</Button>
                </div>
              ) : (
                <>
                  <Input id="hr-former" placeholder="Type name or employee ID" value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" />
                  {(formerQ.data ?? []).length > 0 && (
                    <ul className="max-h-48 overflow-y-auto rounded-xl border border-border">
                      {(formerQ.data ?? []).map((p) => (
                        <li key={p.id}>
                          <button type="button" disabled={!!p.no_hire} onClick={() => setFormer(p)}
                            className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-secondary disabled:opacity-50">
                            <span className="truncate">{p.full_name} <span className="text-muted-foreground">· {p.employee_code ?? ""}</span></span>
                            {p.no_hire && <span className="text-[12px] text-destructive">Do not rehire</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {deferred.trim().length >= 2 && formerQ.isSuccess && !formerQ.data.length && <p className="text-[12px] text-muted-foreground">No former employee found.</p>}
                </>
              )}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5 sm:col-span-2">
              <Label>Designation</Label>
              <Select value={chosenDesignation} onValueChange={setDesignation}>
                <SelectTrigger aria-label="Designation"><SelectValue placeholder="Choose designation" /></SelectTrigger>
                <SelectContent>{designations.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {kind === "new" && (
              <div className="grid gap-1.5">
                <Label htmlFor="hr-pos">How many people</Label>
                <Input id="hr-pos" type="number" min={1} max={200} value={positions} onChange={(e) => setPositions(e.target.value)} />
              </div>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="hr-by">Needed by (optional)</Label>
              <Input id="hr-by" type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
            </div>
            <div className={cn("grid gap-1.5", kind === "rehire" && "sm:col-span-1")}>
              <Label>Branch (optional)</Label>
              <Select value={branch} onValueChange={setBranch}>
                <SelectTrigger aria-label="Branch"><SelectValue placeholder="Any branch" /></SelectTrigger>
                <SelectContent>{branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="hr-why">Why is the person needed?</Label>
            <Textarea id="hr-why" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={kind === "new" ? "e.g. New vehicle for the Pune office needs a driver" : "e.g. Worked well before, wants to rejoin"} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="hr-notes">Anything else (optional)</Label>
            <Textarea id="hr-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Licence type, shift, language, salary range…" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" className="rounded-full" onClick={onClose}>Cancel</Button>
          <Button className="rounded-full" disabled={!ready || send.isPending} onClick={() => send.mutate()}>{send.isPending ? "Sending…" : "Send to Recruitment"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
