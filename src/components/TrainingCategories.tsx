import { ArrowUpRight, BookOpen, BriefcaseBusiness, CalendarCheck, FileSignature, Library, Package, Radio, Scale, Shield, Truck, UserPlus, Users, Wallet, type LucideIcon } from "lucide-react";
import { ScrollingText } from "@/components/ScrollingText";
import { TRAINING_CATEGORIES, categoryDocuments, type TrainingDocument } from "@/lib/training-library";

const ICONS: Record<string, LucideIcon> = {
  leadership: BriefcaseBusiness, hr: Users, recruitment: UserPlus, attendance: CalendarCheck, contracts: FileSignature, finance: Wallet,
  inventory: Package, transport: Truck, legal: Scale, field_officer: Users, guard: Shield, control_center: Radio, general: Library,
};

/** Training department cards, the same in the admin library and My Training. A department without videos says so. */
export function TrainingCategories({ documents, onSelect, unit = "video", emptyText = "Video coming soon" }: { documents: TrainingDocument[]; onSelect: (key: string) => void; unit?: string; emptyText?: string }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {TRAINING_CATEGORIES.map((category) => {
        const count = categoryDocuments(documents, category.key).length;
        const Icon = ICONS[category.key] ?? BookOpen;
        return (
          <button
            key={category.key}
            type="button"
            data-panel="true"
            onClick={() => onSelect(category.key)}
            className="group flex min-h-[4.5rem] w-full items-center gap-4 rounded-[var(--r-card)] bg-card px-4 py-3.5 sm:min-h-28 sm:p-5 text-left text-foreground shadow-sm ring-1 ring-border/60 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/10 text-accent">
              <Icon className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <ScrollingText text={category.name} className="block font-display text-base font-medium" />
              <span className="mt-1 block text-sm text-muted-foreground">{count ? `${count} ${unit}${count === 1 ? "" : "s"}` : emptyText}</span>
            </span>
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-secondary text-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5">
              <ArrowUpRight className="h-4 w-4" />
            </span>
          </button>
        );
      })}
    </div>
  );
}
