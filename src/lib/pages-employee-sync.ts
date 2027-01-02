/**
 * Pages Payroll → Radiant employee sync (owner 20/21-Dec). Pages is read-only;
 * Radiant follows it nightly:
 * - a Pages employee not in Radiant (matched by Pages id, then employee ID, then
 *   mobile) and active in Pages → created active on the Pages site/designation;
 * - Pages' latest exit (status "terminated") for someone still active here →
 *   made inactive with Pages' date and reason (Absconding / Termination / …),
 *   unless they rejoined here after that date or Pages lists them active again;
 * - active in Pages, inactive here → active again, unless blacklisted (no_hire)
 *   or exited in Radiant itself (a Radiant exit is never undone by the sync).
 * A mobile that another current record uses is never reused (one login per
 * number); those rows are reported as skipped for HR.
 */

export type PagesEmployee = {
  pid: number;
  code: string;
  name: string;
  mobile: string;
  email?: string | null;
  gender?: string | null;
  dob?: string | null;
  doj?: string | null;
  active: boolean;
  /** Just joined: Pages has verified them but not switched them on yet (isActive off, no exit). */
  joiner?: boolean;
  cli?: string | null;
  desig?: string | null;
  uan?: string | null;
  esic?: string | null;
};

export type PagesExit = {
  pid: number | null;
  code: string | null;
  mobile: string | null;
  date: string | null; // Pages UTC timestamp or date
  type: string | null; // Absconding | Termination | Resignation | Death
  reason: string | null;
  status: string | null; // terminated | reactivated | reactivation_requested
};

export type OurEmployee = {
  id: string;
  code: string;
  pid: number | null;
  mobile: string;
  status: string;
  enabled: boolean;
  noHire: boolean;
  /** offboarded in Radiant itself (not by this sync) */
  exitedInRadiant: boolean;
  joining: string | null;
};

export type SyncPlan = {
  create: PagesEmployee[];
  exit: { id: string; date: string; reason: string; note: string; pid: number | null }[];
  reactivate: { id: string; pid: number }[];
  skipped: { kind: "create" | "exit" | "reactivate"; code: string; name: string; why: string }[];
};

export const mobile10 = (m: string | null | undefined) =>
  String(m ?? "")
    .replace(/\D/g, "")
    .slice(-10);

/** Office posts come from Pages with the employee ID behind them: "Field Officer (50221)" → "Field Officer". */
export const pagesDesignation = (d: string | null | undefined) =>
  String(d ?? "")
    .replace(/\s*\(\d+\)\s*$/, "")
    .trim();

/** Pages stores dates at 18:30 UTC (= the next day in India). */
export function istDate(s: string | null | undefined): string {
  if (!s) return "";
  const v = String(s);
  if (!v.includes("T")) return v.slice(0, 10);
  const t = Date.parse(v.endsWith("Z") || /[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`);
  if (Number.isNaN(t)) return v.slice(0, 10);
  return new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10);
}

const isCurrent = (o: OurEmployee) => o.status !== "inactive";
const isActive = (o: OurEmployee) => o.status === "active" && o.enabled;

export function planPagesSync(
  pages: PagesEmployee[],
  exits: PagesExit[],
  ours: OurEmployee[],
): SyncPlan {
  const byPid = new Map<number, OurEmployee>();
  const byCode = new Map<string, OurEmployee>();
  const byMobile = new Map<string, OurEmployee[]>();
  for (const o of ours) {
    if (o.pid != null) byPid.set(o.pid, o);
    if (o.code && !byCode.has(o.code)) byCode.set(o.code, o);
    const m = mobile10(o.mobile);
    if (m.length === 10) byMobile.set(m, [...(byMobile.get(m) ?? []), o]);
  }
  const find = (pid: number | null, code: string | null, mob: string | null) => {
    if (pid != null && byPid.has(pid)) return byPid.get(pid)!;
    if (code && byCode.has(String(code))) return byCode.get(String(code))!;
    const m = mobile10(mob);
    return m.length === 10 ? byMobile.get(m)?.[0] : undefined;
  };
  const mobileTaken = (m: string, self?: string) =>
    (byMobile.get(m) ?? []).some((o) => o.id !== self && isCurrent(o));

  const plan: SyncPlan = { create: [], exit: [], reactivate: [], skipped: [] };
  const pagesByPid = new Map(pages.map((p) => [p.pid, p]));
  const newMobiles = new Map<string, number>();
  for (const p of pages)
    if (!find(p.pid, p.code, p.mobile) && (p.active || p.joiner)) {
      const m = mobile10(p.mobile);
      newMobiles.set(m, (newMobiles.get(m) ?? 0) + 1);
    }

  for (const p of pages) {
    const o = find(p.pid, p.code, p.mobile);
    if (!o) {
      if (!p.active && !p.joiner) continue;
      const m = mobile10(p.mobile);
      if (m.length !== 10)
        plan.skipped.push({
          kind: "create",
          code: p.code,
          name: p.name,
          why: "No valid mobile in Pages",
        });
      else if (mobileTaken(m))
        plan.skipped.push({
          kind: "create",
          code: p.code,
          name: p.name,
          why: "Mobile already used by a current Radiant employee",
        });
      else if ((newMobiles.get(m) ?? 0) > 1)
        plan.skipped.push({
          kind: "create",
          code: p.code,
          name: p.name,
          why: "Mobile shared with another new Pages employee",
        });
      else plan.create.push(p);
      continue;
    }
    // Same mobile, new Pages ID: the person came back. HR decides which record carries the new ID.
    if (p.joiner && o.code !== p.code && o.pid !== p.pid) {
      plan.skipped.push({ kind: "reactivate", code: p.code, name: p.name, why: `Rejoined in Pages with a new ID (was ${o.code})` });
      continue;
    }
    if (p.active && !isActive(o)) {
      const m = mobile10(o.mobile);
      if (o.noHire)
        plan.skipped.push({
          kind: "reactivate",
          code: o.code,
          name: p.name,
          why: "Blacklisted (no re-hire) in Radiant",
        });
      else if (o.exitedInRadiant)
        plan.skipped.push({
          kind: "reactivate",
          code: o.code,
          name: p.name,
          why: "Exited in Radiant — still active in Pages",
        });
      else if (m.length === 10 && mobileTaken(m, o.id))
        plan.skipped.push({
          kind: "reactivate",
          code: o.code,
          name: p.name,
          why: "Mobile used by another current Radiant employee",
        });
      else plan.reactivate.push({ id: o.id, pid: p.pid });
    }
  }

  // Latest exit record per Pages employee (list is newest first, but do not rely on it).
  const latest = new Map<string, PagesExit>();
  for (const x of exits) {
    const k = String(x.pid ?? x.code ?? "");
    if (!k) continue;
    const cur = latest.get(k);
    if (!cur || (x.date ?? "") > (cur.date ?? "")) latest.set(k, x);
  }
  const exiting = new Set<string>();
  // Whoever an active Pages record stands for never leaves because of an older ID.
  const activeHere = new Set(pages.filter((p) => p.active).map((p) => find(p.pid, p.code, p.mobile)?.id));
  for (const x of latest.values()) {
    if (x.status !== "terminated") continue;
    const o = find(x.pid, x.code, x.mobile);
    if (!o || !isActive(o) || exiting.has(o.id)) continue;
    // Found by the mobile number only: the exit is another ID's (rejoined, or the number has a new owner).
    const sameId = (x.pid != null && o.pid === x.pid) || (!!x.code && o.code === String(x.code));
    if (!sameId && (o.pid != null || (x.code && o.code))) {
      plan.skipped.push({ kind: "exit", code: o.code, name: o.code, why: `Pages ended another ID (${x.code ?? x.pid}) with the same mobile` });
      continue;
    }
    const d = istDate(x.date);
    const p = x.pid != null ? pagesByPid.get(x.pid) : undefined;
    if (p?.active || activeHere.has(o.id)) {
      plan.skipped.push({
        kind: "exit",
        code: o.code,
        name: p?.name ?? o.code,
        why: "Exit recorded but Pages lists them active",
      });
      continue;
    }
    if (o.joining && d && o.joining > d) {
      plan.skipped.push({
        kind: "exit",
        code: o.code,
        name: p?.name ?? o.code,
        why: `Rejoined in Radiant on ${o.joining}, after the Pages exit ${d}`,
      });
      continue;
    }
    exiting.add(o.id);
    plan.exit.push({
      id: o.id,
      date: d,
      reason: x.type || "Termination",
      note: (x.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 500),
      pid: x.pid,
    });
  }
  return plan;
}

/** A Pages exit is not taken over when the person has duties in Radiant after it: HR checks those first. */
export function keepWhoStillWorks(plan: SyncPlan, lastDuty: Map<string, { date: string; code: string; name: string }>): SyncPlan {
  const exit: SyncPlan["exit"] = [];
  const skipped = [...plan.skipped];
  for (const x of plan.exit) {
    const d = lastDuty.get(x.id);
    if (d && x.date && d.date > x.date)
      skipped.push({ kind: "exit", code: d.code, name: d.name, why: `Worked in Radiant until ${d.date}, after the Pages exit ${x.date}` });
    else exit.push(x);
  }
  return { ...plan, exit, skipped };
}
