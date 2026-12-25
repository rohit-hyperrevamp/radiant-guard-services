import { SearchSelect } from "@/components/SearchSelect";
import { useStates } from "@/lib/admin-data";
import { stateOptions } from "@/lib/org-wizard";

/** Pick a state from the States master. A name saved before that is not in the master stays shown. */
export function StateSelect({ value, onChange, disabled }: { value: string; onChange: (state: string) => void; disabled?: boolean }) {
  const { states } = useStates();
  return (
    <SearchSelect
      value={value}
      onChange={onChange}
      disabled={disabled}
      placeholder="Choose state…"
      searchPlaceholder="Search states…"
      options={stateOptions(states.map((s) => s.name), value).map((name) => ({ value: name, label: name }))}
    />
  );
}
