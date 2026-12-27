import { Navigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCurrentPermissions } from "@/lib/rbac";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { OPERATIONS_ROLES } from "@/lib/role-keys";

/**
 * Compliance shows salary money, so the pages open for exactly the people who have the menu entry
 * (admin.tsx): Payroll access or an explicit Compliance grant, never operations or field officers.
 * Everyone else typing the address goes to their dashboard instead of a page of zeros.
 */
export function ComplianceAccessGate({ children }: { children: ReactNode }) {
  const { isLoading, roleKey, isSuperAdmin, isFieldOfficer } = useCurrentUserRole();
  const { can, isLoading: permissionsLoading } = useCurrentPermissions();
  if (isLoading || (!isSuperAdmin && permissionsLoading)) return null;
  const operations = isFieldOfficer || (!!roleKey && OPERATIONS_ROLES.has(roleKey));
  if (!isSuperAdmin && (operations || !(can("payroll") || can("compliance")))) {
    return <Navigate to="/admin/dashboard" replace />;
  }
  return <>{children}</>;
}
