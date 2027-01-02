import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createRateLimiter } from "@/lib/server-guards";
type OtpMode = "fixed";

/**
 * Failed-attempt limit: 4-digit codes must not be brute-forceable. Keyed on
 * phone + client IP so a stranger can't lock the real user out of their own
 * number; cleared on a successful sign-in. In-memory per server instance (a
 * durable store would be stronger); 5 wrong codes = 15-minute lock.
 */
const failedOtp = createRateLimiter(5, 15 * 60_000);

/**
 * Sign-in with the mobile number and a login code. No SMS is ever sent (owner 25-Dec, again 2-Jan-2027).
 *
 * - Everyone: the last 4 digits of the mobile, or the person's own code (Control Center → Login Codes). Checked, counted
 *   and locked in the database.
 * - Fixed codes exist only for numbers configured on the server (SUPER_ADMIN_OTP / FIXED_OTP_CODES).
 * - A Supabase session is minted ONLY by `verifyLoginOtp`, after the code is verified.
 */
const CODE_LENGTH = 4;
const phoneInput = (input: unknown) => z.object({ phone: z.string().regex(/^\d{10}$/) }).parse(input);
/** What the code screen needs. `officeCode` is read by pages opened before login codes existed: they then send no SMS. */
async function codeScreen(phone: string): Promise<{ mode: OtpMode; officeCode: boolean; codeLength: number }> {
  const { assertRegisteredPhone, loginCodeLength, fixedCodeFor } = await import("@/lib/otp.server");
  const length = fixedCodeFor(phone) ? CODE_LENGTH : (await assertRegisteredPhone(phone), await loginCodeLength(phone));
  return { mode: "fixed", officeCode: length === CODE_LENGTH, codeLength: length };
}

export const sendLoginOtp = createServerFn({ method: "POST" }).inputValidator(phoneInput).handler(({ data }) => codeScreen(data.phone));
/** Asked by a page opened before 2-Jan-2027: the same answer, no SMS. */
export const resendLoginOtp = createServerFn({ method: "POST" }).inputValidator(phoneInput).handler(({ data }) => codeScreen(data.phone));

export const verifyLoginOtp = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        phone: z.string().regex(/^\d{10}$/),
        otp: z.string().regex(/^\d{4,8}$/),
        /** Both are sent by older pages only; every code is the login code. */
        loginCode: z.boolean().optional(),
        accessToken: z.string().min(10).optional(),
        device: z.object({ id: z.string().min(16).max(80), label: z.string().max(80) }).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ accessToken: string; refreshToken: string }> => {
    const {
      fixedCodeFor,
      checkLoginCode,
    } = await import("@/lib/otp.server");
    const { mintPhoneSession, superAdminPhone } = await import("@/lib/phone-session.server");

    const isSuperAdmin = data.phone === superAdminPhone();
    const fixed = fixedCodeFor(data.phone);
    const { getRequestIP } = await import("@tanstack/react-start/server");
    const ip = (getRequestIP({ xForwardedFor: true }) ?? "unknown").split(",")[0]!.trim();
    const lockKey = `otp:${data.phone}:${ip}`;
    if (!failedOtp.peek(lockKey)) {
      throw new Error("Too many wrong codes. Please wait 15 minutes and try again.");
    }
    const fail = (message: string): never => {
      failedOtp.take(lockKey);
      throw new Error(message);
    };

    if (fixed) {
      if (data.otp !== fixed) fail("Wrong code. Please try again.");
    } else {
      // The database counts and locks wrong codes for every server together. An SMS token from an old page is not a login.
      const refused = await checkLoginCode(data.phone, data.otp);
      if (refused) throw new Error(refused);
    }

    // Verified — only now check the account is allowed in, then issue a session.
    if (!isSuperAdmin) {
      const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
      const eligibility = await supabaseAdmin.rpc("can_phone_login", { _mobile: data.phone });
      if (eligibility.error || eligibility.data !== true) {
        throw new Error(
          "Access disabled. Your account is not active. Please contact your administrator.",
        );
      }
    }
    const session = await mintPhoneSession(data.phone);
    failedOtp.reset(lockKey);
    if (data.device) {
      // Tells the person about a new phone or computer. It must never stop a log in.
      try {
        const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
        await supabaseAdmin.rpc("login_device_seen" as never, { _mobile: data.phone, _device: data.device.id, _label: data.device.label } as never);
      } catch { /* the notice is missed, the log in is fine */ }
    }
    return session;
  });
