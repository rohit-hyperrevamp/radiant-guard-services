// "My brief" (switch dashboard::w_my_brief, no row = shown): only the signed-in person's own work.
import { PageStat } from "@/components/PageHeader";
import { Group, LineRow, Section, ShortList } from "@/components/MorningBrief";
import { count, type BriefLine } from "@/lib/morning-brief";
import { useMyBrief } from "@/lib/use-my-brief";

const row = (l: BriefLine) => <LineRow key={l.id} line={l} />;
const tile = (s: { loading: boolean; error: boolean }, n: number) =>
  s.error ? "—" : s.loading ? "…" : count(n);

export function MyBrief() {
  const b = useMyBrief();
  const where = b.ownSites
    ? `your ${count(b.siteCount)} ${b.siteCount === 1 ? "site" : "sites"}`
    : "all clients";
  const parts = [
    {
      key: "sheets",
      on: b.show.attendance,
      label: "Attendance late",
      title: "Attendance not approved after the period closed",
      empty: "Every closed period is approved.",
      data: b.sheets,
      total: b.sheets.total,
    },
    {
      key: "payroll",
      on: b.show.payroll,
      label: "Payroll to process",
      title: "Attendance approved, payroll not processed",
      empty: "Every approved site has its payroll.",
      data: b.payroll,
      total: b.payroll.sites,
    },
    {
      key: "invoice",
      on: b.show.invoice,
      label: "Invoices to make",
      title: "Attendance approved, not invoiced",
      empty: "Every approved site has its invoice.",
      data: b.invoice,
      total: b.invoice.sites,
    },
    {
      key: "contracts",
      on: b.show.contracts,
      label: "Agreements ending",
      title: "Agreements ending in 60 days",
      empty: "No agreement ends in the next 60 days.",
      data: b.contracts,
      total: b.contracts.total,
    },
  ].filter((p) => p.on);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none [&>*]:min-w-0 max-lg:[&>*:last-child:nth-child(odd)]:col-span-2">
        <PageStat
          hero="ink"
          label="Waiting for you"
          value={tile(b.work, b.work.lines.length)}
          sub="Your own list"
        />
        {parts.slice(0, 3).map((p, i) => (
          <PageStat
            key={p.key}
            hero={i === 0 ? "brand" : undefined}
            label={p.label}
            value={tile(p.data, p.total)}
            sub={b.ownSites ? "Your sites" : "All clients"}
          />
        ))}
      </div>
      <Section
        id="brief-mine"
        title="Waiting for you"
        summary="Only things you need to do. Tap one to open it."
      >
        <Group
          title="To do"
          figure={count(b.work.lines.length)}
          state={b.work}
          isEmpty={b.work.lines.length === 0}
          empty="Nothing is waiting for you. You are up to date."
        >
          <ShortList items={b.work.lines}>{row}</ShortList>
        </Group>
      </Section>
      {b.finding.error ? (
        <p
          role="alert"
          className="rounded-2xl border border-dashed border-destructive/40 px-4 py-3 text-sm text-destructive"
        >
          Could not load your sites.{" "}
          <button type="button" onClick={b.finding.retry} className="font-semibold underline">
            Try again
          </button>
        </p>
      ) : b.finding.loading ? (
        <p
          role="status"
          className="rounded-2xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground"
        >
          Finding your sites…
        </p>
      ) : parts.length > 0 ? (
        <Section
          id="brief-sites"
          title={b.ownSites ? "Your sites" : "Your work"}
          summary={`For ${where}, last four pay months.`}
        >
          {parts.map((p) => (
            <Group
              key={p.key}
              title={p.title}
              figure={count(p.total)}
              state={p.data}
              isEmpty={p.data.lines.length === 0}
              empty={p.empty}
            >
              <ShortList items={p.data.lines}>{row}</ShortList>
            </Group>
          ))}
        </Section>
      ) : null}
    </div>
  );
}
