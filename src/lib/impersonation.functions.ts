import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

function phoneFromEmail(email: unknown): string | null {
  const m = String(email ?? "").match(/^phone-(\d{10})@radiantguard\.local$/i);
  return m ? m[1] : null;
}

/**
 * Super Admin "View as user": mints a session for the target employee's
 * phone identity so the admin sees exactly what that person sees (RLS included).
 * The caller's super-admin status is verified here on every call.
 */
/** Roles that only the Super Admin may view as (never Leadership). */
const PRIVILEGED_ROLES = new Set(["super_admin", "admin", "leadership"]);

/** Resolves the caller: "super" (Super Admin), "leadership", or null. */
const levelCache = new Map<string, { at: number; level: "super" | "leadership" | null }>();
async function callerLevel(email: unknown): Promise<"super" | "leadership" | null> {
  const key = String(email ?? "");
  const hit = levelCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.level;
  const level = await resolveCallerLevel(email);
  levelCache.set(key, { at: Date.now(), level });
  return level;
}
async function resolveCallerLevel(email: unknown): Promise<"super" | "leadership" | null> {
  const { superAdminPhone } = await import("@/lib/phone-session.server");
  const callerPhone = phoneFromEmail(email);
  if (!callerPhone) return null;
  if (callerPhone === superAdminPhone()) return "super";
  const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
  // A rehired person can have more than one non-inactive row: take any match.
  const { data: rows } = await supabaseAdmin
    .from("candidates")
    .select("role_key")
    .eq("mobile", callerPhone)
    .neq("status", "inactive")
    .limit(5);
  const roles = (rows ?? []).map((r) => String(r.role_key ?? ""));
  if (roles.includes("super_admin")) return "super";
  if (roles.includes("leadership")) return "leadership";
  return null;
}

/**
 * "View as user": mints a session for the target employee's phone identity so
 * the viewer sees exactly what that person sees (RLS included). The caller is
 * verified on every call. Leadership may view ordinary staff only; Admin,
 * Leadership and Super Admin accounts can be viewed by the Super Admin only.
 */
export const startImpersonation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ candidateId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { mintPhoneSession, superAdminPhone } = await import("@/lib/phone-session.server");
    const level = await callerLevel(context.claims.email);
    if (!level) throw new Error("Only the Super Admin or Leadership can view as another user.");
    const { supabaseAdmin } = await import("@/lib/radiant-admin.server");

    const { data: target, error: tErr } = await supabaseAdmin
      .from("candidates")
      .select("id,full_name,employee_code,mobile,role_key")
      .eq("id", data.candidateId)
      .maybeSingle();
    if (tErr || !target) throw new Error("Employee not found.");
    const phone = String(target.mobile ?? "").replace(/\D/g, "").slice(-10);
    if (phone.length !== 10) throw new Error("This employee has no valid mobile number.");
    const targetRole = String(target.role_key ?? "");
    // The session belongs to the phone number, so every working record with that number counts.
    const { data: same, error: sErr } = await supabaseAdmin.from("candidates").select("role_key").eq("mobile", target.mobile).neq("status", "inactive");
    if (sErr) throw new Error("Could not check this person's role. Try again.");
    const roles = new Set([targetRole, ...(same ?? []).map((r) => String(r.role_key ?? ""))]);
    if (phone === superAdminPhone() || roles.has("super_admin")) {
      throw new Error("You cannot view as another Super Admin.");
    }
    if (level !== "super" && [...roles].some((r) => PRIVILEGED_ROLES.has(r))) {
      throw new Error("Only the Super Admin can view as an Admin or Leadership account.");
    }
    const eligible = await supabaseAdmin.rpc("can_phone_login", { _mobile: phone });
    if (eligible.error || eligible.data !== true) {
      throw new Error("This employee's account is not allowed to log in to Radiant.");
    }

    const session = await mintPhoneSession(phone).catch(() => {
      throw new Error("Could not open this employee's view.");
    });
    return {
      ...session,
      phone,
      fullName: String(target.full_name ?? ""),
      employeeCode: String(target.employee_code ?? ""),
      roleKey: targetRole,
    };
  });


/**
 * Super Admin-only employee search for "View as user". Runs with the admin
 * client so every employee (leadership included) is listed regardless of the
 * caller's own row-level access. Every word must match (any order, name /
 * employee ID / mobile — serverSearchWords); if nothing matches, any name word
 * is tried so near-miss spellings still surface the person. Optional role,
 * department and designation filters narrow the same paged query.
 */
export const searchImpersonationTargets = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        q: z.string().max(80),
        page: z.number().int().min(0).max(500),
        roleKey: z.string().max(80).optional(),
        departmentId: z.string().uuid().optional(),
        designationId: z.string().uuid().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const level = await callerLevel(context.claims.email);
    if (!level) throw new Error("Only the Super Admin or Leadership can view as another user.");
    const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
    const { serverSearchWords } = await import("@/lib/search-match");
    const PAGE = 25;
    const words = serverSearchWords(data.q);
    const run = async (mode: "all" | "any") => {
      let query = supabaseAdmin
        .from("candidates")
        .select("id,full_name,employee_code,mobile,role_key,department_id,designation_id")
        .not("mobile", "is", null)
        .order("full_name")
        .order("id")
        .range(data.page * PAGE, data.page * PAGE + PAGE);
      if (data.roleKey) query = query.eq("role_key", data.roleKey);
      if (data.departmentId) query = query.eq("department_id", data.departmentId);
      if (data.designationId) query = query.eq("designation_id", data.designationId);
      if (mode === "all") {
        for (const w of words) query = query.or(`full_name.ilike.%${w}%,employee_code.ilike.%${w}%,mobile.ilike.%${w}%`);
      } else {
        query = query.or(words.map((w) => `full_name.ilike.%${w.length > 4 ? w.slice(0, 4) : w}%`).join(","));
      }
      const { data: rows, error } = await query;
      if (error) throw new Error(error.message);
      const list = rows ?? [];
      // candidates has no designation foreign key, so names are looked up separately.
      const ids = (k: "department_id" | "designation_id") => [...new Set(list.map((r) => r[k]).filter(Boolean))] as string[];
      const [deps, desigs] = await Promise.all([
        ids("department_id").length ? supabaseAdmin.from("departments").select("id,name").in("id", ids("department_id")) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
        ids("designation_id").length ? supabaseAdmin.from("designations").select("id,name").in("id", ids("designation_id")) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
      ]);
      const depName = new Map((deps.data ?? []).map((d) => [String(d.id), String(d.name)]));
      const desigName = new Map((desigs.data ?? []).map((d) => [String(d.id), String(d.name)]));
      return list.map((r) => ({
        id: r.id as string,
        full_name: (r.full_name as string | null) ?? null,
        employee_code: (r.employee_code as string | null) ?? null,
        mobile: (r.mobile as string | null) ?? null,
        role_key: (r.role_key as string | null) ?? null,
        department_name: r.department_id ? depName.get(String(r.department_id)) ?? null : null,
        designation_name: r.designation_id ? desigName.get(String(r.designation_id)) ?? null : null,
      }));
    };
    let rows = await run("all");
    if (rows.length === 0 && words.length > 1) rows = await run("any");
    return { rows: rows.slice(0, PAGE), hasMore: rows.length > PAGE };
  });

/**
 * Filter options for the "View as user" dialog: roles, departments and
 * designations that people listed there actually hold, with a count each.
 * Labels come from the roles / departments / designations tables — nothing
 * is hard-coded here.
 */
export const impersonationFilterOptions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const level = await callerLevel(context.claims.email);
    if (!level) throw new Error("Only the Super Admin or Leadership can view as another user.");
    const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
    const [rolesRes, deptRes, desigRes, countsRes] = await Promise.all([
      supabaseAdmin.from("roles").select("key,name,sort_order"),
      supabaseAdmin.from("departments").select("id,name"),
      supabaseAdmin.from("designations").select("id,name"),
      supabaseAdmin.rpc("impersonation_filter_counts" as never),
    ]);
    const { data: counts, error } = countsRes;
    if (error) throw new Error(error.message);
    const c = (counts ?? {}) as Record<"roles" | "departments" | "designations", { k: string; c: number }[]>;
    const toMap = (list?: { k: string; c: number }[]) =>
      new Map((list ?? []).filter((r) => String(r.k ?? "").trim()).map((r) => [String(r.k), Number(r.c)]));
    const roleCount = toMap(c.roles);
    const deptCount = toMap(c.departments);
    const desigCount = toMap(c.designations);
    const byName = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
    const roleRows = rolesRes.data ?? [];
    const roleName = new Map(roleRows.map((r) => [String(r.key), String(r.name ?? r.key)]));
    const roleOrder = new Map(roleRows.map((r) => [String(r.key), Number(r.sort_order ?? 0)]));
    const roles = [...roleCount.entries()]
      .map(([value, count]) => ({ value, label: roleName.get(value) ?? value.replace(/_/g, " "), count }))
      .sort((a, b) => (roleOrder.get(a.value) ?? 9999) - (roleOrder.get(b.value) ?? 9999) || byName(a, b));
    const named = (list: { id: string; name: string }[] | null, counts: Map<string, number>) => {
      const name = new Map((list ?? []).map((r) => [String(r.id), String(r.name ?? "")]));
      return [...counts.entries()]
        .filter(([id]) => name.has(id))
        .map(([value, count]) => ({ value, label: name.get(value) || "—", count }))
        .sort(byName);
    };
    return {
      roles,
      departments: named(deptRes.data, deptCount),
      designations: named(desigRes.data, desigCount),
    };
  });
