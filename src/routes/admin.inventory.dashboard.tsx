import { createFileRoute, redirect } from "@tanstack/react-router";


// Owner Dashboard is now merged into the /admin/inventory hub.
// This route redirects there so any old links / bookmarks keep working.
export const Route = createFileRoute("/admin/inventory/dashboard")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/inventory" });
  },
  component: () => null,
});
