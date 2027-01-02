import { toast } from "sonner";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Trash2 } from "lucide-react";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  listMyNotifications,
  listMyNotificationsOfTypes,
  listMyNotificationTypes,
  markAllRead,
  markNotificationRead,
  type Notification,
} from "@/lib/notifications";
import { shouldRedirect } from "@/lib/notification-routing";
import { filterNotificationsByAccess } from "@/lib/notification-access";
import { useCurrentPermissions } from "@/lib/rbac";
import { RegisterCard, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { NotificationDetailDialog } from "@/components/NotificationDetailDialog";
import { groupByCategory } from "@/lib/notification-categories";
import { useSessionState } from "@/lib/use-session-state";
import {
  NotificationEmpty,
  NotificationHeading,
  NotificationRow,
  NotificationSegmented,
  type NotificationTab,
} from "@/components/NotificationTabs";

export const Route = createFileRoute("/admin/notifications")({
  component: NotificationCenter,
  head: () => ({ meta: [
    { title: "Notification Center | Radiant Guard Services" },
    { name: "description", content: "Review and manage your Radiant notifications and unread updates." },
    { property: "og:title", content: "Notification Center | Radiant Guard Services" },
    { property: "og:description", content: "Review and manage your Radiant notifications and unread updates." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
});

const NQK = ["notifications", "mine"] as const;
const PAGE = 30;

function NotificationCenter() {
  const qc = useQueryClient();
  const router = useRouter();
  const [tab, setTab] = useSessionState<NotificationTab>("admin.notifications:tab", "new");
  const [category, setCategory] = useSessionState<string>("admin.notifications:category", "all");
  const [limit, setLimit] = useState(PAGE);
  const [detail, setDetail] = useState<Notification | null>(null);
  const { can } = useCurrentPermissions();
  const isDone = tab === "done";
  const { data: mine = [] } = useQuery({ queryKey: NQK, queryFn: listMyNotifications, refetchInterval: 60_000 });
  const types = useQuery({
    queryKey: [...NQK, "types", isDone],
    queryFn: () => listMyNotificationTypes(isDone),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });

  // Only notifications for modules this role can access (RBAC-driven).
  const important = filterNotificationsByAccess(mine, can).filter((n) => n.important);
  const groups = groupByCategory(filterNotificationsByAccess(types.data ?? [], can));
  const size = (g: { total: number; unread: number }) => (isDone ? g.total - g.unread : g.unread);
  const total = groups.reduce((s, g) => s + g.total, 0);
  const unread = groups.reduce((s, g) => s + g.unread, 0);
  const shown = groups.filter((g) => size(g) > 0);
  const group = groups.find((g) => g.key === category) ?? null;
  const view = category === "important" || group ? category : "all";

  const rowsQuery = useQuery({
    queryKey: [...NQK, "category", group?.key, group?.types, isDone, limit],
    queryFn: () => listMyNotificationsOfTypes(group!.types, isDone, limit),
    enabled: !!group,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[3] === group?.key && prevQuery?.queryKey[5] === isDone ? prev : undefined),
  });

  const openLink = (target: string) => {
    if (!target) return;
    if (target.startsWith("/")) router.history.push(target);
    else if (typeof window !== "undefined") window.location.href = target;
  };
  // Also refreshes the category counts and lists (their keys start with NQK).
  const refresh = () => qc.invalidateQueries({ queryKey: NQK });
  const pick = (key: string) => { setCategory(key); setLimit(PAGE); };

  const markRead = async (id: string) => {
    qc.setQueryData<Notification[]>(NQK, (old) => old?.map((n) => (n.id === id && !n.readAt ? { ...n, readAt: new Date().toISOString() } : n)));
    await markNotificationRead(id).catch(() => {});
    void refresh();
  };
  const openItem = (n: Notification) => {
    if (!n.readAt) void markRead(n.id);
    if (shouldRedirect(n.type) && n.link) openLink(n.link);
    else setDetail(n);
  };
  const removeItem = async (id: string) => {
    const { error } = await supabase
      .from("notifications" as never)
      .delete()
      .eq("id", id);
    if (error) toast.error("Could not delete this notice. Try again.");
    void refresh();
  };

  const rowList = (rows: Notification[]) => (
    <ul className="space-y-1">
      {rows.map((n) => (
        <NotificationRow
          key={n.id}
          n={n}
          onOpen={openItem}
          actions={
            <RowActionsMenu
              label="Notification actions"
              actions={[
                { label: "Mark read", icon: CheckCheck, hidden: !!n.readAt, onClick: () => void markRead(n.id) },
                { label: "Delete", icon: Trash2, destructive: true, onClick: () => void removeItem(n.id) },
              ]}
            />
          }
        />
      ))}
    </ul>
  );
  const moreButton = (label: string, onClick: () => void) => (
    <Button variant="ghost" size="sm" className="h-7 rounded-full px-2.5 text-xs text-accent" onClick={onClick}>{label}</Button>
  );

  const importantIds = new Set(important.map((n) => n.id));
  const content = () => {
    if (types.isPending) return <div className="px-6 py-12 text-center text-sm text-muted-foreground">Loading notifications…</div>;
    if (types.isError) return (
      <div className="px-6 py-12 text-center text-sm text-muted-foreground">
        Notifications could not be loaded. <Button variant="outline" size="sm" className="ml-2 rounded-full" onClick={() => void types.refetch()}>Try again</Button>
      </div>
    );
    if (view === "important") return important.length ? rowList(important) : <NotificationEmpty tab="new" />;
    if (group) {
      const rows = rowsQuery.data ?? [];
      if (rowsQuery.isPending) return <div className="px-6 py-12 text-center text-sm text-muted-foreground">Loading notifications…</div>;
      if (rows.length === 0) return <NotificationEmpty tab={tab} />;
      return (
        <>
          {rowList(rows)}
          {rows.length >= limit && rows.length < size(group) && (
            <div className="pt-2 text-center">
              <Button variant="secondary" size="sm" className="rounded-full" disabled={rowsQuery.isFetching} onClick={() => setLimit((l) => l + PAGE)}>
                {rowsQuery.isFetching ? "Loading…" : `Show more (${(size(group) - rows.length).toLocaleString("en-IN")} left)`}
              </Button>
            </div>
          )}
        </>
      );
    }
    const showImportant = !isDone && important.length > 0;
    if (!showImportant && shown.length === 0) return <NotificationEmpty tab={tab} />;
    return (
      <div className="space-y-4">
        {showImportant && (
          <section>
            <NotificationHeading label="Important" count={important.length} important
              action={important.length > 6 ? moreButton("See all", () => pick("important")) : undefined} />
            {rowList(important.slice(0, 6))}
          </section>
        )}
        {shown.map((g) => {
          const recent = isDone ? g.recent : g.recent.filter((n) => !importantIds.has(n.id));
          return recent.length === 0 ? null : (
            <section key={g.key}>
              <NotificationHeading label={g.label} count={size(g)}
                action={size(g) > recent.length ? moreButton("See all", () => pick(g.key)) : undefined} />
              {rowList(recent)}
            </section>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notification Center"
        description="Important ones first, then everything by category."
        crumbs={[{ label: "Notification Center" }]}
        kpis={
          <>
            <PageStat label="Notifications" value={total.toLocaleString("en-IN")} sub="last 60 days" />
            <PageStat label="Important" value={important.length.toLocaleString("en-IN")} active={view === "important"} onClick={() => { setTab("new"); pick("important"); }} />
            <PageStat label="New" value={unread.toLocaleString("en-IN")} active={!isDone && view !== "important"} onClick={() => { setTab("new"); if (view === "important") pick("all"); }} />
            <PageStat label="Done" value={(total - unread).toLocaleString("en-IN")} active={isDone} onClick={() => { setTab("done"); if (view === "important") pick("all"); }} />
          </>
        }
      />

      <RegisterCard
        title="Notifications"
        subtitle={`${total.toLocaleString("en-IN")} total · ${unread.toLocaleString("en-IN")} new · last 60 days`}
        actions={
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={view === "important" || (group ? group.unread : unread) === 0}
            onClick={async () => {
              await markAllRead(group ? group.types : undefined);
              void refresh();
            }}
          >
            <CheckCheck className="mr-1.5 h-4 w-4" />
            {group ? `Mark ${group.label.toLowerCase()} read` : "Mark all read"}
          </Button>
        }
        tabs={
          <RegisterTabs
            label="Notification category"
            value={view}
            onChange={(k) => { if (k === "important") setTab("new"); pick(k); }}
            items={[
              { value: "all", label: "All", count: isDone ? total - unread : unread },
              ...(important.length ? [{ value: "important", label: "Important", count: important.length }] : []),
              ...groups.map((g) => ({ value: g.key, label: g.label, count: size(g) })),
            ]}
          />
        }
        filters={
          view === "important" ? undefined : (
            <NotificationSegmented
              className="w-full max-w-xs"
              value={tab}
              onChange={(t) => { setTab(t); setLimit(PAGE); }}
              newCount={group ? group.unread : unread}
              doneCount={group ? group.total - group.unread : total - unread}
            />
          )
        }
      >
        <div className="p-2 sm:p-3">{content()}</div>
      </RegisterCard>
      <NotificationDetailDialog
        notification={detail}
        open={detail !== null}
        onOpenChange={(o) => { if (!o) setDetail(null); }}
        onOpenLink={openLink}
      />
    </div>
  );
}
