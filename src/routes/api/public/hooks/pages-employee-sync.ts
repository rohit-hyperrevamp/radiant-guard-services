import { todayIST } from "@/lib/contract-renewals";
import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "crypto";
import { errorText } from "@/lib/form-copy";
import {
  istDate,
  mobile10,
  pagesDesignation,
  keepWhoStillWorks,
  planPagesSync,
  type OurEmployee,
  type PagesEmployee,
  type PagesExit,
} from "@/lib/pages-employee-sync";
import { monthName } from "@/lib/pages-archive";
import { countAnswer, PAGES_LISTS, type PagesCount } from "@/lib/pages-review";
import { cleanRecord, copyRow, fileKind, nextCursor, pageOf, safePagesPath, type CopySpec } from "@/lib/pages-copy";
import { fillOnlyPatch, profileFromPages } from "@/lib/pages-employee-profile";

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

/** `search` is given only for the lists Pages shows through a search form (its "paginated" addresses). */
type PagesClient = ((path: string, search?: Record<string, unknown>) => Promise<any>) & { raw: (path: string, timeoutMs: number) => Promise<Response> };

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
  // Pages allows 100 API requests a minute: keep ≥ 650 ms between calls, wait out a 429.
  let lastCall = 0;
  const pause = (ms: number) => new Promise((res) => setTimeout(res, ms));
  const call = async (path: string, search?: Record<string, unknown>, timeoutMs = 60_000, accept?: string) => {
    for (let attempt = 0; ; attempt++) {
      // Reserve the next slot first so parallel callers never fire together.
      const now = Date.now();
      const at = Math.max(now, lastCall + 650);
      lastCall = at;
      if (at > now) await pause(at - now);
      const r = await fetch(`${BASE}${path}`, {
        signal: AbortSignal.timeout(timeoutMs),
        ...(search ? { method: "POST", body: JSON.stringify(search) } : {}),
        headers: {
          ...(search ? { "Content-Type": "application/json" } : {}),
          ...common,
          Referer: `${BASE}/dashboard`,
          Cookie: jar.header(),
          "X-XSRF-TOKEN": jar.xsrf(),
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
          ...(accept ? { Accept: accept } : {}),
        },
      });
      jar.take(r);
      if (r.status === 429 && attempt < 3) {
        await pause(20_000);
        continue;
      }
      if (r.status === 401 || r.status === 419)
        throw new Error("Pages session refused (sign-in details?)");
      if (!r.ok) throw new Error(`Pages ${path.split("?")[0]} failed (${r.status})`);
      return r;
    }
  };
  return Object.assign(async (path: string, search?: Record<string, unknown>) => (await call(path, search)).json(), {
    raw: (path: string, timeoutMs: number) => call(path, undefined, timeoutMs, "*/*"),
  });
}

async function readPages(get: PagesClient, userId: string) {
  const employees: PagesEmployee[] = [];
  const joinedSince = new Date(Date.now() - 45 * 86400_000).toISOString().slice(0, 10);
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
        joiner: !e.isActive && !!e.isVerified && !e.is_terminated && !e.is_archived && istDate(e.doj) >= joinedSince,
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
  // Switched off because they left again is not a new joiner.
  const left = new Set(exits.filter((x) => x.status === "terminated").map((x) => x.pid));
  for (const e of employees) if (left.has(e.pid)) e.joiner = false;
  return { employees, exits };
}

// ---- Profile details + files (fill-only; see src/lib/pages-employee-profile.ts) ----
const COLUMN_FOR_DOC: Record<string, string> = {
  photo: "photo_url",
  "aadhar card": "aadhaar_image_url",
  "aadhaar card": "aadhaar_image_url",
  "aadhar back side": "aadhaar_back_image_url",
  "aadhaar back side": "aadhaar_back_image_url",
  "pan card": "pan_image_url",
  signature: "signature_url",
};

/** Run `fn` over `items` with at most `n` at a time. */
async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(n, queue.length) }, async () => {
      while (queue.length) await fn(queue.shift() as T);
    }),
  );
}

// One night (owner 21-Dec): 3 employees at once, 4 files each at once; Pages calls stay
// paced by the client (≥ 650 ms apart). Files Radiant already holds are not copied again.
const EMPLOYEES_AT_ONCE = 3;
const FILES_AT_ONCE = 4;

async function copyProfilesAndFiles(get: PagesClient, admin: any, budgetMs: number) {
  const started = Date.now();
  const db = admin as { from: (t: string) => any; storage: any };
  const { data: todo } = await db
    .from("candidates")
    .select("*")
    .not("pages_employee_id", "is", null)
    .is("pages_files_synced_at", null)
    .order("status", { ascending: true })
    .limit(400);
  let done = 0;
  let files = 0;
  let filled = 0;
  const problems: string[] = [];
  await pool((todo ?? []) as any[], EMPLOYEES_AT_ONCE, async (c) => {
    if (Date.now() - started > budgetMs) return;
    try {
      const o = await get(`/api/employees/${c.pages_employee_id}`);
      const d = o?.data ?? o;
      const { patch } = fillOnlyPatch(c, profileFromPages(d));
      const docs: any[] = Array.isArray(c.documents) ? [...c.documents] : [];
      const have = new Set(docs.map((x) => String(x?.pages_doc_id ?? "")));
      const wanted = ((d?.documents ?? []) as any[]).filter((doc) => {
        const docId = String(doc?.id ?? "");
        if (!doc?.file?.url || have.has(docId)) return false;
        const type = String(doc?.document_type?.name ?? doc?.document_type ?? doc?.name ?? "")
          .trim()
          .toLowerCase();
        const col = COLUMN_FOR_DOC[type];
        // Photo / Aadhaar / PAN / signature already in Radiant (earlier Pages import): skip.
        return !(col && c[col]);
      });
      await pool(wanted, FILES_AT_ONCE, async (doc) => {
        const url = doc.file.url;
        const docId = String(doc?.id ?? "");
        const type = String(
          doc?.document_type?.name ?? doc?.document_type ?? doc?.name ?? "Document",
        ).trim();
        try {
          const res = await fetch(url);
          if (!res.ok) {
            problems.push(`${c.employee_code}: ${type} (${res.status})`);
            return;
          }
          const buf = new Uint8Array(await res.arrayBuffer());
          const ext = (
            String(doc?.file?.path ?? doc?.file_path ?? "").match(/\.([a-z0-9]{2,5})$/i)?.[1] ??
            "jpg"
          ).toLowerCase();
          const path = `pages/${c.employee_code || c.id}/${type.replace(/[^a-z0-9]+/gi, "_").toLowerCase()}-${docId}.${ext}`;
          const up = await db.storage.from("candidate-files").upload(path, buf, {
            upsert: true,
            contentType: res.headers.get("content-type") ?? undefined,
          });
          if (up.error) {
            problems.push(`${c.employee_code}: ${type} upload ${up.error.message}`);
            return;
          }
          const { data: signed } = await db.storage
            .from("candidate-files")
            .createSignedUrl(path, 60 * 60 * 24 * 365 * 10);
          const link = signed?.signedUrl;
          if (!link) return;
          files++;
          docs.push({
            id: crypto.randomUUID(),
            url: link,
            name: type,
            type,
            notes: "Imported from Pages Payroll",
            pages_doc_id: docId,
          });
          have.add(docId);
          const col = COLUMN_FOR_DOC[type.toLowerCase()];
          if (col && !c[col] && !patch[col]) patch[col] = link;
        } catch (e) {
          problems.push(`${c.employee_code}: ${type} ${errorText(e)}`);
        }
      });
      if (docs.length !== (Array.isArray(c.documents) ? c.documents.length : 0))
        patch.documents = docs;
      if (Object.keys(patch).length) filled++;
      await db
        .from("candidates")
        .update({ ...patch, pages_files_synced_at: new Date().toISOString() })
        .eq("id", c.id);
      done++;
    } catch (e) {
      problems.push(`${c.employee_code}: ${errorText(e)}`);
    }
  });
  return {
    employees: done,
    updated: filled,
    files,
    problems: problems.slice(0, 50),
    left: (todo ?? []).length - done,
  };
}

/** Everyone Pages ever had: the full record, and the files of people who are not in Radiant. */
async function copyOldPeople(get: PagesClient, admin: any, budgetMs: number) {
  const started = Date.now();
  const db = admin as { from: (t: string) => any; storage: any };
  const { data: todo, error } = await db
    .from("pages_people_copy")
    .select("pages_id,employee_code,in_radiant,tries")
    .is("copied_at", null)
    .lt("tries", 3)
    .order("in_radiant")
    .order("pages_id", { ascending: false })
    .limit(400);
  if (error) throw new Error(error.message);
  let people = 0;
  let files = 0;
  const problems: string[] = [];
  await pool((todo ?? []) as any[], 8, async (p) => {
    if (Date.now() - started > budgetMs) return;
    const bad: string[] = [];
    let n = 0;
    try {
      const o = await get(`/api/employees/${p.pages_id}`);
      const d = o?.data ?? o;
      let docs = ((d?.documents ?? []) as any[]).filter((x) => x?.file?.url && x?.id);
      if (p.in_radiant && docs.length) {
        // Someone in Radiant: only the files that lie neither on the employee record nor in the old documents.
        const [onRecord, archived] = await Promise.all([
          db.from("candidates").select("documents").eq("pages_employee_id", p.pages_id),
          db.from("pages_record_archive").select("source_id").eq("kind", "document").not("file_path", "is", null).in("source_id", docs.map((x) => x.id)),
        ]);
        if (onRecord.error || archived.error) throw new Error((onRecord.error ?? archived.error).message);
        const have = new Set<string>([
          ...(onRecord.data ?? []).flatMap((c: any) => (Array.isArray(c.documents) ? c.documents : []).map((x: any) => String(x?.pages_doc_id ?? ""))),
          ...(archived.data ?? []).map((x: any) => String(x.source_id)),
        ]);
        docs = docs.filter((x) => !have.has(String(x.id)));
      }
      await pool(docs, 5, async (doc) => {
        try {
          const res = await fetch(doc.file.url, { signal: AbortSignal.timeout(40_000) });
          if (!res.ok) return void bad.push(`${doc.id} (${res.status})`);
          const buf = new Uint8Array(await res.arrayBuffer());
          if (!buf.length) return void bad.push(`${doc.id} empty in Pages`);
          const ext = (String(doc.file?.path ?? doc.file_path ?? "").match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? "jpg").toLowerCase();
          const type = String(doc.document_type?.name ?? doc.name ?? "document").trim();
          const path = `${String(p.employee_code || p.pages_id).replace(/[^a-z0-9_-]+/gi, "_")}/${type.replace(/[^a-z0-9]+/gi, "_").toLowerCase()}-${doc.id}.${ext}`;
          const up = await db.storage.from("pages-documents").upload(path, buf, { upsert: true, contentType: res.headers.get("content-type") ?? undefined });
          if (up.error) return void bad.push(`${doc.id} ${up.error.message}`);
          const { error: e } = await db.from("pages_record_archive").update({ file_path: `pages-documents/${path}` }).eq("kind", "document").eq("source_id", doc.id);
          if (e) return void bad.push(`${doc.id} ${e.message}`);
          n++;
        } catch (e) {
          bad.push(`${doc.id} ${errorText(e)}`);
        }
      });
      // The links to the files expire: keep the record without them.
      const details = JSON.parse(JSON.stringify(d, (k, v) => (k === "url" && typeof v === "string" && /^https?:/.test(v) ? undefined : v)));
      const { error: e } = await db
        .from("pages_people_copy")
        .update({ details, files: n, problem: bad.join("; ").slice(0, 900) || null, tries: p.tries + 1, copied_at: bad.length && p.tries < 2 ? null : new Date().toISOString() })
        .eq("pages_id", p.pages_id);
      if (e) throw new Error(e.message);
      people++;
      files += n;
    } catch (e) {
      bad.push(errorText(e));
      await db.from("pages_people_copy").update({ tries: p.tries + 1, problem: errorText(e).slice(0, 900) }).eq("pages_id", p.pages_id);
    }
    if (bad.length) problems.push(`${p.pages_id}: ${bad[0]}`);
  });
  return { old_people: people, files, problems: problems.slice(0, 30), left: (todo ?? []).length - people };
}

/** Counts every list Pages has (src/lib/pages-review.ts). Reads only; nothing is stored. */
async function countPagesLists(get: PagesClient, userId: string, from: number, budgetMs: number) {
  const started = Date.now();
  const todo = PAGES_LISTS.slice(from);
  const counts: PagesCount[] = [];
  await pool(todo.map((list) => list), 8, async (list) => {
    if (Date.now() - started > budgetMs) return;
    const path = `/api/${list}`;
    const search = { page: 1, per_page: 1, paginate: true, searchQuery: "", user_id: Number(userId) };
    try {
      counts.push(countAnswer(list, await get(`${path}?per_page=1&page=1&paginate=true&user_id=${userId}`)));
    } catch (e) {
      // Only the "paginated" lists are also asked as a search form: there a POST never saves anything.
      if (!/paginated/.test(list) || !/\((404|405|500)\)/.test(errorText(e))) return void counts.push({ list, total: null, fields: [], error: errorText(e).slice(0, 140) });
      try {
        counts.push(countAnswer(list, await get(`${path}/1`, search)));
      } catch (x) {
        counts.push({ list, total: null, fields: [], error: errorText(x).slice(0, 140) });
      }
    }
  });
  return { lists: PAGES_LISTS.length, from, done: counts.length, counts };
}

/**
 * Answers the caller at once and carries on with the work afterwards. The database sends all its web calls through one
 * queue, so a call that keeps it waiting for minutes holds up every alert behind it. Without a host that can carry on, it waits.
 */
async function answerThenWork(work: Promise<unknown>): Promise<Response> {
  const host = (globalThis as Record<symbol, any>)[Symbol.for("@vercel/request-context")]?.get?.();
  const safe = work.catch((e) => ({ error: errorText(e) }));
  if (typeof host?.waitUntil === "function") {
    host.waitUntil(safe);
    return Response.json({ started: true }, { status: 202 });
  }
  const r = (await safe) as { error?: string };
  return Response.json(r, { status: r?.error ? 500 : 200 });
}

const REGISTERS = "pages-registers";

/** One file of Pages into the private register store; answers where it lies. Some reports come as a link to the file. */
async function saveFile(get: PagesClient, db: any, url: string, name: string, timeoutMs: number): Promise<string> {
  let res = /^https:\/\//.test(url) ? await fetch(url, { signal: AbortSignal.timeout(60_000) }) : await get.raw(url, timeoutMs);
  let buf = new Uint8Array(await res.arrayBuffer());
  if (buf[0] === 0x7b) {
    const j = JSON.parse(new TextDecoder().decode(buf)) as Record<string, any>;
    const link = j.data?.temp_url ?? j.temp_url ?? j.url;
    if (typeof link !== "string" || !/^https:\/\//.test(link)) throw new Error(`no file: ${String(j.message ?? "").slice(0, 160)}`);
    res = await fetch(link, { signal: AbortSignal.timeout(60_000) });
    buf = new Uint8Array(await res.arrayBuffer());
  }
  const ext = fileKind(buf);
  if (!res.ok || !ext) throw new Error(`no file (${res.status}, ${buf.length} bytes)`);
  const path = `${name}.${ext}`;
  const up = await db.storage.from(REGISTERS).upload(path, buf, { upsert: true, contentType: res.headers.get("content-type") ?? undefined });
  if (up.error) throw new Error(`upload ${up.error.message}`);
  return `${REGISTERS}/${path}`;
}

/** The rest of Pages, job by job; each job remembers its next part, so a stopped run carries on where it was. */
async function runCopyJobs(get: PagesClient, admin: any, userId: string, budgetMs: number, lanes = 10) {
  const started = Date.now();
  const left = () => budgetMs - (Date.now() - started);
  const db = admin as { from: (t: string) => any; storage: any };
  const { data: todo, error } = await db.from("pages_copy_jobs").select("*").is("done_at", null).lt("tries", 4).order("sort").order("id").limit(60);
  if (error) throw new Error(error.message);
  const ran: string[] = [];
  const mark = async (id: string, patch: Record<string, unknown>) => {
    const { error: e } = await db.from("pages_copy_jobs").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
    if (e) throw new Error(e.message);
  };
  await pool((todo ?? []) as any[], lanes, async (job) => {
    const spec = job.spec as CopySpec;
    // Pages needs up to two minutes to make a register: one that cannot finish in this run waits for the next.
    if (left() < (spec.what === "file" ? 110_000 : 35_000)) return;
    ran.push(job.id);
    let page = Number(job.next_page);
    let saved = Number(job.saved);
    let skipped = Number(job.skipped);
    let missing: unknown[] = job.missing ?? [];
    try {
      if (!safePagesPath(spec.path)) throw new Error("address not allowed");
      if (spec.what === "file") {
        const file_path = await saveFile(get, db, spec.path, `${spec.kind}/${job.id.replace(/[^a-z0-9_-]+/gi, "_")}`, Math.max(20_000, left() - 15_000));
        const { error: e } = await db.from("pages_record_archive").upsert({ kind: spec.kind, module: spec.module ?? "payroll", source_id: spec.offset, name: spec.title, title: `${spec.title}, ${monthName(spec.month ?? "")}`, record_date: `${spec.month}-01`, details: { month: spec.month }, file_path }, { onConflict: "kind,source_id" });
        if (e) throw new Error(e.message);
        return void (await mark(job.id, { saved: 1, total: 1, problem: null, done_at: new Date().toISOString() }));
      }
      const per = spec.per ?? 500;
      const join = spec.path.includes("?") ? "&" : "?";
      let cur = spec.cursor ?? { offset: (page - 1) * per, size: per };
      while (left() > 30_000) {
        const no = cur.offset / cur.size + 1;
        let part: ReturnType<typeof pageOf>;
        try {
          part = pageOf(await (spec.search && /\/paginated$/.test(spec.path)
            ? get(`${spec.path}/${cur.size}`, { page: no, per_page: cur.size, paginate: true, searchQuery: "", user_id: Number(userId) })
            : get(`${spec.path}${join}per_page=${cur.size}&page=${no}&paginate=true&user_id=${userId}`)));
        } catch (e) {
          const next = /\(500\)/.test(errorText(e)) ? nextCursor(cur, per, false) : null;
          // Two hundred broken records on end: Pages itself is not answering.
          if (!next || missing.filter((m: any) => m.broken_in_pages > cur.offset - 200).length >= 200) throw e;
          if (next.broken) missing = [...missing, { broken_in_pages: next.broken }].slice(0, 5000);
          cur = { offset: next.offset, size: next.size };
          const over = cur.offset >= (spec.end ?? Infinity);
          await mark(job.id, { spec: { ...spec, cursor: cur }, saved, skipped, missing, problem: over ? null : `broken record near ${cur.offset + 1}`, ...(over ? { done_at: new Date().toISOString() } : {}) });
          if (over) break;
          continue;
        }
        const at = cur.offset;
        const rows = part.rows.map((r, i) => copyRow(spec, r, at + i)).filter((r) => r != null) as any[];
        skipped += part.rows.length - rows.length;
        if (spec.what === "check") {
          for (let i = 0; i < rows.length; i += 200) {
            const ids = rows.slice(i, i + 200).map((r) => r.source_id);
            const q = spec.kind === "payslip" ? db.from("pages_payslip_archive").select("id:source_paysheet_id").in("source_paysheet_id", ids) : db.from("pages_record_archive").select("id:source_id").eq("kind", spec.kind).in("source_id", ids);
            const { data, error: e } = await q;
            if (e) throw new Error(e.message);
            const have = new Set((data ?? []).map((x: any) => String(x.id)));
            missing = [...missing, ...rows.slice(i, i + 200).filter((r) => !have.has(String(r.source_id))).map((r) => ({ id: r.source_id, date: r.record_date, emp: r.employee_code, client: r.client_code, amount: r.amount }))].slice(0, 5000);
          }
        } else {
          const lines: any[] = [];
          for (const [i, r] of part.rows.entries()) {
            const row = copyRow(spec, r, at + i);
            if (!row) continue;
            const url = spec.at?.file?.map((p) => p.split(".").reduce<any>((o, k) => o?.[k], r)).find((v) => typeof v === "string" && /^https:/.test(v));
            lines.push(url ? { ...row, file_path: await saveFile(get, db, url, `${spec.kind}/${row.source_id}`, 60_000) } : row);
          }
          if (lines.length) {
            const { error: e } = await db.from("pages_record_archive").upsert(lines, { onConflict: "kind,source_id" });
            if (e) throw new Error(e.message);
          }
        }
        saved += rows.length;
        cur = nextCursor(cur, per, true)!;
        page = Math.floor(cur.offset / per) + 1;
        const total = Math.max(part.total, Number(job.total ?? 0));
        const over = cur.offset >= Math.min(total, spec.end ?? total);
        await mark(job.id, { spec: { ...spec, cursor: cur }, next_page: page, last_page: Math.ceil(total / per), total, saved, skipped, missing, problem: null, tries: 0, ...(over ? { done_at: new Date().toISOString() } : {}) });
        if (over) break;
      }
    } catch (e) {
      await mark(job.id, { tries: Number(job.tries) + 1, problem: errorText(e).slice(0, 400) });
    }
  });
  return { ran: ran.length, left: (todo ?? []).length };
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
        let mode = "employees";
        let from = 0;
        let path = "";
        let lanes = 10;
        try {
          const body = (await request.json()) as { dryRun?: boolean; mode?: string; from?: number; path?: string; lanes?: number };
          dryRun = !!body?.dryRun;
          if (["files", "old", "count", "copy", "probe"].includes(body?.mode ?? "")) mode = body.mode as string;
          path = String(body?.path ?? "");
          lanes = Math.min(10, Math.max(1, Math.floor(Number(body?.lanes)) || 10));
          from = Math.max(0, Number(body?.from) || 0);
        } catch {
          /* empty body */
        }
        if (mode !== "employees") {
          try {
            const email = process.env["PAGES_EMAIL"] ?? "";
            const password = process.env["PAGES_PASSWORD"] ?? "";
            if (!email || !password)
              throw new Error("Pages sign-in not configured (PAGES_EMAIL / PAGES_PASSWORD)");
            const get = await signIn(email, password);
            if (mode === "count") return Response.json(await countPagesLists(get, process.env["PAGES_USER_ID"] ?? "38217", from, 180_000));
            if (mode === "copy") return answerThenWork(runCopyJobs(get, supabaseAdmin as any, process.env["PAGES_USER_ID"] ?? "38217", 200_000, lanes));
            if (mode === "probe") {
              // What one address answers, with every hidden detail taken out: to set up a copy job.
              if (!safePagesPath(path)) return Response.json({ error: "address not allowed" }, { status: 400 });
              const began = Date.now();
              const res = await get.raw(path, 200_000);
              const buf = new Uint8Array(await res.arrayBuffer());
              const json = buf[0] === 0x7b || buf[0] === 0x5b ? cleanRecord(JSON.parse(new TextDecoder().decode(buf))) : null;
              return Response.json({ status: res.status, ms: Date.now() - began, bytes: buf.length, type: res.headers.get("content-type"), file: fileKind(buf), body: json ? JSON.stringify(json).slice(0, 4000) : null });
            }
            if (mode === "old") return answerThenWork(copyOldPeople(get, supabaseAdmin as any, 200_000));
            return answerThenWork(
              (async () => {
                const result = await copyProfilesAndFiles(get, supabaseAdmin as any, 200_000);
                if (result.employees) return result;
                // Everyone in Radiant is done: carry on with the people only Pages knows, then with what is open of the old lists.
                const old = await copyOldPeople(get, supabaseAdmin as any, 200_000);
                return old.old_people || old.left ? old : runCopyJobs(get, supabaseAdmin as any, process.env["PAGES_USER_ID"] ?? "38217", 190_000);
              })(),
            );
          } catch (e) {
            return Response.json({ error: errorText(e) }, { status: 500 });
          }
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
          const planned = planPagesSync(employees, exits, ours);
          const lastDuty = new Map<string, { date: string; code: string; name: string }>();
          for (const x of planned.exit) {
            const { data: d, error } = await db
              .from("attendance_entries")
              .select("entry_date")
              .eq("candidate_id", x.id)
              .or("code.in.(P,HD,PH),ot_hours.gt.0")
              .order("entry_date", { ascending: false })
              .limit(1);
            if (error) throw new Error(error.message);
            const row = (d ?? [])[0] as any;
            const code = ours.find((o) => o.id === x.id)?.code ?? "";
            if (row) lastDuty.set(x.id, { date: row.entry_date, code, name: employees.find((e) => e.pid === x.pid)?.name ?? code });
          }
          const plan = keepWhoStillWorks(planned, lastDuty);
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
          const unitId = new Map<string, string>();
          const wantedSites = [...new Set(plan.create.map((p) => p.cli).filter(Boolean))] as string[];
          for (let i = 0; i < wantedSites.length; i += 200) {
            const { data: units, error } = await db.from("units").select("id,code").in("code", wantedSites.slice(i, i + 200));
            if (error) throw new Error(error.message);
            for (const u of (units ?? []) as any[]) unitId.set(u.code, u.id);
          }
          const { data: desigs, error: desigError } = await db.from("designations").select("id,name");
          if (desigError) throw new Error(desigError.message);
          const desigId = new Map<string, string>();
          for (const d of (desigs ?? []) as any[]) {
            const n = String(d.name ?? "")
              .trim()
              .toLowerCase();
            if (!desigId.has(n)) desigId.set(n, d.id);
          }
          for (const p of plan.create) {
            const unit = p.cli ? (unitId.get(p.cli) ?? null) : null;
            if (!unit) plan.skipped.push({ kind: "create", code: p.code, name: p.name, why: p.cli ? `Created without a site: ${p.cli} is not in Radiant` : "Created without a site: none in Pages" });
            const designation = p.desig
              ? (desigId.get(pagesDesignation(p.desig).toLowerCase()) ?? null)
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
                application_date: doj ?? todayIST(),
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
            if (unit) {
              const { error: postError } = await db.from("candidate_units").insert({
                candidate_id: c.id,
                unit_id: unit,
                designation_id: designation,
                is_reliever: false,
                is_primary: true,
              });
              if (postError) plan.skipped.push({ kind: "create", code: p.code, name: p.name, why: `Created, but not posted at ${p.cli}: ${postError.message}` });
            }
          }
          const { data: reasons } = await db.from("offboarding_reasons").select("id,name");
          const reasonId = new Map(((reasons ?? []) as any[]).map((r) => [r.name, r.id]));
          for (const x of plan.exit) {
            const { data: cur } = await db
              .from("candidates")
              .select("offboarding_details")
              .eq("id", x.id)
              .single();
            const { error: exitError } = await db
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
            if (exitError) {
              plan.skipped.push({ kind: "exit", code: ours.find((o) => o.id === x.id)?.code ?? "", name: "", why: exitError.message });
              summary.exited--;
            }
          }
          for (const r of plan.reactivate) {
            const { error: backError } = await db
              .from("candidates")
              .update({ status: "active", is_enabled: true })
              .eq("id", r.id);
            if (backError) {
              plan.skipped.push({ kind: "reactivate", code: ours.find((o) => o.id === r.id)?.code ?? "", name: "", why: backError.message });
              summary.reactivated--;
              continue;
            }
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
