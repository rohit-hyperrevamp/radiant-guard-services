import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/admin/vehicles/drivers")({
  component: DriversPage,
});

function DriversPage() {
  return null;
}
