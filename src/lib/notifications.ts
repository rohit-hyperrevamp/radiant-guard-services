import { supabase } from "@/integrations/supabase/client";
import { queueRecentNativePush } from "./native-push-api";
import { importantFirst, type NotificationTypeRow } from "./notification-categories";

export type Notification = {
  id: string;
  userId: string;
  actorId: string | null;
  type: string;
  title: string;
  message: string;
  link: string;
  entityType: string;
  entityId: string;
  readAt: string | null;
  createdAt: string;
  /** Waiting approval, answer on a revised rate or a date due within days: shown on top of every list. */
  important?: boolean;
};

function rowToNotification(r: Record<string, unknown>): Notification {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    actorId: r.actor_id ? String(r.actor_id) : null,
    type: String(r.type ?? "generic"),
    title: String(r.title ?? ""),
    message: String(r.message ?? ""),
    link: String(r.link ?? ""),
    entityType: String(r.entity_type ?? ""),
    entityId: String(r.entity_id ?? ""),
    readAt: r.read_at ? String(r.read_at) : null,
    createdAt: String(r.created_at),
  };
}

function newNotificationId() {
  return crypto.randomUUID();
}

export async function currentUserId(): Promise<string | null> {
  // The saved sign-in answers without the network (the database checks it is really you); a lost lookup used to lose the notice.
  const { data: saved } = await supabase.auth.getSession();
  if (saved.session?.user?.id) return saved.session.user.id;
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

/** Bell / live-feed poll cadence (shared query key, so one request a minute). */
export const NOTIFICATIONS_POLL_MS = 60_000;
/** The bell and feed show the latest few; never download more than this. */
export const NOTIFICATIONS_LIMIT = 20;

/**
 * Signed-in user id from the local session — no network round-trip. Read
 * paths only; row level security still enforces ownership server-side.
 */
async function sessionUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

export async function listMyNotifications(): Promise<Notification[]> {
  // getUser() called the auth server on every poll; the session is local.
  const uid = await sessionUserId();
  if (!uid) return [];
  const [latest, important] = await Promise.all([
    supabase
      .from("notifications" as never)
      .select("*")
      .eq("user_id", uid)
      .order("created_at", { ascending: false })
      .limit(NOTIFICATIONS_LIMIT),
    supabase.rpc("my_important_notifications" as never),
  ]);
  if (latest.error) throw latest.error;
  const rows = (d: unknown) => ((d ?? []) as Record<string, unknown>[]).map(rowToNotification);
  // The important list is an extra: if it fails, the latest notices still show.
  return importantFirst(important.error ? [] : rows(important.data), rows(latest.data));
}

/** Per notice type (last 60 days): counts and the latest three new / done ones. */
export async function listMyNotificationTypes(done: boolean): Promise<NotificationTypeRow<Notification>[]> {
  const { data, error } = await supabase.rpc("my_notification_types" as never, { _done: done } as never);
  if (error) throw error;
  return ((data ?? []) as { type: string; total: number; unread: number; recent: Record<string, unknown>[] }[]).map((r) => ({
    type: r.type, total: Number(r.total), unread: Number(r.unread), recent: (r.recent ?? []).map(rowToNotification),
  }));
}

/** One category's notices, newest first (last 60 days). */
export async function listMyNotificationsOfTypes(types: string[], done: boolean, limit: number): Promise<Notification[]> {
  const uid = await sessionUserId();
  if (!uid || types.length === 0) return [];
  const q = supabase
    .from("notifications" as never)
    .select("*")
    .eq("user_id", uid)
    .in("type", types)
    .gte("created_at", new Date(Date.now() - 60 * 86_400_000).toISOString());
  const { data, error } = await (done ? q.not("read_at", "is", null) : q.is("read_at", null))
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data as unknown) as Record<string, unknown>[]).map(rowToNotification);
}

export async function createNotification(input: {
  userId: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  entityType?: string;
  entityId?: string;
}) {
  const actor = await currentUserId();
  const notificationId = newNotificationId();
  const { error } = await supabase.from("notifications" as never).insert({
    id: notificationId,
    user_id: input.userId,
    actor_id: actor,
    type: input.type,
    title: input.title,
    message: input.message,
    link: input.link ?? "",
    entity_type: input.entityType ?? "",
    entity_id: input.entityId ?? "",
  } as never);
  if (error) throw error;
  await deliverNativePush([input.userId], input, [notificationId]);
}

async function deliverNativePush(
  userIds: string[],
  input: { title: string; message: string; link?: string },
  notificationIds: string[] = [],
) {
  const recipients = Array.from(new Set(userIds.filter(Boolean)));
  if (recipients.length === 0) return;
  await queueRecentNativePush(recipients, { ...input, notificationIds }).catch((error) => {
    console.warn("native push delivery failed", error);
  });
}

export async function getAdminUserIds(): Promise<string[]> {
  const { data, error } = await supabase.rpc("get_admin_user_ids" as never);
  if (error) {
    console.error("getAdminUserIds error", error);
    return [];
  }
  return ((data as unknown) as Array<{ user_id: string }>).map((r) => r.user_id);
}

export async function notifyAdmins(input: {
  type: string;
  title: string;
  message: string;
  link?: string;
  entityType?: string;
  entityId?: string;
}) {
  // Nobody is told about what they just did themselves.
  const [actor, admins] = await Promise.all([currentUserId(), getAdminUserIds()]);
  const ids = admins.filter((id) => id !== actor);
  if (ids.length === 0) return;
  const rows = ids.map((uid) => ({
    id: newNotificationId(),
    user_id: uid,
    actor_id: actor,
    type: input.type,
    title: input.title,
    message: input.message,
    link: input.link ?? "",
    entity_type: input.entityType ?? "",
    entity_id: input.entityId ?? "",
  }));
  const { error } = await supabase.from("notifications" as never).insert(rows as never);
  if (error) {
    console.error("notifyAdmins insert error", error);
    return;
  }
  await deliverNativePush(ids, input, rows.map((row) => row.id));
}

export async function markNotificationRead(id: string) {
  const { error } = await supabase
    .from("notifications" as never)
    .update({ read_at: new Date().toISOString() } as never)
    .eq("id", id);
  if (error) throw error;
}

/** Mark everything read, or only the given notice types (one category). */
export async function markAllRead(types?: string[]) {
  const uid = await currentUserId();
  if (!uid) return;
  const q = supabase
    .from("notifications" as never)
    .update({ read_at: new Date().toISOString() } as never)
    .eq("user_id", uid)
    .is("read_at", null);
  const { error } = await (types ? q.in("type", types) : q);
  if (error) throw error;
}

/**
 * Returns auth user IDs of every active user whose role has the
 * `can_approve` flag set for the given module. Used to fan out
 * approval-pending notifications without hardcoding role names.
 */
export async function getApproverUserIds(moduleKey: string): Promise<string[]> {
  const { data, error } = await supabase.rpc(
    "get_user_ids_with_approve" as never,
    { _module: moduleKey } as never,
  );
  if (error) {
    console.error("getApproverUserIds error", error);
    return [];
  }
  return ((data as unknown) as Array<{ user_id: string }>).map((r) => r.user_id);
}

/** Approvers assigned on this site (HR executive, payroll manager…); all approvers when it has none. */
async function siteApproverUserIds(moduleKey: string, unitId: string): Promise<string[]> {
  const { data, error } = await supabase.rpc(
    "site_notice_user_ids" as never,
    { _module: moduleKey, _unit_id: unitId } as never,
  );
  if (error) return getApproverUserIds(moduleKey);
  return ((data as unknown) as Array<{ user_id: string }>).map((r) => r.user_id);
}

/**
 * Convenience: send the same notification to the approvers of a module — with `unitId`, only to
 * the people assigned on that site. Self-notifications are skipped.
 */
export async function notifyApprovers(input: {
  moduleKey: string;
  unitId?: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  entityType?: string;
  entityId?: string;
}) {
  const [actor, ids] = await Promise.all([
    currentUserId(),
    input.unitId
      ? siteApproverUserIds(input.moduleKey, input.unitId)
      : getApproverUserIds(input.moduleKey),
  ]);
  const recipients = ids.filter((id) => id !== actor);
  if (recipients.length === 0) return 0;
  const rows = recipients.map((uid) => ({
    id: newNotificationId(),
    user_id: uid,
    actor_id: actor,
    type: input.type,
    title: input.title,
    message: input.message,
    link: input.link ?? "",
    entity_type: input.entityType ?? "",
    entity_id: input.entityId ?? "",
  }));
  const { error } = await supabase.from("notifications" as never).insert(rows as never);
  if (error) {
    console.error("notifyApprovers insert error", error);
    return 0;
  }
  await deliverNativePush(recipients, input, rows.map((row) => row.id));
  return recipients.length;
}

/**
 * Auth user IDs of every active approver of the onboarding workflow:
 * HR, Leadership, Admin, Super Admin. Uses a security-definer RPC so
 * we don't leak the auth.users table to client roles.
 */
export async function getOnboardingApproverUserIds(): Promise<string[]> {
  const { data, error } = await supabase.rpc(
    "get_onboarding_approver_user_ids" as never,
  );
  if (error) {
    console.error("getOnboardingApproverUserIds error", error);
    return [];
  }
  return ((data as unknown) as Array<{ user_id: string }>).map((r) => r.user_id);
}

/**
 * Fan out a notification to every onboarding approver, skipping the actor
 * (so a super-admin approving their own submission doesn't get pinged) and
 * `except` — people who get a personal notice about the same thing.
 */
export async function notifyOnboardingApprovers(input: {
  type: string;
  title: string;
  message: string;
  link?: string;
  entityType?: string;
  entityId?: string;
}, except: readonly (string | null | undefined)[] = []) {
  const [actor, ids] = await Promise.all([
    currentUserId(),
    getOnboardingApproverUserIds(),
  ]);
  const recipients = ids.filter((id) => id !== actor && !except.includes(id));
  if (recipients.length === 0) return 0;
  const rows = recipients.map((uid) => ({
    id: newNotificationId(),
    user_id: uid,
    actor_id: actor,
    type: input.type,
    title: input.title,
    message: input.message,
    link: input.link ?? "",
    entity_type: input.entityType ?? "",
    entity_id: input.entityId ?? "",
  }));
  const { error } = await supabase.from("notifications" as never).insert(rows as never);
  if (error) {
    console.error("notifyOnboardingApprovers insert error", error);
    return 0;
  }
  await deliverNativePush(recipients, input, rows.map((row) => row.id));
  return recipients.length;
}

/**
 * Send one notification to a specific user (e.g. the field officer who
 * submitted a candidate, when the request is approved or rejected).
 */
export async function notifyUser(
  userId: string | null | undefined,
  input: {
    type: string;
    title: string;
    message: string;
    link?: string;
    entityType?: string;
    entityId?: string;
  },
) {
  if (!userId) return;
  await createNotification({ userId, ...input });
}

/** Candidate ids of an employee's reporting managers (reports_to + saved reporting-manager lines). */
export async function getReportingManagerCandidateIds(candidateId: string): Promise<string[]> {
  if (!candidateId) return [];
  const [{ data: me }, { data: lines }] = await Promise.all([
    supabase.from("candidates" as never).select("reports_to").eq("id", candidateId).maybeSingle(),
    supabase.from("candidate_reporting_managers" as never).select("manager_id").eq("candidate_id", candidateId),
  ]);
  const ids = new Set<string>();
  const top = (me as { reports_to?: string | null } | null)?.reports_to;
  if (top) ids.add(top);
  for (const l of ((lines as unknown) as Array<{ manager_id: string | null }> | null) ?? []) if (l.manager_id) ids.add(l.manager_id);
  ids.delete(candidateId);
  return [...ids];
}

/**
 * Notify an employee's reporting managers (field officers). People who have never
 * signed in have no login yet and are skipped. Returns how many were notified.
 */
export async function notifyReportingManagers(
  candidateId: string,
  input: { type: string; title: string; message: string; link?: string; entityType?: string; entityId?: string },
  extraManagerIds: Array<string | null | undefined> = [],
): Promise<number> {
  const managerIds = new Set([...(await getReportingManagerCandidateIds(candidateId)), ...extraManagerIds.filter(Boolean) as string[]]);
  const actor = await currentUserId();
  let sent = 0;
  for (const managerId of managerIds) {
    const { data } = await supabase.rpc("get_user_id_by_candidate_id" as never, { _candidate_id: managerId } as never);
    const uid = (data as unknown as string | null) ?? null;
    if (!uid || uid === actor) continue;
    await createNotification({ userId: uid, entityType: "candidate", entityId: candidateId, ...input });
    sent += 1;
  }
  return sent;
}
