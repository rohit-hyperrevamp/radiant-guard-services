import { describe, expect, it } from "vitest";
import { codesDiffer, isNameMismatch, namesClearlySame } from "./attendance-name-check";

describe("namesClearlySame", () => {
  it("accepts the same person written differently", () => {
    expect(namesClearlySame("Chavan Prashant", "Prashant Baburao Chavan")).toBe(true);
    expect(namesClearlySame("Sodha", "Sodha Mahendrasinh")).toBe(true);
    expect(namesClearlySame("MAHADEO SURVASE", "Mahadev Shrirang Survase")).toBe(true);
    expect(namesClearlySame("A A Durgappa", "Durgappa")).toBe(true);
  });
  it("flags a different person", () => {
    expect(namesClearlySame("Devendra Singh", "Devendra Kumar")).toBe(false);
    expect(namesClearlySame("Kora Srinath", "Kura Sinaiah")).toBe(false);
    expect(namesClearlySame("Madhavi Mahesh B", "Pavan Barade")).toBe(false);
  });
});

describe("isNameMismatch", () => {
  const base = { candidateId: "x", sheetCode: "50641", systemCode: "50641" };
  it("ID owner with another name is a mismatch", () => {
    expect(
      isNameMismatch({ ...base, sheetName: "Devendra Singh", systemName: "Devendra Kumar" }),
    ).toBe(true);
  });
  it("same name and ID is clean", () => {
    expect(
      isNameMismatch({ ...base, sheetName: "DEVENDRA KUMAR", systemName: "Devendra Kumar" }),
    ).toBe(false);
  });
  it("a name match carrying another ID is a mismatch", () => {
    expect(
      isNameMismatch({
        ...base,
        sheetCode: "49567",
        systemCode: "49687",
        sheetName: "Alpesh Singh",
        systemName: "Alpesh Singh",
      }),
    ).toBe(true);
    expect(codesDiffer("049687", "49687")).toBe(false);
  });
  it("no name written is not a mismatch", () => {
    expect(isNameMismatch({ ...base, sheetName: null, systemName: "Devendra Kumar" })).toBe(false);
  });
});
