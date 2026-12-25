import { dateRangeLabel } from "@/lib/date-range-label";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MonthYearPicker } from '@/components/MonthYearPicker';
import { FormProvider } from '@/components/statutory/form-kit';
import { Esic37Form } from '@/components/statutory/Esic37Form';
import { Epf11Form } from '@/components/statutory/Epf11Form';
import { Pf2Form } from '@/components/statutory/Pf2Form';
import { runExport, type ExportProgress } from '@/lib/export-progress';
import { printStatutorySheets } from '@/components/statutory/print-forms';
import { supabase } from '@/integrations/supabase/client';
import { recDb } from '@/lib/recruitment';
import { fetchAllPages, fetchInChunks } from '@/lib/supabase-batch';
import { supabaseSessionReady } from '@/lib/supabase-ready';
import { matchesSearch } from '@/lib/search-match';
import { errorText } from '@/lib/form-copy';
import { withoutHiddenDetails } from '@/lib/sensitive';
import { complianceFormCatalog } from '@/lib/compliance-form-catalog';
import { reviewedDigitalLayout } from '@/lib/compliance-reviewed-layout';
import { autoFillDigital, ANSWER_FONT, type AutofillFacts } from '@/lib/compliance-autofill';
import { digitalPrintHtml, type DigitalForm, type DigitalPage } from '@/lib/compliance-digital';
import { digitalSheetSvg, isBlankDigitalPage } from '@/lib/compliance-digital-render';
import { prefillStatutoryForm, missingStatutoryFields, type DraftValues } from '@/lib/statutory-form-data';
import type { FormId } from '@/lib/statutory-form-schema';
import { BULK_FORMS, bulkEmployeeFacts, bulkPeriod, isFemale, latestSnapshots, type BulkRun, type BulkSnapshot, type BulkUnit } from '@/lib/compliance-bulk';

const HAND_BUILT = { epf11: Epf11Form, esic37: Esic37Form, pf2: Pf2Form } as const;
type HandBuilt = keyof typeof HAND_BUILT;
const PERSON_COLUMNS = 'id,full_name,employee_code,designation_id,date_of_birth,preferred_joining_date,mobile,personal_mobile,email,gender,marital_status,aadhaar_number,pan_number,bank_account_number,bank_ifsc,permanent_address1,permanent_address2,permanent_city,permanent_district,permanent_state,permanent_pincode,present_address1,present_address2,present_city,present_district,present_state,present_pincode,birthplace,educations,compliance,contacts,other_info';
const MAX_PEOPLE = 600;

type Person = { unit: BulkUnit; serial: number; facts: AutofillFacts; record: Record<string, unknown>; hasPay: boolean; female: boolean; name: string; code: string };
type Built = { people: Person[]; employer: Record<string, unknown>; periods: { unit: BulkUnit; start: string; end: string; processed: boolean }[] };

/**
 * One form for every employee at the chosen sites: pick the form, the month and any number of
 * clients/sites; everyone with attendance there in that month's payroll period gets a filled copy,
 * printed together as one PDF (one employee after another, sorted by site and employee code).
 */
export function ComplianceBulkForms({ initialForm, initialMonth, canViewHidden, close, initialUnitIds, initialPeople, title: heading }: {
  initialForm?: string; initialMonth: string; canViewHidden: boolean; close: () => void;
  /** Opened from a client on the Compliance page: its sites are chosen and employees found at once. */
  initialUnitIds?: string[];
  /** Only these employees start ticked (e.g. the month's new joiners); everyone else can still be ticked. */
  initialPeople?: string[];
  title?: string;
}) {
  const forms = useMemo(() => complianceFormCatalog.filter(f => f.id in BULK_FORMS), []);
  const [formId, setFormId] = useState(initialForm && initialForm in BULK_FORMS ? initialForm : forms[0]?.id ?? '');
  const [month, setMonth] = useState(initialMonth);
  const [search, setSearch] = useState('');
  const words = useDeferredValue(search);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(initialUnitIds ?? []));
  const [built, setBuilt] = useState<Built | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const handRoot = useRef<HTMLDivElement>(null);
  const template = forms.find(f => f.id === formId);
  const config = BULK_FORMS[formId] ?? {};
  const handBuilt = (template?.existingForm && template.existingForm in HAND_BUILT ? template.existingForm : null) as HandBuilt | null;

  const units = useQuery({
    queryKey: ['compliance-bulk-units'],
    staleTime: 60_000,
    queryFn: async () => {
      if (!(await supabaseSessionReady())) throw new Error('Log in to Radiant first');
      return fetchAllPages<BulkUnit>((a, b) => supabase.from('units').select('id,name,code,shipping_address1,shipping_address2').eq('status', 'active').order('name').order('id').range(a, b));
    },
  });
  const shown = (units.data ?? []).filter(u => matchesSearch(words, [u.name, u.code]));
  const reset = () => { setBuilt(null); setSkip(new Set()); };
  const toggle = (id: string) => { reset(); setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };

  // From a client: find the employees straight away, ticking only the people the document is for.
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current || !initialUnitIds?.length || !units.data) return;
    autoRan.current = true;
    void findPeople(new Set(initialUnitIds), initialPeople ? new Set(initialPeople) : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [units.data]);

  async function findPeople(only?: Set<string>, keep?: Set<string>) {
    const chosen = (units.data ?? []).filter(u => (only ?? picked).has(u.id));
    if (!chosen.length) { toast.error('Choose at least one client / site'); return; }
    setLoading(true); reset();
    try {
      const ids = chosen.map(u => u.id);
      const [y, m] = month.split('-').map(Number);
      const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const runs = await fetchInChunks<BulkRun>(ids, (chunk, a, b) => supabase.from('payroll_runs').select('id,unit_id,period_start,period_end,payroll_status').in('unit_id', chunk).gte('period_end', `${month}-01`).lte('period_end', `${month}-${last}`).order('id').range(a, b));
      const periods = chosen.map(unit => ({ unit, ...bulkPeriod(runs, unit.id, month) }));
      // Who worked at each site in its period: anyone with a saved attendance line there.
      const seen = new Map<string, Set<string>>();
      for (const p of periods) {
        const rows = await fetchAllPages<{ candidate_id: string }>((a, b) => supabase.from('attendance_entries').select('candidate_id').eq('unit_id', p.unit.id).gte('entry_date', p.start).lte('entry_date', p.end).order('id').range(a, b));
        seen.set(p.unit.id, new Set(rows.map(r => r.candidate_id).filter(Boolean)));
      }
      const personIds = [...new Set([...seen.values()].flatMap(s => [...s]))];
      if (personIds.length > MAX_PEOPLE * 3) throw new Error(`${personIds.length} people found — choose fewer sites (up to ${MAX_PEOPLE} people at a time).`);
      const [people, org] = await Promise.all([
        fetchInChunks<Record<string, unknown>>(personIds, (chunk, a, b) => recDb.from('candidates').select(PERSON_COLUMNS).in('id', chunk).order('id').range(a, b)),
        supabase.from('org_settings').select('company_name,registered_address,esic_number,pf_number').maybeSingle(),
      ]);
      if (org.error) throw org.error;
      // Imported employees often keep their role only in their posting designation list.
      const missingDesignation = people.filter(p => !p.designation_id).map(p => String(p.id));
      const postings = missingDesignation.length ? await fetchInChunks<{ candidate_id: string; designation_id: string; is_primary: boolean | null }>(missingDesignation, (chunk, a, b) => recDb.from('candidate_designations').select('candidate_id,designation_id,is_primary').in('candidate_id', chunk).order('candidate_id').range(a, b)) : [];
      const postedRole = new Map<string, string>();
      for (const r of [...postings].sort((a, b) => Number(!!b.is_primary) - Number(!!a.is_primary))) if (!postedRole.has(r.candidate_id)) postedRole.set(r.candidate_id, r.designation_id);
      const roleIds = [...new Set(people.map(p => String(p.designation_id ?? postedRole.get(String(p.id)) ?? '')).filter(Boolean))];
      const roles = roleIds.length ? await fetchInChunks<{ id: string; name: string }>(roleIds, (chunk, a, b) => recDb.from('designations').select('id,name').in('id', chunk).order('id').range(a, b)) : [];
      const roleName = new Map(roles.map(r => [r.id, r.name]));
      // Payslips exist only for processed payroll; others leave the pay lines blank.
      const processedRuns = periods.map(p => p.run).filter((r): r is BulkRun => !!r && r.payroll_status === 'processed');
      let slips = new Map<string, BulkSnapshot>();
      if (processedRuns.length) {
        try {
          slips = latestSnapshots(await fetchInChunks<BulkSnapshot>(processedRuns.map(r => r.id), (chunk, a, b) => supabase.from('payroll_run_snapshots').select('payroll_run_id,candidate_id,version,paid_days,ed_days,gross,net_pay,earnings,deductions').in('payroll_run_id', chunk).order('id').range(a, b)));
        } catch { toast.warning('Payslips could not be read (needs Payroll view) — pay lines stay blank.'); }
      }
      const byId = new Map(people.map(p => [String(p.id), p]));
      const employer = (org.data ?? {}) as Record<string, unknown>;
      const out: Person[] = [];
      for (const p of periods) {
        const list = [...(seen.get(p.unit.id) ?? [])].map(id => byId.get(id)).filter((r): r is Record<string, unknown> => !!r)
          .sort((a, b) => String(a.employee_code ?? '').localeCompare(String(b.employee_code ?? ''), undefined, { numeric: true }));
        list.forEach((record, i) => {
          const id = String(record.id);
          const snapshot = p.run ? slips.get(`${p.run.id}:${id}`) ?? null : null;
          const designation = roleName.get(String(record.designation_id ?? postedRole.get(id) ?? '')) ?? '';
          out.push({ unit: p.unit, serial: i + 1, record, hasPay: !!snapshot, female: isFemale(record.gender), name: String(record.full_name ?? ''), code: String(record.employee_code ?? ''),
            facts: bulkEmployeeFacts({ person: record, designation, employer, unit: p.unit, month, serial: i + 1, snapshot, canViewHidden }) });
        });
      }
      setBuilt({ people: out, employer, periods: periods.map(p => ({ unit: p.unit, start: p.start, end: p.end, processed: p.run?.payroll_status === 'processed' })) });
      if (keep) setSkip(new Set(out.filter(p => !keep.has(String(p.record.id))).map(p => `${p.unit.id}:${p.record.id}`)));
    } catch (e) { toast.error(errorText(e, 'Employees could not be loaded')); }
    finally { setLoading(false); }
  }

  const eligible = (built?.people ?? []).filter(p => !config.women || p.female);
  const chosenPeople = eligible.filter(p => !skip.has(`${p.unit.id}:${p.record.id}`)).slice(0, MAX_PEOPLE);
  const withoutPay = config.pay ? chosenPeople.filter(p => !p.hasPay).length : 0;
  const title = `${template?.title ?? 'Form'} — ${month}`;

  async function printDigital(progress: ExportProgress) {
    if (!template) return;
    await progress.step("Loading the form");
    const response = await fetch(`/compliance-digital/${template.id}.json`);
    if (!response.ok) throw new Error('Form could not be loaded');
    const form = reviewedDigitalLayout(await response.json() as DigitalForm);
    await document.fonts.ready;
    const ctx = document.createElement('canvas').getContext('2d');
    const measure = ctx ? (text: string, size: number) => { ctx.font = `${size}px ${ANSWER_FONT}`; return ctx.measureText(text).width; } : undefined;
    const svgs: string[] = []; const pages: DigitalPage[] = [];
    for (const [n, person] of chosenPeople.entries()) {
      await progress.step('Filling forms', { done: n, total: chosenPeople.length });
      const values = autoFillDigital(form, person.facts);
      form.pages.forEach((page, i) => { if (isBlankDigitalPage(page)) return; svgs.push(digitalSheetSvg(page, i, values, measure)); pages.push(page); });
    }
    await progress.step('Opening the print window');
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true'); frame.className = 'digital-print-frame'; document.body.appendChild(frame);
    const doc = frame.contentDocument, win = frame.contentWindow;
    if (!doc || !win) throw new Error('Export window unavailable.');
    doc.open(); doc.write(digitalPrintHtml(svgs, pages, title)); doc.close();
    await doc.fonts.ready; win.focus(); win.print();
    setTimeout(() => frame.remove(), 60_000);
  }

  async function generate() {
    if (!chosenPeople.length) return;
    setPrinting(true);
    try {
      if (handBuilt) {
        if (!handRoot.current) throw new Error('Forms are still being prepared');
        const anyMissing = chosenPeople.some(p => missingStatutoryFields(handBuilt as FormId, handValues(p)).length > 0);
        await printStatutorySheets(handRoot.current, title, anyMissing);
      } else await runExport({ title, kind: 'print' }, printDigital);
    } catch (e) { toast.error(errorText(e, 'Forms could not be generated')); }
    finally { setPrinting(false); }
  }
  // Hidden details fill hand-built forms only for people allowed to see them.
  const handValues = (p: Person): DraftValues => prefillStatutoryForm(handBuilt as FormId, canViewHidden ? p.record : withoutHiddenDetails(p.record), built?.employer ?? {});
  const View = handBuilt ? HAND_BUILT[handBuilt] : null;

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent size="document" className="flex h-[calc(100dvh-1.5rem)] flex-col overflow-hidden">
      <DialogHeader className="shrink-0 pr-10"><DialogTitle>{heading ?? "Generate forms for every employee at chosen sites"}</DialogTitle></DialogHeader>
      <div className="grid shrink-0 gap-4 md:grid-cols-[minmax(0,1fr)_19.5rem]">
        <div className="min-w-0 space-y-2"><Label>Form</Label>
          <Select value={formId} onValueChange={v => { setFormId(v); setSkip(new Set()); }}><SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{forms.map(f => <SelectItem key={f.id} value={f.id}>{f.title}{BULK_FORMS[f.id]?.women ? ' (women only)' : ''}</SelectItem>)}</SelectContent></Select></div>
        <div className="min-w-0 space-y-2"><Label>Month</Label><MonthYearPicker value={month} onChange={v => { setMonth(v); reset(); }} className="flex w-full max-w-full justify-between sm:flex sm:w-full" /></div>
      </div>
      <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto lg:grid-cols-2 lg:overflow-hidden">
        <section className="flex min-h-0 min-w-0 flex-col gap-2" aria-label="Clients and sites">
          <div className="flex items-center justify-between gap-2"><Label>Clients / sites <span className="text-muted-foreground">· {picked.size} chosen</span></Label>
            <div className="flex gap-1"><Button variant="ghost" size="sm" onClick={() => { reset(); setPicked(s => new Set([...s, ...shown.map(u => u.id)])); }}>Select all shown</Button><Button variant="ghost" size="sm" onClick={() => { reset(); setPicked(new Set()); }}>Clear</Button></div></div>
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search client name or code…" />
          <div className="min-h-[200px] flex-1 overflow-y-auto rounded-[var(--r-inner)] border border-border/60">
            {units.isLoading ? <p className="p-3 text-sm text-muted-foreground">Loading sites…</p> : units.isError ? <p role="alert" className="p-3 text-sm text-destructive">Sites could not be loaded.</p> :
              <ul className="divide-y divide-border/60">{shown.slice(0, 400).map(u => <li key={u.id}><label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm"><Checkbox checked={picked.has(u.id)} onCheckedChange={() => toggle(u.id)} /><span className="min-w-0 flex-1 truncate" title={u.name}>{u.name}</span><span className="text-xs text-muted-foreground">{u.code}</span></label></li>)}</ul>}
          </div>
          <Button onClick={() => void findPeople()} disabled={loading || !picked.size}><Users className="mr-2 h-4 w-4" />{loading ? 'Finding employees…' : 'Find employees'}</Button>
        </section>
        <section className="flex min-h-0 min-w-0 flex-col gap-2" aria-label="Employees">
          <Label>Employees <span className="text-muted-foreground">· {chosenPeople.length} will get this form</span></Label>
          {!built ? <p className="text-sm text-muted-foreground">Choose sites and click “Find employees”. Everyone with attendance at those sites in the month’s payroll period is listed (each site’s own cycle, e.g. 21st–20th).</p> : <>
            <ul className="space-y-1 text-xs text-muted-foreground">{built.periods.map(p => <li key={p.unit.id}>{p.unit.code} · {dateRangeLabel(p.start, p.end)} · {built.people.filter(x => x.unit.id === p.unit.id).length} people{config.pay ? (p.processed ? ' · payroll processed' : ' · payroll not processed: pay lines blank') : ''}</li>)}</ul>
            {config.women && <p className="text-xs text-muted-foreground">Women-only form: {eligible.length} of {built.people.length} employees.</p>}
            {withoutPay > 0 && <p role="status" className="text-xs text-warning">{withoutPay} employee(s) have no processed payslip for this month — their pay lines print blank.</p>}
            {eligible.length > MAX_PEOPLE && <p role="alert" className="text-xs text-destructive">Only the first {MAX_PEOPLE} are generated at once — choose fewer sites for the rest.</p>}
            <div className="min-h-[160px] flex-1 overflow-y-auto rounded-[var(--r-inner)] border border-border/60"><ul className="divide-y divide-border/60">{eligible.map(p => { const k = `${p.unit.id}:${p.record.id}`; return <li key={k}><label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 text-sm"><Checkbox checked={!skip.has(k)} onCheckedChange={() => setSkip(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })} /><span className="w-14 text-xs text-muted-foreground">{p.code}</span><span className="min-w-0 flex-1 truncate">{p.name}</span><span className="text-xs text-muted-foreground">{p.unit.code}</span></label></li>; })}</ul></div>
          </>}
        </section>
      </div>
      {View && built && <div ref={handRoot} aria-hidden="true" className="pointer-events-none fixed -left-[10000px] top-0 flex flex-col">
        {chosenPeople.map(p => { const values = handValues(p); const count = Math.max(1, ...Array.from({ length: 6 }, (_, i) => values[`nomName${i}`] ? i + 1 : 1));
          return <FormProvider key={`${p.unit.id}:${p.record.id}`} value={{ values, set: () => {}, hidden: k => { const n = /^nom\w+(\d)$/.exec(k), f = /^family\w+(\d)$/.exec(k); return (!!n && Number(n[1]) >= count) || (!!f && Number(f[1]) >= 1); } }}><View /></FormProvider>; })}
      </div>}
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-border pt-3">
        <p className="mr-auto text-xs text-muted-foreground">One PDF with a filled copy per employee. Signatures, photos, nominees and declarations are completed by hand.{!canViewHidden ? ' Hidden details (Aadhaar, PAN, bank, UAN, ESIC no., date of birth) stay blank without the “view hidden details” permission.' : ''}</p>
        <Button variant="outline" onClick={close}>Close</Button>
        <Button disabled={!chosenPeople.length || printing} onClick={() => void generate()}><Printer className="mr-2 h-4 w-4" />{printing ? 'Preparing…' : `Generate ${chosenPeople.length || ''} PDF`}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
