import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { supabaseSessionReady } from "@/lib/supabase-ready";
import { PageSkeleton } from "@/components/Skeletons";
import { isOperationalClient } from "@/lib/client-visibility";

/** Do not mount a register (or its actions) for a disabled client, even by URL. */
export function ActiveClientBoundary({ unitId, children }: { unitId: string; children: ReactNode }) {
  const status = useQuery({
    queryKey: ["operational-client-status", unitId],
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    queryFn: async () => {
      await supabaseSessionReady();
      const { data, error } = await supabase.from("units").select("status").eq("id", unitId).maybeSingle();
      if (error) throw error;
      return isOperationalClient(data);
    },
  });
  // Only the first check waits. Later checks (coming back to the tab, reconnecting) run behind the
  // open page: taking it down would close pop-ups and lose the scroll position and unsaved work.
  if (status.isPending) return <div role="status" aria-label="Loading"><PageSkeleton /></div>;
  if (status.error && status.data === undefined) return <div role="alert" className="p-6 text-sm text-destructive">This client could not be opened. Check your internet and try again.</div>;
  if (!status.data) return <div className="p-6 text-sm text-muted-foreground">This client is inactive or unavailable.</div>;
  return children;
}
