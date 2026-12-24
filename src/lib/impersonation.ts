import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-log";

const IMP_KEY = "radiant.impersonator";
const AUTH_KEY = "radiant.auth";

export type ImpersonationState = {
  adminPhone: string;
  adminRefreshToken: string;
  adminAccessToken: string;
  target: { phone: string; fullName: string; employeeCode: string; roleKey: string };
  startedAt: string;
};

export function readImpersonation(): ImpersonationState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(IMP_KEY);
    return raw ? (JSON.parse(raw) as ImpersonationState) : null;
  } catch {
    return null;
  }
}

// Large best-effort caches (employee/unit snapshots, translations, dashboard
// counts) can fill browser storage; free them so sign-in data always fits.
function safeSet(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    return;
  } catch {
    const keep = new Set([IMP_KEY, AUTH_KEY]);
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i);
      if (!k || keep.has(k) || k.startsWith("sb-")) continue;
      window.localStorage.removeItem(k);
    }
    window.localStorage.setItem(key, value);
  }
}

function hardReload(to: string) {
  window.location.assign(to);
}

export async function beginImpersonation(
  tokens: { accessToken: string; refreshToken: string },
  target: ImpersonationState["target"],
) {
  const { data } = await supabase.auth.getSession();
  const s = data.session;
  if (!s) throw new Error("Your session has expired. Please log in to Radiant again.");
  // Switching from one person to another keeps the real admin as the way back.
  const prev = readImpersonation();
  const adminPhone =
    prev?.adminPhone ??
    ((JSON.parse(window.localStorage.getItem(AUTH_KEY) ?? "null")?.phone as string | undefined) ?? "");
  await logActivity({
    module: "View as User",
    action: "open",
    entityType: "user",
    entityLabel: `${target.fullName} (${target.employeeCode || target.phone})`,
  });
  const state: ImpersonationState = {
    adminPhone,
    adminRefreshToken: prev?.adminRefreshToken ?? s.refresh_token,
    adminAccessToken: prev?.adminAccessToken ?? s.access_token,
    target,
    startedAt: new Date().toISOString(),
  };
  safeSet(IMP_KEY, JSON.stringify(state));
  const res = await supabase.auth.setSession({
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
  });
  if (res.error) {
    if (prev) safeSet(IMP_KEY, JSON.stringify(prev));
    else window.localStorage.removeItem(IMP_KEY);
    await supabase.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
    throw res.error;
  }
  safeSet(AUTH_KEY, JSON.stringify({ phone: `+91${target.phone}`, role: "user" }));
  hardReload("/");
}

export async function endImpersonation(opts: { reload?: boolean } = {}) {
  const st = readImpersonation();
  if (!st) return;
  const reload = opts.reload ?? true;
  // Local-only sign out so the employee's own devices stay signed in.
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  const res = await supabase.auth.setSession({
    access_token: st.adminAccessToken,
    refresh_token: st.adminRefreshToken,
  });
  window.localStorage.removeItem(IMP_KEY);
  if (res.error || !res.data.session) {
    window.localStorage.removeItem(AUTH_KEY);
    hardReload("/login");
    if (!reload) throw new Error("Please log in to Radiant again.");
    return;
  }
  safeSet(AUTH_KEY, JSON.stringify({ phone: st.adminPhone, role: "super_admin" }));
  await logActivity({
    module: "View as User",
    action: "logout",
    entityType: "user",
    entityLabel: `${st.target.fullName} (${st.target.employeeCode || st.target.phone})`,
  }).catch(() => undefined);
  if (reload) hardReload("/admin/dashboard");
}

/**
 * While viewing as someone, the server checks must run as the real admin: switch the
 * session back to the admin (no reload) before asking for another person's view.
 */
export async function switchToAdminSession(): Promise<void> {
  const st = readImpersonation();
  if (!st) return;
  const res = await supabase.auth.setSession({
    access_token: st.adminAccessToken,
    refresh_token: st.adminRefreshToken,
  });
  if (res.error || !res.data.session) throw new Error("Please go back to your own view and try again.");
  // Keep the fresh admin tokens as the way back.
  safeSet(IMP_KEY, JSON.stringify({ ...st, adminAccessToken: res.data.session.access_token, adminRefreshToken: res.data.session.refresh_token }));
}

/** Another tab or phone frame switched user: follow it instead of breaking. */
export function followSessionSwitches(): () => void {
  if (typeof window === "undefined") return () => {};
  const on = (e: StorageEvent) => {
    if (e.key === IMP_KEY || e.key === AUTH_KEY) window.location.reload();
  };
  window.addEventListener("storage", on);
  return () => window.removeEventListener("storage", on);
}
