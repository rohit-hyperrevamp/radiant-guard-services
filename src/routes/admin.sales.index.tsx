import { createFileRoute, redirect } from "@tanstack/react-router";

// /admin/sales on its own has no screen: open the Sales Dashboard instead of an empty page.
export const Route = createFileRoute("/admin/sales/")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/sales/dashboard", replace: true });
  },
});
