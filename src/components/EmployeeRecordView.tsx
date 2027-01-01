import { fetchRehireLinks } from "@/lib/onboarding-followups";
import { useState } from "react";
import { GuardCheckRecord } from "@/components/duty/GuardCheckRecord";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useCurrentPermissions } from "@/lib/rbac";
import { AlertTriangle, Briefcase, CalendarDays, Check, Edit2, ExternalLink, Heart, IdCard, Landmark, Loader2, MapPin, Undo2, UserRound, Users, type LucideIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmployeeAvatar } from "@/components/EmployeeAvatar";
import { SensitiveValue } from "@/components/SensitiveValue";
import { EmployeeDocuments } from "@/components/EmployeeDocuments";
import { PanelFacts, RecordPanel } from "@/components/RecordFacts";
import { AssetsHeld } from "@/components/assets/AssetsHeld";
import { EmployeeHeldPay } from "@/components/HeldPay";
import { EmployeeOwedToUs } from "@/components/OwedToUs";
import { readableOtherInfo } from "@/lib/profile-completeness";
import { marksText } from "@/lib/pages-employee-profile";
import { personCode } from "@/lib/employee-files";
import type { SensitiveField } from "@/lib/sensitive";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format";
import { isTempCode } from "@/lib/person-check";
import { temporaryRequest } from "@/lib/temporary-access";
import { TemporaryAccessCard } from "@/components/employees/TemporaryAccessCard";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/** Only what a reviewer needs to read — never the whole editable record. */
const COLUMNS = [
  "id", "full_name", "employee_code", "candidate_code", "status", "role_key", "is_enabled", "non_billable",
  "photo_url", "photo_thumb_url", "mobile", "email", "gender", "marital_status", "date_of_birth",
  "unit_id", "designation_id", "department_id", "reports_to", "preferred_joining_date", "approved_at",
  "aadhaar_number", "pan_number", "compliance", "bank_account_holder", "bank_account_number", "bank_ifsc",
  "bank_name", "bank_branch", "bank_account_type", "emergency_contact_name", "emergency_contact_relation",
  "emergency_contact_mobile", "present_address1", "present_address2", "present_city", "present_state",
  "present_pincode", "permanent_address1", "permanent_address2", "permanent_city", "permanent_state",
  "permanent_pincode", "rejection_reason", "assigned_asset_ids", "created_by",
  "medical_certificate_no", "medical_certificate_date", "medical_certificate_valid_till",
  "police_verification_no", "police_verification_date", "police_verification_valid_till",
  "aadhaar_image_url", "aadhaar_back_image_url", "pan_image_url", "signature_url", "esic_card_url",
  "documents", "identification_proofs", "religion", "birthplace", "alt_mobile", "physical_health", "other_info", "is_ex_service",
  "contacts", "educations", "experiences", "languages", "onboarding_details",
].join(",");

export type EmployeeViewRecord = Record<string, unknown> & {
  id: string; full_name: string | null; status: string | null; role_key: string | null;
  unit_id: string | null; designation_id: string | null; reports_to: string | null;
  assigned_asset_ids: string[] | null; aadhaar_number: string | null;
};

const fmtDate = (v: unknown) => {
  if (!v) return "";
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
const humanRole = (k: unknown) => String(k ?? "").replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
const joinAddr = (r: Record<string, unknown>, p: "present" | "permanent") =>
  [`${p}_address1`, `${p}_address2`, `${p}_city`, `${p}_state`, `${p}_pincode`].map((k) => r[k]).filter(Boolean).join(", ");

const capital = (v: unknown) => { const t = String(v ?? "").trim(); return t ? t[0].toUpperCase() + t.slice(1) : ""; };

function useEmployeeRecord(candidateId: string | null) {
  return useQuery({
    queryKey: ["employee-record-view", candidateId],
    enabled: !!candidateId,
    queryFn: async () => {
      const { data, error } = await db.from("candidates").select(COLUMNS).eq("id", candidateId).maybeSingle();
      if (error) throw error;
      const r = data as EmployeeViewRecord | null;
      if (!r) return null;
      const [unit, desig, dept, mgr] = await Promise.all([
        r.unit_id ? db.from("units").select("name,code").eq("id", r.unit_id).maybeSingle() : null,
        r.designation_id ? db.from("designations").select("name").eq("id", r.designation_id).maybeSingle() : null,
        r.department_id ? db.from("departments").select("name").eq("id", r.department_id).maybeSingle() : null,
        r.reports_to ? db.from("candidates").select("full_name,employee_code").eq("id", r.reports_to).maybeSingle() : null,
      ]);
      return {
        record: r,
        unit: unit?.data ? `${unit.data.name}${unit.data.code ? ` (${unit.data.code})` : ""}` : "",
        designation: (desig?.data?.name as string) ?? "",
        department: (dept?.data?.name as string) ?? "",
        manager: mgr?.data ? `${mgr.data.full_name}${mgr.data.employee_code ? ` (${mgr.data.employee_code})` : ""}` : "",
      };
    },
  });
}

type EmployeeRecordData = NonNullable<ReturnType<typeof useEmployeeRecord>["data"]>;

/** The whole read-only record: facts, uploaded documents and what the person holds. */
/** Who the person is, how to reach them and where they work: all the control room needs. */
const CONTACT_SECTIONS = new Set(["Work", "Personal & contact", "Address", "Physical & health"]);

function EmployeeRecordFacts({ data, contactOnly }: { data: EmployeeRecordData; contactOnly?: boolean }) {
  const r = data.record;
  const subject = { kind: "employee" as const, id: r.id, name: r.full_name };
  const links = useQuery({ queryKey: ["employee-rehire-links", r.id], staleTime: 60_000, queryFn: () => fetchRehireLinks(r.id) });
  const compliance = (r.compliance ?? {}) as Record<string, unknown>;
  const health = (r.physical_health ?? {}) as Record<string, unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  const text = (label: string, value: unknown) => ({ label, node: value ? String(value) : "" });
  const docLine = (no: unknown, on: unknown, till: unknown) => [
    no ? `No. ${String(no)}` : "", on ? `dated ${fmtDate(on as string)}` : "", till ? `valid till ${fmtDate(till as string)}` : "",
  ].filter(Boolean).join(" · ");
  const hidden = (label: string, field: SensitiveField, value: unknown) => ({
    label,
    node: value ? <SensitiveValue field={field} value={value} subject={subject} context="employee view" /> : "",
  });
  const sections: { title: string; icon: LucideIcon; rows: { label: string; node: React.ReactNode }[] }[] = [
    { title: "Work", icon: Briefcase, rows: [
      text("Role", humanRole(r.role_key)), text("Designation", data.designation), text("Department", data.department),
      text("Client / site", data.unit), text("Reports to", data.manager),
      text("Joining date", fmtDate(r.preferred_joining_date)),
      ...(links.data ?? []).map((l) => text(l.kind === "earlier" ? "Earlier employee ID" : "Rejoined as", [l.employee_code, l.site, l.kind === "earlier" ? l.left_on && `left ${fmtDate(l.left_on)}` : l.joined_on && `from ${fmtDate(l.joined_on)}`].filter(Boolean).join(" · "))), text("Type", r.non_billable ? "Internal staff (non-billable)" : "Client site (billable)"),
    ] },
    { title: "Personal & contact", icon: UserRound, rows: [
      text("Mobile", r.mobile), text("Email", r.email), contactOnly ? text("Date of birth", "") : hidden("Date of birth", "date_of_birth", r.date_of_birth),
      text("Gender", capital(r.gender)), text("Marital status", capital(r.marital_status)),
      text("Second mobile", r.alt_mobile), text("Birthplace", r.birthplace), text("Religion", capital(r.religion)),
      text("Languages", list(r.languages).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean).join(", ")),
      text("Emergency contact", [r.emergency_contact_name, r.emergency_contact_relation, r.emergency_contact_mobile].filter(Boolean).join(" · ")),
    ] },
    { title: "Identity & statutory", icon: IdCard, rows: [
      hidden("Aadhaar", "aadhaar_number", r.aadhaar_number), hidden("PAN", "pan_number", r.pan_number),
      hidden("UAN", "uan", compliance.uan), hidden("ESIC number", "esic_number", compliance.esic_number),
      text("PF number", compliance.epf_number ?? compliance.pf_number), text("ESIC dispensary", compliance.esic_dispensary),
      text("Medical certificate", docLine(r.medical_certificate_no, r.medical_certificate_date, r.medical_certificate_valid_till)),
      text("Police verification", docLine(r.police_verification_no, r.police_verification_date, r.police_verification_valid_till)),
    ] },
    { title: "Bank", icon: Landmark, rows: [
      text("Account holder", r.bank_account_holder), text("Bank", [r.bank_name, r.bank_branch].filter(Boolean).join(" · ")),
      hidden("Account number", "bank_account_number", r.bank_account_number), hidden("IFSC", "bank_ifsc", r.bank_ifsc),
      text("Account type", capital(r.bank_account_type)),
    ] },
    { title: "Family & background", icon: Users, rows: [
      ...readableOtherInfo(r.other_info as Record<string, unknown> | null).map((i) => text(i.label, i.value)),
      text("Ex-serviceman", r.is_ex_service ? "Yes" : ""),
      ...list(r.contacts).filter((c) => c?.name).map((c) => ({ ...text(capital(c.relation) || "Family", [c.name, c.mobile || c.phone].filter(Boolean).join(" · ")) })),
      ...list(r.educations).map((e) => text(e.education_name || "Education", [e.course, e.institution || e.university, e.year_of_passing].filter(Boolean).join(" · ") || "Yes")),
      ...list(r.experiences).map((e) => text("Worked at", [e.company_name, e.designation, e.location].filter(Boolean).join(" · "))),
    ] },
    { title: "Physical & health", icon: Heart, rows: [
      text("Blood group", health.blood_group), text("Height", health.height && `${health.height} cm`), text("Weight", health.weight && `${health.weight} kg`),
      text("Chest", health.chest), text("Waist", health.waist), text("Shoe size", health.shoe),
      text("Identification marks", marksText(health.identification_marks)), text("Disability", Number(health.disability_percent) > 0 ? `${health.disability_percent}%` : ""),
    ] },
    { title: "Address", icon: MapPin, rows: [text("Present", joinAddr(r, "present")), text("Permanent", joinAddr(r, "permanent"))] },
  ];

  return (
    <div className="space-y-4">
      {/* Same panels as My Profile; two balanced columns, reading order kept on phones. */}
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        {[["Work", "Bank", "Address", "Physical & health"], ["Personal & contact", "Identity & statutory", "Family & background"]].map((column) => (
          <div key={column[0]} className="min-w-0 space-y-3">
            {sections.filter((s) => column.includes(s.title) && (!contactOnly || CONTACT_SECTIONS.has(s.title)) && s.rows.some((x) => x.node)).map((s) => (
              <RecordPanel key={s.title} title={s.title} icon={s.icon}>
                <PanelFacts rows={s.rows.map((x) => ({ ...x, wide: s.title === "Address" }))} />
              </RecordPanel>
            ))}
          </div>
        ))}
      </div>
      <GuardCheckRecord candidateId={r.id} title="Presence checks this month" className="rounded-xl p-3" />
      {contactOnly ? null : (
        <>
          <EmployeeDocuments record={r} />
          <AssetsHeld candidateId={r.id} className="rounded-xl border-border/60 p-3" />
          <EmployeeHeldPay candidateId={r.id} className="border-border/60" />
          <EmployeeOwedToUs candidateId={r.id} className="border-border/60" />
        </>
      )}
    </div>
  );
}

/** The same record inside a page (full profile → Overview). */
export function EmployeeOverview({ candidateId }: { candidateId: string }) {
  const q = useEmployeeRecord(candidateId);
  if (q.isLoading) return <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  if (!q.data) return <p className="py-8 text-center text-sm text-muted-foreground">These details could not be loaded. Please open the page again.</p>;
  return <EmployeeRecordFacts data={q.data} />;
}

/**
 * Read-only employee / joiner view. Opened by every "View", eye and approval link; editing
 * happens only through the Edit button (shown when the caller passes onEdit, i.e. the user may
 * edit). A pending joiner's current approver gets Approve / Send back (reason required) here.
 */
export function EmployeeRecordView({
  candidateId,
  onClose,
  onEdit,
  review,
  contactOnly,
}: {
  candidateId: string | null;
  onClose: () => void;
  /** Control room: no ID scans, bank, identity numbers or money, and no way on to the full profile. */
  contactOnly?: boolean;
  /** Pass only when the user may edit this record. */
  onEdit?: (record: EmployeeViewRecord) => void;
  /** Joiner approval at the user's step. */
  review?: {
    canDecide: (record: EmployeeViewRecord) => boolean;
    approveLabel?: (record: EmployeeViewRecord) => string;
    busy?: boolean;
    onApprove: (record: EmployeeViewRecord) => void;
    /** Reason is required; the record is sent back to whoever added it. */
    onSendBack: (record: EmployeeViewRecord, reason: string) => void;
  };
}) {
  const canAttendance = useCurrentPermissions().can("attendance");
  const [sendingBack, setSendingBack] = useState(false);
  const [reason, setReason] = useState("");
  const q = useEmployeeRecord(candidateId);

  const r = q.data?.record;
  const code = personCode((r ?? {}) as Record<string, unknown>);
  const temp = r ? temporaryRequest({ employee_code: r.employee_code, onboarding_details: r.onboarding_details }) : null;
  const canDecide = !!r && !!review && r.status === "pending" && review.canDecide(r);
  const close = () => { setSendingBack(false); setReason(""); onClose(); };

  return (
    <Dialog open={!!candidateId} onOpenChange={(o) => !o && close()}>
      <DialogContent data-record-view="" className="gap-0">
        <DialogHeader className="!mb-0 z-10 sm:sticky sm:top-0 space-y-0 border-b border-border/70 bg-card px-5 py-4 pr-16 text-left sm:px-6 sm:pr-16">
          <div className="flex min-w-0 flex-wrap items-center gap-3 sm:flex-nowrap">
            <div className="flex min-w-0 grow basis-56 items-center gap-3">
            {r ? <EmployeeAvatar id={r.id} photoUrl={r.photo_url as string | null} thumbUrl={r.photo_thumb_url as string | null} className="h-12 w-12 shrink-0" fallbackToPhoto /> : null}
            <div className="min-w-0 flex-1">
              <DialogTitle className="flex min-w-0 items-center gap-2 text-lg leading-tight">
                <span className="truncate">{r ? r.full_name || "Unnamed" : "Employee details"}</span>
                {r ? <Badge variant="secondary" className="shrink-0 capitalize">{r.status === "approved" ? "active" : r.status ?? "—"}</Badge> : null}
              </DialogTitle>
              <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                {r ? [code.code ? `${code.label} ${code.code}` : "", q.data?.designation, q.data?.unit].filter(Boolean).join(" · ") : "Read-only view"}
              </p>
              <DialogDescription className="sr-only">Read-only employee record</DialogDescription>
            </div>
            </div>
            {r ? (
              <div className="flex shrink-0 items-center gap-2 max-sm:w-full">
                {contactOnly ? null : (
                  <Button variant="outline" size="sm" asChild className="gap-1">
                    <Link to="/admin/candidates/$id/details" params={{ id: r.id }} search={{ section: "basic" }}>
                      <ExternalLink className="h-4 w-4" /> Full profile
                    </Link>
                  </Button>
                )}
                {canAttendance ? (
                  <Button variant="outline" size="sm" asChild className="gap-1">
                    <Link to="/admin/attendance/employee" search={{ employee: r.id }} title="Duties at every site, in one sheet">
                      <CalendarDays className="h-4 w-4" /> Attendance
                    </Link>
                  </Button>
                ) : null}
                {onEdit && !canDecide ? (
                  <Button size="sm" className="gap-1" data-no-confirm="true" onClick={() => { onEdit(r); close(); }}>
                    {r.status === "rejected" ? <><Undo2 className="h-4 w-4" /> Fix &amp; resubmit</> : <><Edit2 className="h-4 w-4" /> Edit</>}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </DialogHeader>

        <div className="min-w-0 px-5 py-4 sm:px-6">
        {canDecide ? <p className="mb-4 text-sm text-muted-foreground">{temp ? "Temporary guard waiting for you. Check the photo, site and days, then approve or send back with a reason." : "New joiner waiting for you. Check the details and documents, then approve or send back with a reason."}</p> : null}
        {q.isLoading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : !r ? (
          <p className="py-8 text-center text-sm text-muted-foreground">This record was not found, or you don't have access to it.</p>
        ) : (
          <div className="space-y-3">
            {r.status === "rejected" && r.rejection_reason ? (
              <div className="flex items-start gap-2 rounded-lg bg-destructive/10 p-2 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> Sent back: {String(r.rejection_reason)}
              </div>
            ) : null}
            {temp ? (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                <p className="font-semibold">Temporary · {temp.days} {temp.days === 1 ? "day" : "days"}</p>
                <p className="mt-0.5">{formatDate(temp.startsOn)} to {formatDate(temp.endsOn)}. After approval the guard gets a TEMP ID and the app for these days only.</p>
              </div>
            ) : null}
            {isTempCode(String(r.employee_code ?? "")) && (r.status === "active" || r.status === "approved") ? <TemporaryAccessCard candidateId={r.id} mobile={String(r.mobile ?? "")} /> : null}
            {q.data ? <EmployeeRecordFacts data={q.data} contactOnly={contactOnly} /> : null}
            {sendingBack && (
              <div className="space-y-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
                <div className="text-sm font-medium">What needs to change?</div>
                <Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Aadhaar photo is blurred, upload a clear copy" />
              </div>
            )}
          </div>
        )}

        </div>

        {canDecide ? <DialogFooter className="sticky bottom-0 z-10 flex-wrap gap-2 border-t border-border/70 bg-card px-5 py-3 sm:px-6">
          {r && canDecide && review && (
            sendingBack ? (
              <Button variant="destructive" className="gap-1" disabled={review.busy || !reason.trim()} data-force-enabled="true"
                onClick={() => { review.onSendBack(r, reason.trim()); close(); }}>
                <Undo2 className="h-4 w-4" /> Send back
              </Button>
            ) : (
              <>
                <Button variant="outline" className={cn("gap-1 border-rose-200 text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:text-rose-300")}
                  data-force-enabled="true" disabled={review.busy} onClick={() => setSendingBack(true)}>
                  <Undo2 className="h-4 w-4" /> Send back
                </Button>
                <Button className="gap-1 bg-emerald-600 text-white hover:bg-emerald-700" data-force-enabled="true" disabled={review.busy}
                  onClick={() => review.onApprove(r)}>
                  {review.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  <span className="sm:hidden">Approve</span>
                  <span className="hidden sm:inline">{review.approveLabel?.(r) ?? "Approve"}</span>
                </Button>
              </>
            )
          )}
        </DialogFooter> : null}
      </DialogContent>
    </Dialog>
  );
}
