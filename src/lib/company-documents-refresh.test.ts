import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], template: "", person: {} as Record<string, unknown>, removed: 0 }));

vi.mock("@/integrations/supabase/client", () => {
  // Access rules: this person may add and change copies, and is refused (silently) when removing them.
  const from = (table: string) => {
    let action = "select", values: Record<string, unknown> = {}, id: string | null = null;
    const answer = () => {
      if (table === "company_document_templates") return { data: { id: "t1", doc_type: "id_card", version: 1, body: h.template }, error: null };
      if (table === "candidates") return { data: h.person, error: null };
      if (table !== "employee_signed_documents") return { data: null, error: null };
      if (action === "insert") {
        if (h.rows.length) return { data: null, error: new Error("duplicate key value") };
        h.rows.push({ id: "d1", ...values });
        return { data: null, error: null };
      }
      if (action === "update") { Object.assign(h.rows.find((r) => r.id === id)!, values); return { data: [{ id }], error: null }; }
      if (action === "delete") { h.removed += 1; return { data: null, error: null }; }
      return { data: h.rows[0] ?? null, error: null };
    };
    const q: Record<string, unknown> = {};
    for (const m of ["select", "neq", "is", "order", "limit", "in"]) q[m] = () => q;
    q.eq = (col: string, v: string) => { if (col === "id") id = v; return q; };
    q.insert = (v: Record<string, unknown>) => { action = "insert"; values = v; return q; };
    q.update = (v: Record<string, unknown>) => { action = "update"; values = v; return q; };
    q.delete = () => { action = "delete"; return q; };
    q.maybeSingle = async () => answer();
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok);
    return q;
  };
  return { supabase: { from } };
});

import { buildPlaceholderMap, ensureIdCardForCandidate, type CandidateForRender } from "./company-documents";

describe("ID card copy", () => {
  beforeEach(() => { h.rows = []; h.template = "<div>$employee_name $rank</div>"; h.person = { id: "p1", full_name: "Asha" }; });

  it("is replaced in place, so someone who may not delete can still refresh it", async () => {
    expect(await ensureIdCardForCandidate("p1")).toBe("created");
    expect(await ensureIdCardForCandidate("p1", { force: true })).toBe("exists");
    h.person = { id: "p1", full_name: "Asha Rao" };
    expect(await ensureIdCardForCandidate("p1", { force: true })).toBe("created");
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0].rendered_body).toContain("Asha Rao");
  });

  it("shows typed text as text", async () => {
    h.person = { id: "p1", full_name: '<img src=x onerror="alert(1)">' };
    await ensureIdCardForCandidate("p1");
    expect(h.rows[0].rendered_body).not.toContain("<img");
    const person = { full_name: "A", present_address1: "<b>12</b>", nominees: [], esic_family: [] } as unknown as CandidateForRender;
    expect(buildPlaceholderMap(person, true).employee_address).toBe("&lt;b&gt;12&lt;/b&gt;");
    expect(buildPlaceholderMap(person).employee_address).toBe("<b>12</b>");
  });
});
