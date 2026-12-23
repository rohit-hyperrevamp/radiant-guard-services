import { describe, expect, it } from "vitest";
import { collectionGuards, isExitWaitingFor } from "./collection-list";

const pending = (id: string, fo: string) => ({ id, offboarding_details: { collection_status: "pending", pending_collection_fo_id: fo } });

describe("collectionGuards", () => {
  it("lists guards holding stock", () => {
    expect(collectionGuards([{ id: "a" }, { id: "b" }], (id) => id === "a", "fo").map((g) => g.id)).toEqual(["a"]);
  });
  it("keeps an exit waiting for this officer even with nothing left to collect", () => {
    expect(collectionGuards([pending("a", "fo"), pending("b", "other")], () => false, "fo").map((g) => g.id)).toEqual(["a"]);
  });
  it("does not treat a finished collection as waiting", () => {
    expect(isExitWaitingFor({ id: "a", offboarding_details: { collection_status: "completed", pending_collection_fo_id: "fo" } }, "fo")).toBe(false);
  });
});
