import { useQuery } from '@tanstack/react-query';
import { pollMs } from "@/lib/device-perf";
import { supabase } from '@/integrations/supabase/client';
import { useHasSupabaseSession } from '@/lib/supabase-ready';
import { useAuth } from '@/lib/auth';
import { useCurrentPermissions } from '@/lib/rbac';
import { indiaDate } from '@/lib/work-location';

export type DepartmentTeammate = { id: string; full_name: string; employee_code: string | null; department: string; designation: string | null; present: boolean; check_in_at: string | null; check_out_at: string | null };
export type DepartmentTeam = { isHead: boolean; departments: string[]; total: number; present: number; absent: number; filteredTotal: number; rows: DepartmentTeammate[] };
export function useDepartmentTeam(search = '', filter = 'all', page = 0, date = indiaDate(), enabled = true) {
  const ready = useHasSupabaseSession(); const { user } = useAuth(); const { canWidget, isLoading } = useCurrentPermissions();
  return useQuery({
    queryKey: ['department-team', user?.phone, date, search, filter, page], enabled: enabled && ready && !!user && !isLoading && canWidget('my_team'),
    staleTime: 30_000, refetchInterval: () => (date === indiaDate() ? pollMs(60_000) : false),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('dashboard_department_team' as never, { _date: date, _search: search, _filter: filter, _page: page } as never);
      if (error) throw error;
      return data as unknown as DepartmentTeam;
    },
  });
}
/** One My Team person, read-only (my_team_person: department I head or drivers I lead; no hidden details). */
export type TeamPerson = {
  id: string; full_name: string; employee_code: string | null; mobile: string | null; designation: string | null; department: string | null;
  photo_thumb_url: string | null; status: string; unit: string | null; reports_to: string | null; managers: string[] | null;
  check_in_at: string | null; check_out_at: string | null;
};
export async function fetchTeamPerson(id: string): Promise<TeamPerson> {
  const { data, error } = await supabase.rpc('my_team_person' as never, { _id: id } as never);
  if (error) throw error;
  return data as unknown as TeamPerson;
}
