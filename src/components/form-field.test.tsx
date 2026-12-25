// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/RecordViewButton", () => ({ RecordViewButton: () => null }));
import { FormField, FormToggle, useFormErrors } from "./FormField";
import { FormFooter } from "./FormFooter";
import { MasterFormDialog } from "./MasterFormDialog";
import { SearchSelect } from "./SearchSelect";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Textarea } from "./ui/textarea";

let root: Root, host: HTMLDivElement;
const mount = (el: React.ReactNode) => act(async () => root.render(el));
const q = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text)!;
const click = (el: HTMLElement) => act(async () => { el.click(); });
const type = (el: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  HTMLElement.prototype.scrollTo = vi.fn() as never;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.hasPointerCapture ??= () => false;
  globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const list = (
  <Select><SelectTrigger><SelectValue placeholder="Pick" /></SelectTrigger><SelectContent><SelectItem value="a">A</SelectItem></SelectContent></Select>
);

describe("FormField", () => {
  it.each([
    ["text", <Input key="c" />, "input"],
    ["date", <Input key="c" type="date" />, "button"],
    ["number", <Input key="c" type="number" />, "input"],
    ["format", <Input key="c" format="pan" value="" onChange={() => {}} />, "input"],
    ["long text", <Textarea key="c" />, "textarea"],
    ["list", list, "button"],
    ["search list", <SearchSelect key="c" value="" onChange={() => {}} options={[]} />, "button"],
  ])("the label names the %s control, and the error and hint describe it", async (_n, control, tag) => {
    await mount(<FormField label="City" required hint="Where the site is" error="Enter the city">{control}</FormField>);
    const label = q<HTMLLabelElement>("label");
    const own = document.getElementById(label.htmlFor)!;
    expect(own.tagName.toLowerCase()).toBe(tag);
    expect(own.getAttribute("aria-invalid")).toBe("true");
    const described = own.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent);
    expect(described).toEqual(["Enter the city", "Where the site is"]);
    expect(label.textContent).toBe("City* required");
    expect(q(".modern-form-field").getAttribute("role")).toBeNull();
  });

  it("a click on the label opens a list", async () => {
    await mount(<FormField label="City">{list}</FormField>);
    await click(q("label"));
    expect(q("[data-slot=select-trigger]").getAttribute("aria-expanded")).toBe("true");
  });

  it("two controls never share an id, and the next one takes the label when the first goes", async () => {
    let swap = () => {};
    function Two() {
      const [first, setFirst] = useState(true);
      swap = () => setFirst(false);
      return <FormField label="Amount">{first && <Input data-t="1" />}<Input data-t="2" /></FormField>;
    }
    await mount(<Two />);
    expect(q("[data-t='1']").id).toBe(q<HTMLLabelElement>("label").htmlFor);
    expect(q("[data-t='2']").id).toBe("");
    await act(async () => swap());
    expect(q("[data-t='2']").id).toBe(q<HTMLLabelElement>("label").htmlFor);
  });

  it("a picker with its own button is named as a group and focused by the label", async () => {
    await mount(<FormField label="Head"><button type="button">Pick a person</button></FormField>);
    const group = q("[role=group]");
    expect(document.getElementById(group.getAttribute("aria-labelledby")!)!.textContent).toBe("Head");
    await click(q("label"));
    expect(document.activeElement).toBe(button("Pick a person"));
  });

  it("a control's own id wins", async () => {
    await mount(<FormField label="City"><Input id="city" /></FormField>);
    expect(q<HTMLLabelElement>("label").htmlFor).toBe("city");
  });

  it("the words of an on/off row switch it", async () => {
    const change = vi.fn();
    await mount(<FormToggle label="Enabled" checked={false} onChange={change} />);
    await click(q("label"));
    expect(change).toHaveBeenCalledWith(true);
  });
});

describe("FormFooter", () => {
  it("says why the main button is off, then Cancel, then the button", async () => {
    await mount(<FormFooter onCancel={() => {}} onSubmit={() => {}} submitLabel="Add trip" disabledReason="Choose a driver first" />);
    expect(q("[data-slot=dialog-footer]").textContent).toBe("Choose a driver firstCancelAdd trip");
    expect(button("Add trip").disabled).toBe(true);
  });
});

describe("MasterFormDialog", () => {
  const save = vi.fn(async (): Promise<string | null> => null);
  const form = (editing = false) => (
    <MasterFormDialog
      open onOpenChange={() => {}} noun="fruit" editing={editing} description="Fruit list"
      initial={editing ? { name: "Apple", code: "a", enabled: false } : { name: "", code: "", enabled: true }}
      name={{ placeholder: "e.g. Apple" }} code={{ follow: (n) => n.toLowerCase() }} onSubmit={save}
    />
  );
  beforeEach(() => save.mockReset().mockResolvedValue(null));

  it("shows every missing field under itself and saves nothing", async () => {
    await mount(form());
    await click(button("Add fruit"));
    expect(document.body.textContent).toContain("Enter the name");
    expect(document.body.textContent).toContain("Enter the code");
    expect(save).not.toHaveBeenCalled();
  });
  it("fills the code from the name while adding, and saves both", async () => {
    await mount(form());
    await type(q("input[placeholder='e.g. Apple']"), "Mango");
    await click(button("Add fruit"));
    expect(save).toHaveBeenCalledWith({ name: "Mango", code: "mango", enabled: true });
  });
  it("editing keeps the code and says Save changes; a refusal stays on screen", async () => {
    save.mockResolvedValue("That name is taken");
    await mount(form(true));
    await type(q("input[placeholder='e.g. Apple']"), "Mango");
    await click(button("Save changes"));
    expect(save).toHaveBeenCalledWith({ name: "Mango", code: "a", enabled: false });
    expect(q("[role=alert]").textContent).toBe("That name is taken");
  });
});

describe("useFormErrors", () => {
  it("shows every error after the first try, then drops each as its field is right", async () => {
    const saved = vi.fn();
    let setName: (v: string) => void = () => {};
    function Form() {
      const [name, set] = useState("");
      setName = set;
      const form = useFormErrors({ name: !name && "Enter the name", date: "Choose the date" });
      return (
        <>
          <FormField label="Name" required error={form.errors.name}><Input defaultValue="" /></FormField>
          <FormField label="Date" required error={form.errors.date}><Input defaultValue="" /></FormField>
          <button type="button" onClick={() => form.check() && saved()}>Go</button>
        </>
      );
    }
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<Form />));
    expect(host.textContent).not.toContain("Enter the name");
    await act(async () => host.querySelector("button")!.click());
    expect(host.querySelectorAll("[data-field-error]")).toHaveLength(2);
    expect(saved).not.toHaveBeenCalled();
    await act(async () => setName("Test"));
    expect(host.textContent).not.toContain("Enter the name");
    expect(host.textContent).toContain("Choose the date");
    await act(async () => root.unmount());
    host.remove();
  });
});
