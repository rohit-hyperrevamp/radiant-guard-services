import { createFileRoute } from "@tanstack/react-router";
import { MorningBrief } from "@/components/MorningBrief";
import { PageHeader } from "@/components/PageHeader";
import { useCurrentPermissions } from "@/lib/rbac";

export const Route = createFileRoute("/admin/morning-brief")({
  head: () => ({
    meta: [
      { title: "Morning Brief | Radiant Guard Services" },
      {
        name: "description",
        content: "What is late, which money is stuck, who must act and what may go wrong soon.",
      },
    ],
  }),
  component: MorningBriefPage,
});

function MorningBriefPage() {
  const { canWidgetGranted, isLoading } = useCurrentPermissions();
  return (
    <div className="space-y-4">
      <PageHeader
        title="Morning brief"
        description="What is late, which money is stuck, who must act and what may go wrong soon."
        crumbs={[{ label: "Dashboard", to: "/admin/dashboard" }]}
      />
      {canWidgetGranted("morning_brief") ? (
        <MorningBrief />
      ) : (
        <p className="rounded-[var(--r-card)] bg-card px-5 py-10 text-center text-sm text-muted-foreground">
          {isLoading
            ? "Loading…"
            : "The Morning brief is for leadership. Access Control can switch it on for you."}
        </p>
      )}
    </div>
  );
}
