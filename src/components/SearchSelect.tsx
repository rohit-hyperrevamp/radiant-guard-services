import * as React from "react";
import { Check, ChevronsUpDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useFieldControl } from "@/components/ui/field-context";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { capDropdownOptions, DROPDOWN_MORE_TEXT, useDropdownSearch } from "@/components/dropdown-search";
import { ScrollingText } from "@/components/ScrollingText";

export type SearchSelectOption = {
  value: string;
  label: string;
  hint?: string;
  /** Draw this choice in its own colour with a small tag (e.g. a special rule), in the list and when picked. */
  highlight?: string;
};

/**
 * Single-choice dropdown with a built-in search box.
 * Replaces native <select> / Radix Select where the list is long enough
 * that typing a few letters beats scrolling.
 */
export function SearchSelect({
  value,
  onChange,
  options,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyText = "Nothing found.",
  disabled,
  className,
  id,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SearchSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  ariaLabel?: string;
}) {
  const field = useFieldControl({ id });
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");

  const { shown: filtered, more } = capDropdownOptions(useDropdownSearch(options, query), (o) => o.value === value);

  const selected = options.find((o) => o.value === value);

  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (!v) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          {...field}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            "h-10 w-full justify-between rounded-md border-input bg-background px-3 font-normal aria-invalid:border-destructive",
            selected?.highlight && "border-teal-500/60 bg-teal-50 text-teal-900 dark:bg-teal-500/15 dark:text-teal-100",
            className,
          )}
        >
          <ScrollingText text={selected ? selected.label : placeholder} className={cn("flex-1 text-left", !selected && "text-muted-foreground")} />
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] min-w-48 p-0"
        align="start"
        onWheel={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
      >
        <Command shouldFilter={false}>
          <CommandInput placeholder={searchPlaceholder} value={query} onValueChange={setQuery} />
          <CommandList
            className="max-h-60 overflow-y-auto overscroll-contain"
            onWheel={(e) => e.stopPropagation()}
            onTouchMove={(e) => e.stopPropagation()}
          >
            <CommandEmpty>{emptyText}</CommandEmpty>
            <CommandGroup>
              {filtered.map((o) => (
                <CommandItem
                  key={o.value || "__empty__"}
                  value={`${o.label} ${o.hint ?? ""} ${o.value}`}
                  onSelect={() => {
                    onChange(o.value);
                    setQuery("");
                    setOpen(false);
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4", value === o.value ? "opacity-100" : "opacity-0")} />
                  <div className={cn("flex min-w-0 flex-1 flex-col", o.highlight && "-my-1 rounded-md bg-teal-50 px-2 py-1 dark:bg-teal-500/15")}>
                    <div className="flex min-w-0 items-center gap-2">
                      <ScrollingText text={o.label} className={cn("text-sm", o.highlight && "font-semibold text-teal-800 dark:text-teal-200")} />
                      {o.highlight ? (
                        <span className="shrink-0 rounded-full bg-teal-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">{o.highlight}</span>
                      ) : null}
                    </div>
                    {o.hint && <ScrollingText text={o.hint} className="text-[11px] text-muted-foreground" />}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
            {more && <p className="px-3 py-2 text-center text-xs text-muted-foreground">{DROPDOWN_MORE_TEXT}</p>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
