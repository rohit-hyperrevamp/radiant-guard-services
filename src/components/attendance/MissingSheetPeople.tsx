import { UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { MissingSheetPerson } from "@/lib/attendance-uploads";

/** People read from the sheet who are not in the records. Their marks wait here until they are created or found. */
export function MissingSheetPeople({ people, roleName, onCreate, blocked }: {
  people: MissingSheetPerson[];
  roleName: (designationId: string | null) => string | undefined;
  /** Absent = the "Create employee" switch is off for this person. */
  onCreate?: (person: MissingSheetPerson) => void;
  /** Why nothing can be added to the sheet now (locked, being read). */
  blocked?: string | null;
}) {
  if (!people.length) return null;
  return (
    <section className="grid gap-2" aria-label="People not in our records">
      <h3 className="text-sm font-semibold">{people.length} not in our records yet</h3>
      <p className="text-xs text-muted-foreground">
        Their attendance is not on the sheet yet. {blocked ?? (onCreate ? "Create each person and their days are filled in." : "Ask HR to add them, then use Add employee on this sheet.")}
      </p>
      <ul className="max-h-[45vh] divide-y divide-border overflow-y-auto rounded-xl border border-border">
        {people.map((p) => (
          <li key={p.id} className="flex min-h-14 items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium" title={p.name}>{p.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {[p.code && `ID ${p.code}`, roleName(p.designationId), p.reliever && "Reliever", `${p.rows.length} day${p.rows.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
              </p>
            </div>
            {onCreate && !blocked && (
              <Button type="button" variant="outline" className="h-11 shrink-0" onClick={() => onCreate(p)}><UserPlus /> Create employee</Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
