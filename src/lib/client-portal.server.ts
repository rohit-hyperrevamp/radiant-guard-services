/** Client login, server side: the session cookie and the only door to the database (`client_portal_*`). */
import { createHash, randomBytes } from "node:crypto";
import {
  deleteCookie,
  getCookie,
  getRequestHeader,
  setCookie,
  setResponseHeader,
} from "@tanstack/react-start/server";
import { clientFailure, sameOriginRequest, type ClientFail } from "@/lib/client-portal";

/** `__Host-` = the browser itself insists on Secure, Path=/ and no Domain. */
const COOKIE = "__Host-radiant_client";
const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: "strict", path: "/" } as const;
const SESSION_SECONDS = 12 * 60 * 60;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export type PortalResult<T> = { ok: true; data: T } | ({ ok: false } & ClientFail);

/** Every portal call: never cached, never from another website. */
export function openPortalRequest(): ClientFail | null {
  setResponseHeader("Cache-Control", "no-store, private");
  setResponseHeader("X-Robots-Tag", "noindex, nofollow");
  const same = sameOriginRequest({
    site: getRequestHeader("sec-fetch-site"),
    origin: getRequestHeader("origin"),
    host: getRequestHeader("host"),
  });
  return same ? null : { reason: "refused", message: "This request was refused." };
}

async function rpc(
  fn: string,
  args: Record<string, unknown>,
): Promise<{ data: unknown; error: string | null }> {
  try {
    const { supabaseAdmin } = await import("@/lib/radiant-admin.server");
    const { data, error } = await supabaseAdmin.rpc(fn as never, args as never);
    if (error && !error.message.includes("CLIENT_")) console.error("client portal", fn, error.code);
    return { data, error: error ? error.message || "error" : null };
  } catch (e) {
    // A server fault must never describe itself to a client's browser.
    console.error("client portal", fn, e instanceof Error ? e.name : "error");
    return { data: null, error: "error" };
  }
}

/** Runs one portal function for the person behind the cookie; the database checks the session, person and site. */
export async function portalCall<T>(
  fn: string,
  args: Record<string, unknown> = {},
): Promise<PortalResult<T>> {
  const refused = openPortalRequest();
  if (refused) return { ok: false, ...refused };
  const token = getCookie(COOKIE);
  if (!token) return { ok: false, ...clientFailure("CLIENT_SIGNED_OUT") };
  const { data, error } = await rpc(fn, { _token_hash: hash(token), ...args });
  if (error) {
    const fail = clientFailure(error);
    if (fail.reason === "signed_out") deleteCookie(COOKIE, COOKIE_OPTIONS);
    return { ok: false, ...fail };
  }
  return { ok: true, data: data as T };
}

export async function portalLogin(mobile: string, code: string): Promise<PortalResult<null>> {
  const refused = openPortalRequest();
  if (refused) return { ok: false, ...refused };
  const { callerIp } = await import("@/lib/otp.server");
  const token = randomBytes(32).toString("base64url");
  const { data, error } = await rpc("client_portal_login", {
    _mobile: mobile,
    _code: code,
    _ip: await callerIp(),
    _token_hash: hash(token),
  });
  const status = (data as { status?: string } | null)?.status;
  if (error || !status) return { ok: false, ...clientFailure(error) };
  if (status === "locked")
    return {
      ok: false,
      reason: "refused",
      message: "Too many wrong tries. Please wait 15 minutes and try again.",
    };
  if (status !== "ok")
    return {
      ok: false,
      reason: "refused",
      message: "The mobile number or code is not right. Please try again.",
    };
  setCookie(COOKIE, token, { ...COOKIE_OPTIONS, maxAge: SESSION_SECONDS });
  return { ok: true, data: null };
}

export async function portalLogout(): Promise<PortalResult<null>> {
  const refused = openPortalRequest();
  if (refused) return { ok: false, ...refused };
  const token = getCookie(COOKIE);
  if (token) {
    const { error } = await rpc("client_portal_logout", { _token_hash: hash(token) });
    if (error) return { ok: false, ...clientFailure(error) };
  }
  deleteCookie(COOKIE, COOKIE_OPTIONS);
  return { ok: true, data: null };
}
