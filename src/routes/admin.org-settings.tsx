import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2 } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/PageHeader";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { useOrgSettings } from "@/lib/org-settings";
import { logActivity } from "@/lib/activity-log";
import { errorText } from "@/lib/form-copy";
import { CompanyGstRegistrations } from "@/components/CompanyGstRegistrations";

export const Route = createFileRoute("/admin/org-settings")({
  component: OrgSettingsPage,
  head: () => ({
    meta: [
      { title: "Company Settings | Radiant Control Center" },
      { name: "description", content: "Manage company, statutory, bank, and invoice settings." },
      { property: "og:title", content: "Company Settings | Radiant Control Center" },
      { property: "og:description", content: "Manage company, statutory, bank, and invoice settings." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

type FieldKey =
  | "company_name" | "company_gstin" | "company_state" | "company_state_code"
  | "registered_address" | "corporate_address" | "cin" | "pan" | "email" | "phone"
  | "bank_name" | "bank_account_no" | "bank_branch" | "bank_ifsc"
  | "supplier_type" | "msme_udyam_no" | "pf_number" | "esic_number"
  | "default_hsn_sac" | "invoice_declaration" | "invoice_note";

const FIELD_KEYS: FieldKey[] = [
  "company_name", "company_gstin", "company_state", "company_state_code",
  "registered_address", "corporate_address", "cin", "pan", "email", "phone",
  "bank_name", "bank_account_no", "bank_branch", "bank_ifsc",
  "supplier_type", "msme_udyam_no", "pf_number", "esic_number",
  "default_hsn_sac", "invoice_declaration", "invoice_note",
];

const GST_FOLLOWS_DEFAULT: FieldKey[] = ["company_gstin", "company_state", "company_state_code"];

function OrgSettingsPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useOrgSettings();
  const [form, setForm] = useState<Record<FieldKey, string>>(
    () => Object.fromEntries(FIELD_KEYS.map((k) => [k, ""])) as Record<FieldKey, string>,
  );

  useEffect(() => {
    if (!data) return;
    setForm(
      Object.fromEntries(
        FIELD_KEYS.map((k) => [k, (data as unknown as Record<string, string | null>)[k] ?? ""]),
      ) as Record<FieldKey, string>,
    );
  }, [data]);

  const set = (k: FieldKey) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const saveMut = useMutation({
    mutationFn: async () => {
      // Company GSTIN / state / state code follow the default GST number (trigger on branches).
      const payload = Object.fromEntries(
        FIELD_KEYS.filter((k) => !GST_FOLLOWS_DEFAULT.includes(k)).map((k) => [k, form[k].trim() || null]),
      ) as Record<string, string | null>;
      if (data?.id) {
        const { error } = await supabase
          .from("org_settings" as never)
          .update(payload as never)
          .eq("id", data.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("org_settings" as never)
          .insert(payload as never);
        if (error) throw error;
      }
      void logActivity({
        module: "Company Settings",
        action: "update",
        entityType: "org_settings",
        entityId: data?.id,
        entityLabel: form.company_name,
        details: payload,
      });
    },
    onSuccess: () => {
      toast.success("Company settings saved");
      void qc.invalidateQueries({ queryKey: ["org_settings"] });
    },
    onError: (e) => toast.error(errorText(e, "Save failed")),
  });

  // A plain function, not a component: a component made here would be new on every key press and lose the cursor.
  const field = (k: FieldKey, label: string, { hint, upper }: { hint?: string; upper?: boolean } = {}) => (
    <FormField label={label} hint={hint}>
      <Input
        readOnly={GST_FOLLOWS_DEFAULT.includes(k)}
        className={GST_FOLLOWS_DEFAULT.includes(k) ? "bg-muted/40" : undefined}
        value={form[k]}
        onChange={(e) => set(k)(upper ? e.target.value.toUpperCase() : e.target.value)}
      />
    </FormField>
  );

  return (
    <div>
      <PageHeader
        title="Company Settings"
        description="Legal entity, statutory registrations and bank details — printed on every tax invoice."
        crumbs={[{ label: "Control Center", to: "/admin/control-center" }, { label: "Company Settings" }]}
      />

      <form
        className="modern-business-form mx-auto max-w-3xl"
        onSubmit={(event) => {
          event.preventDefault();
          saveMut.mutate();
        }}
      >
        <section className="modern-form-section">
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent/15 text-accent">
              <Building2 className="h-5 w-5" />
            </div>
            <div>
              <div className="text-base font-semibold">Registered entity</div>
              <div className="text-sm text-muted-foreground">Header block of the tax invoice.</div>
            </div>
          </div>

          <div className="grid gap-4">
            {field("company_name", "Company Name")}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("company_gstin", "GSTIN", { upper: true })}
              {field("company_state_code", "State Code")}
            </div>
            {field("company_state", "State", { hint: "From the default GST number below — change it in GST numbers. Invoices to customers in the billing GST number's state → CGST + SGST, other states → IGST." })}
            {field("registered_address", "Registered Office Address")}
            {field("corporate_address", "Corporate Office Address")}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("cin", "CIN", { upper: true })}
              {field("pan", "PAN", { upper: true })}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {field("email", "E-Mail")}
              {field("phone", "Phone")}
            </div>
          </div>
        </section>

        <CompanyGstRegistrations companyPan={form.pan || data?.pan} />

        <section className="modern-form-section">
          <div className="mb-4 text-base font-semibold">Statutory registrations</div>
          <div className="grid gap-4 sm:grid-cols-2">
            {field("pf_number", "PF No.")}
            {field("esic_number", "ESIC No.")}
            {field("supplier_type", "Supplier Type", { hint: "e.g. MSME" })}
            {field("msme_udyam_no", "Udyam Registration No.", { upper: true })}
            {field("default_hsn_sac", "Default HSN / SAC", { hint: "Printed on every service line." })}
          </div>
        </section>

        <section className="modern-form-section">
          <div className="mb-4 text-base font-semibold">Bank details</div>
          <div className="grid gap-4 sm:grid-cols-2">
            {field("bank_name", "Bank Name")}
            {field("bank_account_no", "A/c No.")}
            {field("bank_branch", "Branch")}
            {field("bank_ifsc", "IFS Code", { upper: true })}
          </div>
        </section>

        <section className="modern-form-section">
          <div className="mb-4 text-base font-semibold">Invoice footer</div>
          <div className="grid gap-4">
            {field("invoice_declaration", "Declaration")}
            {field("invoice_note", "Note")}
          </div>
        </section>

        <div className="sticky-action-bar flex justify-end border-t border-border bg-card py-4 pb-8">
          <Button type="submit" disabled={saveMut.isPending || isLoading}>
            {saveMut.isPending ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
    </div>
  );
}

