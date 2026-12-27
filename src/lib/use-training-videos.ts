import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { isTrainingVideo, type TrainingVideo } from "@/lib/training-library";

/**
 * The training videos this person may see, shared by My Training and the "?" help. Old PDF guides stay in the
 * table and are never listed. `*` on purpose: the search columns of 20261226160000 are used once they exist.
 */
export function useTrainingVideos(enabled = true) {
  const hasSession = useHasSupabaseSession();
  return useQuery({
    queryKey: ["my-training-modules"],
    enabled: hasSession && enabled,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from("training_modules")
        .select("*")
        .eq("is_active", true)
        .not("file_path", "ilike", "%.pdf")
        .order("sort_order")
        .order("created_at");
      if (error) throw error;
      return ((data ?? []) as TrainingVideo[]).filter(isTrainingVideo);
    },
  });
}
