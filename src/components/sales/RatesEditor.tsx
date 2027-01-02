import { useDeferredValue, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { FormField } from "@/components/FormField";
import { SearchSelect } from "@/components/SearchSelect";
import { DutyHoursSelectItems } from "@/components/DutyHoursSelectItems";
import { ResourceFormDialog } from "@/components/contracts/ResourceFormDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { contractResourceToRow, mapContractResourceRow, settleSalaryLines, type ContractResource } from "@/lib/contract-lines";
import { useAllowanceTypes } from "@/lib/contract-masters";
import {
  crmRpc, fetchDesignations, inr, QK, structureRates, templateStructure, type CrmQuoteLine, type CrmRequirement, type RateStructure, type RateTemplate,
} from "@/lib/crm";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

export type EditLine = {
  key: number;
  designation_id: string;
  site_name: string;
  quantity: string;
  shift_hours: string;
  paid_days: string;
  gross_salary: string;
  billing_rate: string;
  notes: string;
  structure: RateStructure | null;
  source_resource_id: string | null;
};

let keySeq = 1;
const blankLine = (site = ""): EditLine => ({
  key: keySeq++, designation_id: "", site_name: site, quantity: "1", shift_hours: "8", paid_days: "26", gross_salary: "",
  billing_rate: "", notes: "", structure: null, source_resource_id: null,
});


export const linesFromQuote = (rows: CrmQuoteLine[]): EditLine[] => rows.map((l) => ({
  key: keySeq++, designation_id: l.designation_id ?? "", site_name: l.site_name ?? "", quantity: String(l.quantity),
  shift_hours: String(l.shift_hours), paid_days: String(l.paid_days), gross_salary: l.gross_salary ? String(l.gross_salary) : "",
  billing_rate: String(l.billing_rate), notes: l.notes ?? "", structure: l.structure, source_resource_id: l.source_resource_id,
}));
export const linesFromNeeds = (needs: CrmRequirement[], site: string): EditLine[] => needs.length
  ? needs.map((r) => ({ ...blankLine(r.site_name), designation_id: r.designation_id ?? "", quantity: String(r.quantity), shift_hours: String(r.shift_hours), notes: r.notes }))
  : [blankLine(site)];

/** What is still missing on the roles, in words ("" = ready). */
export function linesMissing(rows: EditLine[]): string {
  if (!rows.length) return "Add at least one role";
  if (rows.some((l) => !l.designation_id)) return "Choose the role on every line";
  if (rows.some((l) => !(Number(l.quantity) >= 1))) return "Enter how many people for every role";
  if (rows.some((l) => !l.structure || !(Number(l.billing_rate) > 0))) return "Make the rates of every role";
  return "";
}
export const linesPayload = (rows: EditLine[]) => rows.map((l) => ({
  designation_id: l.designation_id, site_name: l.site_name, quantity: Number(l.quantity) || 0, shift_hours: Number(l.shift_hours) || 8,
  paid_days: Number(l.paid_days) || 26, gross_salary: Number(l.gross_salary) || 0, billing_rate: Number(l.billing_rate) || 0,
  notes: l.notes, structure: l.structure, source_resource_id: l.source_resource_id,
}));

/** Roles of a deal: how many people, and each role's billing and salary (built here, or copied from a live contract). */
export function RatesEditor({ rows, onChange, sites }: {
  rows: EditLine[]; onChange: (rows: EditLine[]) => void;
  /** Sites of this deal; with one site nobody is asked. */
  sites: { site_name: string; label: string }[];
}) {
  const session = useHasSupabaseSession();
  const designations = useQuery({ queryKey: QK.designations, queryFn: fetchDesignations, enabled: session, staleTime: 10 * 60_000 });
  const allowanceTypes = useAllowanceTypes();
  // Same default earnings a new contract role starts with (master defaults).
  const defaultComponents = () => allowanceTypes.filter((a) => a.isDefault).map((a) => ({
    allowanceId: a.id, name: a.shortName || a.displayName, amount: 0, includeInOt: a.includeInOt !== false,
    formulaMode: a.formulaMode ?? null, formulaExpression: a.formulaExpression ?? null, formulaVersion: a.formulaVersion ?? null,
    fixedCalcMethod: a.fixedCalcMethod ?? "flat", fixedDutyComponents: a.fixedDutyComponents ?? [], fixedDutyDivisor: a.fixedDutyDivisor ?? "base_days",
  }));
  const [building, setBuilding] = useState<EditLine | null>(null);
  const [pick, setPick] = useState<EditLine | null>(null);
  const upd = (key: number, patch: Partial<EditLine>) => onChange(rows.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  return (
    <div className="space-y-3">
      {rows.map((l, i) => (
        <section key={l.key} aria-label={`Role ${i + 1}`} className="rounded-2xl border border-border p-4">
          <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-[minmax(0,1fr)_6rem_8rem_2.25rem]">
            <FormField label="Role" required className="col-span-2 sm:col-span-1">
              <SearchSelect value={l.designation_id ?? ""} placeholder="Choose the role" searchPlaceholder="Search roles"
                onChange={(v) => upd(l.key, { designation_id: v, structure: null, source_resource_id: null, billing_rate: "", gross_salary: "" })}
                options={(designations.data ?? []).map((d) => ({ value: d.id, label: d.name }))} />
            </FormField>
            <FormField label="People" required><Input inputMode="numeric" value={l.quantity} onChange={(e) => upd(l.key, { quantity: e.target.value.replace(/\D/g, "") })} /></FormField>
            <FormField label="Duty">
              <Select value={l.shift_hours} onValueChange={(v) => upd(l.key, { shift_hours: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><DutyHoursSelectItems current={l.shift_hours} /></SelectContent>
              </Select>
            </FormField>
            {rows.length > 1 ? (
              <Button type="button" size="icon" variant="ghost" className="max-sm:col-span-2 max-sm:justify-self-end sm:mt-6" data-no-confirm="true" aria-label={`Remove role ${i + 1}`} onClick={() => onChange(rows.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4" /></Button>
            ) : null}
            {sites.length > 1 ? (
              <FormField label="Site" required className="col-span-2 sm:col-span-4">
                <Select value={siteKey(l.site_name)} onValueChange={(v) => upd(l.key, { site_name: sites.find((s) => siteKey(s.site_name) === v)?.site_name ?? "" })}>
                  <SelectTrigger><SelectValue placeholder="Choose the site" /></SelectTrigger>
                  <SelectContent>{sites.map((s) => <SelectItem key={siteKey(s.site_name)} value={siteKey(s.site_name)}>{s.label}</SelectItem>)}</SelectContent>
                </Select>
              </FormField>
            ) : null}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {l.structure ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-sm font-medium"><CheckCircle2 className="h-4 w-4 text-emerald-600" /><span className="tabular-nums">{inr(Number(l.billing_rate) || 0)}</span><span className="font-normal text-muted-foreground">per person a month</span></span>
                <Button type="button" size="sm" variant="outline" data-no-confirm="true" onClick={() => (l.structure?.resource ? setBuilding(l) : setPick(l))}><Pencil className="h-4 w-4" />Change rates</Button>
              </>
            ) : (
              <>
                <Button type="button" size="sm" disabled={!l.designation_id} data-no-confirm="true" onClick={() => setBuilding(l)}><Plus className="h-4 w-4" />Make rates</Button>
                <Button type="button" size="sm" variant="outline" disabled={!l.designation_id} data-no-confirm="true" onClick={() => setPick(l)}><Copy className="h-4 w-4" />Copy from a live contract</Button>
              </>
            )}
            {l.structure ? <span className="ml-auto text-sm tabular-nums text-muted-foreground">{l.quantity || 0} × = {inr((Number(l.quantity) || 0) * (Number(l.billing_rate) || 0))}</span> : null}
          </div>
        </section>
      ))}
      <Button type="button" variant="outline" size="sm" data-no-confirm="true" onClick={() => onChange([...rows, blankLine(rows.at(-1)?.site_name ?? sites[0]?.site_name ?? "")])}><Plus className="h-4 w-4" />Add another role</Button>
        {building ? (
          <ResourceFormDialog
            open
            variant="proposal"
            onOpenChange={(o) => { if (!o) setBuilding(null); }}
            initial={building.structure?.resource
              ? { ...mapContractResourceRow({ ...building.structure.resource, id: undefined } as Record<string, unknown>), id: undefined,
                  // People and duty hours are changed on the card: the editor opens with those, not with the ones it was first made with.
                  quantity: Number(building.quantity) || 1, shiftHours: Number(building.shift_hours) || 8 }
              : building.designation_id
                ? ({ designationId: building.designation_id, serviceTypeId: "", quantity: Number(building.quantity) || 1, shiftHours: Number(building.shift_hours) || 8,
                     components: defaultComponents() as ContractResource["components"], benefits: [], deductions: [], employerContributions: [], payrollDayBaseId: null, billingDayBaseId: null } as ContractResource)
                : null}
            onSubmit={(r: ContractResource) => {
              const row = contractResourceToRow(r) as unknown as Record<string, unknown>;
              const structure: RateStructure = {
                components: r.components as never, benefits: r.benefits as never, employerContributions: r.employerContributions as never,
                roundOffFinal: r.roundOffFinal === true, roundOffTotals: r.roundOffTotals ?? {}, sourceLabel: "Built in this proposal", resource: row,
              };
              const rates = structureRates(structure);
              // "Salary … gross" is the SALARY structure's gross (what payroll pays), not billing's.
              const salaryGross = r.salaryStructure ? settleSalaryLines(r.salaryStructure, allowanceTypes).gross : rates.gross;
              upd(building.key, {
                designation_id: r.designationId || building.designation_id, quantity: String(r.quantity || building.quantity),
                shift_hours: String(r.shiftHours || building.shift_hours), structure, source_resource_id: null,
                billing_rate: String(rates.billing), gross_salary: String(Math.round(salaryGross * 100) / 100),
              });
              setBuilding(null);
            }}
          />
        ) : null}
        {pick && (
          <RateTemplateDialog
            designationId={pick.designation_id}
            onClose={() => setPick(null)}
            onPick={(t) => {
              const s = templateStructure(t);
              const r = structureRates(s);
              upd(pick.key, { structure: s, source_resource_id: t.resource_id, billing_rate: String(r.billing), gross_salary: String(r.gross), shift_hours: String(t.shift_hours || pick.shift_hours) });
              setPick(null);
            }}
          />
        )}
    </div>
  );
}

const siteKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase() || "main";

function RateTemplateDialog({ designationId, onClose, onPick }: { designationId: string; onClose: () => void; onPick: (t: RateTemplate) => void }) {
  const [s, setS] = useState("");
  // Search runs on the server across every live contract (not just the first 40 loaded).
  const search = useDeferredValue(s.trim());
  const q = useQuery({ queryKey: ["crm", "rate-templates", designationId, search], queryFn: () => crmRpc<RateTemplate[]>("crm_rate_templates", { _designation: designationId, _search: search }) });
  const rows = q.data ?? [];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader><DialogTitle>Choose a rate card</DialogTitle><DialogDescription>Live contracts with this designation. The rate is worked out from the saved card.</DialogDescription></DialogHeader>
        <Input placeholder="Search client or code" value={s} onChange={(e) => setS(e.target.value)} />
        <ul className="divide-y divide-border">
          {rows.map((t) => {
            const r = structureRates(templateStructure(t));
            return (
              <li key={t.resource_id}>
                <button type="button" className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-sm hover:text-primary" onClick={() => onPick(t)}>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{t.unit_name}</span>
                    <span className="block text-xs text-muted-foreground">{t.contract_code} · {t.unit_code} · {t.shift_hours} h · {t.billing_day_base ?? t.payroll_day_base ?? ""}</span>
                  </span>
                  <span className="shrink-0 text-right tabular-nums"><b>{inr(r.billing)}</b><span className="block text-xs text-muted-foreground">salary {inr(r.gross)}</span></span>
                </button>
              </li>
            );
          })}
          {!q.isLoading && rows.length === 0 && <li className="py-6 text-center text-sm text-muted-foreground">No live contract has this designation yet.</li>}
          {q.isLoading && <li className="py-6 text-center text-sm text-muted-foreground">Loading…</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

