/**
 * One way to hand a finished file to the person: a normal download in the browser, the
 * "Save or share" sheet in the phone app (a web download does nothing inside the app).
 */
export async function saveFile(blob: Blob, filename: string): Promise<void> {
  const native =
    typeof window !== "undefined" &&
    Boolean(
      (
        window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }
      ).Capacitor?.isNativePlatform?.(),
    );
  if (native) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"),
      import("@capacitor/share"),
    ]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    const result = await Filesystem.writeFile({
      // A "/" in a name would be read as a folder.
      path: filename.replace(/[\\/]+/g, "-"),
      data: btoa(binary),
      directory: Directory.Cache,
      recursive: true,
    });
    try {
      await Share.share({ title: filename, url: result.uri, dialogTitle: "Save or share file" });
    } catch (e) {
      // Closing the share sheet is a choice, not a failure.
      if (!/cancel/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Save a SheetJS workbook (either the plain or the styled build) through `saveFile`. */
export async function saveWorkbook<WB>(
  xlsx: { write: (wb: WB, opts: { type: "array"; bookType: "xlsx" }) => unknown },
  wb: WB,
  filename: string,
): Promise<void> {
  const bytes = xlsx.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  await saveFile(new Blob([bytes], { type: XLSX_MIME }), filename);
}
