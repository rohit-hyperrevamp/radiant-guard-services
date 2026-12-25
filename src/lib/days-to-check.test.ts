import { describe, expect, it } from "vitest";
import { daysToCheck } from "./days-to-check";

const d = (date: string, p: object = {}) => ({ date, status: "present", missed_logout: false, check_in_at: "x", check_out_at: "y", ...p });

describe("days to check", () => {
  it("lists duty not ended and duty done but not counted, newest first", () => {
    const got = daysToCheck([d("2026-12-02", { status: "absent" }), d("2026-12-04", { status: "absent", missed_logout: true, check_out_at: null }), d("2026-12-03")], "2026-12-10");
    expect(got.map((x) => [x.day.date, x.why])).toEqual([["2026-12-04", "not_ended"], ["2026-12-02", "not_counted"]]);
  });
  it("leaves out today, running night duty, leave and days already put right", () => {
    expect(
      daysToCheck(
        [
          d("2026-12-10", { status: "not_marked" }),
          d("2026-12-09", { status: "on_duty", missed_logout: true, check_out_at: null }),
          d("2026-12-08", { status: "leave" }),
          d("2026-12-07", { missed_logout: true, check_out_at: null }),
          d("2026-12-06", { status: "absent", check_in_at: null, check_out_at: null }),
        ],
        "2026-12-10",
      ),
    ).toEqual([]);
  });
});
