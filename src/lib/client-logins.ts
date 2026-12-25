/** Control Center → Client Logins: typed calls. Every rule and access check is in the database. */
import { supabase } from "@/integrations/supabase/client";

export type ClientLoginSite = { id: string; name: string; code: string };
export type ClientLoginPerson = {
  id: string;
  name: string;
  mobile: string;
  active: boolean;
  code_set_at: string | null;
  last_login: string | null;
  open_queries: number;
  sites: ClientLoginSite[];
};
export type ClientQuery = {
  id: string;
  by: string;
  unit_id: string;
  site: string;
  site_code: string;
  start: string;
  end: string;
  note: string;
  at: string;
};
export type ClientLoginOverview = { people: ClientLoginPerson[]; queries: ClientQuery[] };
export type ClientSiteHit = ClientLoginSite & { client: string | null; live: boolean };
export type SheetReview = {
  id?: string;
  /** This person was told about the query and may mark it answered. */
  can_answer?: boolean;
  status: "approved" | "query";
  note: string;
  at: string;
  by: string;
  closed: boolean;
  changed: boolean;
};

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

export const getClientLogins = () => call<ClientLoginOverview>("client_login_overview");
export const searchClientSites = (q: string) =>
  call<ClientSiteHit[]>("client_login_sites", { _q: q });
export const saveClientLogin = (id: string | null, name: string, mobile: string, units: string[]) =>
  call<string>("client_login_save", { _id: id, _name: name, _mobile: mobile, _units: units });
export const newClientCode = (id: string) => call<string>("client_login_new_code", { _id: id });
export const setClientLoginActive = (id: string, active: boolean) =>
  call<null>("client_login_set_active", { _id: id, _active: active });
export const closeClientQuery = (id: string) => call<null>("client_login_close_query", { _id: id });
export const answerClientQuery = (id: string) => call<null>("client_query_answered", { _id: id });
export const getSheetReview = (unitId: string, start: string, end: string) =>
  call<SheetReview | null>("client_sheet_review", { _unit: unitId, _start: start, _end: end });
