import { useDeferredValue, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, UserPlus, UserRoundPen, X } from "lucide-react";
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
import { serverSearchWords } from "@/lib/search-match";
import { errorText } from "@/lib/form-copy";
import { fetchMasters, QK as REC_QK } from "@/lib/recruitment";
import { HIRE_REQUEST_STATUS, HIRE_STAGE_LABEL, cancelHireRequest, fetchCanRequestHire, fetchHireRequests, fetchMyHireProgress, requestHire, type HireCandidateDetails, type HireRequest } from "@/lib/hire-requests";
import { cn } from "@/lib/utils";

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "");
const TONE: Record<HireRequest["status"], string> = {
  requested: "bg-warning/15 text-warning", accepted: "bg-success/15 text-success", declined: "bg-destructive/15 text-destructive", cancelled: "text-muted-foreground",
};

type Mode = "count" | "person" | "rehire";

/**
 * Manager dashboards: ask Recruitment for people (just a number), send the details of a person you found, or ask to
 * rehire a former employee — then follow the answer. Managers never onboard anyone: Recruitment reviews, the offer
 * goes through its approval (Workflow Manager) and only then does the person become an employee and get a login.
 */
export function HireRequestCard({ defaultDesignation }: { defaultDesignation?: string }) {
  const me = useMe();
  const [open, setOpen] = useState<Mode | null>(null);
  const qc = useQueryClient();
  const can = useQuery({ queryKey: ["rec", "can-request-hire", me.id], enabled: !!me.id, queryFn: fetchCanRequestHire, staleTime: 300_000 });
  const q = useQuery({
    queryKey: ["rec", "hire-requests", "mine", me.id],
    enabled: !!me.id,
    queryFn: () => fetchHireRequests({ mine: me.id }),
    refetchInterval: 60_000,
  });
  const progress = useQuery({ queryKey: ["rec", "hire-requests", "progress", me.id], enabled: !!me.id, queryFn: fetchMyHireProgress, refetchInterval: 60_000 });
  const cancel = useMutation({
    mutationFn: cancelHireRequest,
    onSuccess: () => { toast.success("Request cancelled"); void qc.invalidateQueries({ queryKey: ["rec", "hire-requests"] }); },
    onError: (e) => toast.error(errorText(e, "Could not cancel")),
  });
  const rows = (q.data ?? []).slice(0, 5);
  if (can.data !== true) return null;
  return (
    <section data-testid="hire-requests" className="rounded-3xl border border-border/70 bg-card p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-2xl bg-brand-soft text-accent"><UserPlus className="h-5 w-5" /></span>
          <div>
            <h2 className="text-base font-medium">Request people for my team</h2>
            <p className="text-[12px] text-muted-foreground">Recruitment reviews every request, Leadership approves the offer, then the person joins and can log in.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" className="rounded-full" onClick={() => setOpen("person")}><UserRoundPen className="mr-1.5 h-4 w-4" />Request with details</Button>
          <Button size="sm" variant="outline" className="rounded-full" onClick={() => setOpen("count")}><UserPlus className="mr-1.5 h-4 w-4" />Request new hire</Button>
          <Button size="sm" variant="outline" className="rounded-full" onClick={() => setOpen("rehire")}><History className="mr-1.5 h-4 w-4" />Request rehire</Button>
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
                  {r.kind === "rehire" ? `Rehire ${r.former?.full_name ?? ""}`
                    : r.candidate_details?.full_name ? `${r.designation?.name ?? "Staff"} · ${r.candidate_details.full_name}`
                    : `${r.positions} × ${r.designation?.name ?? "Staff"}`}
                  <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">{r.request_no} · {fmt(r.created_at)}</span>
                </div>
                <div className="truncate text-[12px] text-muted-foreground">{r.status === "declined" && r.decision_note ? `Reason: ${r.decision_note}` : r.reason}</div>
              </div>
              <Badge variant="secondary" className={cn("whitespace-nowrap font-normal", TONE[r.status])}>
                {progress.data?.[r.id] ? HIRE_STAGE_LABEL[progress.data[r.id].stage] ?? HIRE_REQUEST_STATUS[r.status] : HIRE_REQUEST_STATUS[r.status]}
              </Badge>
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

const GENDERS = ["Male", "Female", "Other"];
const LICENCE_TYPES = ["LMV", "LMV-TR (commercial)", "HMV", "Two-wheeler", "Other"];

function HireRequestDialog({ kind: mode, defaultDesignation, onClose }: { kind: Mode; defaultDesignation?: string; onClose: () => void }) {
  const kind: "new" | "rehire" = mode === "rehire" ? "rehire" : "new";
  const qc = useQueryClient();
  const [det, setDet] = useState<HireCandidateDetails>({});
  const setD = (k: keyof HireCandidateDetails, v: string) => setDet((p) => ({ ...p, [k]: v }));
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
      details: mode === "person" ? det : null,
    }),
    onSuccess: () => {
      toast.success("Request sent to Recruitment");
      void qc.invalidateQueries({ queryKey: ["rec", "hire-requests"] });
      onClose();
    },
    onError: (e) => toast.error(errorText(e, "Could not send the request")),
  });
  const personOk = mode !== "person" || (!!det.full_name?.trim() && (det.mobile ?? "").replace(/\D/g, "").length >= 10);
  const ready = reason.trim() && chosenDesignation && (kind === "new" || former) && personOk;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={cn("max-h-[92dvh] overflow-y-auto", mode === "person" ? "sm:max-w-2xl" : "sm:max-w-lg")}>
        <DialogHeader>
          <DialogTitle>{mode === "person" ? "Request a new team member (with details)" : mode === "count" ? "Request a new hire" : "Request a rehire"}</DialogTitle>
          <DialogDescription>
            {mode === "person" ? "Fill what you know about the person. Recruitment reviews it, completes the rest and sends the offer for approval — after approval the person joins and can log in."
              : mode === "count" ? "Say how many people you need. Recruitment opens the position and finds them."
              : "Recruitment / HR check the person and start the rehire approval."}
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
            {mode === "count" && (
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
          {mode === "person" && (
            <div className="grid gap-3 rounded-2xl border border-border p-3 sm:grid-cols-2" data-testid="hire-person-details">
              <p className="text-[12px] font-medium text-muted-foreground sm:col-span-2">The person</p>
              <Field id="hp-name" label="Full name *" value={det.full_name} onChange={(v) => setD("full_name", v)} />
              <Field id="hp-mobile" label="Mobile *" type="tel" value={det.mobile} onChange={(v) => setD("mobile", v)} />
              <Field id="hp-father" label="Father's name" value={det.father_name} onChange={(v) => setD("father_name", v)} />
              <Field id="hp-dob" label="Date of birth" type="date" value={det.date_of_birth} onChange={(v) => setD("date_of_birth", v)} />
              <Pick label="Gender" value={det.gender} options={GENDERS} onChange={(v) => setD("gender", v)} />
              <Field id="hp-email" label="Email" type="email" value={det.email} onChange={(v) => setD("email", v)} />
              <Field id="hp-addr" label="Address" value={det.present_address1} onChange={(v) => setD("present_address1", v)} />
              <Field id="hp-city" label="City" value={det.present_city} onChange={(v) => setD("present_city", v)} />
              <Field id="hp-exp" label="Experience (years)" type="number" value={det.experience_years} onChange={(v) => setD("experience_years", v)} />
              <Field id="hp-sal" label="Expected salary (monthly)" type="number" value={det.expected_salary} onChange={(v) => setD("expected_salary", v)} />
              <Pick label="Driving licence type" value={det.licence_type} options={LICENCE_TYPES} onChange={(v) => setD("licence_type", v)} />
              <Field id="hp-lic" label="Licence number" value={det.licence_number} onChange={(v) => setD("licence_number", v)} />
              <Field id="hp-lang" label="Languages" value={det.languages} onChange={(v) => setD("languages", v)} />
              <p className="text-[12px] text-muted-foreground sm:col-span-2">Aadhaar, PAN and bank details are collected by Recruitment — don't type them here.</p>
            </div>
          )}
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

function Field({ id, label, value, onChange, type }: { id: string; label: string; value?: string; onChange: (v: string) => void; type?: string }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={type ?? "text"} value={value ?? ""} onChange={(e) => onChange(e.target.value)} autoComplete="off" />
    </div>
  );
}

function Pick({ label, value, options, onChange }: { label: string; value?: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <div className="grid gap-1.5">
      <Label>{label}</Label>
      <Select value={value ?? ""} onValueChange={onChange}>
        <SelectTrigger aria-label={label}><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>{options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}
