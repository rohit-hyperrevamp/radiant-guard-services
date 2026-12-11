import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck, Trash2, ExternalLink, Eye } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
import { RegisterCard, RegisterTabs, RowActionsMenu } from "@/components/RegisterCard";
import { NotificationDetailDialog } from "@/components/NotificationDetailDialog";
import { useSessionState } from "@/lib/use-session-state";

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
  const [filter, setFilter] = useSessionState<"all" | "unread">("admin.notifications:filter", "all");
  const [detail, setDetail] = useState<Notification | null>(null);
  const { can } = useCurrentPermissions();
  const { data: raw = [] } = useQuery({
    queryKey: NQK,
    queryFn: listMyNotifications,
    refetchInterval: 30_000,
  });

  // Only notifications for modules this role can access (RBAC-driven).
  const items = filterNotificationsByAccess(raw, can);
  const filtered = filter === "unread" ? items.filter((n) => !n.readAt) : items;
  const unread = items.filter((n) => !n.readAt).length;

  const openLink = (target: string) => {
    if (!target) return;
    if (target.startsWith("/")) router.history.push(target);
    else if (typeof window !== "undefined") window.location.href = target;
  };


  const openItem = async (n: Notification) => {
    if (!n.readAt) {
      await markNotificationRead(n.id);
      qc.invalidateQueries({ queryKey: NQK });
    }
    if (shouldRedirect(n.type) && n.link) openLink(n.link);
    else setDetail(n);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notification Center"
        description="All notifications routed to your account."
        crumbs={[{ label: "Notification Center" }]}
      />

      <RegisterCard
        title="Notifications"
        subtitle={`${items.length.toLocaleString("en-IN")} total · ${unread.toLocaleString("en-IN")} unread`}
        actions={
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={unread === 0}
            onClick={async () => {
              await markAllRead();
              qc.invalidateQueries({ queryKey: NQK });
            }}
          >
            <CheckCheck className="mr-1.5 h-4 w-4" />
            Mark all read
          </Button>
        }
        tabs={
          <RegisterTabs
            label="Notification filter"
            value={filter}
            onChange={(v) => setFilter(v as "all" | "unread")}
            items={[
              { value: "all", label: "All", count: items.length },
              { value: "unread", label: "Unread", count: unread },
            ]}
          />
        }
      >
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center text-sm text-muted-foreground">
            <Bell className="mb-2 h-6 w-6 opacity-50" />
            No notifications.
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {filtered.map((n) => {
              const redirects = shouldRedirect(n.type) && !!n.link;
              return (
                <li
                  key={n.id}
                  className={cn(
                    "group flex items-start gap-2 pr-3 transition-colors hover:bg-secondary/60",
                    !n.readAt && "bg-accent/5",
                  )}
                >
                  <button
                    type="button"
                    data-no-pill
                    onClick={() => void openItem(n)}
                    aria-label={`${redirects ? "Open" : "View"}: ${n.title}`}
                    className="flex min-w-0 flex-1 items-start gap-3 py-4 pl-4 text-left sm:pl-5"
                  >
                    <span className="mt-1.5 shrink-0">
                      <span
                        className={cn(
                          "inline-block h-2 w-2 rounded-full",
                          n.readAt ? "bg-muted" : "bg-accent",
                        )}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <span className={cn("min-w-0 text-sm text-foreground", n.readAt ? "font-medium" : "font-semibold")}>
                          {n.title}
                        </span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                        </span>
                      </span>
                      {n.message && (
                        <span className="mt-1 block text-sm text-muted-foreground">
                          {n.message}
                        </span>
                      )}
                      <span className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-accent">
                        {redirects ? (
                          <><ExternalLink className="h-3.5 w-3.5" />Open</>
                        ) : (
                          <><Eye className="h-3.5 w-3.5" />View</>
                        )}
                      </span>
                    </span>
                  </button>
                  <div className="shrink-0 pt-3" data-col="actions">
                    <RowActionsMenu
                      label="Notification actions"
                      actions={[
                        {
                          label: "Mark read",
                          icon: CheckCheck,
                          hidden: !!n.readAt,
                          onClick: async () => {
                            await markNotificationRead(n.id);
                            qc.invalidateQueries({ queryKey: NQK });
                          },
                        },
                        {
                          label: "Delete",
                          icon: Trash2,
                          destructive: true,
                          onClick: async () => {
                            await supabase
                              .from("notifications" as never)
                              .delete()
                              .eq("id", n.id);
                            qc.invalidateQueries({ queryKey: NQK });
                          },
                        },
                      ]}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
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

