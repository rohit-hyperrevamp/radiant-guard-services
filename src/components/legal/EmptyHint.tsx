import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Empty state for Case Desk lists: icon, one line of what goes here, and how to start. */
export function EmptyHint({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: LucideIcon;
  title: string;
  text?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-full bg-brand-soft text-accent">
        <Icon className="h-5 w-5" />
      </span>
      <div className="text-sm font-medium text-foreground">{title}</div>
      {text && <p className="max-w-md text-xs leading-relaxed text-muted-foreground">{text}</p>}
      {action}
    </div>
  );
}
