import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createRateLimiter } from "./server-guards";

// Per signed-in user: a rate revision goes to one client a few times at most.
const sendLimiter = createRateLimiter(10, 10 * 60_000);
const MAX_TOTAL_BYTES = 30 * 1024 * 1024; // provider limit is 40 MB after base64

/**
 * Emails the revised rates to the client from Radiant (Rate revision › Send to client). Only for a revision the
 * caller can read (row-level security) that is still with the rep, and only files uploaded for that revision
 * (rate-revision-files/<id>/…) — so the company sender cannot be used to mail anything else.
 * Throws "EMAIL_NOT_CONFIGURED" when the company mail account is not set up: the page then offers "send from my
 * own email" instead.
 */
export const sendRateRevisionEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data) =>
    z
      .object({
        revisionId: z.string().uuid(),
        to: z.array(z.string().trim().email().max(254)).min(1).max(10),
        cc: z.array(z.string().trim().email().max(254)).max(20).default([]),
        subject: z.string().trim().min(3).max(300),
        html: z.string().min(10).max(300_000),
        text: z.string().max(100_000).optional(),
        files: z
          .array(z.object({ path: z.string().min(5).max(500), name: z.string().min(1).max(200) }))
          .min(1)
          .max(15),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    if (!sendLimiter.take(context.userId))
      throw new Error("Too many emails in a short time. Please wait a few minutes.");
    const db = context.supabase as unknown as {
      from: (t: string) => {
        select: (c: string) => {
          eq: (
            k: string,
            v: string,
          ) => {
            maybeSingle: () => Promise<{
              data: { id: string; status: string } | null;
              error: unknown;
            }>;
          };
        };
      };
    };
    const { data: rr, error } = await db
      .from("crm_rate_revisions")
      .select("id, status")
      .eq("id", data.revisionId)
      .maybeSingle();
    if (error || !rr) throw new Error("Rate revision not found.");
    if (!["drafting", "sent", "changes"].includes(rr.status))
      throw new Error("This revision cannot be sent now.");
    const prefix = `rate-revision-files/${data.revisionId}/`;
    // Only the person running this revision (or an admin) may send it.
    const { data: mine } = await (
      context.supabase as unknown as {
        rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: boolean | null }>;
      }
    ).rpc("current_user_can_upload_rate_revision_file", { _name: `${prefix}check` });
    if (!mine) throw new Error("Only the person who started this revision can send it.");
    let total = 0;
    const attachments: { filename: string; content: string }[] = [];
    for (const f of data.files) {
      if (!f.path.startsWith(prefix) || f.path.includes(".."))
        throw new Error("Attachment not uploaded for this revision.");
      const { data: blob, error: dlErr } = await context.supabase.storage
        .from("contract-copies")
        .download(f.path);
      if (dlErr || !blob) throw new Error(`Could not read the attachment “${f.name}”.`);
      const buf = Buffer.from(await blob.arrayBuffer());
      total += buf.length;
      if (total > MAX_TOTAL_BYTES)
        throw new Error(
          "The attachments are larger than 30 MB together — send fewer or smaller files.",
        );
      attachments.push({
        filename: f.name.replace(/[\\/\r\n]/g, "_"),
        content: buf.toString("base64"),
      });
    }
    const { data: me } = await context.supabase.auth.getUser();
    const { sendCompanyEmail, EmailNotConfiguredError } = await import("./email.server");
    try {
      return await sendCompanyEmail({
        to: data.to.map((e) => e.toLowerCase()),
        cc: data.cc.map((e) => e.toLowerCase()),
        replyTo: me.user?.email && !me.user.email.startsWith("phone-") ? me.user.email : undefined,
        subject: data.subject,
        html: data.html,
        text: data.text,
        attachments,
      });
    } catch (e) {
      if (e instanceof EmailNotConfiguredError) throw new Error("EMAIL_NOT_CONFIGURED");
      throw e;
    }
  });
