// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Cake } from "lucide-react";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, search, ...rest }: { to: string; search?: Record<string, unknown>; children?: ReactNode }) => <a href={to} data-search={search ? JSON.stringify(search) : undefined} {...rest}>{children}</a>,
}));
vi.mock("@/lib/rbac", () => ({ useCurrentPermissions: () => ({ can: () => true, roleKey: "guard", isLoading: false, isSuperAdmin: false }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) } },
}));

vi.mock("@/lib/supabase-ready", () => ({ useHasSupabaseSession: () => false }));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ShiftStartScreen } from "@/components/celebration/Celebrations";
import { TeamOverview } from "@/components/dashboard/TeamOverview";
import { AttendanceDayTable } from "@/components/AttendanceMonth";
import { FieldShortcuts } from "@/components/field/FieldShortcuts";
import { PhoneFold } from "@/components/mobile/PhoneFold";
import { useJumpToRegister } from "@/components/mobile/use-jump";
import { saveLang } from "@/lib/duty-language";

let root: Root;
let host: HTMLDivElement;
let width = 360;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  window.matchMedia = ((query: string) => {
    const min = /min-width: (\d+)px/.exec(query);
    const max = /max-width: (\d+)px/.exec(query);
    const matches = (min ? width >= Number(min[1]) : true) && (max ? width <= Number(max[1]) : true) && (!!min || !!max);
    return { matches, media: query, addEventListener: () => {}, removeEventListener: () => {} };
  }) as never;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  act(() => saveLang("en"));
  width = 360;
});
const show = (ui: ReactNode) => act(() => root.render(ui));

describe("cards folded away on phones", () => {
  const Inside = vi.fn(() => <p>Birthday list</p>);
  const fold = <PhoneFold id="people" title="People" icon={Cake}><Inside /></PhoneFold>;

  it("starts closed, never mounts what is inside, and remembers the choice", () => {
    show(fold);
    const button = host.querySelector("button")!;
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(Inside).not.toHaveBeenCalled();
    act(() => button.click());
    expect(host.textContent).toContain("Birthday list");
    act(() => root.unmount());
    root = createRoot(host);
    show(fold);
    expect(host.textContent).toContain("Birthday list");
  });

  it("shows the cards as they are on wider screens and where folding is off", () => {
    width = 820;
    show(fold);
    expect(host.querySelector("button")).toBeNull();
    expect(host.textContent).toBe("Birthday list");
    width = 360;
    show(<PhoneFold id="x" title="X" icon={Cake} enabled={false}><p>Costs</p></PhoneFold>);
    expect(host.textContent).toBe("Costs");
  });
});

describe("My attendance on a phone", () => {
  const day = { date: "2026-12-04", status: "absent", check_in_at: null, check_out_at: null, hours: null, ot_hours: 0, late: false, missed_logout: false };

  it("hides the wide table by its wrapper (the phone rules force `display: block` on the table itself)", () => {
    show(<AttendanceDayTable days={[day] as never} onOpen={() => {}} />);
    const table = host.querySelector("table")!;
    expect(table.className).not.toContain("hidden");
    expect(table.parentElement!.className).toContain("max-sm:hidden");
  });

  it("reads in Hindi for a guard who chose Hindi", () => {
    act(() => saveLang("hi"));
    show(<AttendanceDayTable days={[day] as never} onOpen={() => {}} />);
    expect(host.querySelector("ul")!.textContent).toContain("गैरहाज़िर");
    expect(host.querySelector("ul")!.textContent).not.toContain("No hours");
  });
});

describe("field officer shortcuts", () => {
  it("always fills two rows of three, with or without the right to add employees", () => {
    const onSend = vi.fn();
    for (const canAddEmployee of [true, false]) {
      show(<FieldShortcuts canAddEmployee={canAddEmployee} onSend={onSend} onTravel={() => {}} />);
      expect(host.querySelectorAll("nav > *")).toHaveLength(6);
      expect(host.textContent!.includes("Add employee")).toBe(canAddEmployee);
    }
    act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === "Send to a site")!.click());
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});

describe("a home card lands on its list", () => {
  const Page = ({ link, ready }: { link: boolean; ready: boolean }) => {
    useJumpToRegister(link, ready);
    return <section data-m3-register />;
  };
  const frames = () => act(() => new Promise<void>((r) => setTimeout(r, 80)));

  it("scrolls once when the list is ready; not on a normal visit, a computer, or after the person scrolls", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    show(<Page link ready={false} />);
    await frames();
    expect(scrollTo).not.toHaveBeenCalled();
    show(<Page link ready />);
    await frames();
    // The page drops the link's marker from the address; the jump has already been decided.
    show(<Page link={false} ready />);
    await frames();
    expect(scrollTo).toHaveBeenCalledTimes(1);

    const again = async (ui: ReactNode, touch = false) => {
      scrollTo.mockClear();
      act(() => root.unmount());
      root = createRoot(host);
      show(ui);
      if (touch) window.dispatchEvent(new Event("touchmove"));
      await frames();
      return scrollTo.mock.calls.length;
    };
    expect(await again(<Page link={false} ready />)).toBe(0);
    expect(await again(<Page link ready />, true)).toBe(0);
    width = 1440;
    expect(await again(<Page link ready />)).toBe(0);
    scrollTo.mockRestore();
  });
});

describe("I can't come today, from the attendance card", () => {
  it("opens on the reason and cannot be sent without one", () => {
    const props = { firstName: "Asha", start: null, unitName: null, minutesLate: null, loggingIn: false, onLater: () => {}, onLogIn: () => {} };
    show(<QueryClientProvider client={new QueryClient()}><ShiftStartScreen {...props} askReason /></QueryClientProvider>);
    expect(document.body.textContent).toContain("Why can't you come today?");
    const send = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Send")!;
    expect(send.disabled).toBe(true);
  });
});

describe("work status on the HR and finance home", () => {
  it("opens the register already filtered to the stage that was tapped, in the same month and window", () => {
    const stages = {
      sheet: { total: 9, open: 1, draft: 1, pending: 2, approved: 3, processed: 1, rejected: 1 },
      run: { total: 9, open: 1, draft: 1, pending: 2, approved: 3, processed: 2, rejected: 0 },
      invoice: { total: 9, open: 1, draft: 1, pending: 2, approved: 3, processed: 2, rejected: 0 },
    };
    show(
      <QueryClientProvider client={new QueryClient()}>
        <TeamOverview team="hr" stages={stages as never} period={{ window: "w1", month: 11, year: 2026 }} />
      </QueryClientProvider>,
    );
    const links = [...host.querySelectorAll("a[data-search]")].map((a) => [a.getAttribute("href"), JSON.parse(a.getAttribute("data-search")!)]);
    expect(links).toContainEqual(["/admin/attendance", { dashboard: true, window: "w1", month: 11, year: 2026, status: "submitted" }]);
    expect(links).toContainEqual(["/admin/payroll", { dashboard: true, window: "w1", month: 11, year: 2026, status: "ready" }]);
  });
});
