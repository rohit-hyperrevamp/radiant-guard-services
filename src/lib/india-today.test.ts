import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { todayIST } from "./contract-renewals";

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name))
      : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );

describe("today is the India date", () => {
  it("is already the new day between midnight and 5:30 AM in India", () => {
    expect(todayIST(new Date("2026-12-24T19:00:00Z"))).toBe("2026-12-25");
    expect(todayIST(new Date("2026-12-24T18:00:00Z"))).toBe("2026-12-24");
  });
  it("no screen reads today from the UTC clock", () => {
    const wrong = files("src").filter((f) =>
      /new Date\(\)\.toISOString\(\)\.slice\(0, ?10\)/.test(readFileSync(f, "utf8")),
    );
    expect(wrong).toEqual([]);
  });
});
