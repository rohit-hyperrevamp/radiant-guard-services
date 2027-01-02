import { describe, expect, it } from "vitest";
import { changedFields } from "./changed-fields";

describe("a form saves only what was changed in it", () => {
  const opened = { name: "A", status: "active", city: "", docs: [{ id: 1, url: "x" }], n: 1 };
  it("an exit made while the form was open is not undone", () => {
    const now = { ...opened, status: "inactive" };
    expect(changedFields(opened, { ...opened, city: "Pune" }, now)).toEqual({ patch: { city: "Pune" }, clashes: [] });
  });
  it("key order, null and empty text are not changes", () => {
    expect(changedFields(opened, { ...opened, city: null, n: "1", docs: [{ url: "x", id: 1 }] }, opened).patch).toEqual({});
  });
  it("both changed the same field: stop", () => {
    expect(changedFields(opened, { ...opened, name: "B" }, { ...opened, name: "C" }).clashes).toEqual(["name"]);
    expect(changedFields(opened, { ...opened, name: "B" }, { ...opened, name: "B" })).toEqual({ patch: {}, clashes: [] });
  });
  it("clearing a field is a change", () => {
    expect(changedFields(opened, { ...opened, name: "" }, opened).patch).toEqual({ name: "" });
  });
});
