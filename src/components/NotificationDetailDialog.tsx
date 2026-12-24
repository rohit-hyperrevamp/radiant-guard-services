import { formatDistanceToNow, format } from "date-fns";
import { Bell, ExternalLink } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { Notification } from "@/lib/notifications";
import { noticeSummary } from "@/lib/notice-groups";

/** "Tap to open." belongs to the phone push, not to a pop-up that has its own Open button. */
const plain = (m: string) => m.replace(/\s*Tap to open\.?\s*$/i, "");

type Props = {
  notification: Notification | null;
  /** Several notices of the same step (one per site): listed, each with its own Open. */
  notifications?: Notification[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenLink?: (link: string) => void;
};

export function NotificationDetailDialog({
  notification,
  notifications,
  open,
  onOpenChange,
  onOpenLink,
}: Props) {
  const n = notification;
  const many = (notifications?.length ?? 0) > 1 ? notifications! : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="dialog-responsive sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-start gap-3">
            <div className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
              <Bell className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-base leading-snug">
                {many ? `${many.length} × ${noticeSummary(n?.title).head}` : n?.title || "Notification"}
              </DialogTitle>
              {n?.createdAt && (
                <div className="mt-1 text-[11px] uppercase tracking-wider text-muted-foreground">
                  {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                  {" · "}
                  {format(new Date(n.createdAt), "d MMM yyyy, HH:mm")}
                </div>
              )}
            </div>
          </div>
        </DialogHeader>

        {many ? (
          <ul className="max-h-[50dvh] divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {many.map((x) => (
              <li key={x.id} className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{noticeSummary(x.title).subject || x.title}</div>
                  {x.message ? <div className="mt-0.5 text-xs text-muted-foreground">{plain(x.message)}</div> : null}
                </div>
                {x.link && onOpenLink ? (
                  <Button size="sm" variant="outline" className="shrink-0" onClick={() => { onOpenLink(x.link); onOpenChange(false); }}>
                    Open
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : n?.message && (
          <div className="rounded-lg border border-border bg-secondary/40 p-3 text-sm text-foreground/90">
            {plain(n.message)}
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          {!many && n?.link && onOpenLink && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onOpenLink(n.link);
                onOpenChange(false);
              }}
            >
              <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
              Open page
            </Button>
          )}
          <Button size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
