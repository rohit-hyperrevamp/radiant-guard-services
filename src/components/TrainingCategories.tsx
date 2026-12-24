import { ArrowUpRight, BookOpen, BriefcaseBusiness, Users, Wallet, Package, Truck, Scale, Shield, Radio, Library } from "lucide-react";
import { ScrollingText } from "@/components/ScrollingText";
import { TRAINING_CATEGORIES, categoryDocuments, type TrainingDocument } from "@/lib/training-library";

const icons = [BriefcaseBusiness, Users, Wallet, Package, Truck, Scale, Users, Shield, Radio, Library];

/** Training department cards — one neutral card style for the admin library and "My training". */
export function TrainingCategories({ documents, onSelect, includeEmpty = false, unit = "guide" }: { documents: TrainingDocument[]; onSelect: (key: string) => void; includeEmpty?: boolean; unit?: string }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {TRAINING_CATEGORIES.map((category, index) => {
        const count = categoryDocuments(documents, category.key).length;
        if (!includeEmpty && !count) return null;
        const Icon = icons[index] ?? BookOpen;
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
              <span className="mt-1 block text-sm text-muted-foreground">{count} {unit}{count === 1 ? "" : "s"}</span>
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
