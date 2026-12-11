import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCheck, Trash2 } from "lucide-react";
import { PageHeader, PageStat } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  listMyNotifications,
  markAllRead,
  markNotificationRead,
  type Notification,
} from "@/lib/notifications";
import { shouldRedirect } from "@/lib/notification-routing";
import { filterNotificationsByAccess } from "@/lib/notification-access";
import { useCurrentPermissions } from "@/lib/rbac";
import { RegisterCard, RowActionsMenu } from "@/components/RegisterCard";
import { NotificationDetailDialog } from "@/components/NotificationDetailDialog";
import { useSessionState } from "@/lib/use-session-state";
import {
  markReadInCache,
  NotificationEmpty,
  NotificationPanes,
  NotificationRow,
  NotificationSegmented,
  splitNotifications,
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

function NotificationCenter() {
  const qc = useQueryClient();
  const router = useRouter();
  const [tab, setTab] = useSessionState<NotificationTab>("admin.notifications:tab", "new");
  const [detail, setDetail] = useState<Notification | null>(null);
  const { can } = useCurrentPermissions();
  const { data: raw = [] } = useQuery({
    queryKey: NQK,
    queryFn: listMyNotifications,
    refetchInterval: 30_000,
  });

  // Only notifications for modules this role can access (RBAC-driven).
  const items = filterNotificationsByAccess(raw, can);
  const { fresh, done } = splitNotifications(items);
  const unread = fresh.length;

  const openLink = (target: string) => {
    if (!target) return;
    if (target.startsWith("/")) router.history.push(target);
    else if (typeof window !== "undefined") window.location.href = target;
  };

  const markRead = async (id: string) => {
    markReadInCache(qc, NQK, [id]);
    await markNotificationRead(id);
    qc.invalidateQueries({ queryKey: NQK });
  };

  const openItem = async (n: Notification) => {
    if (!n.readAt) await markRead(n.id);
    if (shouldRedirect(n.type) && n.link) openLink(n.link);
    else setDetail(n);
  };

  const removeItem = async (id: string) => {
    await supabase
      .from("notifications" as never)
      .delete()
      .eq("id", id);
    qc.invalidateQueries({ queryKey: NQK });
  };

  const paneList = (rows: Notification[], which: NotificationTab) =>
    rows.length === 0 ? (
      <NotificationEmpty tab={which} />
    ) : (
      <ul className="space-y-1 p-2 sm:p-3">
        {rows.map((n) => (
          <NotificationRow
            key={n.id}
            n={n}
            onOpen={(x) => void openItem(x)}
            actions={
              <RowActionsMenu
                label="Notification actions"
                actions={[
                  {
                    label: "Mark read",
                    icon: CheckCheck,
                    hidden: !!n.readAt,
                    onClick: () => void markRead(n.id),
                  },
                  {
                    label: "Delete",
                    icon: Trash2,
                    destructive: true,
                    onClick: () => void removeItem(n.id),
                  },
                ]}
              />
            }
          />
        ))}
      </ul>
    );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notification Center"
        description="All notifications routed to your account."
        crumbs={[{ label: "Notification Center" }]}
        kpis={
          <>
            <PageStat label="Notifications" value={items.length.toLocaleString("en-IN")} sub="routed to your account" />
            <PageStat label="New" value={fresh.length.toLocaleString("en-IN")} active={tab === "new"} onClick={() => setTab("new")} />
            <PageStat label="Done" value={done.length.toLocaleString("en-IN")} active={tab === "done"} onClick={() => setTab("done")} />
          </>
        }
      />

      <RegisterCard
        title="Notifications"
        subtitle={`${items.length.toLocaleString("en-IN")} total · ${unread.toLocaleString("en-IN")} new`}
        actions={
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={unread === 0}
            onClick={async () => {
              markReadInCache(qc, NQK, "all");
              await markAllRead();
              qc.invalidateQueries({ queryKey: NQK });
            }}
          >
            <CheckCheck className="mr-1.5 h-4 w-4" />
            Mark all read
          </Button>
        }
        tabs={
          <NotificationSegmented
            className="w-full max-w-xs"
            value={tab}
            onChange={setTab}
            newCount={fresh.length}
            doneCount={done.length}
          />
        }
      >
        <NotificationPanes
          value={tab}
          onChange={setTab}
          newPane={paneList(fresh, "new")}
          donePane={paneList(done, "done")}
        />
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
