// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const me = vi.hoisted(() => ({
  roleKey: "security_guard" as string | null,
  isLoading: false,
  isSuperAdmin: false,
}));
vi.mock("@/lib/rbac", () => ({ useCurrentPermissions: () => me }));

import { DutyLanguageSwitch } from "@/components/duty/DutyLanguageSwitch";
import { LANG_KEY, readsDutyHindi, useDutyLanguage } from "./duty-language";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLElement;

const Line = () => <p>{useDutyLanguage().t("startDuty")}</p>;
const lines = () => Array.from(host.querySelectorAll("p"), (p) => p.textContent);
const show = () =>
  act(() =>
    root.render(
      <>
        <Line />
        <Line />
        <DutyLanguageSwitch />
      </>,
    ),
  );

beforeEach(() => {
  window.localStorage.clear();
  Object.assign(me, { roleKey: "security_guard", isLoading: false, isSuperAdmin: false });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("duty language", () => {
  it("is for guards and field officers; a blank role is field staff", () => {
    expect(["guard", "security_guard", "field_officer", null].every(readsDutyHindi)).toBe(true);
    expect(["hr", "finance", "leadership", "admin", "driver"].some(readsDutyHindi)).toBe(false);
  });

  it("starts in English and switches every open screen at once, in the choice My Training uses", () => {
    show();
    expect(lines()).toEqual(["Start duty", "Start duty"]);
    act(() => host.querySelector<HTMLButtonElement>('button[lang="hi"]')!.click());
    expect(lines()).toEqual(["ड्यूटी शुरू करें", "ड्यूटी शुरू करें"]);
    expect(LANG_KEY).toBe("radiant.training.lang");
    expect(window.localStorage.getItem(LANG_KEY)).toBe("hi");
  });

  it("stays English with no switch for office staff, even when Hindi is saved", () => {
    window.localStorage.setItem(LANG_KEY, "hi");
    me.roleKey = "hr";
    show();
    expect(lines()).toEqual(["Start duty", "Start duty"]);
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });

  it("does not guess while a blank role is still loading", () => {
    window.localStorage.setItem(LANG_KEY, "hi");
    Object.assign(me, { roleKey: null, isLoading: true });
    show();
    expect(lines()).toEqual(["Start duty", "Start duty"]);
  });
});
