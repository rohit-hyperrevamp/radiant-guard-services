import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * After an exit, end every open session of the offboarded person (all devices).
 * Acts only on people who can no longer sign in (can_phone_login = false), so it
 * can never lock out a working employee; new sign-ins stay blocked by can_phone_login.
 */
export const endOffboardedSessions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ candidateId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
    const { phoneIdentityEmail, verifyOnFreshClient } = await import("@/lib/phone-session.server");
    const { data: person } = await supabaseAdmin
      .from("candidates")
      .select("mobile")
      .eq("id", data.candidateId)
      .maybeSingle();
    const phone = String(person?.mobile ?? "").replace(/\D/g, "").slice(-10);
    if (phone.length !== 10) return { ended: false, reason: "no mobile" };
    const eligible = await supabaseAdmin.rpc("can_phone_login", { _mobile: phone });
    if (eligible.error) throw new Error("Could not check the sign-in status.");
    if (eligible.data === true) return { ended: false, reason: "still allowed to sign in" };
    const link = await supabaseAdmin.auth.admin.generateLink({ type: "magiclink", email: phoneIdentityEmail(phone) });
    // The phone of somebody who has left gets no more notices, even when it was never signed out.
    if (link.data?.user?.id) await supabaseAdmin.from("device_push_tokens" as never).delete().eq("user_id", link.data.user.id);
    const hash = link.data?.properties?.hashed_token;
    if (link.error || !hash) return { ended: false, reason: "never signed in" };
    const verified = await verifyOnFreshClient("magiclink", hash);
    const token = verified.data.session?.access_token;
    if (!token) return { ended: false, reason: "no session" };
    const out = await supabaseAdmin.auth.admin.signOut(token, "global");
    if (out.error) throw new Error("Could not end the open sessions.");
    return { ended: true };
  });
