import { describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn(async (_fn: string, _args: unknown) => { await new Promise((r) => setTimeout(r, 5)); return { data: "id", error: null }; }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, from: vi.fn(), storage: { from: vi.fn() } } }));
import { crmRpc } from "./crm";

describe("crmRpc", () => {
  it("sends a double click once, and sends again after it finished", async () => {
    expect(await Promise.all([crmRpc("crm_submit_for_approval", { _lead: "a" }), crmRpc("crm_submit_for_approval", { _lead: "a" })])).toEqual(["id", "id"]);
    expect(rpc).toHaveBeenCalledTimes(1);
    await Promise.all([crmRpc("crm_submit_for_approval", { _lead: "a" }), crmRpc("crm_submit_for_approval", { _lead: "b" })]);
    expect(rpc).toHaveBeenCalledTimes(3);
  });
});
