/** Client login: the server functions the /client page calls. POST only; every answer is an explicit list of fields. */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type {
  ClientHome,
  ClientInvoice,
  ClientPeriod,
  ClientReview,
  ClientSheet,
  ClientSiteDetail,
} from "@/lib/client-portal";
import type { RawClientSheet } from "@/lib/client-portal-sheet";
import type { PortalResult } from "@/lib/client-portal.server";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const periodInput = z.object({ unitId: z.string().uuid(), start: day, end: day });

const pickReview = (r: ClientReview | null): ClientReview | null =>
  r && {
    status: r.status,
    note: r.note,
    at: r.at,
    mine: r.mine,
    closed: r.closed,
    changed: r.changed,
  };

export const clientLogin = createServerFn({ method: "POST" })
  .inputValidator((i) =>
    z.object({ mobile: z.string().regex(/^\d{10}$/), code: z.string().regex(/^\d{8}$/) }).parse(i),
  )
  .handler(async ({ data }): Promise<PortalResult<null>> => {
    const { portalLogin } = await import("@/lib/client-portal.server");
    return portalLogin(data.mobile, data.code);
  });

export const clientLogout = createServerFn({ method: "POST" }).handler(
  async (): Promise<PortalResult<null>> => {
    const { portalLogout } = await import("@/lib/client-portal.server");
    return portalLogout();
  },
);

export const clientHome = createServerFn({ method: "POST" }).handler(
  async (): Promise<PortalResult<ClientHome>> => {
    const { portalCall } = await import("@/lib/client-portal.server");
    const r = await portalCall<ClientHome>("client_portal_home");
    if (!r.ok) return r;
    return {
      ok: true,
      data: {
        name: r.data.name,
        sites: r.data.sites.map((s) => ({
          id: s.id,
          name: s.name,
          code: s.code,
          city: s.city,
          to_check: s.to_check,
        })),
      },
    };
  },
);

type RawInvoice = Pick<ClientInvoice, "no" | "date" | "start" | "end" | "sites"> & {
  taxable?: number;
  tax?: number;
  total?: number;
  payments?: { amount: number; tds: number; closes_invoice: boolean; received_on: string }[];
};

export const clientSite = createServerFn({ method: "POST" })
  .inputValidator((i) => z.object({ unitId: z.string().uuid() }).parse(i))
  .handler(async ({ data }): Promise<PortalResult<ClientSiteDetail>> => {
    const { portalCall } = await import("@/lib/client-portal.server");
    const { paymentStatus } = await import("@/lib/invoice-payments");
    const r = await portalCall<{
      site: ClientSiteDetail["site"];
      periods: ClientPeriod[];
      invoices: RawInvoice[];
    }>("client_portal_site", { _unit: data.unitId });
    if (!r.ok) return r;
    return {
      ok: true,
      data: {
        site: { id: r.data.site.id, name: r.data.site.name, code: r.data.site.code },
        periods: r.data.periods.map((p) => ({
          start: p.start,
          end: p.end,
          review: pickReview(p.review),
        })),
        invoices: r.data.invoices.map((i) => {
          const pay = i.total == null ? null : paymentStatus(i.total, i.payments ?? []);
          return {
            no: i.no,
            date: i.date,
            start: i.start,
            end: i.end,
            sites: i.sites,
            amounts: pay && {
              taxable: Number(i.taxable) || 0,
              tax: Number(i.tax) || 0,
              total: Number(i.total) || 0,
              payment: pay.state,
              due: pay.due,
            },
          };
        }),
      },
    };
  });

export const clientAttendance = createServerFn({ method: "POST" })
  .inputValidator((i) => periodInput.parse(i))
  .handler(async ({ data }): Promise<PortalResult<ClientSheet>> => {
    const { portalCall } = await import("@/lib/client-portal.server");
    const r = await portalCall<RawClientSheet>("client_portal_attendance", {
      _unit: data.unitId,
      _start: data.start,
      _end: data.end,
    });
    if (!r.ok) return r;
    const { buildClientSheet } = await import("@/lib/client-portal-sheet");
    const sheet = buildClientSheet(r.data, data.start, data.end);
    return { ok: true, data: { ...sheet, review: pickReview(sheet.review) } };
  });

export const clientReview = createServerFn({ method: "POST" })
  .inputValidator((i) =>
    periodInput
      .extend({
        status: z.enum(["approved", "query"]),
        note: z.string().trim().max(1000),
        fingerprint: z.string().regex(/^[0-9a-f]{32}$/),
      })
      .parse(i),
  )
  .handler(async ({ data }): Promise<PortalResult<ClientReview | null>> => {
    const { portalCall } = await import("@/lib/client-portal.server");
    const r = await portalCall<ClientReview | null>("client_portal_review", {
      _unit: data.unitId,
      _start: data.start,
      _end: data.end,
      _status: data.status,
      _note: data.note,
      _fingerprint: data.fingerprint,
    });
    return r.ok ? { ok: true, data: pickReview(r.data) } : r;
  });
