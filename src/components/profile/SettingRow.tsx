import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** One setting: icon, what it is, and its control on the right (below on a narrow phone). */
export function SettingRow({ icon: Icon, title, hint, children }: { icon: LucideIcon; title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border/60 px-4 py-3">
      <Icon aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 basis-32">
        <div className="text-sm font-medium">{title}</div>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="flex min-w-0 flex-wrap gap-1.5">{children}</div>
    </div>
  );
}
