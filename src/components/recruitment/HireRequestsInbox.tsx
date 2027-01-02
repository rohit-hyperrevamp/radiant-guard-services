import { ReadFailed } from "@/components/ReadFailed";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Inbox, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorText } from "@/lib/form-copy";
import { hiringSides, QK as REC_QK } from "@/lib/recruitment";
import { useCurrentPermissions } from "@/lib/rbac";
import { HIRE_DETAIL_LABELS, decideHireRequest, fetchHireRequests, type HireRequest } from "@/lib/hire-requests";

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");

/** Recruitment → Openings: hiring requests from managers. Accept creates the opening (new hire) or confirms the rehire; decline needs a reason. */
export function HireRequestsInbox({ canDecide }: { canDecide: boolean }) {
  const q = useQuery({ queryKey: ["rec", "hire-requests", "waiting"], queryFn: () => fetchHireRequests({ status: "requested" }), refetchInterval: 60_000 });
  const [deciding, setDeciding] = useState<{ r: HireRequest; accept: boolean } | null>(null);
  const rows = q.data ?? [];
  if (q.error && !q.data) return <ReadFailed className="rounded-xl border border-border bg-card" what="The requests from managers" onRetry={() => void q.refetch()} />;
  if (!rows.length) return null;
  return (
    <section id="hire-requests" className="rounded-3xl border border-warning/40 bg-card p-5 shadow-sm">
      <div className="mb-3 flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-2xl bg-warning/15 text-warning"><Inbox className="h-5 w-5" /></span>
        <div>
          <h2 className="text-base font-medium">Requests from managers <span className="text-muted-foreground">· {rows.length}</span></h2>
          <p className="text-[12px] text-muted-foreground">Accept to open the post (a named person is added to Candidates with their details, or start the rehire); decline with a reason the manager sees.</p>
        </div>
      </div>
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-sm font-medium">
                <span className="truncate">{r.kind === "rehire" ? `Rehire ${r.former?.full_name ?? ""} (${r.former?.employee_code ?? "—"})`
                  : r.candidate_details?.full_name ? `${r.designation?.name ?? "Staff"} · ${r.candidate_details.full_name}`
                  : `${r.positions} × ${r.designation?.name ?? "Staff"}`}</span>
                <Badge variant="secondary" className="whitespace-nowrap font-normal">{r.kind === "rehire" ? "Rehire" : r.candidate_details?.full_name ? "Person named" : "New hire"}</Badge>
              </div>
              <div className="truncate text-[12px] text-muted-foreground">
                {r.request_no} · {r.requester?.full_name ?? "—"} · {fmt(r.created_at)}{r.needed_by ? ` · needed by ${fmt(r.needed_by)}` : ""}{r.branch?.name ? ` · ${r.branch.name}` : ""}
              </div>
              <div className="truncate text-[13px]" title={[r.reason, r.notes].filter(Boolean).join(" — ")}>{r.reason}{r.notes ? ` — ${r.notes}` : ""}</div>
              {r.candidate_details?.full_name && (
                <dl className="mt-1.5 grid grid-cols-1 gap-x-4 gap-y-0.5 rounded-xl bg-muted/40 px-3 py-2 text-[12px] sm:grid-cols-2" data-testid="hire-request-details">
                  {HIRE_DETAIL_LABELS.filter(([k]) => r.candidate_details?.[k]).map(([k, l]) => (
                    <div key={k} className="flex min-w-0 gap-1.5"><dt className="text-muted-foreground">{l}:</dt><dd className="truncate">{r.candidate_details?.[k]}</dd></div>
                  ))}
                </dl>
              )}
            </div>
            {canDecide && (
              <div className="flex gap-2">
                <Button size="sm" className="rounded-full" onClick={() => setDeciding({ r, accept: true })}><Check className="mr-1 h-4 w-4" />Accept</Button>
                <Button size="sm" variant="outline" className="rounded-full" onClick={() => setDeciding({ r, accept: false })}><X className="mr-1 h-4 w-4" />Decline</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {deciding && <DecideDialog r={deciding.r} accept={deciding.accept} onClose={() => setDeciding(null)} />}
    </section>
  );
}

function DecideDialog({ r, accept, onClose }: { r: HireRequest; accept: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { canAction } = useCurrentPermissions();
  const sides = hiringSides(canAction);
  const [note, setNote] = useState("");
  const [title, setTitle] = useState(r.designation?.name ?? "");
  const [billing, setBilling] = useState(r.designation?.billable && sides.includes("billable") ? "billable" : "non_billable");
  const [workforce, setWorkforce] = useState(r.designation?.billable ? "blue_collar" : "white_collar");
  const save = useMutation({
    mutationFn: () => decideHireRequest(r.id, accept, { note: note.trim(), billingClass: billing, workforceClass: workforce, title: title.trim() }),
    onSuccess: () => {
      toast.success(accept ? (r.kind === "new" ? (r.candidate_details?.full_name ? `${r.candidate_details.full_name} added to Candidates — the manager has been told` : "Opening created — the manager has been told") : "Accepted — start the rehire in New joiners") : "Declined — the manager has been told");
      void qc.invalidateQueries({ queryKey: ["rec", "hire-requests"] });
      void qc.invalidateQueries({ queryKey: REC_QK.openings });
      onClose();
    },
    onError: (e) => toast.error(errorText(e, "Could not save")),
  });
  const newHire = accept && r.kind === "new";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{accept ? "Accept request" : "Decline request"} · {r.request_no}</DialogTitle>
          <DialogDescription>{newHire && r.candidate_details?.full_name ? `An opening is created and ${r.candidate_details.full_name} is added as an applicant with these details — then interview, fill the employee details and send the offer for approval as usual.` : newHire ? "A new opening is created with these details." : accept ? "Then start the rehire from Hiring hub → New joiners (Aadhaar finds the old record)." : "The manager sees your reason."}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {newHire && (
            <>
              <div className="grid gap-1.5"><Label htmlFor="hrq-title">Opening title</Label><Input id="hrq-title" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label>Billing</Label>
                  <Select value={billing} onValueChange={setBilling}>
                    <SelectTrigger aria-label="Billing"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="non_billable">Non-billable (office staff)</SelectItem>{sides.includes("billable") && <SelectItem value="billable">Billable (client site)</SelectItem>}</SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label>Type</Label>
                  <Select value={workforce} onValueChange={setWorkforce}>
                    <SelectTrigger aria-label="Workforce type"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="white_collar">White collar</SelectItem><SelectItem value="blue_collar">Blue collar</SelectItem></SelectContent>
                  </Select>
                </div>
              </div>
            </>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="hrq-note">{accept ? "Note for the manager (optional)" : "Reason"}</Label>
            <Textarea id="hrq-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" className="rounded-full" onClick={onClose}>Cancel</Button>
          <Button className="rounded-full" variant={accept ? "default" : "destructive"} disabled={save.isPending || (!accept && !note.trim())} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : accept ? "Accept" : "Decline"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
