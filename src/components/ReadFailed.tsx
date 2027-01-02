import { Button } from "@/components/ui/button";

/** A failed read says so and offers "Try again" — it must never look like an empty list. */
export function ReadFailed({ what, onRetry, className = "" }: { what: string; onRetry: () => void; className?: string }) {
  return (
    <div role="alert" className={`flex flex-wrap items-center justify-center gap-3 py-2 text-sm text-destructive ${className}`}>
      <span>{what} could not be read.</span>
      <Button size="sm" variant="outline" onClick={onRetry}>Try again</Button>
    </div>
  );
}
