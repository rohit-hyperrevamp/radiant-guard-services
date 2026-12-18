import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, Edit2, ExternalLink, Loader2, Undo2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmployeeAvatar } from "@/components/EmployeeAvatar";
import { SensitiveValue } from "@/components/SensitiveValue";
import { AssetsHeld } from "@/components/assets/AssetsHeld";
import { EmployeeHeldPay } from "@/components/HeldPay";
import { EmployeeOwedToUs } from "@/components/OwedToUs";
import type { SensitiveField } from "@/lib/sensitive";
import { cn } from "@/lib/utils";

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
}: {
  candidateId: string | null;
  onClose: () => void;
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
  const [sendingBack, setSendingBack] = useState(false);
  const [reason, setReason] = useState("");
  const q = useQuery({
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

  const r = q.data?.record;
  const subject = r ? { kind: "employee" as const, id: r.id, name: r.full_name } : undefined;
  const compliance = (r?.compliance ?? {}) as Record<string, unknown>;
  const canDecide = !!r && !!review && r.status === "pending" && review.canDecide(r);
  const close = () => { setSendingBack(false); setReason(""); onClose(); };

  const text = (label: string, value: unknown) => ({ label, node: value ? String(value) : "" });
  const docLine = (no: unknown, on: unknown, till: unknown) => [
    no ? `No. ${String(no)}` : "", on ? `dated ${fmtDate(on as string)}` : "", till ? `valid till ${fmtDate(till as string)}` : "",
  ].filter(Boolean).join(" · ");
  const hidden = (label: string, field: SensitiveField, value: unknown) => ({
    label,
    node: value ? <SensitiveValue field={field} value={value} subject={subject} context="employee view" /> : "",
  });
  const sections: { title: string; rows: { label: string; node: React.ReactNode }[] }[] = r ? [
    { title: "Work", rows: [
      text("Role", humanRole(r.role_key)), text("Designation", q.data?.designation), text("Department", q.data?.department),
      text("Client / site", q.data?.unit), text("Reports to", q.data?.manager),
      text("Joining date", fmtDate(r.preferred_joining_date)), text("Type", r.non_billable ? "Internal staff (non-billable)" : "Client site (billable)"),
    ] },
    { title: "Personal & contact", rows: [
      text("Mobile", r.mobile), text("Email", r.email), hidden("Date of birth", "date_of_birth", r.date_of_birth),
      text("Gender", r.gender), text("Marital status", r.marital_status),
      text("Emergency contact", [r.emergency_contact_name, r.emergency_contact_relation, r.emergency_contact_mobile].filter(Boolean).join(" · ")),
    ] },
    { title: "Identity & statutory", rows: [
      hidden("Aadhaar", "aadhaar_number", r.aadhaar_number), hidden("PAN", "pan_number", r.pan_number),
      hidden("UAN", "uan", compliance.uan), hidden("ESIC number", "esic_number", compliance.esic_number),
      text("Medical certificate", docLine(r.medical_certificate_no, r.medical_certificate_date, r.medical_certificate_valid_till)),
      text("Police verification", docLine(r.police_verification_no, r.police_verification_date, r.police_verification_valid_till)),
    ] },
    { title: "Bank", rows: [
      text("Account holder", r.bank_account_holder), text("Bank", [r.bank_name, r.bank_branch].filter(Boolean).join(" · ")),
      hidden("Account number", "bank_account_number", r.bank_account_number), hidden("IFSC", "bank_ifsc", r.bank_ifsc),
      text("Account type", r.bank_account_type),
    ] },
    { title: "Address", rows: [text("Present", joinAddr(r, "present")), text("Permanent", joinAddr(r, "permanent"))] },
  ] : [];

  return (
    <Dialog open={!!candidateId} onOpenChange={(o) => !o && close()}>
      <DialogContent className="dialog-responsive max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {/* Keep the title clear of the close button (top-right) at every width. */}
        <DialogHeader className="min-w-0 pr-12 sm:pr-12">
          <DialogTitle className="break-words">{canDecide ? "Review new joiner" : "Employee details"}</DialogTitle>
          <DialogDescription>
            {canDecide
              ? "Read-only. Check the details, then approve or send back with a reason."
              : "Read-only view. Hidden details (Aadhaar, PAN, bank, UAN, ESIC, date of birth) stay masked — use the eye."}
          </DialogDescription>
        </DialogHeader>

        {q.isLoading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : !r ? (
          <p className="py-8 text-center text-sm text-muted-foreground">This record was not found, or you don't have access to it.</p>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-xl border border-border/60 bg-muted/40 p-3">
              <EmployeeAvatar id={r.id} photoUrl={r.photo_url as string | null} thumbUrl={r.photo_thumb_url as string | null} className="h-12 w-12" fallbackToPhoto />
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-base font-semibold text-foreground">{r.full_name || "Unnamed"}</div>
                <div className="font-mono text-[11px] text-muted-foreground">{String(r.employee_code || r.candidate_code || "—")}</div>
              </div>
              <Badge variant="secondary" className="max-w-[40%] shrink-0 truncate capitalize">{r.status === "approved" ? "active" : r.status ?? "—"}</Badge>
            </div>
            {r.status === "rejected" && r.rejection_reason ? (
              <div className="flex items-start gap-2 rounded-lg bg-destructive/10 p-2 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> Sent back: {String(r.rejection_reason)}
              </div>
            ) : null}
            {sections.map((s) => {
              const rows = s.rows.filter((x) => x.node !== "" && x.node !== null && x.node !== undefined);
              if (!rows.length) return null;
              return (
                <section key={s.title} className="rounded-xl border border-border/60 px-3 py-2">
                  <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{s.title}</h3>
                  <dl className="divide-y divide-border/50">
                    {rows.map((x) => (
                      <div key={x.label} className="flex items-start justify-between gap-3 py-1.5">
                        <dt className="shrink-0 text-xs text-muted-foreground">{x.label}</dt>
                        <dd className="min-w-0 break-words text-right text-sm font-medium text-foreground">{x.node}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              );
            })}
            <AssetsHeld candidateId={r.id} className="rounded-xl border-border/60 p-3" />
            <EmployeeHeldPay candidateId={r.id} className="border-border/60" />
            <EmployeeOwedToUs candidateId={r.id} className="border-border/60" />
            {sendingBack && (
              <div className="space-y-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
                <div className="text-sm font-medium">What needs to change?</div>
                <Textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Aadhaar photo is blurred, upload a clear copy" />
              </div>
            )}
          </div>
        )}

        <DialogFooter className="flex-wrap gap-2">
          <Button variant="outline" onClick={close} data-no-confirm="true">Close</Button>
          {r && (
            <Button variant="ghost" asChild className="gap-1">
              <Link to="/admin/candidates/$id/details" params={{ id: r.id }} search={{ section: "basic" }}>
                <ExternalLink className="h-4 w-4" /> Full profile
              </Link>
            </Button>
          )}
          {r && onEdit && !canDecide && (
            <Button variant="outline" className="gap-1" data-no-confirm="true" onClick={() => { onEdit(r); close(); }}>
              {r.status === "rejected" ? <><Undo2 className="h-4 w-4" /> Fix &amp; resubmit</> : <><Edit2 className="h-4 w-4" /> Edit</>}
            </Button>
          )}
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
                <Button className="h-auto min-h-9 gap-1 whitespace-normal bg-emerald-600 text-left text-white hover:bg-emerald-700" data-force-enabled="true" disabled={review.busy}
                  onClick={() => review.onApprove(r)}>
                  {review.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  {review.approveLabel?.(r) ?? "Approve"}
                </Button>
              </>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
