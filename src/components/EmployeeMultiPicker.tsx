import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { EMPLOYEE_LITE_COLS, pickRuleFilter, searchCandidates, useEmployeesByIds, type EmployeeLite, type PickRule } from "@/lib/employee-search";
import { useSettled } from "@/lib/use-register-rows";
import { cn } from "@/lib/utils";

const CAP = 200;
const label = (e: Pick<EmployeeLite, "employee_code" | "full_name">) => `${e.employee_code ? `${e.employee_code} - ` : ""}${e.full_name}`;

/**
 * Picks one or more employees by name, employee ID or phone, searched in the database (at most 200 shown).
 * `rule` says who may be offered; people already picked stay in the list whatever is typed first.
 */
export function EmployeeMultiPicker({ rule, value, onChange, placeholder = "Select employees" }: {
  rule: PickRule;
  value: string[];
  onChange: (ids: string[]) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const typed = search.trim();
  const term = useSettled(typed, 250);
  const pickedQ = useEmployeesByIds(value);
  const listQ = useQuery({
    queryKey: ["employee-multi-picker", rule, term],
    enabled: open,
    staleTime: 60_000,
    queryFn: () => searchCandidates<EmployeeLite>({ term, select: EMPLOYEE_LITE_COLS, limit: CAP, apply: pickRuleFilter(rule) }),
  });
  // Names seen in the list, so a new pick shows its name at once.
  const known = useRef(new Map<string, EmployeeLite>());
  useEffect(() => {
    for (const e of listQ.data ?? []) known.current.set(e.id, e);
  }, [listQ.data]);

  const chosen = useMemo(() => new Set(value), [value]);
  const nameOf = (id: string) => pickedQ.data?.get(id) ?? known.current.get(id);
  const picked = value.map(nameOf).filter((e): e is EmployeeLite => !!e);
  const found = listQ.data ?? [];
  const waiting = typed !== term || listQ.isLoading;
  const rows = (typed ? found : [...picked, ...found.filter((e) => !chosen.has(e.id))]).slice(0, Math.max(CAP, typed ? 0 : picked.length));
  const display = value.length === 0 ? placeholder : value.length === 1 ? (picked[0] ? label(picked[0]) : "1 employee selected") : `${value.length} employees selected`;
  const toggle = (id: string) => onChange(chosen.has(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setSearch(""); }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
          <span className="truncate">{display}</span>
          <ChevronsUpDown className="ml-1 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search name, employee ID or phone…" value={search} onValueChange={setSearch} />
          <CommandList>
            {waiting ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Searching…</p>
            ) : listQ.isError ? (
              <p className="py-6 text-center text-sm text-destructive">Search did not load. Please try again.</p>
            ) : (
              <>
                <CommandEmpty>No employee found.</CommandEmpty>
                <CommandGroup>
                  {rows.map((e) => (
                    <CommandItem key={e.id} value={e.id} onSelect={() => toggle(e.id)} className="flex items-center gap-2">
                      <div className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", chosen.has(e.id) ? "border-primary bg-primary text-primary-foreground" : "border-border bg-transparent")}>
                        {chosen.has(e.id) && <Check className="h-3 w-3" />}
                      </div>
                      <span className="truncate">{label(e)}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
                {found.length >= CAP && <p className="px-3 py-2 text-center text-xs text-muted-foreground">Keep typing to narrow the list</p>}
              </>
            )}
          </CommandList>
        </Command>
        {value.length > 0 && (
          <div className="flex items-center justify-between border-t border-border/60 px-2 py-1.5">
            <span className="text-xs text-muted-foreground">{value.length} selected</span>
            <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => onChange([])}>
              <X className="h-3 w-3" /> Clear all
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
