import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { MorningBrief } from "@/components/MorningBrief";
import { MyBrief } from "@/components/MyBrief";
import { PageHeader } from "@/components/PageHeader";
import { useCurrentPermissions } from "@/lib/rbac";
import { cn } from "@/lib/utils";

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
  const { canWidget, canWidgetGranted, isLoading } = useCurrentPermissions();
  // Leadership reads the company and can switch to their own list; everyone else reads only their own
  // work and their own sites.
  const company = !isLoading && canWidgetGranted("morning_brief");
  const mine = !isLoading && canWidget("my_brief");
  const [own, setOwn] = useState(false);
  const showCompany = company && !(own && mine);
  return (
    <div className="space-y-4">
      <PageHeader
        title={showCompany || isLoading ? "Morning brief" : "My brief"}
        description={
          showCompany
            ? "What is late, which money is stuck, who must act and what may go wrong soon."
            : "What you need to do today."
        }
        crumbs={[{ label: "Dashboard", to: "/admin/dashboard" }]}
      />
      {company && mine && (
        <div
          role="group"
          aria-label="Which brief"
          className="inline-flex rounded-full bg-muted p-1"
        >
          {[false, true].map((v) => (
            <button
              key={String(v)}
              type="button"
              data-panel
              aria-pressed={own === v}
              onClick={() => setOwn(v)}
              className={cn(
                "min-h-10 rounded-full px-4 text-sm font-medium",
                own === v
                  ? "bg-card text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {v ? "My brief" : "Company"}
            </button>
          ))}
        </div>
      )}
      {showCompany ? (
        <MorningBrief />
      ) : mine ? (
        <MyBrief />
      ) : (
        <p className="rounded-[var(--r-card)] bg-card px-5 py-10 text-center text-sm text-muted-foreground">
          {isLoading
            ? "Loading…"
            : "Your brief is switched off. Access Control can switch it on for you."}
        </p>
      )}
    </div>
  );
}
