import { runExport } from "@/lib/export-progress";
import { saveFile } from "@/lib/save-file";

export type PendingDocument = { id: string; file: File; title: string };

export function documentPath(parentId: string, title: string, filename: string) {
  const encode = (value: string) => encodeURIComponent(value).replace(/-/g, "%2D");
  return `${parentId}/${crypto.randomUUID()}--${encode(title.trim())}--${encode(filename)}`;
}

export function documentNames(path: string) {
  const leaf = path.split("/").pop() ?? "Document";
  const parts = leaf.split("--");
  if (parts.length >= 3) {
    try {
      return {
        title: decodeURIComponent(parts[1]),
        filename: decodeURIComponent(parts.slice(2).join("--")),
      };
    } catch {
      /* Legacy names remain readable. */
    }
  }
  const filename = leaf.replace(/^\d+-/, "");
  return { title: filename, filename };
}

/** Fetches a stored file and saves it, with the shared progress card (failures show there with Retry). */
export const downloadDocument = (url: string, filename: string) =>
  runExport({ title: filename }, async (progress) => {
    await progress.step("Downloading the file");
    const response = await fetch(url);
    if (!response.ok) throw new Error("Could not download document. Please try again.");
    await saveFile(await response.blob(), filename);
  });
