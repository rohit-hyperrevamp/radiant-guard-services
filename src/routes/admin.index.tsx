// The short address /admin (typed or bookmarked) opens the person's dashboard instead of an empty page.
import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/")({
  component: () => <Navigate to="/admin/dashboard" replace />,
});
