import { createFileRoute } from "@tanstack/react-router";
import { EmployeesPage } from "@/components/employees/EmployeesPage";

type JoinersSearch = { rehire?: string; review?: string; edit?: string; add?: 1 };

/** Hiring hub → New joiners: add people joining a site, approve them step by step, rehire returning people. */
export const Route = createFileRoute("/admin/hr/joiners")({
  validateSearch: (s: Record<string, unknown>): JoinersSearch => ({
    rehire: typeof s.rehire === "string" ? s.rehire : undefined,
    review: typeof s.review === "string" ? s.review : undefined,
    edit: typeof s.edit === "string" ? s.edit : undefined,
    add: s.add === 1 || s.add === "1" ? 1 : undefined,
  }),
  head: () => ({
    meta: [
      { title: "New joiners — Radiant" },
      { name: "description", content: "Add new joiners, approve them step by step and handle rehires." },
    ],
  }),
  component: () => <EmployeesPage mode="joiners" />,
});
