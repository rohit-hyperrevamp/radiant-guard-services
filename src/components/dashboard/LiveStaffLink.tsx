import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useCurrentPermissions } from "@/lib/rbac";

/** The live staff page opens only with this switch (same check as its page guard and its menu entry). */
export function useCanOpenLiveStaff(): boolean {
  const { canSub } = useCurrentPermissions();
  return canSub("dashboard", "w_attendance_today");
}

/** Opens live staff for people whose access includes that page; for everyone else the same box, not clickable, so no tap ends on "Access denied". */
export function LiveStaffLink({
  status,
  className,
  children,
}: {
  status: string;
  className?: string;
  children: ReactNode;
}) {
  if (!useCanOpenLiveStaff()) return <div className={className?.replace(/\bhover:\S+/g, "")}>{children}</div>;
  return (
    <Link to="/admin/live-staff" search={{ status }} className={className}>
      {children}
    </Link>
  );
}
