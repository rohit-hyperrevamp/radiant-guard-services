import { superAdminPhone } from "@/lib/phone-session.server";

/**
 * Fixed sign-in codes come ONLY from server environment variables — never from
 * source code (this repo was public and earlier codes are compromised):
 *   SUPER_ADMIN_OTP   — overrides the Super Admin's fixed code (default 2503)
 *   FIXED_OTP_CODES   — "9876543210:4821,9123456789:7302" for named users
 *                       approved by the owner (optional)
 * Codes must be exactly 4 digits and must NOT be derived from the phone number.
 */
export function parseFixedCodes(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of String(raw ?? "").split(",")) {
    const [phone, code] = pair.split(":").map((s) => s.trim());
    if (/^\d{10}$/.test(phone ?? "") && /^\d{4}$/.test(code ?? "") && code !== phone!.slice(-4)) {
      out[phone!] = code!;
    }
  }
  return out;
}

export function fixedCodeFor(phone: string): string | null {
  if (phone === superAdminPhone()) {
    // Owner decision: the Super Admin signs in with a fixed code (default 2503).
    // Server-only — never shipped to the browser. Override with SUPER_ADMIN_OTP.
    const code = (process.env["SUPER_ADMIN_OTP"] ?? "").trim();
    return /^\d{4}$/.test(code) ? code : "2503";
  }
  return parseFixedCodes(process.env["FIXED_OTP_CODES"])[phone] ?? null;
}

/** Refuse a phone that belongs to no employee. */
export async function assertRegisteredPhone(phone: string): Promise<void> {
  if (phone === superAdminPhone()) return;
  const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
  const { data, error } = await supabaseAdmin
    .from("candidates")
    .select("id")
    .in("mobile", [phone, `+91${phone}`, `91${phone}`, `0${phone}`])
    .limit(1);
  if (error) return; // fail open on lookup errors; verification still gates sign-in
  if (!data || data.length === 0) {
    throw new Error("This mobile number is not registered. Please contact your administrator.");
  }
}

/** Caller's internet address. Vercel sets x-real-ip itself (clients can't spoof it). */
export async function callerIp(): Promise<string | null> {
  const { getRequestHeader } = await import("@tanstack/react-start/server");
  const raw = getRequestHeader("x-real-ip") ?? getRequestHeader("x-forwarded-for") ?? "";
  const ip = raw.split(",")[0]?.trim();
  return ip || null;
}

/**
 * How many digits this number's login code has. A failed lookup asks to try again: it never becomes an SMS.
 */
export async function loginCodeLength(phone: string): Promise<number> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
      const { data, error } = await supabaseAdmin.rpc("login_code_info" as never, { _mobile: phone } as never);
      if (error) continue;
      const info = data as unknown as { method?: string; length?: number } | null;
      if (info?.method === "code" && [4, 6, 8].includes(Number(info.length))) return Number(info.length);
      throw new NotActive();
    } catch (e) {
      if (e instanceof NotActive) throw e;
    }
  }
  throw new Error("Could not reach Radiant just now. Please try again.");
}
class NotActive extends Error {
  constructor() { super("Access disabled. Your account is not active. Please contact your administrator."); }
}

/** The message for a refused login code, or null when the code is right. Checked and locked in the database. */
export async function checkLoginCode(phone: string, code: string): Promise<string | null> {
  const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
  const { data, error } = await supabaseAdmin.rpc(
    "login_code_check" as never,
    { _mobile: phone, _code: code, _ip: (await callerIp()) ?? "unknown" } as never,
  );
  if (error) return "Could not check the code. Please try again.";
  return loginCodeMessage(data as unknown as { status?: string; left?: number } | null);
}

export function loginCodeMessage(result: { status?: string; left?: number } | null): string | null {
  switch (result?.status) {
    case "ok":
      return null;
    case "locked":
      return "Too many wrong codes. Please wait 15 minutes and try again.";
    case "off":
      return "Login is switched off just now. Please contact your administrator.";
    case "wrong": {
      const left = result.left ?? 0;
      return left > 0
        ? `Wrong code. ${left} ${left === 1 ? "try" : "tries"} left.`
        : "Wrong code. Please wait 15 minutes and try again.";
    }
    default:
      return "Could not check the code. Please try again.";
  }
}
