import { useQuery } from "@tanstack/react-query";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { fetchDuties, MY_DUTIES_KEY } from "@/lib/duty-assignments";
import { readyModule } from "@/lib/ready-module";

/** The full-screen duty notice, fetched after sign-in so it never slows the first page. */
export const dutyScreens = readyModule(() => import("@/components/duty/DutyScreen"));
export const DutyScreen = dutyScreens.part((m) => m.DutyScreen);

export const useMyDuties = () => {
  const session = useHasSupabaseSession();
  return useQuery({ queryKey: MY_DUTIES_KEY, enabled: session, queryFn: () => fetchDuties("mine"), refetchInterval: 60_000, refetchOnWindowFocus: true, retry: false });
};
