import { describe, expect, it, vi } from "vitest";
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
import { sumTrackDays } from "./field-track-km";

describe("sumTrackDays", () => {
  it("adds each officer's own points per day, first and last point kept", () => {
    const p = (candidate_id: string, track_date: string, lat: number) => ({ candidate_id, track_date, lat, lng: 73 });
    const rows = sumTrackDays([p("a", "2026-12-01", 18), p("a", "2026-12-01", 18.01), p("a", "2026-12-01", 18.02), p("b", "2026-12-01", 20), p("a", "2026-12-02", 18.02)]);
    expect(rows.map((r) => [r.candidate_id, r.track_date, r.km.toFixed(2)])).toEqual([["a", "2026-12-01", "2.22"], ["b", "2026-12-01", "0.00"], ["a", "2026-12-02", "0.00"]]);
    expect(rows[0].last.lat).toBe(18.02);
  });
});
