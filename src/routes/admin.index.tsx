// The short address /admin (typed or bookmarked) opens the person's own home (guard, field officer or office) — the start page decides.
import { createFileRoute, Navigate } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/")({
  component: () => <Navigate to="/" replace />,
});
