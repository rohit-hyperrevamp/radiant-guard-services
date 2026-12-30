import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { emailBodyHtml } from "./rate-revision-compare";
import { createRateLimiter } from "./server-guards";

const sendLimiter = createRateLimiter(15, 10 * 60_000);

/**
 * Emails an office order to its vendor and marks it sent. The address comes from the saved order, never from the page, so the
 * company sender cannot be used to mail anyone else. Throws "EMAIL_NOT_CONFIGURED" when the company mail account is not set up.
 */
export const sendOfficeOrderEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data) => z.object({ id: z.string().uuid(), subject: z.string().trim().min(3).max(200), body: z.string().trim().min(10).max(20_000) }).parse(data))
  .handler(async ({ data, context }) => {
    if (!sendLimiter.take(context.userId)) throw new Error("Too many emails in a short time. Please wait a few minutes.");
    const db = context.supabase as unknown as { rpc: (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
    const order = await db.rpc("office_expense_to_send", { _id: data.id });
    if (order.error) throw new Error(order.error.message);
    const to = (order.data as { email: string }).email;
    const { sendCompanyEmail, EmailNotConfiguredError } = await import("./email.server");
    try {
      await sendCompanyEmail({ to: [to], subject: data.subject, html: emailBodyHtml(data.body), text: data.body });
    } catch (e) {
      if (e instanceof EmailNotConfiguredError) throw new Error("EMAIL_NOT_CONFIGURED");
      throw e;
    }
    const sent = await db.rpc("office_expense_sent", { _id: data.id, _via: "radiant" });
    if (sent.error) throw new Error(`The email went out, but the order was not marked sent: ${sent.error.message}`);
    return { to, told: Number(sent.data ?? 0) };
  });
