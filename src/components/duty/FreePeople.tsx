import { useQuery } from "@tanstack/react-query";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { fetchFreePeople, freePersonReason, topFreePeople, type FreePerson } from "@/lib/duty-assignments";

/** "Free that day": up to three people who could cover this site. One tap opens Assign duty with them filled in. */
export function FreePeople({ unitId, from, to, leaveOut, onPick }: {
  unitId: string; from: string; to?: string; leaveOut: string; onPick: (p: FreePerson) => void;
}) {
  const session = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["duty-free-people", unitId, from, to ?? from],
    queryFn: () => fetchFreePeople(unitId, from, to),
    enabled: session,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const people = topFreePeople(q.data ?? [], leaveOut);
  if (!people.length) return null;
  return (
    <div className="mt-2">
      <p className="text-xs text-muted-foreground">Free that day — tap to send the duty</p>
      <ul className="mt-1 divide-y divide-border/60 rounded-xl border border-border/60 bg-card">
        {people.map((p) => (
          <li key={p.candidate_id}>
            <button type="button" onClick={() => onPick(p)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-secondary/50">
              <span className="min-w-0 truncate text-sm font-medium">{p.name}</span>
              <span className="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground">{freePersonReason(p)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
