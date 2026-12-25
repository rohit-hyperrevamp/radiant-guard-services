import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  headers: {} as Record<string, string | undefined>,
  cookie: undefined as string | undefined,
  set: vi.fn(),
  del: vi.fn(),
  header: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeader: (n: string) => h.headers[n],
  getCookie: () => h.cookie,
  setCookie: h.set,
  deleteCookie: h.del,
  setResponseHeader: h.header,
}));
vi.mock("@/lib/radiant-admin.server", () => ({ supabaseAdmin: { rpc: h.rpc } }));
vi.mock("@/lib/otp.server", () => ({ callerIp: async () => "203.0.113.5" }));

import { portalCall, portalLogin, portalLogout } from "./client-portal.server";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
beforeEach(() => {
  vi.clearAllMocks();
  h.headers = { "sec-fetch-site": "same-origin" };
  h.cookie = undefined;
});

describe("client portal server", () => {
  it("sets a strict, HttpOnly, 12-hour cookie and gives the database only its hash", async () => {
    h.rpc.mockResolvedValue({ data: { status: "ok" }, error: null });
    expect(await portalLogin("6000000001", "12345678")).toEqual({ ok: true, data: null });
    const [name, token, options] = h.set.mock.calls[0]!;
    expect(name).toBe("__Host-radiant_client");
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(options).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/",
      maxAge: 43_200,
    });
    const [fn, args] = h.rpc.mock.calls[0]!;
    expect(fn).toBe("client_portal_login");
    expect(args).toEqual({
      _mobile: "6000000001",
      _code: "12345678",
      _ip: "203.0.113.5",
      _token_hash: sha(token),
    });
    expect(h.header).toHaveBeenCalledWith("Cache-Control", "no-store, private");
  });
  it("sets no cookie for a wrong code or a locked number", async () => {
    for (const status of ["wrong", "locked"]) {
      h.rpc.mockResolvedValue({ data: { status }, error: null });
      expect((await portalLogin("6000000001", "12345678")).ok).toBe(false);
    }
    expect(h.set).not.toHaveBeenCalled();
  });
  it("refuses another website before touching the database", async () => {
    h.headers = { "sec-fetch-site": "cross-site" };
    h.cookie = "t";
    for (const r of [
      await portalLogin("6000000001", "12345678"),
      await portalCall("client_portal_home"),
      await portalLogout(),
    ])
      expect(r.ok).toBe(false);
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("needs the cookie, and drops it once the session has ended", async () => {
    expect(await portalCall("client_portal_home")).toMatchObject({
      ok: false,
      reason: "signed_out",
    });
    expect(h.rpc).not.toHaveBeenCalled();
    h.cookie = "t";
    h.rpc.mockResolvedValue({ data: null, error: { message: "CLIENT_SIGNED_OUT", code: "28000" } });
    expect(await portalCall("client_portal_home")).toMatchObject({
      ok: false,
      reason: "signed_out",
    });
    expect(h.rpc).toHaveBeenCalledWith("client_portal_home", { _token_hash: sha("t") });
    expect(h.del).toHaveBeenCalledOnce();
  });
  it("hides server faults", async () => {
    h.cookie = "t";
    h.rpc.mockRejectedValue(new Error("secret key missing"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(JSON.stringify(await portalCall("client_portal_home"))).not.toContain("secret");
    quiet.mockRestore();
  });
});
