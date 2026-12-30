import { createFileRoute } from "@tanstack/react-router";
import { ControlRoomPeople } from "@/components/control-room/ControlRoomPeople";
import { isControlRoomHome } from "@/lib/control-room";
import { useCurrentPermissions } from "@/lib/rbac";
import { EmployeesPage, type EmployeesSearch } from "@/components/employees/EmployeesPage";


export const Route = createFileRoute("/admin/employees")({
  validateSearch: (search: Record<string, unknown>): EmployeesSearch => ({
    tab: search.tab === "candidate" || search.tab === "employee" ? search.tab : undefined,
    rehire: typeof search.rehire === "string" ? search.rehire : undefined,
    edit: typeof search.edit === "string" ? search.edit : undefined,
    review: typeof search.review === "string" ? search.review : undefined,
    exit: typeof search.exit === "string" ? search.exit : undefined,
    mine: search.mine === 1 || search.mine === "1" || search.mine === true ? 1 : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Employees and Candidates | Radiant Guard Services" },
      {
        name: "description",
        content: "Onboard candidates and manage employee records and assignments.",
      },
      { property: "og:title", content: "Employees and Candidates | Radiant Guard Services" },
      {
        property: "og:description",
        content: "Onboard candidates and manage employee records and assignments.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: EmployeesRoute,
});

/** The control room (Access Control switch) gets its own list: people to watch and call, not records to manage. */
function EmployeesRoute() {
  const { isSuperAdmin, isFieldOfficer, isAdminConsole, can, canExplicit } = useCurrentPermissions();
  return isControlRoomHome({ isSuperAdmin, isFieldOfficer, isGuard: !isAdminConsole, can, canExplicit }) ? <ControlRoomPeople /> : <EmployeesPage />;
}
