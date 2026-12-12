import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useCurrentPermissions } from "@/lib/rbac";
import { useCurrentUserRole } from "@/lib/use-current-user-role";

/**
 * Gate wrapper for Radar admin sub-pages (Day Patrol, Expense Manager,
 * Reports, Officer detail). Field officers are redirected to their own
 * Day Patrol dashboard; other roles must have RBAC access to the given
 * `field_sense` sub-module (any one of them when a list is given).
 */
type FieldSenseSub = "day_patrol" | "expense_manager" | "reports" | "dashboard";
export function FieldSenseAdminGuard({
  sub,
  children,
}: {
  sub: FieldSenseSub | FieldSenseSub[];
  children: React.ReactNode;
}) {
  const navigate = useNavigate();
  const { isSuperAdmin, canSub, isLoading } = useCurrentPermissions();
  const { isFieldOfficer } = useCurrentUserRole();
  const subs = Array.isArray(sub) ? sub : [sub];
  const allowed = subs.some((s) => canSub("field_sense", s));

  useEffect(() => {
    if (isLoading) return;
    if (isFieldOfficer) {
      navigate({ to: "/admin/field-sense", replace: true });
      return;
    }
    if (isSuperAdmin) return;
    if (!allowed) {
      navigate({ to: "/admin/dashboard", replace: true });
    }
  }, [isLoading, isFieldOfficer, isSuperAdmin, allowed, navigate]);

  if (isFieldOfficer) return null;
  if (!isSuperAdmin && !isLoading && !allowed) return null;
  return <>{children}</>;
}
