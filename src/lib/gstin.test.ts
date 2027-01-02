import { describe, expect, it } from "vitest";
import { clientGstin } from "./gstin";

describe("GST number printed for a client", () => {
  const list = [{ gstin: "27AAAAA0000A1Z5", state_name: "Maharashtra" }, { gstin: "24AAAAA0000A1Z1", state_name: "Gujarat" }];
  it("uses the number of the bill's state, then the client's own, then any", () => {
    expect(clientGstin(list, " gujarat ", "29AAAAA0000A1Z9")).toBe("24AAAAA0000A1Z1");
    expect(clientGstin(list, "Karnataka", "29AAAAA0000A1Z9")).toBe("29AAAAA0000A1Z9");
    expect(clientGstin([], "Karnataka", "29AAAAA0000A1Z9")).toBe("29AAAAA0000A1Z9");
    expect(clientGstin(list, "Karnataka", "")).toBe("27AAAAA0000A1Z5");
    expect(clientGstin([], null, null)).toBe("");
  });
});
