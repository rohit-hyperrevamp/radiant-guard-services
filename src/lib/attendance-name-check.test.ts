import { describe, expect, it } from "vitest";
import { codesDiffer, isNameMismatch, namesClearlySame } from "./attendance-name-check";

describe("namesClearlySame", () => {
  it("accepts the same person written differently", () => {
    expect(namesClearlySame("Chavan Prashant", "Prashant Baburao Chavan")).toBe(true);
    expect(namesClearlySame("Sodha", "Sodha Mahendrasinh")).toBe(true);
    expect(namesClearlySame("MAHADEO SURVASE", "Mahadev Shrirang Survase")).toBe(true);
    expect(namesClearlySame("A A Durgappa", "Durgappa")).toBe(true);
    expect(namesClearlySame("Barat Parag Kumar", "BAROT PARAGKUMAR")).toBe(true);
    expect(namesClearlySame("Dhaeraj Singh", "Dheeraj Singh")).toBe(true);
    expect(namesClearlySame("Anoop Bhai", "Anoop Kumar")).toBe(true);
    expect(namesClearlySame("Sodha Narpat Sinh C", "Narpatsinh Chamansinh Sodha")).toBe(true);
    expect(namesClearlySame("M. Ganeshwar", "M Gnaneshwar")).toBe(true);
    expect(namesClearlySame("Shivappa Durgappa Bhajantri", "Shivappa Duragappa Bhajantri")).toBe(
      true,
    );
  });
  it("accepts common spellings of the same Indian name", () => {
    expect(namesClearlySame("Deepak Testwar", "Dipak Sample Testwar")).toBe(true);
    expect(namesClearlySame("Sujit Samplekar", "Sujeet Samplekar")).toBe(true);
    expect(namesClearlySame("Demo Ade", "Demo Middle Aade")).toBe(true);
    expect(namesClearlySame("Sample gaykawad", "Sample Middle Gaikwad")).toBe(true);
    expect(namesClearlySame("Shiva kumar Testwar", "ShivKumar Testwar")).toBe(true);
    expect(namesClearlySame("T. Sashi Kumar", "Testa Sasikumar")).toBe(true);
  });
  it("flags names that only begin alike", () => {
    expect(namesClearlySame("Rajesh Singh", "Rajendra Singh")).toBe(false);
    expect(namesClearlySame("Sanjay Kumar", "Sanjeev Kumar")).toBe(false);
    expect(namesClearlySame("Lakshay", "Lakshman")).toBe(false);
    expect(namesClearlySame("Lakshay", "Vijay")).toBe(false);
  });
  it("flags a different person", () => {
    expect(namesClearlySame("Devendra Singh", "Devendra Kumar")).toBe(false);
    expect(namesClearlySame("Kora Srinath", "Kura Sinaiah")).toBe(false);
    expect(namesClearlySame("Madhavi Mahesh B", "Pavan Barade")).toBe(false);
    expect(namesClearlySame("Vinay Kumar", "Vinay Yadav")).toBe(false);
    expect(namesClearlySame("Ramsujan Yadav", "Ramnarayan Yadav")).toBe(false);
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
