// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissExport, exportJobs } from "./export-progress";
import { pageElementHtml, escapeHtml, printDocument } from "./print-document";

type Printed = { html: string; title: string; pageTitle: string };
let printed: Printed[] = [];
let failPrint = false;

beforeEach(() => {
  printed = [];
  failPrint = false;
  document.title = "Radiant";
  const append = document.body.appendChild.bind(document.body);
  vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
    const out = append(node);
    if (node instanceof HTMLIFrameElement) {
      const win = node.contentWindow as Window;
      win.focus = () => {};
      win.print = () => {
        if (failPrint) throw new Error("Printer is off");
        const doc = node.contentDocument!;
        printed.push({ html: doc.body.innerHTML, title: doc.title, pageTitle: document.title });
        win.dispatchEvent(new Event("afterprint"));
      };
    }
    return out;
  });
});
afterEach(() => {
  exportJobs().forEach((j) => dismissExport(j.id));
  document.querySelectorAll("iframe").forEach((f) => f.remove());
  vi.restoreAllMocks();
});

const page = (title: string, body: string) =>
  `<!doctype html><html><head><title>${escapeHtml(title)}</title></head><body>${body}</body></html>`;

describe("printDocument", () => {
  it("prints the given page once, without a pop-up, with the progress card", async () => {
    const popUp = vi.spyOn(window, "open");
    expect(await printDocument("Invoice", () => page("INV/1", "<p>Sample</p>"))).toBe(true);
    expect(printed).toEqual([{ html: "<p>Sample</p>", title: "INV/1", pageTitle: "INV/1" }]);
    expect(popUp).not.toHaveBeenCalled();
    expect(exportJobs()[0]).toMatchObject({ title: "Invoice", kind: "print", status: "done" });
  });

  it("gives the page its own title back after printing", async () => {
    await printDocument("Invoice", () => page("INV/1", ""));
    expect(document.title).toBe("Radiant");
  });

  it("keeps markup in a title as plain text", async () => {
    await printDocument("Invoice", () => page('A & B </title><script>x</script> "1"', "<i>ok</i>"));
    expect(printed[0].title).toBe('A & B </title><script>x</script> "1"');
    expect(printed[0].html).toBe("<i>ok</i>");
  });

  it("shows no card and prints nothing when there is nothing to print", async () => {
    expect(await printDocument("Invoice", () => false)).toBe(false);
    expect(printed).toHaveLength(0);
    expect(exportJobs()).toHaveLength(0);
  });

  it("shows a failure on the card, restores the title and removes the frame", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    failPrint = true;
    expect(await printDocument("Invoice", () => page("INV/1", ""))).toBe(false);
    expect(exportJobs()[0]).toMatchObject({ status: "failed" });
    expect(exportJobs()[0].text).toContain("Printer is off");
    expect(document.title).toBe("Radiant");
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
  });
});

describe("every document print", () => {
  it.each([
    "src/components/TaxInvoiceSheet.tsx",
    "src/components/InvoicePreviewDialog.tsx",
    "src/routes/admin.inventory.purchase-orders.tsx",
    "src/routes/admin.inventory.transfers.tsx",
    "src/components/ComplianceBulkForms.tsx",
    "src/components/ComplianceTemplateEditor.tsx",
    "src/components/statutory/print-forms.ts",
    "src/lib/crm-proposal.ts",
    "src/lib/crm-rate-revision.ts",
  ])("%s goes through the shared helper", (file) => {
    const source = readFileSync(file, "utf8");
    expect(source).toMatch(/\b(printDocument|printHtml)\(/);
    expect(source).not.toMatch(/window\.open\(""|\.print\(\)/);
  });
});

describe("a part of the page as its own document", () => {
  it("leaves out empty deployment rows and prints on white paper of the chosen size", () => {
    const box = document.createElement("div");
    box.id = "sheet";
    box.innerHTML = "<table><tbody><tr><td>Sample Guard</td></tr><tr data-open-slot=''><td>Add deployment</td></tr></tbody></table>";
    const html = pageElementHtml(box, "Muster <1>", "A4 landscape");
    expect(html).toContain("Sample Guard");
    expect(html).not.toContain("Add deployment");
    expect(html).toContain("size: A4 landscape");
    expect(html).toContain("<title>Muster &lt;1&gt;</title>");
    expect(box.querySelectorAll("tr")).toHaveLength(2); // the page itself is untouched
  });
});
