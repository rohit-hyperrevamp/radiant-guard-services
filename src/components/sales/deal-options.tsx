import { useQuery } from "@tanstack/react-query";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import { crmRpc } from "@/lib/crm";
import { useHasSupabaseSession } from "@/lib/supabase-ready";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as { from: (t: string) => any };

export type Opt = { id: string; label: string };
export async function fetchOpts(table: string, labelCol: string): Promise<Opt[]> {
  const { data, error } = await db.from(table).select(`id,${labelCol}`).eq("enabled", true).order(labelCol);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, string>[]).map((r) => ({ id: r.id, label: r[labelCol] }));
}
export async function fetchBranches(): Promise<{ id: string; name: string }[]> {
  const { data, error } = await db.from("branches").select("id,name").order("name");
  if (error) throw new Error(error.message);
  return data ?? [];
}

export function OptSelect({ value, onChange, opts, placeholder }: { value: string; onChange: (v: string) => void; opts: Opt[]; placeholder: string }) {
  return (
    <Select value={value || undefined} onValueChange={onChange}>
      <SelectTrigger><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent className="max-h-72">{opts.map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

/** Who can look after a client. Names only, through the database: a sales person cannot read employee records. */
export function useOfficePeople(enabled = true) {
  const session = useHasSupabaseSession();
  const q = useQuery({
    queryKey: ["crm", "office-people"], enabled: session && enabled, staleTime: 5 * 60_000,
    queryFn: () => crmRpc<{ id: string; name: string; code: string; role_key: string }[]>("crm_office_people"),
  });
  return (roles: string[]): Opt[] => (q.data ?? []).filter((p) => roles.includes(p.role_key)).map((p) => ({ id: p.id, label: `${p.name} · ${p.code}` }));
}
