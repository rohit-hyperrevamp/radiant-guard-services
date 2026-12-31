import * as React from "react";
import { useRouterState } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useCurrentPermissions } from "@/lib/rbac";
import { permissionTargetForPath } from "@/lib/rbac-modules";

/** May this person edit / delete on the page they are on? Same Access Control row the database checks (`rbac_guard`). */
export function useCanHere(action: "edit" | "delete"): boolean {
  const pathname = useRouterState({ select: (st) => st.location.pathname });
  const { can, canSub, isSuperAdmin } = useCurrentPermissions();
  if (isSuperAdmin) return true;
  const target = permissionTargetForPath(pathname);
  if (!target) return true;
  return target.sub ? canSub(target.module, target.sub, action) : can(target.module, action);
}

/** Add / Edit / Delete on a master page: not shown to somebody who may only look. */
export function EditButton({ need = "edit", ...props }: React.ComponentProps<typeof Button> & { need?: "edit" | "delete" }) {
  return useCanHere(need) ? <Button {...props} /> : null;
}

/** On/off switch in a master list: still shows the state, but cannot be pressed by somebody who may only look. */
export function EditSwitch({ disabled, ...props }: React.ComponentProps<typeof Switch>) {
  const may = useCanHere("edit");
  return <Switch {...props} disabled={disabled || !may} title={may ? props.title : "You can only view this page"} />;
}
