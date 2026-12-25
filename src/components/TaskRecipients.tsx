import { ScrollingText } from '@/components/ScrollingText';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { FormField } from '@/components/FormField';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Check, ChevronDown } from 'lucide-react';
import { matchesSearch } from '@/lib/search-match';
import { selectAllMatching } from '@/lib/task-workflow';
import { cn } from '@/lib/utils';
type Option = { id: string; name: string };
type DirectoryRow = { id: string; full_name: string; employee_code: string | null; department_id: string | null };

/** Active employees a task can go to (server-checked: only people allowed to create tasks get rows). */
export function useTaskDirectory(departmentIds: string[] = [], enabled = true) {
  const key = [...departmentIds].sort().join(',');
  return useQuery({ queryKey: ['task-recipient-directory', key], enabled, staleTime: 60_000, queryFn: async () => {
    const result: DirectoryRow[] = [];
    for (let page = 0; ; page++) { const { data, error } = await supabase.rpc('task_recipient_directory' as never, { _departments: departmentIds, _page: page } as never); if (error) throw error; const batch = (data ?? []) as unknown as DirectoryRow[]; result.push(...batch); if (batch.length < 500) break; }
    return result;
  }});
}
const toOptions = (rows: DirectoryRow[] | undefined) => (rows ?? []).map(p => ({ id: p.id, name: `${p.full_name} · ${p.employee_code ?? 'No ID'}` }));

function Selection({ options, value, onChange, label, loading = false, single = false, placeholder, required, error }: { options: Option[]; value: string[]; onChange: (ids: string[]) => void; label: string; loading?: boolean; single?: boolean; placeholder?: string; required?: boolean; error?: ReactNode }) {
  const [search, setSearch] = useState(''); const deferred = useDeferredValue(search);
  const [limit, setLimit] = useState(80);
  const [open, setOpen] = useState(false);
  const filtered = useMemo(() => options.filter(o => matchesSearch(deferred, [o.name])), [options, deferred]);
  const selected = new Set(value);
  const names = options.filter(o => selected.has(o.id)).map(o => o.name.split(' · ')[0]);
  const summary = loading ? 'Loading…' : value.length === 0 ? (placeholder ?? 'Choose…') : names.length === 1 ? names[0] : `${value.length} selected`;
  return <FormField label={label} required={required} error={error}><Popover open={open} onOpenChange={setOpen}><PopoverTrigger asChild><Button type="button" variant="outline" className="w-full justify-between font-normal" disabled={loading}><span className={cn('truncate', !value.length && 'text-muted-foreground')}>{summary}</span><ChevronDown className="h-4 w-4 shrink-0" /></Button></PopoverTrigger><PopoverContent className="w-[min(28rem,calc(100vw-2rem))] space-y-3" align="start">
    <Input aria-label={`Search ${label.toLowerCase()}`} placeholder="Search name or ID…" value={search} onChange={e => { setSearch(e.target.value); setLimit(80); }} />
    {!single && <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{filtered.length} matching · {value.length} selected</span><div className="flex gap-2"><Button type="button" size="sm" variant="outline" disabled={!filtered.length} data-no-confirm="true" onClick={() => onChange(selectAllMatching(value, filtered.map(o => o.id)))}>Select all</Button><Button type="button" size="sm" variant="ghost" onClick={() => onChange([])}>Clear</Button></div></div>}
    <div className="max-h-64 space-y-1 overflow-y-auto">{filtered.slice(0, limit).map(o => single
      ? <button key={o.id} type="button" data-no-confirm="true" className="flex min-h-10 w-full items-center gap-3 rounded-md p-2 text-left hover:bg-muted" onClick={() => { onChange([o.id]); setOpen(false); }}><Check className={cn('h-4 w-4 shrink-0', selected.has(o.id) ? 'opacity-100' : 'opacity-0')} /><ScrollingText text={o.name} className="min-w-0 flex-1 text-sm" /></button>
      : <label key={o.id} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md p-2 hover:bg-muted"><Checkbox checked={selected.has(o.id)} onCheckedChange={checked => onChange(checked ? [...value, o.id] : value.filter(id => id !== o.id))} /><ScrollingText text={o.name} className="min-w-0 flex-1 text-sm" /></label>)}{!filtered.length && <p className="p-3 text-sm text-muted-foreground">No matches</p>}{filtered.length > limit && <Button type="button" variant="ghost" className="w-full" onClick={() => setLimit(limit + 80)}>Show more</Button>}</div>
  </PopoverContent></Popover></FormField>;
}

export function TaskRecipients({ departments, departmentIds, onDepartmentsChange, employeeIds, onEmployeesChange, error }: { error?: ReactNode; departments: Option[]; departmentIds: string[]; onDepartmentsChange: (ids: string[]) => void; employeeIds: string[]; onEmployeesChange: (ids: string[]) => void }) {
  const q = useTaskDirectory(departmentIds);
  const options = useMemo(() => toOptions(q.data), [q.data]);
  return <div className="space-y-2"><div className="grid gap-4 sm:grid-cols-2"><Selection label="Departments (optional filter)" placeholder="All departments" options={departments} value={departmentIds} onChange={ids => { onDepartmentsChange(ids); onEmployeesChange([]); }} /><Selection label="Assign to" required error={error} placeholder="Choose people…" options={options} value={employeeIds} onChange={onEmployeesChange} loading={q.isFetching && !q.data} /></div>{q.error && <p className="text-sm text-destructive">Could not load employees: {q.error.message}</p>}<div className="text-xs text-muted-foreground">{employeeIds.length > 1 ? `Each of the ${employeeIds.length} people gets their own copy to complete.` : `${departmentIds.length || 'All'} departments · ${employeeIds.length} recipient${employeeIds.length === 1 ? '' : 's'}`}</div></div>;
}

/** Pick people from the task directory — one (reassign) or several (keep informed). */
export function TaskPeoplePicker({ label, value, onChange, single = false, exclude = [], placeholder }: { label: string; value: string[]; onChange: (ids: string[]) => void; single?: boolean; exclude?: string[]; placeholder?: string }) {
  const q = useTaskDirectory([]);
  const options = useMemo(() => { const skip = new Set(exclude); return toOptions(q.data).filter(o => !skip.has(o.id)); }, [q.data, exclude]);
  return <div className="space-y-1"><Selection label={label} placeholder={placeholder} options={options} value={value} onChange={onChange} single={single} loading={q.isFetching && !q.data} />{q.error && <p className="text-xs text-destructive">Could not load employees: {q.error.message}</p>}</div>;
}
