import { ReadFailed } from "@/components/ReadFailed";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllPages } from "@/lib/supabase-batch";
import { useFieldOfficerUnitScope } from "@/lib/use-fo-unit-scope";
import { isNomansUnit } from "@/lib/business-constants";
import { createRehireRequest, fetchRehireBlockReason, uploadRehireDocument } from "@/lib/workflows";
import { errorText } from "@/lib/form-copy";
import { ReasonChoice } from "@/components/ReasonChoice";
import { BankVerify } from "@/components/BankVerify";
import { SensitiveInput } from "@/components/SensitiveValue";
import { Input } from "@/components/ui/input";
import { useEmployeeVerificationEnabled } from "@/lib/platform-settings";
import { fetchOldDetails, fetchRehireOfficers, NO_BANK_REASONS, rehireBankIssue, type OldDetails, type RehireBank } from "@/lib/onboarding-followups";
import { todayIST } from "@/lib/contract-renewals";
import { cn } from "@/lib/utils";

export type ExistingCandidateMatch = {
  id: string;
  full_name: string;
  employee_code: string | null;
  candidate_code: string | null;
  mobile: string | null;
  status: string | null;
  aadhaar_number: string | null;
  unit_id?: string | null;
  /** Already-on-file exit documents pulled from the previous offboarding record. */
  resignation_url?: string | null;
  id_card_url?: string | null;
};

/**
 * Shown when a Field Officer types an Aadhaar that already exists in the
 * system. Any resignation / ID card copy already captured during the previous
 * offboarding is reused — the officer only uploads what is genuinely missing.
 */
export function RehireRequestDialog({
  open,
  match,
  onOpenChange,
  onSubmitted,
  confirmed = false,
}: {
  open: boolean;
  match: ExistingCandidateMatch | null;
  onOpenChange: (v: boolean) => void;
  onSubmitted?: () => void;
  /** The person already chose "Send for rehire": go straight to the details. */
  confirmed?: boolean;
}) {
  const [stage, setStage] = useState<"confirm" | "docs">("confirm");
  const [resignation, setResignation] = useState<File | null>(null);
  const [idCard, setIdCard] = useState<File | null>(null);
  const [notes, setNotes] = useState("");
  const [unitId, setUnitId] = useState("");
  const [roleKey, setRoleKey] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [joiningDate, setJoiningDate] = useState("");
  const [officerId, setOfficerId] = useState("");
  const [siteChoice, setSiteChoice] = useState<"old" | "new" | null>(null);
  const [bank, setBank] = useState<RehireBank | null>(null);
  const [oldActive, setOldActive] = useState<boolean | null>(null);
  const [proof, setProof] = useState<File | null>(null);
  const [bankVerified, setBankVerified] = useState(false);
  const { enabled: verificationEnabled } = useEmployeeVerificationEnabled();
  const oldQ = useQuery({ queryKey: ["rehire", "old", match?.id], enabled: open && !!match?.id, queryFn: () => fetchOldDetails(match!.id) });

  const { isFieldOfficer, unitIds, candidateId: myId } = useFieldOfficerUnitScope();

  // Blacklisted ("Do not rehire") people are shown but cannot be sent for rehire.
  const blockQ = useQuery({
    queryKey: ["rehire", "block", match?.id],
    enabled: open && !!match?.id,
    queryFn: () => fetchRehireBlockReason(match!.id),
  });
  // Somebody still working is never rehired: that would make a second record of them.
  const stillHere = !!match && match.status !== "inactive";
  const blockReason = blockQ.data ?? (stillHere
    ? ["active", "approved"].includes(match!.status ?? "")
      ? "This person is already working with us. Open their record instead of adding them again."
      : "This person is already being added. Open their entry in New joiners."
    : null);

  const unitsQ = useQuery({
    queryKey: ["rehire", "units-lite"],
    enabled: open,
    staleTime: 60_000,
    // Every site: a single request stops at 1,000, which left the last sites by name out of the list.
    queryFn: () => fetchAllPages<{ id: string; name: string; code: string | null }>((from, to) => supabase
      .from("units" as never)
      .select("id,name,code")
      .eq("status", "active")
      .order("name").order("id").range(from, to)),
  });

  const rolesQ = useQuery({
    queryKey: ["rehire", "roles-lite"],
    enabled: open,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("roles").select("key,name").order("name");
      if (error) throw error;
      return ((data as unknown) as Array<{ key: string; name: string }>) ?? [];
    },
  });

  const desigQ = useQuery({
    queryKey: ["rehire", "designations-lite"],
    enabled: open,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("designations" as never)
        .select("id,name")
        .order("name");
      if (error) throw error;
      return ((data as unknown) as Array<{ id: string; name: string }>) ?? [];
    },
  });

  // Designations valid for the chosen unit come from that unit's ACTIVE
  // contract resources — never the person's previous designation.
  const contractDesigQ = useQuery({
    queryKey: ["rehire", "contract-designations", unitId],
    enabled: open && !!unitId,
    staleTime: 30_000,
    queryFn: async (): Promise<string[]> => {
      const { fetchContractSiteRoles } = await import("@/lib/contract-structure");
      const res = (await fetchContractSiteRoles([unitId])).filter((r) => r.contract_status === "active");
      return Array.from(
        new Set(
          res
            .map((r) => r.designation_id)
            .filter((x): x is string => !!x),
        ),
      );
    },
  });

  const unitOptions = useMemo(() => {
    const all = unitsQ.data ?? [];
    if (!isFieldOfficer) return all;
    // A field officer sees only their assigned units, plus the "No Man's Land"
    // holding unit so a rehire can be parked and reassigned later.
    return all.filter((u) => unitIds.has(u.id) || isNomansUnit(u));
  }, [unitsQ.data, isFieldOfficer, unitIds]);

  const designationOptions = useMemo(() => {
    const all = desigQ.data ?? [];
    if (!unitId || contractDesigQ.isLoading) return all;
    const allow = new Set(contractDesigQ.data ?? []);
    return all.filter((d) => allow.has(d.id));
  }, [desigQ.data, unitId, contractDesigQ.isLoading, contractDesigQ.data]);

  // Clear a designation that the newly picked unit's contract doesn't cover.
  useEffect(() => {
    if (!unitId || contractDesigQ.isLoading || !designationId) return;
    if (!(contractDesigQ.data ?? []).includes(designationId)) setDesignationId("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unitId, contractDesigQ.isLoading, (contractDesigQ.data ?? []).join(",")]);

  const roleOptions = useMemo(() => {
    const all = rolesQ.data ?? [];
    // Field officers can only bring people back as frontline guards.
    if (!isFieldOfficer) return all;
    return all.filter((r) => r.key === "guard" || r.key === "security_guard");
  }, [rolesQ.data, isFieldOfficer]);


  const existingResignation = match?.resignation_url || "";
  const existingIdCard = match?.id_card_url || "";
  const missingCount = (existingResignation ? 0 : 1) + (existingIdCard ? 0 : 1);

  const reset = () => {
    setStage("confirm");
    setResignation(null);
    setIdCard(null);
    setNotes("");
    setUnitId("");
    setRoleKey("");
    setDesignationId("");
    setJoiningDate("");
    setOfficerId("");
    setSiteChoice(null);
    setBank(null);
    setOldActive(null);
    setProof(null);
    setBankVerified(false);
  };

  useEffect(() => {
    if (!open) reset();
    else {
      setJoiningDate((d) => d || todayIST());
      if (confirmed) setStage("docs");
    }
  }, [open, confirmed]);

  // The old site is offered first when it is still open and in reach; otherwise a new one is chosen.
  const oldUnitId = match?.unit_id ?? oldQ.data?.unit_id ?? "";
  const oldReachable = !!oldUnitId && unitOptions.some((u) => u.id === oldUnitId);
  const oldSite = oldQ.data?.site ?? "";
  const chooseSite = (c: "old" | "new") => { setSiteChoice(c); setDesignationId(""); setUnitId(c === "old" ? oldUnitId : unitOptions.length === 1 ? unitOptions[0].id : ""); };
  useEffect(() => {
    if (open && !siteChoice && unitsQ.isSuccess && oldQ.isSuccess && !oldReachable) chooseSite("new");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, siteChoice, unitsQ.isSuccess, oldQ.isSuccess, oldReachable]);

  // Only one possible answer: it is filled in.
  useEffect(() => {
    if (open && !roleKey && roleOptions.length === 1) setRoleKey(roleOptions[0].key);
  }, [open, roleKey, roleOptions]);
  useEffect(() => {
    if (open && unitId && !contractDesigQ.isLoading && !designationId && designationOptions.length === 1) setDesignationId(designationOptions[0].id);
  }, [open, unitId, contractDesigQ.isLoading, designationId, designationOptions]);

  const officersQ = useQuery({ queryKey: ["rehire", "officers", unitId], enabled: open && !!unitId, queryFn: () => fetchRehireOfficers(unitId) });
  // The new client's field officer is filled in; a field officer who asks is the officer.
  useEffect(() => {
    if (!open || !unitId || !officersQ.data) return;
    const list = officersQ.data;
    setOfficerId((isFieldOfficer && list.find((o) => o.id === myId)?.id) || list.find((o) => o.at_site)?.id || "");
  }, [open, unitId, officersQ.data, isFieldOfficer, myId]);

  const docSummary = useMemo(() => {
    if (missingCount === 0)
      return "Both the resignation copy and the ID card photo are already on file from the previous exit — just send this for approval.";
    if (missingCount === 2)
      return "No resignation copy or ID card photo is on file. Upload both to continue.";
    return existingResignation
      ? "The resignation copy is already on file. Only the ID card photo is missing — upload it to continue."
      : "The ID card photo is already on file. Only the resignation copy is missing — upload it to continue.";
  }, [missingCount, existingResignation]);

  const mut = useMutation({
    mutationFn: async () => {
      if (!match) throw new Error("No matching employee");
      if (!oldQ.isSuccess || (unitId && (!contractDesigQ.isSuccess || !officersQ.isSuccess || !desigQ.isSuccess))) throw new Error("Some details are not loaded yet. Press Try again or wait a moment");
      if (!siteChoice) throw new Error("Choose the old site or a new site");
      if (!unitId) throw new Error("Select the unit for this rehire");
      if (!roleKey) throw new Error("Select the role for this rehire");
      if (!joiningDate) throw new Error("Choose the new joining date");
      if (oldQ.data?.left_on && joiningDate <= oldQ.data.left_on) throw new Error("The new joining date must be after the day they left");
      if (!officerId && (officersQ.data ?? []).length > 0) throw new Error("Choose the field officer");
      if (!designationId && designationOptions.length > 0)
        throw new Error("Select the designation from this unit's contract");
      if (!existingResignation && !resignation) throw new Error("Resignation copy is required");
      if (!existingIdCard && !idCard) throw new Error("ID card copy is required");
      const bankIssue = rehireBankIssue(bank, !!proof);
      if (bankIssue) throw new Error(bankIssue);
      const aadhaar = (match.aadhaar_number ?? "").replace(/\D/g, "");
      const [proofUrl, resignationUrl, idCardUrl] = await Promise.all([
        bank?.choice === "new" && proof ? uploadRehireDocument(proof, "bank", aadhaar) : Promise.resolve(""),
        resignation ? uploadRehireDocument(resignation, "resignation", aadhaar) : Promise.resolve(existingResignation),
        idCard ? uploadRehireDocument(idCard, "id-card", aadhaar) : Promise.resolve(existingIdCard),
      ]);
      return createRehireRequest({
        previousCandidateId: match.id,
        aadhaarNumber: aadhaar,
        fullName: match.full_name,
        mobile: match.mobile ?? "",
        unitId,
        roleKey,
        designationId: designationId || null,
        joiningDate,
        reportsToId: officerId || null,
        resignationUrl,
        idCardUrl,
        notes,
        bank: bank!,
        bankProofUrl: proofUrl,
      });
    },
    onSuccess: (r) => {
      toast.success(`Rehire request ${r.request_number ?? ""} sent for approval`);
      reset();
      onOpenChange(false);
      onSubmitted?.();
    },
    onError: (e) => toast.error(errorText(e, "Could not raise rehire request")),
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset();
        onOpenChange(v);
      }}
    >
      <DialogContent overlayClassName="z-[140]" className="z-[150] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-500" />
            {match?.full_name ? `Rehire ${match.full_name}` : "Already in our records"}
          </DialogTitle>
          <DialogDescription>
            {match?.full_name || "This person"} is already in the system as{" "}
            <span className="font-medium text-foreground">
              {match?.employee_code || match?.candidate_code || "an existing record"}
            </span>
            {match?.status ? ` (${match.status})` : ""}.
            {blockReason ? "" : " Would you like to re-initiate the hiring process?"}
          </DialogDescription>
        </DialogHeader>

        {blockReason && (
          <p
            data-testid="rehire-blocked"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm font-medium text-rose-700 dark:text-rose-300"
          >
            {blockReason}
          </p>
        )}

        {match && match.status === "inactive" && stage === "confirm" && <OldJob d={oldQ.data} loading={oldQ.isLoading} code={match.employee_code} />}

        {stage === "docs" && [oldQ, contractDesigQ, desigQ, officersQ].some((x) => x.error && !x.data) && (
          <ReadFailed className="rounded-2xl border border-border" what="Some details" onRetry={() => { for (const x of [oldQ, contractDesigQ, desigQ, officersQ]) if (x.error) void x.refetch(); }} />
        )}
        {stage === "docs" && !blockReason && (
          <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
            <OldJob d={oldQ.data} loading={oldQ.isLoading} code={match?.employee_code} />
            <p className="text-sm text-foreground">A <span className="font-semibold">new employee ID</span> is given when the rehire is approved. The old record stays as it is.</p>
            <p className="rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              {docSummary}
            </p>

            <div className="grid gap-2">
              <p className="text-sm font-medium">Where will they work now?</p>
              {oldReachable ? (
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Site">
                  <Choice on={siteChoice === "old"} onClick={() => chooseSite("old")}>Same old site</Choice>
                  <Choice on={siteChoice === "new"} onClick={() => chooseSite("new")}>New site</Choice>
                </div>
              ) : !oldQ.isLoading && <p className="text-xs text-muted-foreground">{oldSite ? "The old site is closed or not one of your sites. Choose a new one." : "Choose the site."}</p>}
            </div>

            {siteChoice && <div className="grid gap-3 sm:grid-cols-2">
              <div className={siteChoice === "old" ? "hidden" : ""}>
                <Label>
                  Client<span className="text-rose-500"> *</span>
                </Label>
                <Select value={unitId} onValueChange={setUnitId}>
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Select unit" />
                  </SelectTrigger>
                  <SelectContent className="z-[160]">
                    {unitOptions.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name}
                        {u.code ? ` (${u.code})` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>
                  Role<span className="text-rose-500"> *</span>
                </Label>
                <Select value={roleKey} onValueChange={setRoleKey}>
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Select role" />
                  </SelectTrigger>
                  <SelectContent className="z-[160]">
                    {roleOptions.map((r) => (
                      <SelectItem key={r.key} value={r.key}>
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="sm:col-span-2">
                <Label>
                  Designation
                  {unitId ? ` — ${designationOptions.length} in this unit's contract` : ""}
                </Label>
                <Select value={designationId} onValueChange={setDesignationId} disabled={!unitId}>
                  <SelectTrigger className="mt-1">
                    <SelectValue
                      placeholder={unitId ? "Select designation" : "Select a unit first"}
                    />
                  </SelectTrigger>
                  <SelectContent className="z-[160]">
                    {designationOptions.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {unitId && contractDesigQ.isSuccess && desigQ.isSuccess && designationOptions.length === 0 && (
                  <p className="mt-1 text-xs text-amber-600">
                    This unit has no active contract designations — HR can set one at enablement.
                  </p>
                )}
              </div>

              <div>
                <Label htmlFor="rehire-joining">New joining date<span className="text-rose-500"> *</span></Label>
                <Input id="rehire-joining" type="date" className="mt-1 h-11" value={joiningDate} min={oldQ.data?.left_on ?? undefined} onChange={(e) => setJoiningDate(e.target.value)} />
              </div>
              <div>
                <Label>Field officer<span className="text-rose-500"> *</span></Label>
                <Select value={officerId} onValueChange={setOfficerId} disabled={!unitId}>
                  <SelectTrigger className="mt-1" aria-label="Field officer">
                    <SelectValue placeholder={!unitId ? "Select a unit first" : officersQ.isLoading ? "Loading…" : "Select field officer"} />
                  </SelectTrigger>
                  <SelectContent className="z-[160]">
                    {(officersQ.data ?? []).map((o) => (
                      <SelectItem key={o.id} value={o.id}>{o.full_name}{o.employee_code ? ` (${o.employee_code})` : ""}{o.at_site ? " · this client" : ""}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

            </div>}

            <div className="grid gap-3 rounded-2xl border border-border p-3">
              <p className="text-sm font-medium">
                {!oldQ.isSuccess ? "Bank account" : oldQ.data.bank_last4 ? <>Is the old bank account still active? <span className="tabular-nums text-muted-foreground">{[oldQ.data.bank_name, `•••• ${oldQ.data.bank_last4}`].filter(Boolean).join(" ")}</span></> : "No bank account is saved. Is there one now?"}
              </p>
              {oldQ.data?.bank_last4 && (
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="Old bank account">
                  <Choice on={oldActive === true} onClick={() => { setOldActive(true); setBank({ choice: "same" }); }}>Yes, use it</Choice>
                  <Choice on={oldActive === false} onClick={() => { setOldActive(false); setBank(null); }}>No</Choice>
                </div>
              )}
              {(oldActive === false || (oldQ.isSuccess && !oldQ.data.bank_last4)) && (
                <div className="grid grid-cols-2 gap-2" role="group" aria-label="New bank account">
                  <Choice on={bank?.choice === "new"} onClick={() => setBank({ choice: "new", account: "", ifsc: "", holder: match?.full_name ?? "", bankName: "" })}>Add new account</Choice>
                  <Choice on={bank?.choice === "later"} onClick={() => setBank({ choice: "later", reason: "" })}>Not available now</Choice>
                </div>
              )}
              {bank?.choice === "new" && (
                <div className="grid gap-3">
                  <div><Label>New account number<span className="text-rose-500"> *</span></Label>
                    <SensitiveInput field="bank_account_number" value={bank.account} inputProps={{ className: "mt-1 h-11", "aria-label": "New account number" }} onChange={(v) => { setBankVerified(false); setBank({ ...bank, account: v.replace(/\D/g, "") }); }} /></div>
                  <div><Label htmlFor="rehire-ifsc">IFSC<span className="text-rose-500"> *</span></Label>
                    <Input id="rehire-ifsc" className="mt-1 h-11 uppercase" maxLength={11} autoComplete="off" value={bank.ifsc} onChange={(e) => { setBankVerified(false); setBank({ ...bank, ifsc: e.target.value.toUpperCase() }); }} /></div>
                  <div><Label htmlFor="rehire-holder">Account holder<span className="text-rose-500"> *</span></Label>
                    <Input id="rehire-holder" className="mt-1 h-11" autoComplete="off" value={bank.holder} onChange={(e) => setBank({ ...bank, holder: e.target.value })} /></div>
                  {verificationEnabled && <BankVerify accountNumber={bank.account} ifsc={bank.ifsc} name={bank.holder} verified={bankVerified}
                    onVerified={(r) => { setBankVerified(true); setBank((b) => b && { ...b, bankName: r.bank_name || "" }); }} />}
                  <FilePick label="Passbook or cheque photo" file={proof} onPick={setProof} required />
                </div>
              )}
              {bank?.choice === "later" && (
                <>
                  <ReasonChoice label="Why is there no new account?" choices={NO_BANK_REASONS} value={bank.reason} onChange={(reason) => setBank({ choice: "later", reason })} />
                  <p className="text-xs text-muted-foreground">It goes to pending documents with a last date.</p>
                </>
              )}
            </div>

            {existingResignation ? (
              <OnFile label="Resignation copy" url={existingResignation} />
            ) : (
              <FilePick label="Resignation copy" file={resignation} onPick={setResignation} required />
            )}

            {existingIdCard ? (
              <OnFile label="ID card copy" url={existingIdCard} />
            ) : (
              <FilePick label="ID card copy" file={idCard} onPick={setIdCard} required />
            )}

            <div>
              <Label>Remarks for the approver</Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Why should this person be rehired?"
              />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {blockReason ? null : stage === "confirm" ? (
            <Button disabled={blockQ.isLoading} onClick={() => setStage("docs")}>
              Re-initiate hiring
            </Button>
          ) : (
            <Button disabled={mut.isPending} onClick={() => mut.mutate()}>
              {mut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {missingCount === 0 ? "Send for approval" : <>Upload &amp; send<span className="max-sm:hidden"> for approval</span></>}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const day = (v?: string | null) => (v ? new Date(`${v}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");

/** Who the person was with us, so nobody is added as a stranger. */
function OldJob({ d, loading, code }: { d?: OldDetails; loading: boolean; code?: string | null }) {
  if (loading) return <div className="h-32 animate-pulse rounded-xl bg-muted" />;
  const rows: [string, string][] = [
    ["Old employee ID", d?.employee_code || code || "Not recorded"],
    ["Last client", d?.site || "Not recorded"],
    ["Designation", d?.designation || "Not recorded"],
    ["Field officer", d?.field_officer || "Not recorded"],
    ["Worked", d?.joined_on || d?.left_on ? `${day(d?.joined_on) || "?"} to ${day(d?.left_on) || "?"}` : "Not recorded"],
  ];
  if (d?.reason) rows.push(["Left because", d.reason]);
  if (Number(d?.uniform_pieces) > 0) rows.push(["Uniform not returned", `${Number(d?.uniform_pieces)} ${Number(d?.uniform_pieces) === 1 ? "piece" : "pieces"}`]);
  return (
    <dl data-testid="rehire-old-job" className="grid gap-1.5 rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-3">
          <dt className="shrink-0 text-muted-foreground">{k}</dt>
          <dd className="min-w-0 break-words text-right font-medium text-foreground">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" data-no-confirm="true" aria-pressed={on} onClick={onClick} className={cn("min-h-11 rounded-xl border px-3 text-sm font-medium", on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card")}>{children}</button>;
}

function OnFile({ label, url }: { label: string; url: string }) {
  return (
    <div>
      <Label>{label}</Label>
      <div className="mt-1 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-sm">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
        <span className="truncate text-foreground">Already on file from previous exit</span>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-xs text-primary hover:underline"
        >
          View <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </div>
  );
}

function FilePick({
  label,
  file,
  onPick,
  required,
}: {
  label: string;
  file: File | null;
  onPick: (f: File | null) => void;
  required?: boolean;
}) {
  return (
    <div>
      <Label>
        {label}
        {required && <span className="text-rose-500"> *</span>}
      </Label>
      <label className="mt-1 flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border px-3 py-2.5 text-sm text-muted-foreground hover:bg-muted/40">
        <Upload className="h-4 w-4" />
        <span className="truncate">{file ? file.name : "Choose image or PDF"}</span>
        <input
          type="file"
          accept="image/*,application/pdf"
          className="hidden"
          onChange={(e) => onPick(e.target.files?.[0] ?? null)}
        />
      </label>
    </div>
  );
}
