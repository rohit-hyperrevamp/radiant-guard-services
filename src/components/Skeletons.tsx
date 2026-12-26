import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function DashboardSkeleton() {
  return (
    <div className="space-y-4">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-[var(--r-outer)] border border-border/70 bg-card p-5">
        <div className="flex items-center gap-3">
          <Skeleton className="h-16 w-16 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-5 w-40" />
            <div className="flex gap-1.5">
              <Skeleton className="h-4 w-14 rounded-full" />
              <Skeleton className="h-4 w-24 rounded-full" />
            </div>
          </div>
          <Skeleton className="h-9 w-9 rounded-full" />
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          <Skeleton className="h-16 rounded-2xl" />
          <Skeleton className="h-16 rounded-2xl" />
          <Skeleton className="h-16 rounded-2xl" />
        </div>
      </div>

      {/* Summary tiles */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 rounded-2xl" />
        ))}
      </div>

      {/* List */}
      <div className="overflow-hidden rounded-[var(--r-outer)] border border-border/70 bg-card">
        <div className="border-b border-border/60 p-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="mt-2 h-5 w-32" />
        </div>
        <ListSkeleton rows={3} />
      </div>
    </div>
  );
}

export function ListSkeleton({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("divide-y divide-border/50", className)}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3.5">
          <Skeleton className="h-10 w-10 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
          <Skeleton className="h-6 w-16 rounded-full" />
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 6, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="w-full space-y-2 p-4">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex gap-3">
          {Array.from({ length: cols }).map((_, c) => (
            <Skeleton key={c} className={cn("h-9 flex-1", c === 0 && "max-w-[40%]")} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function CardGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-2xl border border-border/70 bg-card p-4">
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-10 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
          <div className="mt-3 space-y-2">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-5/6" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** The one loading picture of every page: title, a row of tiles, one long card. */
export function PageSkeleton() {
  return (
    <div data-page-skeleton className="space-y-4 px-1 py-1 sm:px-0">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[124px] rounded-[var(--r-card)] bg-card p-4 sm:h-[172px]">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="mt-10 h-7 w-2/5 sm:mt-20" />
          </div>
        ))}
      </div>
      <div className="space-y-4 rounded-[var(--r-card)] bg-card p-4">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
            <Skeleton className="h-4 flex-1" />
            <Skeleton className="h-4 w-16 shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Before the app itself has loaded: the same frame it will have (menu, top bar, dock), so nothing moves later. */
export function FrameSkeleton() {
  return (
    <div className="relative min-h-[100dvh] max-lg:bg-background" role="status" aria-label="Loading">
      <div aria-hidden className="pointer-events-none fixed inset-0 hidden app-canvas lg:block" />
      <div aria-hidden className="fixed inset-x-0 top-0 hidden h-[84px] items-center justify-between bg-frame px-7 lg:flex">
        <Skeleton className="h-10 w-44" />
        <Skeleton className="h-11 w-64 rounded-full" />
      </div>
      <div aria-hidden className="fixed bottom-0 left-0 top-[84px] hidden w-[260px] px-7 pt-4 lg:block">
        <MenuSkeleton />
      </div>
      <div aria-hidden className="flex h-16 items-center justify-between px-4 lg:hidden">
        <Skeleton className="h-9 w-28" />
        <Skeleton className="h-9 w-24 rounded-full" />
      </div>
      <div className="relative px-3 sm:px-6 lg:ml-[260px] lg:mr-5 lg:min-h-[calc(100dvh-104px)] lg:translate-y-[84px] lg:rounded-[var(--r-outer)] lg:bg-background lg:px-7 lg:py-7">
        <PageSkeleton />
      </div>
    </div>
  );
}

/** Side menu while the person's access is being read. */
export function MenuSkeleton() {
  return (
    <div aria-hidden className="space-y-5 pt-2">
      {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-5 w-5 shrink-0" />
          <Skeleton className="h-3.5" style={{ width: `${48 + ((i * 17) % 34)}%` }} />
        </div>
      ))}
    </div>
  );
}
