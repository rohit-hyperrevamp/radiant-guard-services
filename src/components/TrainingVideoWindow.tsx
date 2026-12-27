import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { TrainingVideoPlayer } from "@/components/TrainingVideoPlayer";
import { saveLang, useSavedLang } from "@/lib/duty-language";
import { errorText } from "@/lib/form-copy";
import { trainingInLang, type TrainingVideo } from "@/lib/training-library";

const LINK_SECONDS = 600;

/** Opens one training video in the full-screen player: private link, English / हिंदी, download. */
export function TrainingVideoWindow({ video, position, onClose, onPrev, onNext }: {
  video: TrainingVideo;
  position: string;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const lang = useSavedLang();
  const { path, title, fileName } = trainingInLang(video, lang);
  const [link, setLink] = useState<{ path: string; url?: string; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    setLink(null);
    void supabase.storage
      .from("training")
      .createSignedUrl(path, LINK_SECONDS)
      .then(({ data, error }) => {
        if (error) throw error;
        if (active) setLink({ path, url: data.signedUrl });
      })
      .catch((e: unknown) => {
        if (active) setLink({ path, error: errorText(e, "Could not open the video.") });
      });
    return () => { active = false; };
  }, [path, attempt]);

  const download = useCallback(async () => {
    setDownloading(true);
    try {
      const { data, error } = await supabase.storage.from("training").createSignedUrl(path, LINK_SECONDS, { download: fileName || `${title}.mp4` });
      if (error) throw error;
      const a = document.createElement("a");
      a.href = data.signedUrl;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      toast.error(errorText(e, "Could not download the video."));
    } finally {
      setDownloading(false);
    }
  }, [path, fileName, title]);

  const current = link?.path === path ? link : null;
  return (
    <TrainingVideoPlayer
      url={current?.url ?? null}
      title={title}
      position={position}
      loading={!current}
      error={current?.error ?? null}
      onRetry={() => setAttempt((n) => n + 1)}
      onClose={onClose}
      onPrev={onPrev}
      onNext={onNext}
      lang={lang}
      onLang={saveLang}
      hasHindi={!!video.file_path_hi}
      onDownload={() => void download()}
      downloading={downloading}
    />
  );
}
