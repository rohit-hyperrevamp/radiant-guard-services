import { FormField } from "@/components/FormField";
import { todayIST } from "@/lib/contract-renewals";
import { Plus, Trash2 } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { SensitiveInput, SensitiveValue } from "@/components/SensitiveValue";
import { openEmployeeFile } from "@/components/EmployeeDocuments";
import { marksText } from "@/lib/pages-employee-profile";
import { fileKind } from "@/lib/employee-files";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
export const ID_PROOF_TYPES = ["Driving License", "Passport", "Voter ID", "Ration Card", "Other"];

export function emptyDoc() {
  return { id: crypto.randomUUID(), name: "", type: "", url: "", notes: "" };
}
export function emptyProof() {
  return { id: crypto.randomUUID(), type: "", number: "", issued_by: "", valid_until: "", url: "" };
}
export function emptyContact() {
  return { id: crypto.randomUUID(), name: "", relation: "", mobile: "", dob: "", address: "", is_emergency: false };
}
export function emptyIncident() {
  return { id: crypto.randomUUID(), fir_no: "", ipc_section: "", police_station: "", case_no: "", court: "", judgement_date: "", remarks: "" };
}
export const LANGUAGE_OPTIONS = [
  "English", "Hindi", "Marathi", "Gujarati", "Bengali", "Tamil", "Telugu",
  "Kannada", "Malayalam", "Punjabi", "Odia", "Assamese", "Urdu", "Konkani", "Nepali",
];
export function emptyActivity() {
  return { id: crypto.randomUUID(), activity: "", level: "", year: "" };
}
export function emptyNominee() {
  return {
    id: crypto.randomUUID(),
    name: "",
    relation: "",
    dob: "",
    share_percent: "",
    aadhaar: "",
  };
}

/**
 * When a subsection is rendered inside an outer <Section> card that already
 * shows a title, this context hides the inner SectionHeader to avoid the
 * "title shown twice" mobile pattern.
 */
export const SectionHeaderContext = createContext<{ hideHeader?: boolean }>({});

export function SectionHeader({ title, desc }: { title: string; desc?: string }) {
  const { hideHeader } = useContext(SectionHeaderContext);
  if (hideHeader) {
    return desc ? (
      <p className="mb-4 text-xs text-muted-foreground leading-relaxed">{desc}</p>
    ) : null;
  }
  return (
    <div className="mb-4 border-b border-border/70 pb-3">
      <h2 className="text-base font-semibold sm:text-lg">{title}</h2>
      {desc && <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">{desc}</p>}
    </div>
  );
}

type SetSection = (k: string, v: any) => void;
type SetField = (k: string, v: any) => void;

export function PhysicalSection({ form, setSection, set }: { form: any; setSection: SetSection; set?: SetField }) {
  const ph = form.physical_health ?? {};
  return (
    <div>
      <SectionHeader title="Physical & Health" desc="Fill the Physical and Health details" />
      <h3 className="mb-3 text-sm font-medium">Physical Info</h3>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[
          ["Height (in cm)", "height"],
          ["Weight (in kg)", "weight"],
          ["Chest (in cm)", "chest"],
          ["Waist (in cm)", "waist"],
          ["Shoe size", "shoe"],
        ].map(([label, key]) => (
          <FormField key={key} label={label}>
            <Input
              type="number"
              value={ph[key] ?? ""}
              onChange={(e) => setSection("physical_health", { [key]: e.target.value })}
            />
          </FormField>
        ))}
      </div>
      <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
        <FormField label="Blood Group" required>
          <Select
            value={ph.blood_group ?? ""}
            onValueChange={(v) => setSection("physical_health", { blood_group: v })}
          >
            <SelectTrigger><SelectValue placeholder="Select blood group" /></SelectTrigger>
            <SelectContent>
              {BLOOD_GROUPS.map((bg) => <SelectItem key={bg} value={bg}>{bg}</SelectItem>)}
            </SelectContent>
          </Select>
        </FormField>
        <FormField label="Identification marks">
          <Input value={marksText(ph.identification_marks)} placeholder="e.g. mole on right cheek"
            onChange={(e) => setSection("physical_health", { identification_marks: e.target.value })} />
        </FormField>
        <FormField label="Disability (%)">
          <Input type="number" min={0} max={100} value={ph.disability_percent ?? ""} placeholder="0"
            onChange={(e) => setSection("physical_health", { disability_percent: e.target.value })} />
        </FormField>
      </div>
      {set && (
        <div className="modern-form-toggle mt-6">
          <div>
            <div className="text-sm font-medium">Person with Disability (PwD)</div>
            <p className="text-xs text-muted-foreground">
              Raises the ESI wage ceiling to ₹25,000 for this employee (statutory).
            </p>
          </div>
          <Switch checked={Boolean(form.is_disabled)} onCheckedChange={(v) => set("is_disabled", v)} />
        </div>
      )}
    </div>
  );
}

export function ComplianceSection({
  form,
  setSection,
  esicBranches,
}: {
  form: any;
  setSection: SetSection;
  esicBranches?: Array<{ id: string; location: string; esic_code: string }>;
}) {
  const c = form.compliance ?? {};
  const pf = c.pf_enabled ?? true;
  const eps = c.eps_enabled ?? true;
  const esic = c.esic_enabled ?? true;
  const pt = c.pt_enabled ?? true;
  const branches = esicBranches ?? [];
  // Saved UAN / ESIC numbers stay masked until "Change" (or the eye, for people allowed to see them).
  const subject = form.id ? { kind: "employee" as const, id: String(form.id), name: form.full_name ?? null } : undefined;
  const hasUan: boolean | undefined = typeof c.has_uan === "boolean" ? c.has_uan : (String(c.uan ?? "").trim() ? true : undefined);
  
  const toggleRow = (label: string, desc: string, checked: boolean, onChange: (v: boolean) => void) => (
    <div className="modern-form-toggle">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{desc}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
  return (
    <div>
      <SectionHeader title="Compliance" desc="Statutory contributions applicable to the candidate" />
      <div className="space-y-3">
        <FormField label="Does the candidate have a UAN?" required>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant={hasUan ? "default" : "outline"} onClick={() => setSection("compliance", { has_uan: true })}>Yes</Button>
            <Button type="button" variant={hasUan === false ? "default" : "outline"} onClick={() => setSection("compliance", { has_uan: false, uan: "", uan_missing_since: c.uan_missing_since || todayIST() })}>No</Button>
          </div>
        </FormField>
        {hasUan ? (
          <FormField label="UAN (Universal Account Number)" required>
            <SensitiveInput field="uan" subject={subject} value={c.uan ?? ""} inputProps={{ format: "uan" }}
              onChange={(v) => setSection("compliance", { uan: v, has_uan: true })} />
            <p className="mt-1 text-[11px] text-muted-foreground">
              12 digits and must start with 1.
              {c.uan && !/^1\d{11}$/.test(String(c.uan).trim()) ? <span className="ml-1 font-medium text-rose-500">Invalid UAN</span> : null}
            </p>
          </FormField>
        ) : (
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">UAN can be added later and is due within seven days of onboarding.</p>
        )}
        <FormField label="PF number (member ID)">
          <Input value={c.epf_number ?? c.pf_number ?? ""} onChange={(e) => setSection("compliance", { epf_number: e.target.value })} />
        </FormField>
        {toggleRow("Provident Fund (PF)", "Enable PF contributions for this candidate", pf, (v) => setSection("compliance", { pf_enabled: v }))}
        {toggleRow("Employees' Pension Scheme (EPS)", "Enable EPS contributions", eps, (v) => setSection("compliance", { eps_enabled: v }))}
        {toggleRow("Employees' State Insurance (ESIC)", "Enable ESIC coverage", esic, (v) => setSection("compliance", { esic_enabled: v }))}
        {esic && (
          <div className="ml-3 space-y-3 border-l-2 border-primary/30 pl-4">
            <FormField label="ESIC Branch" required>
              {branches.length === 0 ? (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  No ESIC branches found. Please add branches in{" "}
                  <a href="/admin/esic-branch-manager" className="font-semibold underline">
                    ESIC Branch Manager
                  </a>{" "}
                  before mapping.
                </div>
              ) : (
                <Select
                  value={c.esic_branch_id ?? ""}
                  onValueChange={(v) => setSection("compliance", { esic_branch_id: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select ESIC branch" />
                  </SelectTrigger>
                  <SelectContent>
                    {branches.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.location} ({b.esic_code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </FormField>
            <FormField label="ESIC Number">
              <SensitiveInput field="esic_number" subject={subject} value={c.esic_number ?? ""} inputProps={{ format: "esic" }}
                onChange={(v) => setSection("compliance", { esic_number: v })} />
            </FormField>
            <FormField label="ESIC dispensary">
              <Input value={c.esic_dispensary ?? ""} placeholder="Name of the dispensary"
                onChange={(e) => setSection("compliance", { esic_dispensary: e.target.value })} />
            </FormField>
            <FormField label="Previous ESIC number">
              {/* No subject: the old number stays masked (the eye reveals only the current one). */}
              <SensitiveInput field="esic_number" value={c.previous_esic_number ?? ""} inputProps={{ format: "esic" }}
                onChange={(v) => setSection("compliance", { previous_esic_number: v })} />
            </FormField>
          </div>
        )}
        {toggleRow("Professional Tax (PT)", "Apply Professional Tax deduction", pt, (v) => setSection("compliance", { pt_enabled: v }))}
      </div>
    </div>
  );
}

export function KnowledgeSection({ form, set }: { form: any; set: SetField }) {
  const educations = Array.isArray(form.educations) ? form.educations : [];
  const experiences = Array.isArray(form.experiences) ? form.experiences : [];
  return (
    <div>
      <SectionHeader title="Knowledge & Experience" desc="Education and work history" />
      <div className="mb-6">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-medium">Education</h3>
          <Button size="sm" variant="outline" onClick={() => set("educations", [...educations, { id: crypto.randomUUID(), education_name: "", course: "", institution: "", university: "", year_of_passing: "", percentage: "" }])}>
            <Plus className="mr-1 h-3 w-3" /> Add
          </Button>
        </div>
        {educations.length === 0 ? (
          <p className="text-xs text-muted-foreground">No education records</p>
        ) : (
          <div className="space-y-3">
            {educations.map((ed: any, i: number) => (
              <div key={ed.id ?? i} className="grid grid-cols-1 gap-2 rounded-md border p-3 md:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
                {([["education_name", "Qualification"], ["course", "Course"], ["institution", "Institute"], ["university", "University / Board"], ["year_of_passing", "Year"], ["percentage", "Percentage / Grade"]] as const).map(([k, label]) => (
                  <Input
                    key={k}
                    placeholder={label}
                    value={ed[k] ?? ""}
                    onChange={(e) => {
                      const copy = [...educations];
                      copy[i] = { ...copy[i], [k]: e.target.value };
                      set("educations", copy);
                    }}
                  />
                ))}
                <Button variant="ghost" size="icon" className="justify-self-end text-rose-500" onClick={() => set("educations", educations.filter((_: any, j: number) => j !== i))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-medium">Experience</h3>
          <Button size="sm" variant="outline" onClick={() => set("experiences", [...experiences, { id: crypto.randomUUID(), company_name: "", designation: "", location: "", joined_date: "", resigned_date: "", reason: "", remarks: "" }])}>
            <Plus className="mr-1 h-3 w-3" /> Add
          </Button>
        </div>
        {experiences.length === 0 ? (
          <p className="text-xs text-muted-foreground">No experience records</p>
        ) : (
          <div className="space-y-3">
            {experiences.map((ex: any, i: number) => (
              <div key={ex.id ?? i} className="space-y-2 rounded-md border p-3">
                <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                  {([["company_name", "Company"], ["designation", "Designation"], ["location", "Location"]] as const).map(([k, label]) => (
                    <Input
                      key={k}
                      placeholder={label}
                      value={ex[k] ?? ""}
                      onChange={(e) => {
                        const copy = [...experiences];
                        copy[i] = { ...copy[i], [k]: e.target.value };
                        set("experiences", copy);
                      }}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                  <Input type="date" value={ex.joined_date ?? ""} onChange={(e) => { const copy = [...experiences]; copy[i] = { ...copy[i], joined_date: e.target.value }; set("experiences", copy); }} />
                  <Input type="date" value={ex.resigned_date ?? ""} onChange={(e) => { const copy = [...experiences]; copy[i] = { ...copy[i], resigned_date: e.target.value }; set("experiences", copy); }} />
                  <Input placeholder="Reason for leaving" value={ex.reason ?? ""} onChange={(e) => { const copy = [...experiences]; copy[i] = { ...copy[i], reason: e.target.value }; set("experiences", copy); }} />
                </div>
                <Button variant="ghost" size="sm" className="text-rose-500" onClick={() => set("experiences", experiences.filter((_: any, j: number) => j !== i))}>
                  <Trash2 className="mr-1 h-3 w-3" /> Remove
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="mt-6">
        <h3 className="mb-3 text-sm font-medium">Languages Known</h3>
        <div className="flex flex-wrap gap-2">
          {LANGUAGE_OPTIONS.map((lang) => {
            const langs: string[] = Array.isArray(form.languages) ? form.languages : [];
            const selected = langs.includes(lang);
            return (
              <Button
                key={lang}
                type="button"
                onClick={() => {
                  const next = selected ? langs.filter((l) => l !== lang) : [...langs, lang];
                  set("languages", next);
                }}
                variant={selected ? "default" : "outline"}
                size="sm"
                className="rounded-full"
              >
                {lang}
              </Button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function CriminalSection({ form, set }: { form: any; set: SetField }) {
  const ch = form.criminal_history ?? { has_history: false, incidents: [] };
  const hasHistory = !!ch.has_history;
  return (
    <div>
      <SectionHeader title="Criminal History" desc="Declaration of past criminal record" />
      <div className="mb-4 flex items-center gap-3 rounded-md border p-3">
        <Switch
          checked={hasHistory}
          onCheckedChange={(v) => {
            set("criminal_history", { ...ch, has_history: v, incidents: [] });
            if (v) set("no_hire", true);
          }}
        />
        <div>
          <p className="text-sm font-medium">Candidate has criminal history</p>
          <p className="text-xs text-muted-foreground">
            If turned on, the candidate is automatically marked Do-Not-Hire and cannot be onboarded.
          </p>
        </div>
      </div>
      {hasHistory && (
        <div className="rounded-md border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-200">
          <p className="font-semibold">Marked as Do-Not-Hire</p>
          <p className="mt-1 text-xs">
            This candidate has declared a criminal history and will not be processed further.
            Approval, onboarding and asset assignment are blocked.
          </p>
        </div>
      )}
    </div>
  );
}

const MAX_NOMINEES = 4;


function contactKey(c: any, idx: number) {
  if (c?.id) return String(c.id);
  const name = (c?.name ?? "").trim();
  const mob = (c?.mobile ?? c?.phone ?? "").trim();
  return name || mob ? `${name}|${mob}` : `idx:${idx}`;
}

function contactLabel(c: any) {
  const name = (c?.name ?? "").trim() || "Unnamed contact";
  const rel = (c?.relation ?? "").trim();
  const mob = (c?.mobile ?? c?.phone ?? "").trim();
  const extra = [rel, mob].filter(Boolean).join(" · ");
  return extra ? `${name} (${extra})` : name;
}

type NomineeEntry = { contact: string; percent: number };

function normalizeSlot(v: any): NomineeEntry[] {
  if (!v) return [];
  if (typeof v === "string") return [{ contact: v, percent: 100 }];
  if (Array.isArray(v)) {
    return v
      .filter((e) => e && typeof e === "object")
      .map((e) => ({ contact: String(e.contact ?? ""), percent: Number(e.percent ?? 0) }));
  }
  return [];
}

function PercentInput({ value, disabled, onChange }: { value: number; disabled?: boolean; onChange: (n: number) => void }) {
  const [raw, setRaw] = useState<string>(String(value ?? 0));
  useEffect(() => {
    setRaw((prev) => (Number(prev) === Number(value) ? prev : String(value ?? 0)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <Input
      type="text"
      inputMode="numeric"
      className="w-20"
      disabled={disabled}
      value={raw}
      onChange={(ev) => {
        const v = ev.target.value.replace(/[^0-9]/g, "");
        setRaw(v);
        const n = v === "" ? 0 : Math.max(0, Math.min(100, Number(v)));
        onChange(n);
      }}
      onBlur={() => {
        if (raw === "") setRaw("0");
      }}
    />
  );
}

export function NomineeSection({ form, setSection, set }: { form: any; setSection: SetSection; set?: SetField }) {
  const compliance = form.compliance ?? {};
  const contacts: any[] = Array.isArray(form.contacts) ? form.contacts : [];
  const raw = compliance.nominees;

  // Backward compatible: older records stored per-benefit slots (pf/eps/esic/gratuity).
  const entries: NomineeEntry[] = Array.isArray(raw)
    ? normalizeSlot(raw)
    : raw && typeof raw === "object"
      ? (() => {
          const merged: NomineeEntry[] = [];
          for (const key of Object.keys(raw)) {
            for (const e of normalizeSlot((raw as any)[key])) {
              if (!merged.some((m) => m.contact === e.contact)) merged.push(e);
            }
          }
          return merged.slice(0, MAX_NOMINEES);
        })()
      : [];

  const options = contacts.map((c, idx) => ({ key: contactKey(c, idx), label: contactLabel(c) }));

  const setEntries = (next: NomineeEntry[]) => {
    setSection("compliance", { nominees: next.slice(0, MAX_NOMINEES) });
  };

  const total = entries.reduce((a, e) => a + (Number.isFinite(e.percent) ? e.percent : 0), 0);
  const balanced = entries.length > 0 && total === 100;
  const noContacts = contacts.length === 0;
  const [newContact, setNewContact] = useState({ name: "", relation: "", mobile: "" });

  return (
    <div>
      <SectionHeader
        title="Nominee"
        desc={`Choose 1–${MAX_NOMINEES} contacts. Total must be 100%.`}
      />

      {noContacts ? (
        <div className="space-y-3 rounded-md border border-dashed border-amber-300 bg-amber-50 p-4 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          <p className="font-medium">Add the nominee’s contact first.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            <Input placeholder="Full name" value={newContact.name} onChange={(e) => setNewContact((v) => ({ ...v, name: e.target.value }))} />
            <Select value={newContact.relation || undefined} onValueChange={(relation) => setNewContact((v) => ({ ...v, relation }))}>
              <SelectTrigger><SelectValue placeholder="Relationship" /></SelectTrigger>
              <SelectContent>{ESIC_RELATIONS.map((relation) => <SelectItem key={relation} value={relation}>{relation}</SelectItem>)}</SelectContent>
            </Select>
            <Input format="mobile" placeholder="10-digit mobile" value={newContact.mobile} onChange={(e) => setNewContact((v) => ({ ...v, mobile: e.target.value }))} />
          </div>
          <Button
            type="button"
            size="sm"
            disabled={!set || !newContact.name.trim() || !newContact.relation || !/^\d{10}$/.test(newContact.mobile)}
            onClick={() => {
              set?.("contacts", [{ ...newContact, is_emergency: false }]);
              setEntries([{ contact: `${newContact.name.trim()}|${newContact.mobile.trim()}`, percent: 100 }]);
            }}
          >
            <Plus className="mr-1 h-3 w-3" /> Add nominee contact
          </Button>
        </div>
      ) : (
        <div className="rounded-md border p-3">
          {entries.length === 0 ? (
            <p className="text-xs text-muted-foreground">No nominee assigned.</p>
          ) : (
            <div className="space-y-2">
              {entries.map((e, i) => {
                const stale = e.contact && !options.some((o) => o.key === e.contact);
                const update = (patch: Partial<NomineeEntry>) => {
                  const copy = [...entries];
                  copy[i] = { ...copy[i], ...patch };
                  setEntries(copy);
                };
                return (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1 basis-full sm:basis-auto sm:min-w-[200px]">
                      <Select value={e.contact || undefined} onValueChange={(v) => update({ contact: v })}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select contact" />
                        </SelectTrigger>
                        <SelectContent>
                          {options.map((o) => (
                            <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {stale && <p className="mt-1 text-[11px] text-amber-600">Contact no longer available.</p>}
                    </div>
                    <div className="flex items-center gap-1">
                      <PercentInput value={e.percent} onChange={(n) => update({ percent: n })} />
                      <span className="text-xs text-muted-foreground">%</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-rose-500"
                      onClick={() => setEntries(entries.filter((_, j) => j !== i))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          <div className="mt-2 flex items-center justify-between gap-3">
            <Button
              size="sm"
              variant="outline"
              disabled={entries.length >= MAX_NOMINEES}
              onClick={() => setEntries([...entries, { contact: "", percent: Math.max(0, 100 - total) }])}
            >
              <Plus className="mr-1 h-3 w-3" /> Add nominee
            </Button>
            <span className={`text-xs ${balanced ? "text-muted-foreground" : "text-rose-600 font-medium"}`}>
              {entries.length === 0
                ? "At least one nominee is required"
                : `Total: ${total}%${balanced ? "" : " — must equal 100%"}`}
              {entries.length >= MAX_NOMINEES ? ` · max ${MAX_NOMINEES}` : ""}
            </span>
          </div>
        </div>
      )}

      <div className="mt-6">
        <EsicFamilySection form={form} setSection={setSection} set={set} />
      </div>
    </div>
  );

}

export const MAX_ESIC_FAMILY = 6;

export type EsicFamilyMember = {
  name: string;
  relation: string;
  mobile: string;
  aadhaar_front_url?: string;
  aadhaar_back_url?: string;
};

export function esicFamilyShares(count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(100 / count);
  const shares = Array.from({ length: count }, () => base);
  let rem = 100 - base * count;
  for (let i = 0; rem > 0; i = (i + 1) % count, rem--) shares[i] += 1;
  return shares;
}

const ESIC_RELATIONS = [
  "Spouse", "Son", "Daughter", "Father", "Mother", "Brother", "Sister", "Other",
];

/** Uploads to the private candidate-files bucket and returns a long-lived signed URL. */
export async function uploadCandidateFile(file: File, folder: string, keyHint?: string): Promise<string> {
  const { supabase } = await import("@/integrations/supabase/client");
  const { prepareUpload, withUploadRetry } = await import("@/lib/robust-upload");
  const { blob, ext, contentType } = await prepareUpload(file);
  const path = `${folder}/${(keyHint || "NEW").replace(/[^A-Za-z0-9_-]/g, "")}-${Date.now()}.${ext}`;
  await withUploadRetry(async () => {
    const { error } = await supabase.storage
      .from("candidate-files")
      .upload(path, blob, { upsert: true, contentType });
    if (error) throw error;
  });
  const { data: signed, error: signErr } = await withUploadRetry(() =>
    supabase.storage.from("candidate-files").createSignedUrl(path, 60 * 60 * 24 * 365 * 10),
  );
  if (signErr) throw signErr;
  return signed.signedUrl;
}

export function esicFamilyAadhaarComplete(compliance: any): boolean {
  const list = Array.isArray(compliance?.esic_family) ? compliance.esic_family : [];
  if (list.length === 0) return true;
  return list.every((m: any) => !!m?.aadhaar_front_url && !!m?.aadhaar_back_url);
}

function EsicAadhaarUpload({
  label,
  url,
  onUploaded,
}: {
  label: string;
  url?: string;
  onUploaded: (url: string, file: File) => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const inputId = useState(() => `esic-aadhaar-${Math.random().toString(36).slice(2)}`)[0];

  return (
    <div className="flex items-center gap-2">
      <input
        id={inputId}
        type="file"
        accept="image/*,application/pdf"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setBusy(true);
          try {
            const uploaded = await uploadCandidateFile(file, "esic-family", file.name);
            await onUploaded(uploaded, file);
          } catch (err) {
            console.error("[esic-family] upload failed", err);
          } finally {
            setBusy(false);
          }
        }}
      />
      <Button
        type="button"
        size="sm"
        variant={url ? "secondary" : "outline"}
        disabled={busy}
        onClick={() => document.getElementById(inputId)?.click()}
        className="h-8 text-xs"
      >
        {busy ? "Uploading…" : url ? `${label} ✓` : `Upload ${label}`}
      </Button>
      {url && (
        <a href={url} target="_blank" rel="noreferrer" className="text-[11px] font-medium text-primary underline">
          View
        </a>
      )}
    </div>
  );
}

export function EsicFamilySection({
  form,
  setSection,
  set,
}: {
  form: any;
  setSection: SetSection;
  set?: SetField;
}) {
  const compliance = form.compliance ?? {};
  const members: EsicFamilyMember[] = Array.isArray(compliance.esic_family)
    ? compliance.esic_family.map((m: any) => ({
        name: m?.name ?? "",
        relation: m?.relation ?? "",
        mobile: m?.mobile ?? "",
        aadhaar_front_url: m?.aadhaar_front_url ?? "",
        aadhaar_back_url: m?.aadhaar_back_url ?? "",
      }))
    : [];

  const setMembers = (next: EsicFamilyMember[]) =>
    setSection("compliance", { esic_family: next.slice(0, MAX_ESIC_FAMILY) });

  /** Mirror every family Aadhaar upload into the employee's documents list. */
  const addToDocuments = (name: string, url: string) => {
    if (!set) return;
    const existing: any[] = Array.isArray(form.documents) ? form.documents : [];
    const next = existing.filter((d) => d?.name !== name);
    next.push({ id: crypto.randomUUID(), name, type: "ESIC Family Aadhaar", url, notes: "" });
    set("documents", next);
  };

  const shares = esicFamilyShares(members.length);
  const missingAadhaar = members.some((m) => !m.aadhaar_front_url || !m.aadhaar_back_url);

  return (
    <div>
      <div className="mb-4 border-b pb-3">
        <h2 className="text-base font-semibold sm:text-lg">Family Members for ESIC</h2>
        <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">
          {`Optional. Add up to ${MAX_ESIC_FAMILY} family members for ESIC benefit. Aadhaar front and back are required only for members you add.`}
        </p>
      </div>
      <div className="rounded-md border p-3">
        {members.length === 0 ? (
          <p className="text-xs text-muted-foreground">No family member added.</p>
        ) : (
          <div className="space-y-3">
            {members.map((m, i) => {
              const update = (patch: Partial<EsicFamilyMember>) => {
                const copy = [...members];
                copy[i] = { ...copy[i], ...patch };
                setMembers(copy);
              };
              const docLabel = (side: string) =>
                `ESIC Family Aadhaar (${side}) — ${m.name || `Member ${i + 1}`}`;
              return (
                <div key={i} className="rounded-md border bg-muted/30 p-2">
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-[1.4fr_1fr_1fr_auto_auto] md:items-center">
                    <Input
                      placeholder="Family member name"
                      value={m.name}
                      onChange={(e) => update({ name: e.target.value })}
                    />
                    <Select value={m.relation || undefined} onValueChange={(v) => update({ relation: v })}>
                      <SelectTrigger><SelectValue placeholder="Relationship" /></SelectTrigger>
                      <SelectContent>
                        {ESIC_RELATIONS.map((r) => (
                          <SelectItem key={r} value={r}>{r}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      placeholder="Mobile number"
                      inputMode="numeric"
                      maxLength={10}
                      value={m.mobile}
                      onChange={(e) => update({ mobile: e.target.value.replace(/[^0-9]/g, "").slice(0, 10) })}
                    />
                    <span className="text-xs font-medium text-muted-foreground md:text-center">{shares[i]}%</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-rose-500"
                      onClick={() => setMembers(members.filter((_, j) => j !== i))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-3 border-t pt-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Aadhaar <span className="text-rose-500">*</span>
                    </span>
                    <EsicAadhaarUpload
                      label="Front"
                      url={m.aadhaar_front_url}
                      onUploaded={(url) => {
                        update({ aadhaar_front_url: url });
                        addToDocuments(docLabel("Front"), url);
                      }}
                    />
                    <EsicAadhaarUpload
                      label="Back"
                      url={m.aadhaar_back_url}
                      onUploaded={(url) => {
                        update({ aadhaar_back_url: url });
                        addToDocuments(docLabel("Back"), url);
                      }}
                    />
                    {(!m.aadhaar_front_url || !m.aadhaar_back_url) && (
                      <span className="text-[11px] font-medium text-rose-600">
                        Both sides are required
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-2 flex items-center justify-between gap-3">
          <Button
            size="sm"
            variant="outline"
            disabled={members.length >= MAX_ESIC_FAMILY}
            onClick={() => setMembers([...members, { name: "", relation: "", mobile: "", aadhaar_front_url: "", aadhaar_back_url: "" }])}
          >
            <Plus className="mr-1 h-3 w-3" /> Add family member
          </Button>
          <span className={`text-xs ${missingAadhaar ? "text-rose-600 font-medium" : "text-muted-foreground"}`}>
            {members.length === 0
              ? "Optional"
              : missingAadhaar
                ? "Aadhaar front and back required for every family member"
                : `${members.length} member${members.length > 1 ? "s" : ""} · shares total 100%`}
            {members.length >= MAX_ESIC_FAMILY ? ` · max ${MAX_ESIC_FAMILY}` : ""}
          </span>
        </div>
      </div>
    </div>
  );
}



/** Family names, ex-service, vehicle and a second bank account. */
export function OtherSection({ form, setSection, set }: { form: any; setSection: SetSection; set: SetField }) {
  const o = form.other_info ?? {};
  const bank = o.second_bank ?? {};
  const text = (label: string, key: string, type?: string) => (
    <FormField key={key} label={label}>
      <Input type={type} value={o[key] ?? ""} onChange={(e) => setSection("other_info", { [key]: e.target.value })} />
    </FormField>
  );
  const setBank = (patch: Record<string, string>) => setSection("other_info", { second_bank: { ...bank, ...patch } });
  return (
    <div>
      <SectionHeader title="Family & Other" desc="Family names, ex-service, vehicle and second bank account" />
      <h3 className="mb-3 text-sm font-medium">Family names</h3>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {text("Father's name", "father_name")}
        {text("Mother's name", "mother_name")}
        {text("Husband / wife", "spouse_name")}
        {text("Marriage anniversary", "anniversary", "date")}
      </div>
      <div className="modern-form-toggle mt-6">
        <div>
          <div className="text-sm font-medium">Ex-serviceman</div>
          <p className="text-xs text-muted-foreground">Served in the army, navy, air force or police before.</p>
        </div>
        <Switch checked={Boolean(form.is_ex_service)} onCheckedChange={(v) => set("is_ex_service", v)} />
      </div>
      {form.is_ex_service ? <div className="mt-4">{text("Service details", "ex_service_details")}</div> : null}
      <h3 className="mb-3 mt-6 text-sm font-medium">Vehicle</h3>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {text("Vehicles they can drive", "vehicle_type")}
        {text("Vehicle number", "vehicle_number")}
      </div>
      <h3 className="mb-3 mt-6 text-sm font-medium">Second bank account</h3>
      <p className="mb-3 text-xs text-muted-foreground">Kept for reference only. Salary always goes to the main bank account.</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Account holder"><Input value={bank.holder ?? ""} onChange={(e) => setBank({ holder: e.target.value })} /></FormField>
        <FormField label="Account number"><SensitiveInput field="bank_account_number" value={bank.account_number ?? ""} onChange={(v) => setBank({ account_number: v })} /></FormField>
        <FormField label="IFSC"><SensitiveInput field="bank_ifsc" value={bank.ifsc ?? ""} onChange={(v) => setBank({ ifsc: v })} /></FormField>
        <FormField label="Bank and branch"><Input value={bank.bank ?? ""} onChange={(e) => setBank({ bank: e.target.value })} /></FormField>
      </div>
      <div className="mt-6">
        <FormField label="Additional notes"><Textarea rows={4} value={o.notes ?? ""} onChange={(e) => setSection("other_info", { notes: e.target.value })} /></FormField>
      </div>
    </div>
  );
}

export function ListSection({
  title,
  description,
  items,
  onChange,
  empty,
  fields,
}: {
  title: string;
  description?: string;
  items: any[];
  onChange: (next: any[]) => void;
  empty: () => any;
  fields: { key: string; label: string; type?: string }[];
}) {
  return (
    <div>
      <SectionHeader title={title} desc={description} />
      <div className="mb-3 flex items-center justify-between">
        <p className="text-xs text-muted-foreground">{items.length} item(s)</p>
        <Button size="sm" variant="outline" onClick={() => onChange([...items, empty()])}>
          <Plus className="mr-1 h-3 w-3" /> Add
        </Button>
      </div>
      {items.length === 0 ? (
        <p className="rounded-md border border-dashed py-8 text-center text-xs text-muted-foreground">
          No records yet. Click Add to create one.
        </p>
      ) : (
        <div className="space-y-3">
          {items.map((item, i) => (
            <div key={item.id ?? i} className="rounded-md border p-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {fields.map((f) => (
                  <FormField key={f.key} label={f.label}>
                    <Input
                      type={f.type ?? "text"}
                      value={item[f.key] ?? ""}
                      onChange={(e) => {
                        const copy = [...items];
                        copy[i] = { ...copy[i], [f.key]: e.target.value };
                        onChange(copy);
                      }}
                    />
                  </FormField>
                ))}
              </div>
              <div className="mt-2 text-right">
                <Button variant="ghost" size="sm" className="text-rose-500" onClick={() => onChange(items.filter((_, j) => j !== i))}>
                  <Trash2 className="mr-1 h-3 w-3" /> Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function IdentificationSection({ form, set, setSection, hideWeapon = false }: { form: any; set: SetField; setSection: SetSection; hideWeapon?: boolean }) {
  const proofs: any[] = Array.isArray(form.identification_proofs) ? form.identification_proofs : [];
  const weapon = form.other_info?.weapon_license ?? { has_weapon: false, uan: "", number: "", valid_until: "", valid_area: "" };
  const uploaded = [
    { label: "Photo", url: form.photo_url },
    { label: "Aadhaar (Front)", url: form.aadhaar_image_url, number: form.aadhaar_number, field: "aadhaar_number" as const },
    { label: "Aadhaar (Back)", url: form.aadhaar_back_image_url },
    { label: "PAN Card", url: form.pan_image_url, number: form.pan_number, field: "pan_number" as const },
    { label: "Signature", url: form.signature_url },
  ];
  return (
    <div>
      <SectionHeader title="Identification Proofs" desc={hideWeapon ? "Uploaded documents and additional proofs" : "Uploaded documents, additional proofs and weapon license"} />
      <h3 className="mb-3 text-sm font-medium">Uploaded Documents</h3>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {uploaded.map((u) => (
          <div key={u.label} className="rounded-md border p-3 text-center">
            {u.url ? (
              <a href={u.url} target="_blank" rel="noreferrer" className="block" onClick={(e) => { e.preventDefault(); openEmployeeFile(u.label, u.url, fileKind(u.url)); }}>
                <img src={u.url} alt={u.label} className="mx-auto h-24 w-full rounded object-contain" />
              </a>
            ) : (
              <div className="flex h-24 items-center justify-center rounded bg-muted text-xs text-muted-foreground">Not uploaded</div>
            )}
            <p className="mt-2 text-xs font-medium">{u.label}</p>
            {u.number && u.field && (
              <p className="text-[10px] text-muted-foreground">
                <SensitiveValue field={u.field} value={u.number} context="identification"
                  subject={form.id ? { kind: "employee", id: String(form.id), name: form.full_name ?? null } : undefined} />
              </p>
            )}
          </div>
        ))}
      </div>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-medium">Additional Identification Documents</h3>
        <Button size="sm" variant="outline" onClick={() => set("identification_proofs", [...proofs, emptyProof()])}>
          <Plus className="mr-1 h-3 w-3" /> Add Another Document
        </Button>
      </div>
      {proofs.length === 0 ? (
        <p className="rounded-md border border-dashed py-6 text-center text-xs text-muted-foreground">
          No additional documents. Click "Add Another Document" to add Driving License, Passport, Voter ID, etc.
        </p>
      ) : (
        <div className="space-y-3">
          {proofs.map((p, i) => (
            <div key={p.id ?? i} className="rounded-md border p-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <FormField label="Document Type">
                  <Select value={p.type ?? ""} onValueChange={(v) => { const copy = [...proofs]; copy[i] = { ...copy[i], type: v }; set("identification_proofs", copy); }}>
                    <SelectTrigger><SelectValue placeholder="Select type" /></SelectTrigger>
                    <SelectContent>
                      {ID_PROOF_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </FormField>
                <FormField label="Document Number">
                  <Input value={p.number ?? ""} onChange={(e) => { const copy = [...proofs]; copy[i] = { ...copy[i], number: e.target.value }; set("identification_proofs", copy); }} />
                </FormField>
                <FormField label="Issued By">
                  <Input value={p.issued_by ?? ""} onChange={(e) => { const copy = [...proofs]; copy[i] = { ...copy[i], issued_by: e.target.value }; set("identification_proofs", copy); }} />
                </FormField>
                <FormField label="Valid Until">
                  <Input type="date" value={p.valid_until ?? ""} onChange={(e) => { const copy = [...proofs]; copy[i] = { ...copy[i], valid_until: e.target.value }; set("identification_proofs", copy); }} />
                </FormField>
                <div className="md:col-span-2">
                  <FormField label="File URL">
                    <Input value={p.url ?? ""} placeholder="https://..." onChange={(e) => { const copy = [...proofs]; copy[i] = { ...copy[i], url: e.target.value }; set("identification_proofs", copy); }} />
                  </FormField>
                </div>
              </div>
              <div className="mt-2 text-right">
                <Button variant="ghost" size="sm" className="text-rose-500" onClick={() => set("identification_proofs", proofs.filter((_, j) => j !== i))}>
                  <Trash2 className="mr-1 h-3 w-3" /> Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!hideWeapon && (
      <div className="mt-8">
        <h3 className="mb-3 text-sm font-medium">Weapon License</h3>
        <div className="mb-3 flex items-center gap-3 rounded-md border p-3">
          <Switch checked={!!weapon.has_weapon} onCheckedChange={(v) => setSection("other_info", { weapon_license: { ...weapon, has_weapon: v } })} />
          <div>
            <p className="text-sm font-medium">Candidate holds a weapon license</p>
            <p className="text-xs text-muted-foreground">Toggle on to record license details</p>
          </div>
        </div>
        {weapon.has_weapon && (
          <div className="grid grid-cols-1 gap-3 rounded-md border p-3 md:grid-cols-3">
            <FormField label="UAN Number"><Input value={weapon.uan ?? ""} placeholder="Unique Arms Number" onChange={(e) => setSection("other_info", { weapon_license: { ...weapon, uan: e.target.value } })} /></FormField>
            <FormField label="License Number"><Input value={weapon.number ?? ""} onChange={(e) => setSection("other_info", { weapon_license: { ...weapon, number: e.target.value } })} /></FormField>
            <FormField label="Valid Until"><Input type="date" value={weapon.valid_until ?? ""} onChange={(e) => setSection("other_info", { weapon_license: { ...weapon, valid_until: e.target.value } })} /></FormField>
            <FormField label="Valid Area"><Input placeholder="e.g. Delhi NCR" value={weapon.valid_area ?? ""} onChange={(e) => setSection("other_info", { weapon_license: { ...weapon, valid_area: e.target.value } })} /></FormField>
          </div>
        )}
      </div>
      )}
    </div>
  );
}
