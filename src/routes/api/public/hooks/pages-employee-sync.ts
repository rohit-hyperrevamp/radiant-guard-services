import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "crypto";
import { errorText } from "@/lib/form-copy";
import {
  istDate,
  mobile10,
  planPagesSync,
  type OurEmployee,
  type PagesEmployee,
  type PagesExit,
} from "@/lib/pages-employee-sync";

// Nightly Pages Payroll -> Radiant employee sync (pg_cron, day end). Pages is only READ.
// Sign-in: PAGES_EMAIL + PAGES_PASSWORD (a Pages login set by the owner in Vercel, never in code).
// Body { "dryRun": true } plans without writing. Rules: src/lib/pages-employee-sync.ts.

const BASE = "https://radiant.pagespayroll.app";
const EXIT_LOOKBACK_DAYS = 120;

class Jar {
  c = new Map<string, string>();
  take(res: Response) {
    const list =
      (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    for (const s of list) {
      const [kv] = s.split(";");
      const i = kv.indexOf("=");
      this.c.set(kv.slice(0, i), kv.slice(i + 1));
    }
  }
  header() {
    return Array.from(this.c, ([k, v]) => `${k}=${v}`).join("; ");
  }
  xsrf() {
    const v = this.c.get("XSRF-TOKEN");
    return v ? decodeURIComponent(v) : "";
  }
}

type PagesClient = (path: string) => Promise<any>;

async function signIn(email: string, password: string): Promise<PagesClient> {
  const jar = new Jar();
  const common = {
    Origin: BASE,
    Referer: `${BASE}/login`,
    Accept: "application/json",
    "X-Requested-With": "XMLHttpRequest",
  };
  const r0 = await fetch(`${BASE}/sanctum/csrf-cookie`, { headers: common, redirect: "manual" });
  jar.take(r0);
  const r1 = await fetch(`${BASE}/login`, {
    method: "POST",
    redirect: "manual",
    headers: {
      ...common,
      "Content-Type": "application/json",
      Cookie: jar.header(),
      "X-XSRF-TOKEN": jar.xsrf(),
    },
    body: JSON.stringify({ email, password, remember: false }),
  });
  jar.take(r1);
  let bearer = "";
  if (r1.status >= 400) {
    // Some Pages builds issue an API token instead of a web session.
    const r2 = await fetch(`${BASE}/api/login`, {
      method: "POST",
      headers: { ...common, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    jar.take(r2);
    const j = (await r2.json().catch(() => ({}))) as Record<string, any>;
    bearer = j.token ?? j.access_token ?? j.data?.token ?? "";
    if (!r2.ok || !bearer) throw new Error(`Pages sign-in failed (${r1.status}/${r2.status})`);
  }
  return async (path: string) => {
    const r = await fetch(`${BASE}${path}`, {
      headers: {
        ...common,
        Referer: `${BASE}/dashboard`,
        Cookie: jar.header(),
        "X-XSRF-TOKEN": jar.xsrf(),
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
    });
    jar.take(r);
    if (r.status === 401 || r.status === 419)
      throw new Error("Pages session refused (sign-in details?)");
    if (!r.ok) throw new Error(`Pages ${path.split("?")[0]} failed (${r.status})`);
    return r.json();
  };
}

async function readPages(get: PagesClient, userId: string) {
  const employees: PagesEmployee[] = [];
  for (let page = 1, last = 1; page <= last; page++) {
    const j = await get(`/api/employees?per_page=500&page=${page}&paginate=true&user_id=${userId}`);
    last = Number(j.last_page ?? 1);
    for (const e of j.data ?? []) {
      employees.push({
        pid: Number(e.id),
        code: String(e.employee_id ?? ""),
        name: String(e.name ?? "").trim(),
        mobile: mobile10(e.mobile_number),
        email: e.email ?? null,
        gender: e.gender ?? null,
        dob: e.dob ?? null,
        doj: e.doj ?? null,
        active: !!e.isActive && !e.is_terminated,
        cli: e.unit?.client_id ?? null,
        desig: e.employee_designation?.name ?? e.designation ?? null,
        uan: e.UAN ?? null,
        esic: e.esic_no ?? null,
      });
    }
  }
  // Exits come newest first: stop once a page is older than the look-back.
  const exits: PagesExit[] = [];
  const cutoff = new Date(Date.now() - EXIT_LOOKBACK_DAYS * 86400_000).toISOString().slice(0, 10);
  for (let page = 1, last = 1; page <= last; page++) {
    const j = await get(
      `/api/employee-terminations?per_page=500&page=${page}&paginate=true&user_id=${userId}`,
    );
    last = Number(j.last_page ?? 1);
    const rows = (j.data ?? []) as any[];
    for (const t of rows)
      exits.push({
        pid: t.employee?.id ?? null,
        code: t.employee?.employee_id ?? null,
        mobile: t.employee?.mobile_number ?? null,
        date: t.date ?? null,
        type: t.type?.name ?? null,
        reason: t.reason ?? null,
        status: t.status ?? null,
      });
    if (!rows.length || istDate(rows[rows.length - 1].date) < cutoff) break;
  }
  return { employees, exits };
}

export const Route = createFileRoute("/api/public/hooks/pages-employee-sync")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
        const db = supabaseAdmin as unknown as { from: (t: string) => any };
        const key = request.headers.get("x-sync-key") ?? "";
        const hash = createHash("sha256").update(key).digest("hex");
        const { data: k } = await db
          .from("alertcheckin_cron_keys")
          .select("key_hash")
          .eq("key_hash", hash)
          .maybeSingle();
        if (!key || !k) return new Response("Unauthorized", { status: 401 });
        let dryRun = false;
        try {
          dryRun = !!((await request.json()) as { dryRun?: boolean })?.dryRun;
        } catch {
          /* empty body */
        }

        const { data: run } = await db
          .from("pages_employee_sync_runs")
          .insert({ dry_run: dryRun })
          .select("id")
          .single();
        const finish = (patch: Record<string, unknown>) =>
          db
            .from("pages_employee_sync_runs")
            .update({ ...patch, finished_at: new Date().toISOString() })
            .eq("id", run?.id);
        try {
          const email = process.env["PAGES_EMAIL"] ?? "";
          const password = process.env["PAGES_PASSWORD"] ?? "";
          if (!email || !password)
            throw new Error("Pages sign-in not configured (PAGES_EMAIL / PAGES_PASSWORD)");
          const get = await signIn(email, password);
          const { employees, exits } = await readPages(
            get,
            process.env["PAGES_USER_ID"] ?? "38217",
          );
          if (employees.length < 1000)
            throw new Error(`Pages returned only ${employees.length} employees — not syncing`);

          // Radiant side, paged.
          const ours: OurEmployee[] = [];
          for (let from = 0; ; from += 1000) {
            const { data, error } = await db
              .from("candidates")
              .select(
                "id,employee_code,pages_employee_id,mobile,status,is_enabled,no_hire,offboarded_at,offboarding_details,preferred_joining_date",
              )
              .order("id")
              .range(from, from + 999);
            if (error) throw new Error(error.message);
            for (const c of (data ?? []) as any[])
              ours.push({
                id: c.id,
                code: String(c.employee_code ?? ""),
                pid: c.pages_employee_id ?? null,
                mobile: String(c.mobile ?? ""),
                status: String(c.status ?? ""),
                enabled: !!c.is_enabled,
                noHire: !!c.no_hire,
                exitedInRadiant:
                  !!c.offboarded_at &&
                  !String(c.offboarding_details?.source ?? "").startsWith("pages_payroll"),
                joining: c.preferred_joining_date ?? null,
              });
            if (!data || data.length < 1000) break;
          }
          const plan = planPagesSync(employees, exits, ours);
          const summary = {
            pages_employees: employees.length,
            created: plan.create.length,
            exited: plan.exit.length,
            reactivated: plan.reactivate.length,
            skipped: plan.skipped,
            changes: {
              created: plan.create.map((p) => ({
                code: p.code,
                name: p.name,
                site: p.cli,
                designation: p.desig,
              })),
              exited: plan.exit.map((x) => ({ id: x.id, date: x.date, reason: x.reason })),
              reactivated: plan.reactivate.map((r) => r.id),
            },
          };
          if (dryRun) {
            await finish(summary);
            return Response.json({ dryRun, ...summary, skipped: plan.skipped.length });
          }

          // Writes.
          const { data: units } = await db.from("units").select("id,code");
          const unitId = new Map(((units ?? []) as any[]).map((u) => [u.code, u.id]));
          const { data: desigs } = await db.from("designations").select("id,name");
          const desigId = new Map<string, string>();
          for (const d of (desigs ?? []) as any[]) {
            const n = String(d.name ?? "")
              .trim()
              .toLowerCase();
            if (!desigId.has(n)) desigId.set(n, d.id);
          }
          for (const p of plan.create) {
            const unit = p.cli ? (unitId.get(p.cli) ?? null) : null;
            const designation = p.desig
              ? (desigId.get(p.desig.trim().toLowerCase()) ?? null)
              : null;
            const doj = istDate(p.doj) || null;
            const g = String(p.gender ?? "").toLowerCase();
            const { data: c, error } = await db
              .from("candidates")
              .insert({
                full_name: p.name,
                mobile: mobile10(p.mobile),
                email: p.email || null,
                gender: ["male", "female", "other"].includes(g) ? g : null,
                date_of_birth: istDate(p.dob) || null,
                preferred_joining_date: doj,
                application_date: doj ?? new Date().toISOString().slice(0, 10),
                unit_id: unit,
                designation_id: designation,
                employee_code: p.code,
                pages_employee_id: p.pid,
                compliance: { uan: p.uan ?? "", has_uan: !!p.uan, esic_number: p.esic ?? null },
                role_key: "guard",
                status: "active",
                is_enabled: true,
                non_billable: false,
                approved_at: new Date().toISOString(),
                present_country: "India",
                permanent_country: "India",
              })
              .select("id")
              .single();
            if (error) {
              plan.skipped.push({ kind: "create", code: p.code, name: p.name, why: error.message });
              summary.created--;
              continue;
            }
            if (unit)
              await db
                .from("candidate_units")
                .insert({
                  candidate_id: c.id,
                  unit_id: unit,
                  designation_id: designation,
                  is_reliever: false,
                  is_primary: true,
                });
          }
          const { data: reasons } = await db.from("offboarding_reasons").select("id,name");
          const reasonId = new Map(((reasons ?? []) as any[]).map((r) => [r.name, r.id]));
          for (const x of plan.exit) {
            const { data: cur } = await db
              .from("candidates")
              .select("offboarding_details")
              .eq("id", x.id)
              .single();
            await db
              .from("candidates")
              .update({
                status: "inactive",
                is_enabled: false,
                offboarded_at: x.date || new Date().toISOString(),
                offboarding_reason_id: reasonId.get(x.reason) ?? null,
                offboarding_details: {
                  ...(cur?.offboarding_details ?? {}),
                  date_of_offboarding: x.date,
                  date_of_last_working: x.date,
                  reason_text: x.note ? `${x.reason}: ${x.note}` : x.reason,
                  source: "pages_payroll_sync",
                },
                ...(x.pid ? { pages_employee_id: x.pid } : {}),
              })
              .eq("id", x.id);
          }
          for (const r of plan.reactivate) {
            await db
              .from("candidates")
              .update({ status: "active", is_enabled: true })
              .eq("id", r.id);
            await db
              .from("candidates")
              .update({ pages_employee_id: r.pid })
              .eq("id", r.id)
              .is("pages_employee_id", null);
          }
          summary.skipped = plan.skipped;
          await finish(summary);
          return Response.json({ ...summary, skipped: plan.skipped.length });
        } catch (e) {
          const msg = errorText(e);
          await finish({ error: msg });
          return Response.json({ error: msg }, { status: 500 });
        }
      },
    },
  },
});
