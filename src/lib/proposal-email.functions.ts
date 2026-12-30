import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { emailBodyHtml } from "./rate-revision-compare";
import { createRateLimiter } from "./server-guards";

const sendLimiter = createRateLimiter(15, 10 * 60_000);
type Ready = { to: string[]; cc: string[]; subject: string; body: string; files: { path: string; name: string }[]; reply_to: string };

/**
 * Emails a proposal to the client and marks it sent. Everything (addresses, text, files) is read from what crm_proposal_prepare
 * saved, never from the page. Throws "EMAIL_NOT_CONFIGURED" when the company mail account is not set up: the page then offers
 * the person's own email.
 */
export const sendProposalEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    if (!sendLimiter.take(context.userId)) throw new Error("Too many emails in a short time. Please wait a few minutes.");
    const db = context.supabase as unknown as { rpc: (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
    const ready = await db.rpc("crm_proposal_to_send", { _quote: data.id });
    if (ready.error) throw new Error(ready.error.message);
    const mail = ready.data as Ready;
    if (!process.env["RESEND_API_KEY"]) throw new Error("EMAIL_NOT_CONFIGURED");
    const attachments = await Promise.all(mail.files.map(async (f) => {
      const { data: blob, error } = await context.supabase.storage.from("contract-copies").download(f.path);
      if (error || !blob) throw new Error(`Could not read the attachment “${f.name}”.`);
      return { filename: f.name.replace(/[\\/\r\n]/g, "_"), content: Buffer.from(await blob.arrayBuffer()).toString("base64") };
    }));
    const { sendCompanyEmail, EmailNotConfiguredError } = await import("./email.server");
    try {
      await sendCompanyEmail({ to: mail.to, cc: mail.cc, replyTo: mail.reply_to || undefined, subject: mail.subject, html: emailBodyHtml(mail.body), text: mail.body, attachments });
    } catch (e) {
      if (e instanceof EmailNotConfiguredError) throw new Error("EMAIL_NOT_CONFIGURED");
      throw e;
    }
    const sent = await db.rpc("crm_mark_proposal_sent", { _quote: data.id, _sent_to: mail.to.join(", "), _via: "email" });
    if (sent.error) throw new Error(`The email went out, but the proposal was not marked sent: ${sent.error.message}`);
    return { to: mail.to };
  });
