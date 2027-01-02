import { describe, expect, it } from "vitest";
import { boardCounts, boardView, clusterPeople, hoverPlace, isControlRoomHome, isOneSpot, isQuiet, startLabel, type BoardPerson, type MissingPerson } from "./control-room";

const p = (id: string, x: Partial<BoardPerson> = {}): BoardPerson => ({ id, name: `Person ${id}`, kind: "guard", on: true, date: "2026-12-31", in_at: "2026-12-31T02:00:00Z", lat: 18.5, lng: 73.8, ...x });
const rows = [p("1"), p("2", { kind: "field_officer", late: true }), p("3", { kind: "ops" }), p("4", { on: false }), p("5", { missed: 2, site: "Demo Mall" }), p("6", { on: false, missed: 1, late: true })];
const gone: MissingPerson[] = [{ id: "9", name: "Arun", kind: "guard", starts: "08:00", source: "usual", site: "Demo Mall" }];

describe("control room board", () => {
  it("counts only people on duty now", () => {
    expect(boardCounts(rows, gone)).toEqual({ all: 4, guard: 2, field_officer: 1, others: 1, missing: 1, late: 1, checks: 2 });
  });
  it("each tile shows exactly the people it counts", () => {
    const n = (f: Parameters<typeof boardView>[2]) => boardView(rows, gone, f, "");
    expect(n("all").people).toHaveLength(4);
    expect(n("all").missing).toHaveLength(0);
    expect(n("guard").people).toHaveLength(2);
    expect(n("others").people.map((x) => x.id)).toEqual(["3"]);
    expect(n("missing").missing).toHaveLength(1);
    expect(n("missing").people.map((x) => x.id)).toEqual(["2"]);
    expect(n("checks").people.map((x) => x.id)).toEqual(["5"]);
  });
  it("a search also finds people who ended duty or did not start", () => {
    const v = boardView(rows, gone, "all", "demo mall");
    expect(v.people.map((x) => x.id)).toEqual(["5"]);
    expect(v.missing).toHaveLength(1);
    expect(boardView(rows, gone, "all", "person 4").people).toHaveLength(1);
  });
});

it("the name you type comes before people who only share the role", () => {
  const list = [p("7", { name: "Amit Testwala", role: "Field Officer" }), p("8", { name: "Field Officer Test", role: "Field Officer" })];
  expect(boardView(list, [], "all", "Field Officer Test").people[0].id).toBe("8");
});

describe("clusters", () => {
  it("joins near people when zoomed out, takes them apart when zoomed in, loses nobody", () => {
    const many = Array.from({ length: 1500 }, (_, i) => p(String(i), { lat: 18 + (i % 40) * 0.02, lng: 73 + Math.floor(i / 40) * 0.02 }));
    const far = clusterPeople(many, 7);
    expect(far.length).toBeLessThan(40);
    expect(far.reduce((n, c) => n + c.members.length, 0)).toBe(1500);
    expect(clusterPeople(many, 16)).toHaveLength(1500);
  });
  it("skips people without a position", () => {
    expect(clusterPeople([p("1", { lat: undefined })], 10)).toHaveLength(0);
  });
  it("knows when everyone stands at one site", () => {
    expect(isOneSpot([p("1"), p("2")])).toBe(true);
    expect(isOneSpot([p("1"), p("2", { lat: 18.51 })])).toBe(false);
  });
});

it("start times read like a clock", () => {
  expect([startLabel("04:30"), startLabel("00:05"), startLabel("12:00"), startLabel("21:15"), startLabel(undefined)]).toEqual(["4:30 am", "12:05 am", "12:00 pm", "9:15 pm", ""]);
});

it("a quiet phone is flagged, a duty without live position is not", () => {
  const now = Date.parse("2026-12-31T04:00:00Z");
  expect(isQuiet({ kind: "guard", live: true, seen_at: "2026-12-31T03:30:00Z" }, now)).toBe(true);
  expect(isQuiet({ kind: "guard", live: true, seen_at: "2026-12-31T03:50:00Z" }, now)).toBe(false);
  expect(isQuiet({ kind: "guard", live: false, seen_at: "2026-12-31T01:00:00Z" }, now)).toBe(false);
});

describe("opens on the map", () => {
  const base = { isSuperAdmin: false, isFieldOfficer: false, isGuard: false, can: () => true, canExplicit: () => true };
  it("needs the switch and Radar; never for the Super Admin, field officers or guards", () => {
    expect(isControlRoomHome(base)).toBe(true);
    expect(isControlRoomHome({ ...base, canExplicit: () => false })).toBe(false);
    expect(isControlRoomHome({ ...base, can: () => false })).toBe(false);
    for (const k of ["isSuperAdmin", "isFieldOfficer", "isGuard"] as const) expect(isControlRoomHome({ ...base, [k]: true })).toBe(false);
  });
});

it("the list of a group stays inside the map, with the person beside it", () => {
  const map = { width: 1200, height: 640, group: true };
  expect(hoverPlace({ ...map, x: 600, y: 100 })).toMatchObject({ below: true, cardRight: true, maxHeight: 360 });
  const corner = hoverPlace({ ...map, x: 1190, y: 600 });
  expect(corner).toMatchObject({ below: false, left: 922, cardRight: false });
  for (const y of [20, 320, 620]) expect(hoverPlace({ ...map, x: 5, y }).maxHeight).toBeLessThanOrEqual(Math.max(y, 640 - y) - 26);
});
