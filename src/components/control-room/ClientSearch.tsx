import { useDeferredValue, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { searchDeploySites, type DeploySite } from "@/lib/deployments";
import { errorText } from "@/lib/form-copy";

/** Type a client's name or CLI code, press the client. */
export function ClientSearch({ onPick, autoFocus, placeholder = "Search a client: name or CLI code" }: { onPick: (s: DeploySite) => void; autoFocus?: boolean; placeholder?: string }) {
  const [text, setText] = useState("");
  const q = useDeferredValue(text.trim());
  const list = useQuery({ queryKey: ["deployment-sites", q], enabled: q.length >= 2, staleTime: 60_000, queryFn: () => searchDeploySites(q) });
  return (
    <div className="relative min-w-0">
      <div className="relative"><Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
        <Input autoFocus={autoFocus} value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label="Search a client" className="h-12 rounded-full !pl-12 text-base" /></div>
      {q.length >= 2 && (
        <ul className="mt-2 max-h-80 divide-y divide-border/60 overflow-y-auto rounded-2xl border border-border bg-card" data-lenis-prevent aria-label="Clients found">
          {(list.data ?? []).map((s) => <li key={s.id}><button type="button" onClick={() => { setText(""); onPick(s); }} className="block min-h-12 w-full px-4 py-2 text-left hover:bg-secondary"><span className="block truncate text-sm font-medium">{s.name}</span><span className="block truncate text-xs text-muted-foreground">{[s.code, s.district, s.state].filter(Boolean).join(" · ")}</span></button></li>)}
          {!list.data?.length && <li className="p-4 text-sm text-muted-foreground">{list.isFetching ? "Searching…" : list.error ? errorText(list.error, "Could not search") : "No active client found."}</li>}
        </ul>
      )}
    </div>
  );
}
