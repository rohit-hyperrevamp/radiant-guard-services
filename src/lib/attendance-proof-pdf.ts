import {
  downloadBytes,
  exportTimestamp,
  writePdf,
  type ExportRequestPayload,
} from "@/lib/csv-export";
import { boundExportProgress, type ExportProgress } from "@/lib/export-progress";

export type ProofFile = { name: string; mime: string; bytes: ArrayBuffer };

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 24;
const LABEL_H = 22;

/** Any browser-decodable image (webp, gif, jfif…) re-encoded as JPEG for embedding. */
async function toJpegBytes(bytes: ArrayBuffer, mime: string): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("unreadable image"));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.92));
    if (!blob) throw new Error("unreadable image");
    return blob.arrayBuffer();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * One PDF: the filled attendance (same table as the standard PDF export) followed by every proof
 * sheet attached to the period — PDF pages copied as they are, photos placed one per page, each
 * page labelled "Proof attendance". Spreadsheet proofs cannot be drawn and get a note page.
 */
export async function downloadAttendanceWithProof(params: {
  payload: ExportRequestPayload;
  proofs: ProofFile[];
  filename: string;
  /** Defaults to the progress card the export chooser opened for these rows. */
  progress?: ExportProgress;
}) {
  const progress = params.progress ?? boundExportProgress(params.payload.rows);
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const musterBytes = (await writePdf(params.payload, {
    returnBytes: true,
    progress,
  })) as ArrayBuffer;
  const out = await PDFDocument.create();
  const muster = await PDFDocument.load(musterBytes);
  for (const page of await out.copyPages(muster, muster.getPageIndices())) out.addPage(page);
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);

  const label = (page: ReturnType<typeof out.addPage>, text: string) => {
    const { width, height } = page.getSize();
    page.drawRectangle({
      x: 0,
      y: height - LABEL_H,
      width,
      height: LABEL_H,
      color: rgb(1, 1, 1),
      opacity: 0.85,
    });
    page.drawText("PROOF ATTENDANCE", {
      x: MARGIN,
      y: height - 15,
      size: 9,
      font: bold,
      color: rgb(0.75, 0.1, 0.15),
    });
    page.drawText(text, {
      x: MARGIN + 104,
      y: height - 15,
      size: 9,
      font,
      color: rgb(0.2, 0.2, 0.25),
      maxWidth: width - MARGIN * 2 - 104,
    });
  };
  const notePage = (lines: string[]) => {
    const page = out.addPage([A4.w, A4.h]);
    page.drawText("PROOF ATTENDANCE", {
      x: MARGIN * 2,
      y: A4.h - 80,
      size: 14,
      font: bold,
      color: rgb(0.75, 0.1, 0.15),
    });
    lines.forEach((l, i) =>
      page.drawText(l, {
        x: MARGIN * 2,
        y: A4.h - 110 - i * 18,
        size: 11,
        font,
        color: rgb(0.2, 0.2, 0.25),
        maxWidth: A4.w - MARGIN * 4,
      }),
    );
  };

  if (!params.proofs.length) notePage(["No proof attendance sheet is attached for this period."]);
  for (const [i, proof] of params.proofs.entries()) {
    await progress?.step("Adding attendance sheets", { done: i, total: params.proofs.length });
    const isPdf = /pdf/i.test(proof.mime) || /\.pdf$/i.test(proof.name);
    const isImage =
      /^image\//i.test(proof.mime) || /\.(jpe?g|jfif|png|webp|gif)$/i.test(proof.name);
    try {
      if (isPdf) {
        const src = await PDFDocument.load(proof.bytes, { ignoreEncryption: true });
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach((p, i) => {
          out.addPage(p);
          label(p, `${proof.name}${pages.length > 1 ? ` · page ${i + 1} of ${pages.length}` : ""}`);
        });
      } else if (isImage) {
        const img =
          /png/i.test(proof.mime) || /\.png$/i.test(proof.name)
            ? await out.embedPng(proof.bytes)
            : /jpe?g|jfif/i.test(proof.mime) || /\.(jpe?g|jfif)$/i.test(proof.name)
              ? await out.embedJpg(proof.bytes)
              : await out.embedJpg(await toJpegBytes(proof.bytes, proof.mime));
        const landscape = img.width > img.height;
        const [pw, ph] = landscape ? [A4.h, A4.w] : [A4.w, A4.h];
        const page = out.addPage([pw, ph]);
        const boxW = pw - MARGIN * 2;
        const boxH = ph - MARGIN * 2 - LABEL_H;
        const k = Math.min(boxW / img.width, boxH / img.height);
        const w = img.width * k;
        const h = img.height * k;
        page.drawImage(img, { x: (pw - w) / 2, y: MARGIN + (boxH - h) / 2, width: w, height: h });
        label(page, proof.name);
      } else {
        notePage([
          `${proof.name} is a spreadsheet and cannot be drawn in a PDF.`,
          "Open it from Attendance card > View attendance.",
        ]);
      }
    } catch {
      notePage([
        `${proof.name} could not be added to this PDF.`,
        "Open it from Attendance card > View attendance.",
      ]);
    }
  }
  await progress?.step("Saving the file");
  const bytes = await out.save();
  await downloadBytes(
    bytes,
    `${params.filename.replace(/\.pdf$/i, "")}-${exportTimestamp()}.pdf`,
    "application/pdf",
  );
}
