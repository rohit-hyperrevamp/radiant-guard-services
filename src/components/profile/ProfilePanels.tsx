import { LETTER_LABELS, decodeLetter } from "@/lib/employment-letters";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Briefcase, ChevronDown, Download, FileText, Loader2, UserCheck, UserRound, Users, Wallet } from "lucide-react";
import { AssetsHeld } from "@/components/assets/AssetsHeld";
import { EmployeeDocuments } from "@/components/EmployeeDocuments";
import { OffboardingRecordsSection } from "@/components/offboarding-records-section";
import { PanelFacts, PanelPart, RecordPanel, type FactRow } from "@/components/RecordFacts";
import { SensitiveValue } from "@/components/SensitiveValue";
import { AskHrLine, ItemLines, type ProfileItems } from "@/components/profile/ProfileCompleteness";
import type { ProfileData, SignedDocRow } from "@/components/profile/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DOC_TYPE_LABELS, type DocType } from "@/lib/company-documents";
import { dateRangeLabel } from "@/lib/date-range-label";
import { formatDate } from "@/lib/format";
import { fmtINR } from "@/lib/payroll-calc";
import { readableOtherInfo } from "@/lib/profile-completeness";
import type { SensitiveField } from "@/lib/sensitive";
import { cn } from "@/lib/utils";

const join = (parts: unknown[], by = " · ") => parts.filter(Boolean).join(by);
const capital = (v: unknown) => { const t = String(v ?? "").trim(); return t ? t[0].toUpperCase() + t.slice(1).replace(/_/g, " ") : ""; };
const Loading = ({ children }: { children: string }) => (
  <p className="flex items-center gap-2 border-t border-border/60 px-4 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{children}</p>
);
/** Own hidden details: masked like everywhere else; the eye reveals them (logged as "self"). */
function useHidden(p: ProfileData) {
  const me = { kind: "employee" as const, id: p.id, name: p.full_name };
  return (label: string, field: SensitiveField, value: unknown): FactRow =>
    ({ label, node: value ? <SensitiveValue field={field} value={value} subject={me} context="my profile" /> : "" });
}

/** List row: name, one muted line, something on the right. */
function Row({ title, sub, right, photo }: { title: ReactNode; sub?: string; right?: ReactNode; photo?: string | null }) {
  return (
    <li className="flex min-h-11 min-w-0 items-center gap-3 py-2">
      {photo !== undefined ? (
        photo ? <img src={photo} alt="" loading="lazy" className="h-9 w-9 shrink-0 rounded-full object-cover" />
          : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"><UserRound className="h-4 w-4" /></span>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="break-words text-sm font-medium">{title}</div>
        {sub ? <div className="break-words text-xs text-muted-foreground">{sub}</div> : null}
      </div>
      {right ? <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">{right}</div> : null}
    </li>
  );
}
function Rows({ title, children, more = 5 }: { title?: string; children: ReactNode[]; more?: number }) {
  const [all, setAll] = useState(false);
  if (!children.length) return null;
  return (
    <PanelPart title={title && children.length > more ? `${title} (${children.length})` : title}>
      <ul className="-my-1 divide-y divide-border/60">{all ? children : children.slice(0, more)}</ul>
      {children.length > more ? (
        <Button variant="ghost" className="mt-1 h-11 w-full rounded-xl text-[13px] text-muted-foreground" aria-expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? "Show fewer" : `Show all ${children.length}`}<ChevronDown className={cn("ml-1 h-4 w-4 transition-transform motion-reduce:transition-none", all && "rotate-180")} />
        </Button>
      ) : null}
    </PanelPart>
  );
}
const Call = ({ mobile }: { mobile?: string | null }) => mobile
  ? <a href={`tel:${mobile}`} className="inline-flex min-h-11 items-center tabular-nums text-accent hover:underline">{mobile}</a> : null;

const letterName = (d: SignedDocRow) => { const l = decodeLetter(d.rendered_body ?? ""); return l ? LETTER_LABELS[l.kind] : DOC_TYPE_LABELS[d.doc_type as DocType] ?? d.doc_type; };

export function AboutPanel({ profile: p, items }: { profile: ProfileData; items: ProfileItems }) {
  const hidden = useHidden(p);
  const health = p.physical_health_full;
  // The employee form and Pages keep them as height / weight; older rows as height_cm / weight_kg.
  const height = health.height ?? health.height_cm, weight = health.weight ?? health.weight_kg;
  const present = join([p.present_address1, p.present_address2, p.present_city, p.present_state, p.present_pincode], ", ");
  const permanent = join([p.permanent_address1, p.permanent_city, p.permanent_state, p.permanent_pincode], ", ");
  const info = readableOtherInfo(p.other_info);
  const notYet = ([
    ["email", p.email], ["gender", p.gender], ["marital status", p.marital_status], ["blood group", p.blood_group],
    ["height and weight", height || weight], ["family contacts", p.contacts.length], ["nominees", p.nominations.length],
    ["references", p.references.length], ["languages", p.languages.length], ["education", p.educations.length],
    ["past work", p.experiences.length], ["other activities", p.extra_curricular.length],
  ] as [string, unknown][]).filter(([, v]) => !v).map(([label]) => label);
  return (
    <RecordPanel title="About me" icon={UserRound}>
      <PanelFacts rows={[
        { label: "Mobile", node: p.mobile }, { label: "Email", node: p.email },
        hidden("Date of birth", "date_of_birth", p.date_of_birth), { label: "Gender", node: capital(p.gender) },
        { label: "Marital status", node: capital(p.marital_status) }, { label: "Blood group", node: p.blood_group },
        ...info.map((i) => ({ label: i.label, node: i.value })),
        { label: "Present address", node: present, wide: true }, { label: "Permanent address", node: permanent, wide: true },
      ]} />
      <PanelFacts title="In an emergency, call" rows={[
        { label: "Name", node: join([p.emergency_contact_name, p.emergency_contact_relation]) }, { label: "Mobile", node: p.emergency_contact_mobile },
      ]} />
      <ItemLines items={items} keys={["photo", "date_of_birth", "present_address", "permanent_address", "emergency_contact"]} />
      <Rows title="Family">{p.contacts.map((c, i) => <Row key={i} title={c.name || "—"} sub={join([c.relation, c.occupation])} right={c.mobile} />)}</Rows>
      <Rows title="Nominees">{p.nominations.map((n, i) => (
        <Row key={i} title={n.name || "—"} sub={join([n.relation, n.dob ? `Born ${n.dob}` : ""])} right={<span className="font-semibold text-foreground">{n.share ?? "—"}%</span>} />
      ))}</Rows>
      <Rows title="References">{p.references.map((r, i) => <Row key={i} title={r.name || "—"} sub={join([r.relation ?? r.relation_type, r.email, r.address])} right={r.mobile} />)}</Rows>
      <Rows title="Languages">{p.languages.map((l, i) => (
        <Row key={i} title={(typeof l === "string" ? l : l.name) || "—"} right={join([l.read && "Read", l.write && "Write", l.speak && "Speak"])} />
      ))}</Rows>
      <Rows title="Education">{p.educations.map((e, i) => (
        <Row key={i} title={e.education_name || e.course || "—"} sub={join([e.institution || e.university, e.year_of_passing])} right={e.percentage ? `${e.percentage}%` : null} />
      ))}</Rows>
      <Rows title="Past work">{p.experiences.map((e, i) => (
        <Row key={i} title={e.company_name || "—"} sub={join([e.designation, e.location, `${e.joined_date || "?"} → ${e.resigned_date || "Present"}`, e.reason ? `Left: ${e.reason}` : ""])} />
      ))}</Rows>
      <PanelFacts title="Health" rows={[
        { label: "Height", node: height ? `${height} cm` : "" }, { label: "Weight", node: weight ? `${weight} kg` : "" },
        { label: "Disabilities", node: health.disabilities }, { label: "Allergies", node: health.allergies },
      ]} />
      <Rows title="Other activities">{p.extra_curricular.map((x, i) => <Row key={i} title={x.activity || "—"} right={join([x.level, x.year])} />)}</Rows>
      {p.criminal_history?.has_history ? (
        <Rows title="Criminal history declared">{(p.criminal_history.incidents ?? []).map((x, i) => <Row key={i} title={x.description || "—"} right={x.year} />)}</Rows>
      ) : <PanelFacts rows={[{ label: "Criminal history", node: "None declared" }]} />}
      <AskHrLine names={notYet} />
    </RecordPanel>
  );
}

const placeLine = (u: any) => join([u.customer?.name, u.branch?.name, u.location || join([u.billing_city, u.billing_state], ", ")]);

export function WorkPanel({ profile: p, postings: q, stock, stockLoading, stockError }: {
  profile: ProfileData;
  postings: { isLoading: boolean; isError: boolean; data?: { postings: any[]; overseenUnits: any[]; manager: any; directReports: any[] } };
  stock: { item_id: string; item_name: string; item_code: string; unit: string; size_value: string; qty: number }[];
  stockLoading: boolean;
  stockError: boolean;
}) {
  const { postings = [], overseenUnits = [], manager = null, directReports = [] } = q.data ?? {};
  const nothing = !postings.length && !overseenUnits.length && !directReports.length && !manager;
  return (
    <RecordPanel title="My work" icon={Briefcase}>
      {q.isLoading ? <Loading>Loading your posting…</Loading>
        : q.isError ? <PanelPart><p className="text-sm text-muted-foreground">Your posting could not be loaded. Please open the page again.</p></PanelPart>
        : nothing ? <AskHrLine names={["your site", "your manager"]} /> : null}
      {postings.map((u: any) => {
        const officers: any[] = Array.isArray(u.reporting_officers) ? u.reporting_officers : [];
        return (
          <PanelPart key={u.id}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="min-w-0 break-words text-sm font-semibold">{u.name}</h3>
              {u.is_primary ? <Badge className="bg-accent/15 text-accent hover:bg-accent/15">Main site</Badge> : null}
              {u.code ? <span className="text-xs text-muted-foreground">{u.code}</span> : null}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{placeLine(u) || "—"}</p>
            <ul className="mt-1 divide-y divide-border/60">
              {officers.map((o, i) => (
                <Row key={i} title={<span className="inline-flex items-center gap-1.5"><UserCheck className="h-3.5 w-3.5 shrink-0 text-accent" />{o.name || "—"}</span>}
                  sub={join(["Field officer", o.is_primary && "main", o.is_active === false && "not active"])} right={<Call mobile={o.mobile} />} />
              ))}
              {u.emergency_contact_name ? <Row title={u.emergency_contact_name} sub="Site emergency contact" right={<Call mobile={u.emergency_contact_mobile} />} /> : null}
              {u.nearby_hospital_name ? <Row title={u.nearby_hospital_name} sub="Nearest hospital" right={<Call mobile={u.nearby_hospital_mobile} />} /> : null}
            </ul>
            {officers.length === 0 ? <p className="mt-1.5 text-xs text-muted-foreground">No field officer is listed for this site.</p> : null}
          </PanelPart>
        );
      })}
      {manager ? <Rows title="I report to">{[<Row key="m" photo={manager.photo_url ?? null} title={manager.full_name} sub={join([manager.designation_name, manager.employee_code])} right={<Call mobile={manager.mobile} />} />]}</Rows> : null}
      <Rows title="Sites I look after">{overseenUnits.map((u: any) => <Row key={u.id} title={u.name} sub={placeLine(u)} right={u.code} />)}</Rows>
      <Rows title="My team">{directReports.map((r: any) => (
        <Row key={r.id} photo={r.photo_url ?? null} title={r.full_name} sub={join([r.designation_name, r.unit_name, r.employee_code, r.mobile])}
          right={r.status && r.status !== "approved" ? capital(r.status) : null} />
      ))}</Rows>
      {stockLoading ? <Loading>Loading your items…</Loading> : stock.length ? (
        <>
          <Rows title={`Uniform and stock with me · ${stock.reduce((s, i) => s + i.qty, 0)} pieces, ${stock.length} ${stock.length === 1 ? "item" : "items"}`}>
            {stock.map((i) => (
              <Row key={`${i.item_id}-${i.size_value}`} title={i.item_name} sub={join([i.item_code, i.size_value && `Size ${i.size_value}`, i.unit])}
                right={<span className="text-sm font-semibold tabular-nums text-foreground">× {i.qty}</span>} />
            ))}
          </Rows>
          <PanelPart className="py-1"><Link to="/admin/inventory/stock" className="inline-flex min-h-11 items-center text-[13px] font-medium text-accent hover:underline">View full stock →</Link></PanelPart>
        </>
      ) : <PanelPart><p className="text-sm text-muted-foreground">{stockError ? "Your uniform and stock could not be loaded." : "No uniform or stock is with you right now."}</p></PanelPart>}
      {/* Company items issued to me (Asset Manager); hidden when none were ever issued. */}
      <AssetsHeld candidateId={p.id} className="rounded-none border-x-0 border-b-0 border-border/60" />
    </RecordPanel>
  );
}

export function DocumentsPanel({ profile: p, items, checklist, signed, signedLoading, downloading, onDownload }: {
  profile: ProfileData; items: ProfileItems; checklist: ReactNode;
  signed: SignedDocRow[]; signedLoading: boolean; downloading: string | null; onDownload: (row: SignedDocRow) => void;
}) {
  const hidden = useHidden(p);
  return (
    <RecordPanel title="My documents" icon={FileText}>
      {checklist}
      <PanelFacts rows={[hidden("Aadhaar", "aadhaar_number", p.aadhaar_number), hidden("PAN", "pan_number", p.pan_number)]} />
      <ItemLines items={items} keys={["aadhaar_number", "pan_number", ...(items.summary?.items ?? []).filter((i) => i.how === "file" || i.how === "checklist").map((i) => i.key)]} />
      <div className="border-t border-border/60 px-4 py-3 empty:hidden"><EmployeeDocuments record={p as unknown as Record<string, unknown> & { id: string }} narrow /></div>
      {signedLoading ? <Loading>Loading signed letters…</Loading> : signed.length ? (
        <Rows title="Signed with the company">{signed.map((d) => (
          <Row key={d.id} title={letterName(d)} sub={`Version ${d.version} · ${d.signed_at ? `signed ${formatDate(d.signed_at)}` : decodeLetter(d.rendered_body ?? "") ? "given by the company" : "not signed"}`}
            right={<Button variant="outline" className="h-11 rounded-full" disabled={downloading === d.id} onClick={() => onDownload(d)}>
              {downloading === d.id ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}PDF
            </Button>} />
        ))}</Rows>
      ) : <PanelPart><p className="text-sm text-muted-foreground">You have not signed any company letter yet.</p></PanelPart>}
      {p.offboarding_details && Object.keys(p.offboarding_details).length > 0 ? (
        <PanelPart title="Leaving papers"><OffboardingRecordsSection details={p.offboarding_details} hideHeader /></PanelPart>
      ) : null}
    </RecordPanel>
  );
}

export function PayPanel({ profile: p, items, salary, unit }: {
  profile: ProfileData; items: ProfileItems; salary: { isLoading: boolean; isError: boolean; data?: any }; unit?: string;
}) {
  const hidden = useHidden(p);
  const s = salary.data;
  return (
    <RecordPanel title="My pay details" icon={Wallet}>
      {salary.isLoading ? <Loading>Loading your pay…</Loading> : s?.resource && s?.wages ? (
        <div className="border-t border-border/60 bg-accent/5 px-4 py-4">
          <p className="text-xs text-muted-foreground">Monthly CTC (full attendance)</p>
          <p className="mt-0.5 font-display text-3xl font-semibold tabular-nums tracking-tight">{fmtINR(s.wages.employerCost)}</p>
          <p className="mt-1 break-words text-xs text-muted-foreground">
            {join([s.period.label, `${dateRangeLabel(s.period.start, s.period.end)}, ${s.period.days} days`, unit, s.contract.contract_code])}
          </p>
        </div>
      ) : (
        <PanelPart><p className="text-sm text-muted-foreground">
          {salary.isError ? "Your pay could not be loaded. Please open the page again."
            : s?.contract ? `Contract ${s.contract.contract_code} covers your site, but no salary is set for your post yet. Please tell your HR team.`
            : "Your monthly pay is not shown here. For your salary or a payslip, ask your HR team."}
        </p></PanelPart>
      )}
      <PanelFacts title="Salary goes to" rows={[
        { label: "Account holder", node: p.bank_account_holder }, hidden("Account number", "bank_account_number", p.bank_account_number),
        { label: "Bank", node: join([p.bank_name, p.bank_branch]) }, hidden("IFSC", "bank_ifsc", p.bank_ifsc), { label: "Account type", node: capital(p.bank_account_type) },
      ]} />
      <PanelFacts title="PF and ESIC" rows={[hidden("UAN", "uan", p.compliance?.uan), hidden("ESIC number", "esic_number", p.compliance?.esic_number)]} />
      <ItemLines items={items} keys={["bank_account", "bank_ifsc", "bank_name"]} />
    </RecordPanel>
  );
}
