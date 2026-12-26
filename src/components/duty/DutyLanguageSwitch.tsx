import { Button } from "@/components/ui/button";
import { saveLang, useDutyLanguage } from "@/lib/duty-language";
import type { DutyLang } from "@/lib/duty-words";
import { cn } from "@/lib/utils";

const CHOICES: Array<{ lang: DutyLang; label: string }> = [
  { lang: "en", label: "English" },
  { lang: "hi", label: "हिंदी" },
];

/** Small English / हिंदी switch on guard and field officer duty screens; nothing for office staff. */
export function DutyLanguageSwitch({ className }: { className?: string }) {
  const { lang, available } = useDutyLanguage();
  if (!available) return null;
  return (
    <div
      role="group"
      aria-label="Language / भाषा"
      data-no-translate
      className={cn("inline-flex w-fit shrink-0 rounded-full bg-muted p-0.5", className)}
    >
      {CHOICES.map((c) => (
        <Button
          key={c.lang}
          type="button"
          lang={c.lang}
          variant={lang === c.lang ? "default" : "ghost"}
          size="sm"
          className="h-10 rounded-full px-4 text-[13px] sm:h-8 sm:px-3 sm:text-xs"
          aria-pressed={lang === c.lang}
          onClick={() => saveLang(c.lang)}
        >
          {c.label}
        </Button>
      ))}
    </div>
  );
}
