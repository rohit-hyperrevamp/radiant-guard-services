import { leadSourceOf, useLeadSources } from "@/lib/lead-source";

/** "Lead from <sales person>" on a client that came through Sales; nothing for every other client. */
export function LeadFromTag({ unitId, contractId }: { unitId?: string | null; contractId?: string | null }) {
  const s = leadSourceOf(useLeadSources(), { unitId, contractId });
  if (!s) return null;
  return (
    <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-[11px] font-semibold text-violet-700 dark:text-violet-300" title={`Sales deal ${s.lead_code}`}>
      Lead from {s.lead_from}
    </span>
  );
}
