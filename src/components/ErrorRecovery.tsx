import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { isNetworkError, isStaleBuildError, takeAttempt } from "@/lib/error-recovery";
import { logClientError } from "@/lib/client-error-log";

const STALE_RELOAD_KEY = "radiant.stale-build-reloads";
const CRASH_RETRY_KEY = "radiant.crash-retries:";

export type Recovery = "reload" | "retry" | "offline" | "show";

/** Decide how to recover before an error card is ever shown (rules in error-recovery.ts). */
function recoveryFor(error: unknown): Recovery {
  if (typeof window === "undefined") return "show";
  const now = Date.now();
  const store = window.sessionStorage;
  if (isStaleBuildError(error))
    return takeAttempt(store, STALE_RELOAD_KEY, 2, 120_000, now) ? "reload" : "show";
  if (!navigator.onLine) return "offline";
  if (isNetworkError(error, true))
    return takeAttempt(store, CRASH_RETRY_KEY + "net", 3, 60_000, now) ? "offline" : "show";
  return takeAttempt(store, CRASH_RETRY_KEY + window.location.pathname, 1, 20_000, now)
    ? "retry"
    : "show";
}

/**
 * Shared by every route error screen: reloads stale page files, waits for the
 * internet, retries a crashed page once — and logs each case to `client_errors`.
 * Returns "show" only when recovery has already been tried.
 */
export function useErrorRecovery(error: unknown, reset: () => void): Recovery {
  const router = useRouter();
  // Decided once per error so the loader does not flip to the error card mid-recovery.
  const [recovery] = useState<Recovery>(() => recoveryFor(error));

  useEffect(() => {
    console.error(error);
    const kind = isStaleBuildError(error)
      ? "stale_build"
      : recovery === "offline"
        ? "offline"
        : "crash";
    logClientError(error, kind, recovery !== "show");
    const retry = (ms: number) => {
      const t = window.setTimeout(() => {
        void router.invalidate().finally(() => reset());
      }, ms);
      return () => window.clearTimeout(t);
    };
    if (recovery === "reload") {
      window.location.reload();
      return;
    }
    if (recovery === "retry") return retry(250);
    if (recovery === "offline") {
      if (navigator.onLine) return retry(2000);
      const back = () => window.location.reload();
      window.addEventListener("online", back);
      return () => window.removeEventListener("online", back);
    }
  }, [recovery, error, reset, router]);

  return recovery;
}

export function RecoveryLoader() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center" aria-busy="true">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
    </div>
  );
}

export function OfflineWait() {
  return (
    <div
      className="flex min-h-screen items-center justify-center bg-background px-4"
      aria-busy="true"
    >
      <div className="max-w-sm text-center">
        <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
        <p className="mt-4 text-sm font-medium text-foreground">No internet connection</p>
        <p className="mt-1 text-sm text-muted-foreground">
          The page opens by itself as soon as you are back online.
        </p>
      </div>
    </div>
  );
}
