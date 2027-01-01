import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmployeePicker } from "@/components/EmployeePicker";
import { supabase } from "@/integrations/supabase/client";
import { blankMusterHtml, fetchExpectedPeople, WEEKDAYS, type ExpectedPerson } from "@/lib/muster-prefill";
import { printDocument } from "@/lib/print-document";
import { cn } from "@/lib/utils";

export type BlankPeriod = { label: string; dates: string[]; period: string };

const SELECT = "h-10 rounded-lg border border-input bg-background px-2 text-sm";

/** Choose who is printed on the sheet to fill by hand. Nothing here is saved. */
export function BlankMusterDialog(p: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  unitId: string;
  client: string;
  address: string;
  provider: { name: string; address: string };
  /** This sheet's period first, then the next one. */
  periods: BlankPeriod[];
  /** People taken off this period's sheet on the screen. */
  removed: ReadonlySet<string>;
}) {
  const [at, setAt] = useState(0);
  const period = p.periods[at] ?? p.periods[0];
  const start = period?.dates[0] ?? "";
  const end = period?.dates[period.dates.length - 1] ?? "";
  const people = useQuery({
    queryKey: ["attendance-expected-people", p.unitId, start, end],
    enabled: p.open && Boolean(start),
    queryFn: () => fetchExpectedPeople(p.unitId, start, end),
  });
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [offs, setOffs] = useState<Record<string, number | null>>({});
  const [added, setAdded] = useState<ExpectedPerson[]>([]);
  const [empty, setEmpty] = useState(3);
  useEffect(() => { setPicked({}); setOffs({}); setAdded([]); }, [start, p.open]);
  useEffect(() => { if (p.open) setAt(0); }, [p.open]);

  const all = useMemo(() => {
    const known = new Set((people.data ?? []).map((x) => x.candidate_id));
    return [...(people.data ?? []), ...added.filter((x) => !known.has(x.candidate_id))];
  }, [people.data, added]);
  const on = (x: ExpectedPerson) => picked[x.candidate_id] ?? (x.listed && !(at === 0 && p.removed.has(x.candidate_id)));
  const offOf = (x: ExpectedPerson) => (x.candidate_id in offs ? offs[x.candidate_id] : x.weekly_off);
  const chosen = all.filter(on);

  const add = async (id: string) => {
    if (!id) return;
    setPicked((c) => ({ ...c, [id]: true }));
    if (all.some((x) => x.candidate_id === id)) return;
    const { data } = await supabase.from("candidates").select("id, employee_code, full_name, preferred_joining_date, designation_id").eq("id", id).maybeSingle();
    if (!data) return;
    const { data: role } = data.designation_id ? await supabase.from("designations").select("name").eq("id", data.designation_id).maybeSingle() : { data: null };
    setAdded((c) => [...c, { candidate_id: data.id, employee_code: data.employee_code, full_name: data.full_name, doj: data.preferred_joining_date, designation_id: data.designation_id, designation_name: role?.name ?? null, shift_hours: 0, listed: true, days_here: 0, days_main: 0, main_code: null, weekly_off: null }]);
  };
  const print = () => {
    p.onOpenChange(false);
    void printDocument("Blank attendance sheet", () =>
      blankMusterHtml({
        client: p.client, address: p.address, provider: p.provider, month: period.label, period: period.period, dates: period.dates, emptyRows: empty,
        people: chosen.map((x) => ({ code: x.employee_code ?? "", name: x.full_name ?? "", post: `${x.designation_name ?? ""}${x.shift_hours ? ` (${x.shift_hours}h)` : ""}`, doj: x.doj, weeklyOff: offOf(x) })),
      }),
    );
  };

  const line = (x: ExpectedPerson) => (
    <li key={x.candidate_id} className="flex min-h-12 items-center gap-3 border-b border-border/60 py-1.5 last:border-0">
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
        <Checkbox checked={on(x)} onCheckedChange={(v) => setPicked((c) => ({ ...c, [x.candidate_id]: v === true }))} aria-label={`Print ${x.full_name ?? ""}`} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{x.full_name} <span className="font-normal text-muted-foreground">{x.employee_code}</span></span>
          <span className="block truncate text-xs text-muted-foreground">
            {x.designation_name ?? "No post"}
            {x.days_here ? ` · ${x.days_here} ${x.days_here === 1 ? "day" : "days"} here last time` : x.days_main ? ` · works at ${x.main_code}` : " · no duty yet"}
            {x.days_here && x.days_main > x.days_here ? `, ${x.days_main} at ${x.main_code}` : ""}
          </span>
        </span>
      </label>
      <select aria-label={`Weekly off of ${x.full_name ?? ""}`} className={cn(SELECT, "w-[104px] shrink-0")} disabled={!on(x)} value={offOf(x) ?? ""} onChange={(ev) => setOffs((c) => ({ ...c, [x.candidate_id]: ev.target.value === "" ? null : Number(ev.target.value) }))}>
        <option value="">No WO</option>
        {WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}
      </select>
    </li>
  );
  const others = all.filter((x) => !x.listed);

  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent className="flex max-h-[88dvh] max-w-xl flex-col gap-3">
        <DialogHeader>
          <DialogTitle>Print blank sheet</DialogTitle>
          <DialogDescription>Names, IDs and weekly offs are printed. The rest is filled by hand, then scanned here.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Month to print" className={cn(SELECT, "min-w-0 flex-1")} value={at} onChange={(ev) => setAt(Number(ev.target.value))}>
            {p.periods.map((x, i) => <option key={x.period} value={i}>{x.label} ({x.period})</option>)}
          </select>
          <label className="flex items-center gap-2 text-sm">Empty lines
            <select className={SELECT} value={empty} onChange={(ev) => setEmpty(Number(ev.target.value))}>{[0, 2, 3, 5, 10].map((n) => <option key={n}>{n}</option>)}</select>
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {people.isLoading ? (
            <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading last month's duties…</p>
          ) : people.error ? (
            <p className="py-6 text-sm text-destructive">The names could not be read. Close this and try again.</p>
          ) : (
            <>
              <ul>{all.filter((x) => x.listed).map(line)}</ul>
              {!all.some((x) => x.listed) && <p className="py-4 text-sm text-muted-foreground">No guard has this client as their main client yet. Add them below, or print empty lines.</p>}
              {others.length > 0 && <><p className="mt-3 text-xs font-medium text-muted-foreground">Others who worked or are posted here: tick to print</p><ul>{others.map(line)}</ul></>}
            </>
          )}
        </div>
        <EmployeePicker value="" onChange={(id) => void add(id)} placeholder="Add another employee" activeOnly />
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" onClick={() => p.onOpenChange(false)}><X className="mr-1.5 h-4 w-4" /> Close</Button>
          <Button onClick={print} disabled={people.isLoading || (!chosen.length && !empty)}><Printer className="mr-1.5 h-4 w-4" /> Print {chosen.length} {chosen.length === 1 ? "name" : "names"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
