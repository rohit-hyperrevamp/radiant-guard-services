// One read-only client (site) record, used everywhere a client is opened (owner 15-Dec): the left-menu Clients page
// and "View client" in Clients & Contracts. Edit (top right) opens the same client form as the Clients page, only
// for people with Clients (organizations › unit_manager) edit. The contract (rates, agreement) is a separate view.
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, ExternalLink, MapPin, Pencil, Phone, Receipt, ShieldCheck, Users, Wallet, Warehouse } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { notifySaved } from "@/components/ConfirmProvider";
import { logActivity } from "@/lib/activity-log";
import { useCurrentPermissions } from "@/lib/rbac";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { bonusFrequencyLabel, useBranches, useCustomers, useUnits, type Unit } from "@/lib/admin-data";
import { UnitFormDialog } from "@/routes/admin.customers.unit-manager";
import { cn } from "@/lib/utils";

const db = supabase as unknown as { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

const yes = (v: boolean | null | undefined) => (v ? "Yes" : "No");
const money = (n: number | null | undefined) => (n ? `₹${Number(n).toLocaleString("en-IN")}` : "—");
const dateText = (d: string | null | undefined) =>
  d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
const joinAddr = (...parts: (string | null | undefined)[]) => parts.map((p) => (p ?? "").trim()).filter(Boolean).join(", ");

/** Dialog: the client record of one site, with Edit at the top right. */
export function ClientRecordDialog({ unitId, open, onOpenChange }: { unitId: string | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { units, updateUnit } = useUnits();
  const { isSuperAdmin, canSub } = useCurrentPermissions();
  const canEdit = isSuperAdmin || canSub("organizations", "unit_manager", "edit");
  const unit = useMemo(() => units.find((u) => u.id === unitId) ?? null, [units, unitId]);
  const [editing, setEditing] = useState(false);
  return (
    <>
      <Dialog open={open && !editing} onOpenChange={onOpenChange}>
        <DialogContent data-workspace="" className="max-h-[94vh] overflow-y-auto">
          <DialogTitle className="sr-only">{unit?.name ?? "Client"}</DialogTitle>
          {unit ? (
            <ClientRecordView unit={unit} onEdit={canEdit ? () => setEditing(true) : undefined} />
          ) : (
            <p className="p-8 text-sm text-muted-foreground">Loading client…</p>
          )}
        </DialogContent>
      </Dialog>
      {unit ? (
        <UnitFormDialog
          open={editing}
          onOpenChange={(o) => setEditing(o)}
          editing={unit}
          units={units}
          onSubmit={async (data) => {
            if (!canEdit) return { error: "You do not have permission to change clients", id: null };
            const r = await updateUnit(unit.id, data);
            if (!r.ok) return { error: r.error, id: null };
            void logActivity({ module: "Clients", action: "update", entityType: "units", entityId: unit.id, entityLabel: unit.code, details: data as Record<string, unknown> });
            void notifySaved({ title: "Saved", description: "Client updated" });
            return { error: null, id: unit.id };
          }}
        />
      ) : null}
    </>
  );
}

/** The client record itself: header (name, organization, status, Edit) and the form's sections, read-only. */
export function ClientRecordView({ unit: u, onEdit }: { unit: Unit; onEdit?: () => void }) {
  const session = useHasSupabaseSession();
  const { customers } = useCustomers();
  const { branches } = useBranches();
  const org = customers.find((c) => c.id === u.customerId);
  const branch = branches.find((b) => b.id === u.branchId);

  const personIds = [u.hrExecutiveId, u.operationsManagerId, u.accountManagerId, u.payrollManagerId, u.complianceManagerId].filter(Boolean) as string[];
  const lookups = useQuery({
    queryKey: ["client-record-lookups", u.id, personIds.join(","), u.mappingPayrollWindowId ?? "", u.esicBranchId ?? ""],
    enabled: session,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [people, win, esic] = await Promise.all([
        personIds.length ? db.from("candidates").select("id,full_name,employee_code").in("id", personIds) : Promise.resolve({ data: [] }),
        u.mappingPayrollWindowId ? db.from("payroll_windows").select("label,window_start_day,window_end_day").eq("id", u.mappingPayrollWindowId).maybeSingle() : Promise.resolve({ data: null }),
        u.esicBranchId ? db.from("esic_branches").select("location,esic_code").eq("id", u.esicBranchId).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      const names = new Map<string, string>(((people.data ?? []) as { id: string; full_name: string; employee_code: string | null }[])
        .map((p) => [p.id, p.employee_code ? `${p.full_name} (${p.employee_code})` : p.full_name]));
      const w = win.data as { label: string | null; window_start_day: number; window_end_day: number } | null;
      const e = esic.data as { location: string; esic_code: string } | null;
      return {
        names,
        window: w ? (w.label || `${w.window_start_day} to ${w.window_end_day}`) : "",
        esic: e ? `${e.location} · ${e.esic_code}` : "",
      };
    },
  });
  const person = (id?: string) => (id ? lookups.data?.names.get(id) ?? "…" : "");

  const siteAddress = joinAddr(u.clientAddress, u.clientCity, u.clientDistrict, u.clientState, u.clientPincode);
  const billingAddress = joinAddr(u.billingAddress1, u.billingAddress2, u.billingCity, u.billingDistrict, u.billingState, u.billingPincode, u.billingCountry);
  const shippingAddress = u.shippingSameAsBilling
    ? "Same as billing"
    : u.shippingSameAsOrg
      ? "Same as organization"
      : joinAddr(u.shippingAddress1, u.shippingAddress2, u.shippingCity, u.shippingDistrict, u.shippingState, u.shippingPincode, u.shippingCountry);
  const mapUrl = u.latitude != null && u.longitude != null ? `https://www.google.com/maps/search/?api=1&query=${u.latitude},${u.longitude}` : null;
  const officers = (u.reportingOfficers ?? []).filter((o) => o.name?.trim());
  const contact = (name: string, mobile: string) => [name, mobile].filter((x) => x?.trim()).join(" · ");
  const active = u.status === "active";

  return (
    <div className="space-y-4" data-client-record>
      <section className="rounded-[var(--r-card)] border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[rgb(var(--tint-blue))] text-accent"><Warehouse className="h-5 w-5" /></span>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Client</div>
              <h2 className="mt-1 text-2xl font-semibold leading-tight tracking-tight">{u.name || u.code}</h2>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Pill>{u.code}</Pill>
                {org ? <Pill icon={<Building2 className="h-3 w-3" />}>{org.name}</Pill> : null}
                {branch ? <Pill>{branch.name}</Pill> : null}
                {u.clientState || u.billingState ? <Pill>{u.clientState || u.billingState}</Pill> : null}
                <Pill tone={active ? "good" : "muted"}>{active ? "Active" : "Inactive"}</Pill>
                {u.isBillable === false ? <Pill tone="muted">Non-billable</Pill> : null}
              </div>
            </div>
          </div>
          {onEdit ? (
            <Button variant="outline" className="shrink-0 rounded-full sm:mr-10" onClick={onEdit}>
              <Pencil className="mr-1.5 h-4 w-4" /> Edit
            </Button>
          ) : null}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Client details" icon={Building2}>
          <Field label="Organization" value={org?.name} />
          <Field label="Branch" value={branch ? `${branch.name}${branch.code ? ` (${branch.code})` : ""}` : ""} />
          <Field label="Client type" value={u.clientType} />
          <Field label="Zone" value={u.zone} />
          <Field label="Client SAP code" value={u.branchSapCode} />
          <Field label="Location" value={u.location} />
          <Field label="Onboarded on" value={dateText(u.onboardingDate)} />
          <Field label="Closed on" value={dateText(u.closingDate)} />
          <Field label="Description" value={u.description} wide />
        </Card>

        <Card title="Billing" icon={Receipt}>
          <Field label="Bill to" value={[u.billingSalutation, u.billingName].filter(Boolean).join(" ")} />
          <Field label="PAN" value={u.panNumber} />
          <Field label="GST" value={u.gstPayable ? [u.gstType, u.gstNumber].filter(Boolean).join(" · ") || "Payable" : "Not payable"} />
          <Field label="Separate MIS" value={yes(u.separateMis)} />
          <Field label="Billing address" value={billingAddress} wide />
        </Card>

        <Card title="Site & deployment" icon={MapPin}>
          <Field label="Site address" value={siteAddress} wide />
          <Field label="Shipping address" value={shippingAddress} wide />
          <Field label="Map" value={mapUrl ? (
            <a href={mapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
              Open in Google Maps <ExternalLink className="h-3 w-3" />
            </a>
          ) : ""} />
        </Card>

        <Card title="Statutory" icon={ShieldCheck}>
          <Field label="Professional tax" value={u.enablePt ? "On" : "Off"} />
          <Field label="Labour welfare fund" value={u.enableLwf ? "On" : "Off"} />
          <Field label="ESIC branch" value={lookups.data?.esic} />
          <Field label="EPF wage cap" value={u.epfCapEnabled ? "On (₹15,000 ceiling)" : "Off"} />
          <Field label="Bonus" value={u.bonusEnabled ? `On · ${bonusFrequencyLabel(u.bonusFrequency)}` : "Off"} />
          <Field label="Public holidays" value={u.phEnabled ? `On · ×${u.phMultiplier}${u.phDayValue != null ? ` · day value ${u.phDayValue}` : ""}` : "Off"} />
        </Card>

        <Card title="Inclusions" icon={Wallet}>
          <Field label="Uniform" value={u.uniformIncluded ? "Included" : `Charged · ${money(u.uniformFeeAmount)}`} />
          <Field label="Recruitment fee" value={u.recruitmentFeeEnabled ? money(u.recruitmentFeeAmount) : "Off"} />
          <Field label="GPA / insurance" value={u.gpaipEnabled ? money(u.gpaipAmount) : "Off"} />
          <Field label="Salary slip required" value={u.salarySlipRequired == null ? "" : yes(u.salarySlipRequired)} />
        </Card>

        <Card title="People & pay cycle" icon={Users}>
          <Field label="HR executive" value={person(u.hrExecutiveId)} />
          <Field label="Operations manager" value={person(u.operationsManagerId)} />
          <Field label="Account manager" value={person(u.accountManagerId)} />
          <Field label="Payroll manager" value={person(u.payrollManagerId)} />
          <Field label="Compliance manager" value={person(u.complianceManagerId)} />
          <Field label="Payroll window" value={lookups.data?.window} />
          <Field label="Pay day" value={u.mappingPayDay} />
          <Field label="Dividing factor" value={u.dividingFactor} />
          <Field label="Compliance" value={[u.complianceFrequency, u.complianceReportFormat].filter(Boolean).join(" · ")} />
        </Card>

        <Card title="Contacts" icon={Phone} className="lg:col-span-2">
          <Field label="Reporting officers" value={officers.length ? officers.map((o) => `${o.name}${o.isPrimary ? " (primary)" : ""}${o.isActive === false ? " — inactive" : ""}`).join(", ") : ""} wide />
          <Field label="Emergency contact" value={contact(u.emergencyContactName, u.emergencyContactMobile)} />
          <Field label="Nearby hospital" value={contact(u.nearbyHospitalName, u.nearbyHospitalMobile)} />
          <Field label="Ambulance" value={contact(u.ambulanceName, u.ambulanceMobile)} />
          <Field label="Security service" value={contact(u.securityServiceName, u.securityServiceMobile)} />
        </Card>
      </div>
    </div>
  );
}

function Card({ title, icon: Icon, children, className }: { title: string; icon: typeof Building2; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-[var(--r-card)] border border-border bg-card p-5 shadow-sm", className)}>
      <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold"><Icon className="h-4 w-4 text-accent" /> {title}</h3>
      <dl className="grid gap-x-6 gap-y-3.5 sm:grid-cols-2">{children}</dl>
    </section>
  );
}

function Field({ label, value, wide }: { label: string; value: ReactNode; wide?: boolean }) {
  const empty = value == null || value === "" || (typeof value === "string" && !value.trim());
  return (
    <div className={cn("min-w-0", wide && "sm:col-span-2")}>
      <dt className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{label}</dt>
      <dd className={cn("mt-0.5 break-words text-sm", empty ? "text-muted-foreground/60" : "text-foreground")}>{empty ? "—" : value}</dd>
    </div>
  );
}

function Pill({ children, tone, icon }: { children: ReactNode; tone?: "good" | "muted"; icon?: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium",
      tone === "good" ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
        : tone === "muted" ? "border-border bg-muted text-muted-foreground" : "border-border bg-muted/40")}>
      {icon}{children}
    </span>
  );
}
