import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Monitor, PlayCircle, Smartphone } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DutyLang } from "@/lib/duty-words";
import type { HelpReason } from "@/lib/help-finder";
import { trainingInLang, trainingPlatformOf, videoLength, type TrainingVideo } from "@/lib/training-library";

/** One line that says why the search shows a video. */
export function reasonText(reason: HelpReason, lang: DutyLang): string {
  const hi = lang === "hi";
  switch (reason.kind) {
    case "problem": return hi ? `इस समस्या का हल: “${reason.text}”` : `Solves: “${reason.text}”`;
    case "page": return hi ? "इस पेज के लिए" : "For this page";
    case "department": return hi ? "आपके काम के लिए" : "For your work";
    case "useful": return hi ? "रोज़ काम आने वाला" : "Useful every day";
    case "closest": return hi ? "सबसे मिलता-जुलता वीडियो" : "Closest video we have";
    default: {
      const place = hi
        ? { title: "नाम में", summary: "विवरण में", steps: "वीडियो के अंदर" }[reason.kind]
        : { title: "in the title", summary: "in the summary", steps: "in the steps" }[reason.kind];
      const same = reason.word.toLowerCase() === reason.as.toLowerCase();
      if (hi) return same ? `“${reason.as}” ${place} है` : `“${reason.word}” यानी “${reason.as}”, ${place}`;
      return same ? `Has “${reason.as}” ${place}` : `“${reason.word}” matches “${reason.as}” ${place}`;
    }
  }
}

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> & { video: TrainingVideo; lang: DutyLang; reason?: HelpReason; active?: boolean };

/** A training video in a list: title, length, phone / computer, and why it is shown (else its summary). */
export const TrainingVideoRow = forwardRef<HTMLButtonElement, Props>(function TrainingVideoRow({ video, lang, reason, active, className, ...props }, ref) {
  const { title, description } = trainingInLang(video, lang);
  const phone = trainingPlatformOf(video) === "mobile";
  const length = videoLength(video.duration_seconds);
  const Device = phone ? Smartphone : Monitor;
  return (
    <button
      ref={ref}
      type="button"
      data-panel="true"
      data-no-pill
      className={cn(
        "flex min-h-14 w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
        active && "bg-muted",
        className,
      )}
      {...props}
    >
      <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/10 text-accent">
        <PlayCircle className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[15px] font-medium leading-snug sm:text-sm">{title}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Device className="h-3.5 w-3.5 shrink-0" />
          <span className="shrink-0">{phone ? (lang === "hi" ? "फ़ोन" : "Phone") : lang === "hi" ? "कंप्यूटर" : "Computer"}</span>
          {length && <span className="shrink-0 tabular-nums">· {length}</span>}
        </span>
        {(reason || description) && <span className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{reason ? reasonText(reason, lang) : description}</span>}
      </span>
    </button>
  );
});

/** English / हिंदी for the training screens; one choice per device. */
export function TrainingLangSwitch({ lang, onLang, className }: { lang: DutyLang; onLang: (l: DutyLang) => void; className?: string }) {
  return (
    <div className={cn("flex w-fit rounded-full bg-muted p-1", className)} role="group" aria-label="Language">
      {(["en", "hi"] as const).map((l) => (
        <button
          key={l}
          type="button"
          data-no-pill
          lang={l}
          aria-pressed={lang === l}
          onClick={() => onLang(l)}
          className={cn(
            "h-11 rounded-full px-3.5 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-8",
            lang === l ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {l === "en" ? "English" : "हिंदी"}
        </button>
      ))}
    </div>
  );
}
