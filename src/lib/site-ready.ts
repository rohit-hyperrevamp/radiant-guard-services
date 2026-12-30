import { supabase } from "@/integrations/supabase/client";

/** A site from a won deal and what it has so far (server: site_readiness). */
export type SiteReadiness = {
  unit_id: string;
  code: string;
  name: string;
  start_date: string | null;
  field_officers: string[];
  headcount: number;
  posted: number;
  payroll_window: string | null;
  hr_executive: string | null;
  payroll_manager: string | null;
  details_missing?: string[];
};
export type ReadyItem = { key: "details" | "officer" | "guards" | "window"; label: string; detail: string; done: boolean };

export function readyItems(s: SiteReadiness): ReadyItem[] {
  const need = Number(s.headcount) || 0;
  const posted = Number(s.posted) || 0;
  const left = Math.max(0, need - posted);
  const details = s.details_missing ?? [];
  return [
    ...(details.length ? [{ key: "details" as const, label: "Client details", done: false, detail: `Still to fill in: ${details.join(", ")}` }] : []),
    {
      key: "officer",
      label: "Field officer",
      done: s.field_officers.length > 0,
      detail: s.field_officers.length ? s.field_officers.join(", ") : `Not assigned${s.hr_executive ? ` — ${s.hr_executive} (HR) assigns` : ""}`,
    },
    {
      key: "guards",
      label: "Guards posted",
      done: need > 0 && left === 0,
      detail: need ? `${posted} of ${need}${left ? ` — ${left} still needed` : ""}` : "No headcount on the contract",
    },
    {
      key: "window",
      label: "Payroll window",
      done: !!s.payroll_window,
      detail: s.payroll_window ?? `Not set${s.payroll_manager ? ` — ${s.payroll_manager} (payroll) confirms` : ""}`,
    },
  ];
}

export async function fetchSiteReadiness(by: { lead?: string; unit?: string }): Promise<SiteReadiness[]> {
  const { data, error } = await supabase.rpc("site_readiness" as never, { _lead: by.lead ?? null, _unit: by.unit ?? null } as never);
  if (error) throw new Error(error.message);
  return (data as SiteReadiness[] | null) ?? [];
}
