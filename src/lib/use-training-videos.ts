import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { isTrainingVideo, type TrainingVideo } from "@/lib/training-library";

/**
 * The training videos this person may see, shared by My Training and the "?" help. Old PDF guides stay in the
 * table and are never listed. The step text used only by search is most of the size, so a page that just lists the
 * videos passes `steps = false`.
 */
const LIST_COLUMNS =
  "id,role_key,title,title_hi,description,description_hi,file_path,file_path_hi,file_name,file_name_hi,mime_type,size_bytes,sort_order,version,is_active,created_at,updated_at,platform,duration_seconds,problems,module_key,page_path";
export function useTrainingVideos(enabled = true, steps = true) {
  const hasSession = useHasSupabaseSession();
  return useQuery({
    queryKey: ["my-training-modules", steps ? "search" : "list"],
    enabled: hasSession && enabled,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from("training_modules")
        .select(steps ? "*" : LIST_COLUMNS)
        .eq("is_active", true)
        .not("file_path", "ilike", "%.pdf")
        .order("sort_order")
        .order("created_at");
      if (error) throw error;
      return ((data ?? []) as TrainingVideo[]).filter(isTrainingVideo);
    },
  });
}
