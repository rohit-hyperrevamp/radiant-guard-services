import { describe, expect, it } from "vitest";
import { ringKindOf } from "./phone-ring";

const id = "0bfeb545-bd85-43bc-802d-7c07b185d506";
describe("what the phone rings for", () => {
  it("knows each kind from its link", () => {
    expect(["soon", "start", "end"].map((k) => ringKindOf(`/admin/dashboard?ring=${k}`))).toEqual(["soon", "start", "end"]);
    expect(ringKindOf(`/admin/dashboard?trip=${id}`)).toBe("trip");
    expect(ringKindOf(`/admin/dashboard?duty=${id}`)).toBe("duty");
    expect(ringKindOf(`/admin/tasks?task=${id}`)).toBe("task");
  });
  it("never rings for other links", () => {
    for (const l of [null, "", "/admin/tasks", "/admin/dashboard?ring=other", "/admin/dashboard?trip=1", `/admin/dashboard?presence=${id}`]) expect(ringKindOf(l)).toBeNull();
  });
});
