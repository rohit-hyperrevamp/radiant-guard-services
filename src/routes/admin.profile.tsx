import { LETTER_LABELS, decodeLetter, letterPdf } from "@/lib/employment-letters";
import { fmtDate } from "@/lib/crm";
import { runExport } from "@/lib/export-progress";
import { toSalaryRow } from "@/lib/salary-structure";
import { MyDocumentFollowup } from "@/components/recruitment/MyDocumentFollowup";
import { uploadFollowupDocument } from "@/lib/document-followup-data";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Briefcase, FileText, Loader2, Settings2, UserRound, Users, Wallet, type LucideIcon } from "lucide-react";
import { computeWages, type ContractResourceLike } from "@/lib/payroll-calc";
import { PageHeader } from "@/components/PageHeader";
import { MarkAttendanceCard } from "@/components/MarkAttendanceCard";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { DOC_TYPE_LABELS, generateDocumentPdf, downloadBlob, type DocType } from "@/lib/company-documents";
import { logActivity } from "@/lib/activity-log";
import { personCode } from "@/lib/employee-files";
import { useSessionState } from "@/lib/use-session-state";
import { cn } from "@/lib/utils";
import { CameraCaptureDialog } from "@/components/profile/CameraCaptureDialog";
import { CompletenessBand, useProfileItems } from "@/components/profile/ProfileCompleteness";
import { ProfileHeader } from "@/components/profile/ProfileHeader";
import { AboutPanel, DocumentsPanel, PayPanel, WorkPanel } from "@/components/profile/ProfilePanels";
import { ProfileSettings } from "@/components/profile/ProfileSettings";
import type { ProfileData, SignedDocRow } from "@/components/profile/types";

export const Route = createFileRoute("/admin/profile")({
  component: ProfilePage,
  head: () => ({
    meta: [
      { title: "My Profile | Radiant Guard Services" },
      { name: "description", content: "View your Radiant employee profile, posting, CTC, and documents." },
      { property: "og:title", content: "My Profile | Radiant Guard Services" },
      { property: "og:description", content: "View your Radiant employee profile, posting, CTC, and documents." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

type LookupRow = { id: string; name: string };
type UnitRow = { id: string; name: string; city?: string };
type Tab = "about" | "work" | "documents" | "pay" | "settings";
const TABS: { key: Tab; label: string; name: string; icon: LucideIcon }[] = [
  { key: "about", label: "About", name: "About me", icon: UserRound },
  { key: "work", label: "Work", name: "My work", icon: Briefcase },
  { key: "documents", label: "Documents", name: "My documents", icon: FileText },
  { key: "pay", label: "Pay", name: "My pay details", icon: Wallet },
  { key: "settings", label: "Settings", name: "Settings", icon: Settings2 },
];

function ProfilePage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  function handleSignOut() {
    logout();
    navigate({ to: "/login", replace: true });
  }
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [downloadingDoc, setDownloadingDoc] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [tab, setTab] = useSessionState<Tab>("profile:tab", "about");

  const phone = useMemo(
    () => (user?.phone ?? "").replace(/\D/g, "").slice(-10),
    [user?.phone],
  );

  const profileQ = useQuery({
    queryKey: ["my-profile", phone],
    enabled: !!phone,
    queryFn: async (): Promise<ProfileData | null> => {
      const { data, error } = await supabase
        .from("candidates")
        .select(
          "id,full_name,employee_code,candidate_code,status,role_key,photo_url,aadhaar_image_url,aadhaar_back_image_url,pan_image_url,signature_url,aadhaar_number,pan_number,mobile,email,date_of_birth,gender,marital_status,present_address1,present_address2,present_city,present_state,present_pincode,permanent_address1,permanent_city,permanent_state,permanent_pincode,bank_account_holder,bank_account_number,bank_ifsc,bank_name,bank_branch,bank_account_type,emergency_contact_name,emergency_contact_relation,emergency_contact_mobile,preferred_joining_date,approved_at,unit_id,designation_id,reports_to,documents,identification_proofs,assigned_asset_ids,compliance,physical_health,contacts,nominations,references,languages,experiences,educations,extra_curricular,criminal_history,other_info,offboarding_details",
        )
        .eq("mobile", phone).neq("status", "inactive")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const row = data as any;
      const arr = (v: any) => (Array.isArray(v) ? v : []);
      return {
        ...row,
        blood_group: row.physical_health?.blood_group ?? "",
        physical_health_full: row.physical_health ?? {},
        other_info: row.other_info ?? {},
        compliance: row.compliance && typeof row.compliance === "object" ? row.compliance : null,
        offboarding_details: row.offboarding_details && typeof row.offboarding_details === "object" ? row.offboarding_details : null,
        documents: arr(row.documents),
        identification_proofs: arr(row.identification_proofs),
        assigned_asset_ids: arr(row.assigned_asset_ids),
        contacts: arr(row.contacts),
        nominations: arr(row.nominations),
        references: arr(row.references),
        languages: arr(row.languages),
        experiences: arr(row.experiences),
        educations: arr(row.educations),
        extra_curricular: arr(row.extra_curricular),
        criminal_history: row.criminal_history ?? { has_history: false, incidents: [] },
      } as ProfileData;
    },
  });

  const profile = profileQ.data ?? null;
  const items = useProfileItems({
    record: profile as (Record<string, unknown> & { id: string }) | null,
    onPhoto: () => fileRef.current?.click(), onChecklist: () => setChecklistOpen(true),
  });

  const lookupsQ = useQuery({
    queryKey: ["my-profile-lookups", profile?.unit_id, profile?.designation_id, profile?.role_key],
    enabled: !!profile,
    queryFn: async () => {
      const [unitRes, desigRes, roleRes, assetRes] = await Promise.all([
        profile?.unit_id
          ? supabase
              .from("units")
              .select("id,name,billing_city")
              .eq("id", profile.unit_id)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null } as any),
        profile?.designation_id
          ? supabase
              .from("designations")
              .select("id,name")
              .eq("id", profile.designation_id)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null } as any),
        profile?.role_key
          ? supabase.from("roles").select("key,name").eq("key", profile.role_key).maybeSingle()
          : Promise.resolve({ data: null, error: null } as any),
        profile?.assigned_asset_ids?.length
          ? supabase.from("assets").select("id,name").in("id", profile.assigned_asset_ids)
          : Promise.resolve({ data: [], error: null } as any),
      ]);
      return {
        // `units.city` doesn't exist live; the site's city is billing_city.
        unit: unitRes.data
          ? {
              id: (unitRes.data as { id: string }).id,
              name: (unitRes.data as { name: string }).name,
              city: (unitRes.data as { billing_city?: string | null }).billing_city || undefined,
            } satisfies UnitRow
          : null,
        designation: (desigRes.data as LookupRow | null) ?? null,
        role: (roleRes.data as { key: string; name: string } | null) ?? null,
        assets: (assetRes.data as LookupRow[] | null) ?? [],
      };
    },
  });

  const stockBalanceQ = useQuery({
    queryKey: ["my-stock-balance", profile?.id],
    enabled: !!profile?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inv_stock_balances" as never)
        .select("item_id,size_value,qty,inv_items(id,name,item_code,unit)")
        .eq("location_id", profile!.id)
        .in("location_type", ["guard", "security_guard", "field_officer", "candidate", "employee"]);
      if (error) throw error;
      type Row = {
        item_id: string;
        size_value: string;
        qty: number;
        inv_items: { id: string; name: string; item_code: string; unit: string } | null;
      };
      return ((data as unknown as Row[]) ?? [])
        .filter((r) => Number(r.qty) > 0)
        .map((r) => ({
          item_id: r.item_id,
          item_name: r.inv_items?.name ?? "Unknown item",
          item_code: r.inv_items?.item_code ?? "",
          unit: r.inv_items?.unit ?? "",
          size_value: r.size_value ?? "",
          qty: Number(r.qty),
        }));
    },
  });

  useEffect(() => {
    if (!profile?.id) return;
    const ch = supabase
      .channel(`profile-stock-${profile.id}`)
      .on(
        "postgres_changes" as never,
        { event: "*", schema: "public", table: "inv_stock_movements", filter: `location_id=eq.${profile.id}` } as never,
        () => { void stockBalanceQ.refetch(); },
      )
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [profile?.id, stockBalanceQ]);


  const postingsQ = useQuery({
    queryKey: ["my-postings", profile?.id, profile?.reports_to],
    enabled: !!profile?.id,
    queryFn: async () => {
      const { data: cu, error: cuErr } = await supabase
        .from("candidate_units")
        .select("unit_id,is_primary,sort_order")
        .eq("candidate_id", profile!.id)
        .order("is_primary", { ascending: false })
        .order("sort_order", { ascending: true });
      if (cuErr) throw cuErr;
      const unitIds = Array.from(
        new Set(
          [
            ...(cu ?? []).map((r: any) => r.unit_id),
            profile?.unit_id,
          ].filter(Boolean) as string[],
        ),
      );
      let units: any[] = [];
      if (unitIds.length) {
        const { data: u, error: uErr } = await supabase
          .from("units")
          .select(
            "id,code,name,location,billing_city,billing_state,branch_id,customer_id,reporting_officers,emergency_contact_name,emergency_contact_mobile,nearby_hospital_name,nearby_hospital_mobile",
          )
          .in("id", unitIds);
        if (uErr) throw uErr;
        units = u ?? [];
      }
      const branchIds = Array.from(
        new Set(units.map((u) => u.branch_id).filter(Boolean)),
      );
      const customerIds = Array.from(
        new Set(units.map((u) => u.customer_id).filter(Boolean)),
      );
      const [branchesRes, customersRes] = await Promise.all([
        branchIds.length
          ? supabase.from("branches").select("id,name,code").in("id", branchIds)
          : Promise.resolve({ data: [], error: null } as any),
        customerIds.length
          ? supabase.from("customers").select("id,name,short_name").in("id", customerIds)
          : Promise.resolve({ data: [], error: null } as any),
      ]);
      const branchMap = new Map<string, any>(
        ((branchesRes.data as any[]) ?? []).map((b: any) => [b.id, b]),
      );
      const customerMap = new Map<string, any>(
        ((customersRes.data as any[]) ?? []).map((c: any) => [c.id, c]),
      );
      const cuMap = new Map<string, any>(
        ((cu ?? []) as any[]).map((r: any) => [r.unit_id, r]),
      );
      const ownPostings = units
        .map((u: any) => ({
          ...u,
          is_primary:
            cuMap.get(u.id)?.is_primary || u.id === profile?.unit_id,
          branch: branchMap.get(u.branch_id) ?? null,
          customer: customerMap.get(u.customer_id) ?? null,
        }))
        .sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0));

      // Units overseen as a reporting officer (matched by full name on units.reporting_officers JSONB)
      let overseenUnits: any[] = [];
      if (profile?.full_name) {
        const { data: ou } = await supabase
          .from("units")
          .select(
            "id,code,name,location,billing_city,billing_state,branch_id,customer_id,reporting_officers,emergency_contact_name,emergency_contact_mobile,nearby_hospital_name,nearby_hospital_mobile",
          )
          // JSONB containment needs a JSON literal: `.contains()` with an array of
          // objects serialises as a Postgres array ("{[object Object]}") → 22P02.
          .filter("reporting_officers", "cs", JSON.stringify([{ name: profile.full_name }]));
        const ownIds = new Set(ownPostings.map((u: any) => u.id));
        const extraBranchIds = Array.from(
          new Set(((ou as any[]) ?? []).map((u: any) => u.branch_id).filter(Boolean)),
        ).filter((id) => !branchMap.has(id as string));
        const extraCustomerIds = Array.from(
          new Set(((ou as any[]) ?? []).map((u: any) => u.customer_id).filter(Boolean)),
        ).filter((id) => !customerMap.has(id as string));
        if (extraBranchIds.length) {
          const { data: b } = await supabase
            .from("branches")
            .select("id,name,code")
            .in("id", extraBranchIds as string[]);
          for (const row of (b as any[]) ?? []) branchMap.set(row.id, row);
        }
        if (extraCustomerIds.length) {
          const { data: c } = await supabase
            .from("customers")
            .select("id,name,short_name")
            .in("id", extraCustomerIds as string[]);
          for (const row of (c as any[]) ?? []) customerMap.set(row.id, row);
        }
        overseenUnits = ((ou as any[]) ?? [])
          .filter((u: any) => !ownIds.has(u.id))
          .map((u: any) => ({
            ...u,
            branch: branchMap.get(u.branch_id) ?? null,
            customer: customerMap.get(u.customer_id) ?? null,
          }));
      }

      // Direct reports — candidates who report to this profile
      const { data: reportsRaw } = await supabase
        .from("candidates")
        .select("id,full_name,employee_code,mobile,designation_id,photo_url,status,unit_id")
        .eq("reports_to", profile!.id)
        .order("full_name", { ascending: true });
      const reportDesigIds = Array.from(
        new Set(((reportsRaw as any[]) ?? []).map((r: any) => r.designation_id).filter(Boolean)),
      );
      const reportUnitIds = Array.from(
        new Set(((reportsRaw as any[]) ?? []).map((r: any) => r.unit_id).filter(Boolean)),
      );
      const [reportDesigsRes, reportUnitsRes] = await Promise.all([
        reportDesigIds.length
          ? supabase.from("designations").select("id,name").in("id", reportDesigIds as string[])
          : Promise.resolve({ data: [] } as any),
        reportUnitIds.length
          ? supabase.from("units").select("id,name").in("id", reportUnitIds as string[])
          : Promise.resolve({ data: [] } as any),
      ]);
      const desigMap = new Map<string, string>(
        ((reportDesigsRes.data as any[]) ?? []).map((d: any) => [d.id, d.name]),
      );
      const unitNameMap = new Map<string, string>(
        ((reportUnitsRes.data as any[]) ?? []).map((u: any) => [u.id, u.name]),
      );
      const directReports = ((reportsRaw as any[]) ?? []).map((r: any) => ({
        ...r,
        designation_name: desigMap.get(r.designation_id) ?? "",
        unit_name: unitNameMap.get(r.unit_id) ?? "",
      }));

      let manager: any = null;
      if (profile?.reports_to) {
        const { data: m } = await supabase
          .from("candidates")
          .select("id,full_name,employee_code,mobile,designation_id,photo_url")
          .eq("id", profile.reports_to)
          .maybeSingle();
        if (m) {
          let desigName = "";
          if ((m as any).designation_id) {
            const { data: d } = await supabase
              .from("designations")
              .select("name")
              .eq("id", (m as any).designation_id)
              .maybeSingle();
            desigName = (d as any)?.name ?? "";
          }
          manager = { ...(m as any), designation_name: desigName };
        }
      }
      return { postings: ownPostings, overseenUnits, manager, directReports };
    },
  });

  const docsQ = useQuery({
    queryKey: ["my-signed-docs", profile?.id],
    enabled: !!profile?.id,
    queryFn: async (): Promise<SignedDocRow[]> => {
      const { data, error } = await supabase
        .from("employee_signed_documents")
        .select(
          "id,doc_type,version,signed_at,issued_at,rendered_body,employee_signature_data,company_signature_data",
        )
        .eq("candidate_id", profile!.id)
        .order("signed_at", { ascending: false });
      if (error) throw error;
      // A letter HR is still preparing is not the employee's yet.
      return ((data ?? []) as unknown as (SignedDocRow & { issued_at: string | null })[]).filter((d) => d.issued_at || !decodeLetter(d.rendered_body ?? ""));
    },
  });

  const salaryQ = useQuery({
    queryKey: [
      "my-salary-slip",
      profile?.id,
      profile?.unit_id,
      profile?.designation_id,
      profile?.role_key,
    ],
    enabled:
      !!profile?.id &&
      ((!!profile?.unit_id && !!profile?.designation_id) || !!profile?.role_key),
    queryFn: async () => {
      let contract: any = null;
      let res: any = null;

      if (profile?.unit_id && profile?.designation_id) {
        // Billable employee: salary against client contract on their unit + designation.
        const { data: contracts, error: cErr } = await supabase
          .from("client_contracts")
          .select("id, contract_code, start_date, end_date, status, unit_id, record_type")
          .eq("unit_id", profile.unit_id)
          .eq("record_type", "client")
          .eq("status", "active")
          .order("start_date", { ascending: false });
        if (cErr) throw cErr;
        contract = (contracts ?? [])[0];
        if (!contract) return null;

        const { data, error: rErr } = await supabase
          .from("contract_resources")
          .select(
            "id, gross, components, deductions, benefits, employer_contributions, designation_id, payroll_day_base_id, salary_structure",
          )
          .eq("contract_id", contract.id)
          .eq("designation_id", profile.designation_id)
          .limit(1)
          .maybeSingle();
        if (rErr) throw rErr;
        res = data;
      } else if (profile?.role_key) {
        // Non-billable employee: salary against Radiant Guard internal contract, keyed by role.
        const { data: contracts, error: cErr } = await supabase
          .from("client_contracts")
          .select("id, contract_code, start_date, end_date, status, unit_id, record_type")
          .eq("is_internal" as never, true as never)
          .eq("status", "active")
          .limit(1);
        if (cErr) throw cErr;
        contract = (contracts ?? [])[0];
        if (!contract) return null;

        const { data, error: rErr } = await supabase
          .from("contract_resources")
          .select(
            "id, gross, components, deductions, benefits, employer_contributions, designation_id, payroll_day_base_id, salary_structure",
          )
          .eq("contract_id", contract.id)
          .eq("role_key" as never, profile.role_key as never)
          .limit(1)
          .maybeSingle();
        if (rErr) throw rErr;
        res = data;
      } else {
        return null;
      }

      if (!res) return { contract, resource: null as null, wages: null as null, pdb: null as null };
      // The employee's pay follows the role's salary structure, not the billing lines.
      res = toSalaryRow(res as Record<string, unknown>) as typeof res;


      let pdb: any = null;
      if (res.payroll_day_base_id) {
        const { data } = await supabase
          .from("payroll_day_bases")
          .select("id, method, fixed_days, weekly_off_day")
          .eq("id", res.payroll_day_base_id)
          .maybeSingle();
        pdb = data;
      }

      const now = new Date();
      const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      const periodDayCount = periodEnd.getDate();

      const resourceLike: ContractResourceLike = {
        designationId: (res.designation_id ?? "") as string,
        components: (res.components as any) ?? [],
        benefits: (res.benefits as any) ?? [],
        deductions: (res.deductions as any) ?? [],
        employerContributions: (res.employer_contributions as any) ?? [],
        payrollDayBase: pdb
          ? {
              method: pdb.method,
              fixedDays: pdb.fixed_days,
              weeklyOffDay: pdb.weekly_off_day,
            }
          : null,
      };

      // Default slip: assume full attendance (tDays = baseDays)
      // First call with tDays=0 to resolve baseDays, then recompute.
      const probe = computeWages(
        { pDays: 0, otHours: 0, otDays: 0, phDays: 0, otherPaidDays: 0, tDays: 0 },
        resourceLike,
        periodDayCount,
      );
      const wages = computeWages(
        { pDays: probe.baseDays, otHours: 0, otDays: 0, phDays: 0, otherPaidDays: 0, tDays: probe.baseDays },
        resourceLike,
        periodDayCount,
      );

      return {
        contract,
        resource: res,
        wages,
        period: {
          start: periodStart.toISOString().slice(0, 10),
          end: periodEnd.toISOString().slice(0, 10),
          label: periodStart.toLocaleString("en-IN", { month: "long", year: "numeric" }),
          days: periodDayCount,
        },
      };
    },
  });

  async function handlePhoto(file: File) {
    if (!profile) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please choose an image file");
      return;
    }
    setUploadingPhoto(true);
    try {
      const ext = file.name.split(".").pop() || "jpg";
      // The record id, never the Aadhaar number: hidden details do not belong in a file link.
      const path = `photo/${profile.id}-${Date.now()}.${ext}`;
      const up = await supabase.storage
        .from("candidate-files")
        .upload(path, file, { upsert: true, contentType: file.type });
      if (up.error) throw up.error;
      const { data: signed, error: signErr } = await supabase.storage
        .from("candidate-files")
        .createSignedUrl(path, 60 * 60 * 24 * 365 * 10);
      if (signErr) throw signErr;
      const url = signed.signedUrl;
      const upd = await supabase
        .from("candidates")
        .update({ photo_url: url })
        .eq("id", profile.id)
        .select("id");
      if (upd.error) throw upd.error;
      if (!upd.data?.length) {
        // Most people may not change their own record: the photo goes to HR, who verifies it onto the record.
        await supabase.storage.from("candidate-files").remove([path]);
        await uploadFollowupDocument(profile.id, undefined, "photo", file);
        toast.success("Photo sent to HR. It shows here once they verify it.");
        void qc.invalidateQueries({ queryKey: ["my-document-followup"] });
        void qc.invalidateQueries({ queryKey: ["my-document-items"] });
        return;
      }
      void logActivity({
        module: "My Profile",
        action: "update",
        entityType: "candidates",
        entityId: profile.id,
        entityLabel: profile.full_name,
        details: { field: "photo_url" },
      });
      toast.success("Photo updated");
      qc.invalidateQueries({ queryKey: ["my-profile", phone] });
    } catch (e: any) {
      toast.error(e?.message || "Upload failed");
    } finally {
      setUploadingPhoto(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleDownloadSigned(row: SignedDocRow) {
    if (!profile) return;
    const letter = decodeLetter(row.rendered_body ?? "");
    setDownloadingDoc(row.id);
    const label = letter ? LETTER_LABELS[letter.kind] : DOC_TYPE_LABELS[row.doc_type as DocType] ?? row.doc_type;
    await runExport({ title: label }, async (progress) => {
      await progress.step("Making the PDF");
      const blob = letter ? await letterPdf(letter) : await generateDocumentPdf({
        title: label,
        body: row.rendered_body,
        employeeSignatureDataUrl: row.employee_signature_data || undefined,
        companySignatureDataUrl: row.company_signature_data || undefined,
        employeeName: profile.full_name,
        employeeCode: profile.employee_code,
        signedAt: row.signed_at,
      });
      const filename = `${label.replace(/\s+/g, "_")}-${profile.employee_code || profile.candidate_code || "doc"}.pdf`;
      await downloadBlob(blob, filename);
    });
    setDownloadingDoc(null);
  }

  if (!phone) {
    return (
      <div className="space-y-5">
        <PageHeader title="My Profile" />
        <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Log in to Radiant to view your profile.
        </div>
      </div>
    );
  }

  if (profileQ.isLoading) {
    return (
      <div className="space-y-5">
        <PageHeader title="My Profile" />
        <div className="flex items-center justify-center rounded-2xl border border-border bg-card p-12 text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading…
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="space-y-5">
        <PageHeader title="My Profile" />
        <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          No employee record is linked to your phone number ({phone}). Please contact your admin.
        </div>
        <ProfileSettings onLogOut={handleSignOut} />
      </div>
    );
  }

  const lookups = lookupsQ.data;
  const role = lookups?.role?.name || (profile.role_key ?? "").replace(/_/g, " ");
  const designation = lookups?.designation?.name;
  const work = [designation, role.toLowerCase() === designation?.toLowerCase() ? "" : role].filter(Boolean).join(" · ");
  const joined = profile.approved_at?.slice(0, 10) ?? profile.preferred_joining_date;
  const show = (t: Tab) => (tab === t ? undefined : "max-lg:hidden");

  return (
    <div className="flex w-full min-w-0 flex-col gap-4 pb-6">
      <PageHeader title="My Profile" description="Your details, work, papers and settings." icon={Users} crumbs={[{ label: "Home", to: "/" }]} />

      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(320px,1fr)]">
        <ProfileHeader name={profile.full_name || "Unnamed"} photoUrl={profile.photo_url} work={work}
          site={lookups?.unit ? `${lookups.unit.name}${lookups.unit.city ? `, ${lookups.unit.city}` : ""}` : undefined}
          code={personCode(profile)} status={profile.status ?? ""} joined={joined ? fmtDate(joined) : undefined}
          uploading={uploadingPhoto} onCamera={() => setCameraOpen(true)} onUpload={() => fileRef.current?.click()}>
          <CompletenessBand items={items} />
        </ProfileHeader>
        <div className="flex min-w-0 flex-col [&>*]:flex-1">
          <MarkAttendanceCard candidateId={profile.id} proximityThresholdM={300} simple compact />
        </div>
      </div>

      {/* Phones and tablets: one part at a time. Computers show every part in two columns. */}
      <nav aria-label="Profile sections" className="grid grid-cols-5 gap-1 rounded-[1.4rem] border border-border/60 bg-card p-1 lg:hidden">
        {TABS.map(({ key, label, name, icon: Icon }) => (
          <button key={key} type="button" data-no-pill="true" aria-label={name} aria-current={tab === key ? "true" : undefined} onClick={() => setTab(key)}
            className={cn("flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[1.1rem] px-0.5 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              tab === key ? "bg-accent text-accent-foreground" : "text-muted-foreground")}>
            <Icon aria-hidden className="h-[18px] w-[18px]" />{label}
          </button>
        ))}
      </nav>

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <div className={cn("min-w-0 space-y-4", tab !== "about" && tab !== "documents" && "max-lg:hidden")}>
          <div className={show("about")}><AboutPanel profile={profile} items={items} /></div>
          <div className={cn("!mt-0 lg:!mt-4", show("documents"))}>
            <DocumentsPanel profile={profile} items={items} signed={docsQ.data ?? []} signedLoading={docsQ.isLoading}
              downloading={downloadingDoc} onDownload={(d) => void handleDownloadSigned(d)}
              checklist={<MyDocumentFollowup variant="banner" className="rounded-none border-t border-border/60" open={checklistOpen} onOpenChange={setChecklistOpen} />} />
          </div>
        </div>
        <div className={cn("min-w-0 space-y-4", (tab === "about" || tab === "documents") && "max-lg:hidden")}>
          <div className={show("work")}><WorkPanel profile={profile} postings={postingsQ} stock={stockBalanceQ.data ?? []} stockLoading={stockBalanceQ.isLoading} stockError={stockBalanceQ.isError} /></div>
          <div className={cn("!mt-0 lg:!mt-4", show("pay"))}><PayPanel profile={profile} items={items} salary={salaryQ} unit={lookups?.unit?.name} /></div>
          <div className={cn("!mt-0 lg:!mt-4", show("settings"))}><ProfileSettings candidateId={profile.id} mobile={profile.mobile} onLogOut={handleSignOut} /></div>
        </div>
      </div>

      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handlePhoto(f); }} />
      <CameraCaptureDialog open={cameraOpen} onOpenChange={setCameraOpen} onCapture={handlePhoto} />
      {items.dialogs}
    </div>
  );
}
