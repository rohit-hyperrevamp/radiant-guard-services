import { useBlocker } from "@tanstack/react-router";
import { confirmDiscardChanges } from "@/components/ConfirmProvider";

/** Asks before a full page with unsaved typing is left (link, back button, closing the tab). Moving inside the same page never asks. */
export function useLeaveGuard(dirty: boolean, what: string) {
  useBlocker({
    disabled: !dirty,
    enableBeforeUnload: dirty,
    shouldBlockFn: async ({ current, next }) =>
      current.pathname !== next.pathname && (await confirmDiscardChanges({ what })) !== "discard",
  });
}
