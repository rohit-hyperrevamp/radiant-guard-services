// One read-only client (site) record, used everywhere a client is opened (owner 15-Dec): the left-menu Clients page
// and "View client" in Clients & Contracts. Edit (top right) opens the same client form as the Clients page, only
// for people with Clients (organizations › unit_manager) edit. The contract (rates, agreement) is a separate view.
import { LeadFromTag } from "@/components/sales/LeadFromTag";
import { Children, isValidElement, useMemo, useState, type ReactNode } from "react";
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
import { UnitFormDialog } from "@/components/clients/UnitFormDialog";
import { cn } from "@/lib/utils";
import { Fact, FactGroup, RecordHeader, StatusPill } from "@/components/RecordFacts";
import { ClientAgreementDetails } from "@/components/ClientAgreementDetails";

const db = supabase as unknown as { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

const yes = (v: boolean | null | undefined) => (v ? "Yes" : "No");
const money = (n: number | null | undefined) => (n ? `₹${Number(n).toLocaleString("en-IN")}` : "—");
const dateText = (d: string | null | undefined) =>
  d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
const joinAddr = (...parts: (string | null | undefined)[]) => parts.map((p) => (p ?? "").trim()).filter(Boolean).join(", ");

/** Dialog: the client record of one site, with Edit at the top right. */
export function ClientRecordDialog({ unitId, open, onOpenChange }: { unitId: string | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [editing, setEditing] = useState(false);
  // The full site list is read when the record opens, not with the page behind it.
  const { units, updateUnit } = useUnits({ load: open || editing });
  const { isSuperAdmin, canSub } = useCurrentPermissions();
  const canEdit = isSuperAdmin || canSub("organizations", "unit_manager", "edit");
  const unit = useMemo(() => units.find((u) => u.id === unitId) ?? null, [units, unitId]);
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent data-record-view="">
          <DialogTitle className="sr-only">{unit?.name ?? "Client"}</DialogTitle>
          {unit ? (
            <ClientRecordView unit={unit} onBack={() => onOpenChange(false)} onEdit={canEdit ? () => setEditing(true) : undefined} />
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
          onSubmit={async (data, opened) => {
            if (!canEdit) return { error: "You do not have permission to change clients", id: null };
            const r = await updateUnit(unit.id, data, opened ?? unit);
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
export function ClientRecordView({ unit: u, onEdit, onBack }: { unit: Unit; onEdit?: () => void; onBack?: () => void }) {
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
    <div data-client-record>
        <RecordHeader
          onBack={onBack}
          icon={Warehouse}
          eyebrow="Client"
          title={u.name || u.code}
          code={u.code}
          codeLabel="Client ID"
          meta={[org?.name, u.clientState || u.billingState]}
          tag={<LeadFromTag unitId={u.id} />}
          actions={onEdit ? (
            <Button size="sm" className="h-8 rounded-full" onClick={onEdit}><Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit</Button>
          ) : null}
        />
      <div className={cn("space-y-5", onBack ? "px-5 pb-6 pt-4 sm:px-6" : "pt-4")}>
      <div className="grid gap-5 xl:grid-cols-2">
        <FactGroup title="Overview">
          <Fact label="Organization">{org?.name ?? ""}</Fact>
          <Fact label="Nickname">{u.aliasName ?? ""}</Fact>
          <Fact label="Branch">{branch?.name ?? ""}</Fact>
          <Fact label="Status"><StatusPill active={active}>{active ? "Active" : "Inactive"}{u.isBillable === false ? " · Non-billable" : ""}</StatusPill></Fact>
          <Fact label="Onboarded on">{dateText(u.onboardingDate)}</Fact>
        </FactGroup>
        <ClientAgreementDetails unitId={u.id} variant="front" />
      </div>

      {/* Sections flow in two balanced columns; empty fields are left out so nothing wastes space. */}
      <div className="gap-x-8 lg:columns-2 [&>section]:mb-5 [&>section]:break-inside-avoid">
        <Card title="Client details" icon={Building2}>
          <Field label="Branch code" value={branch?.code} />
          <Field label="Client type" value={u.clientType} />
          <Field label="Zone" value={u.zone} />
          <Field label="Client SAP code" value={u.branchSapCode} />
          <Field label="Location" value={u.location} />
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

        <Card title="Contacts" icon={Phone}>
          <Field label="Reporting officers" value={officers.length ? officers.map((o) => `${o.name}${o.isPrimary ? " (primary)" : ""}${o.isActive === false ? " — inactive" : ""}`).join(", ") : ""} wide />
          <Field label="Emergency contact" value={contact(u.emergencyContactName, u.emergencyContactMobile)} />
          <Field label="Nearby hospital" value={contact(u.nearbyHospitalName, u.nearbyHospitalMobile)} />
          <Field label="Ambulance" value={contact(u.ambulanceName, u.ambulanceMobile)} />
          <Field label="Security service" value={contact(u.securityServiceName, u.securityServiceMobile)} />
        </Card>
      </div>
    </div>
    </div>
  );
}

const isEmpty = (v: ReactNode) => v == null || v === "" || (typeof v === "string" && (!v.trim() || v === "…"));

/** A flat section: small icon + title over aligned label | value rows. Empty rows are hidden. */
function Card({ title, icon: Icon, children }: { title: string; icon: typeof Building2; children: ReactNode; className?: string }) {
  const rows = Children.toArray(children).filter((c) => isValidElement<{ value: ReactNode }>(c) && !isEmpty(c.props.value));
  return (
    <section>
      <h3 className="mb-1 flex items-center gap-2 border-b border-border/70 pb-2 text-[13px] font-semibold">
        <Icon className="h-4 w-4 text-accent" /> {title}
        <span className="ml-auto text-[11px] font-normal text-muted-foreground">{rows.length ? "" : "Nothing recorded"}</span>
      </h3>
      {rows.length ? <dl className="divide-y divide-border/40">{rows}</dl> : null}
    </section>
  );
}

/** One aligned row: label column on the left, value on the right (stacks on phones). */
function Field({ label, value }: { label: string; value: ReactNode; wide?: boolean }) {
  return (
    <div className="grid gap-0.5 py-1.5 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-[13px] font-medium text-foreground">{value}</dd>
    </div>
  );
}
