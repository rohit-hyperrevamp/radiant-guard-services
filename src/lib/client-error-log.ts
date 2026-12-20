import { supabase } from "@/integrations/supabase/client";

export type ClientErrorKind = "stale_build" | "offline" | "crash";

/** Page crash → `client_errors` (Super Admin reads it) so the real causes get fixed. Never throws. */
export function logClientError(error: unknown, kind: ClientErrorKind, recovered: boolean) {
  if (typeof window === "undefined") return;
  try {
    const e = error as Error;
    const platform =
      (
        window as unknown as { Capacitor?: { getPlatform?: () => string } }
      ).Capacitor?.getPlatform?.() ?? "web";
    void supabase.auth.getSession().then(({ data }) => {
      if (!data.session?.user) return;
      void supabase
        .from("client_errors" as never)
        .insert({
          path: window.location.pathname,
          message: String(e?.message ?? error).slice(0, 2000),
          stack: String(e?.stack ?? "").slice(0, 8000),
          kind,
          recovered,
          app: platform,
          user_agent: navigator.userAgent.slice(0, 400),
        } as never)
        .then(
          () => undefined,
          () => undefined,
        );
    });
  } catch {
    /* logging must never break the page */
  }
}
