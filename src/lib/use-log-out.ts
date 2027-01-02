import { useNavigate } from "@tanstack/react-router";
import { confirmAction } from "@/components/ConfirmProvider";
import { useAuth } from "@/lib/auth";
import { useDutyLanguage } from "@/lib/duty-language";
import { readImpersonation } from "@/lib/impersonation";
import { useCurrentUserRole } from "@/lib/use-current-user-role";
import { nothingWaits } from "@/lib/waiting-punch";

/** Log out by the person's own tap: a duty still waiting on this phone is sent first, or the person is warned. */
export function useLogOut() {
  const { logout } = useAuth();
  const { candidateId } = useCurrentUserRole();
  const { t } = useDutyLanguage();
  const navigate = useNavigate();
  return async () => {
    if (!readImpersonation() && !(await nothingWaits(candidateId)) &&
      !(await confirmAction({ title: t("waitLogoutTitle"), description: t("waitLogoutBody"), confirmText: t("waitLogoutYes"), cancelText: t("waitLogoutNo"), tone: "warning" }))) return;
    logout();
    void navigate({ to: "/login", replace: true });
  };
}
