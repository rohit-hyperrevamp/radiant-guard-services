/**
 * Where pdf.js finds its decoders, fonts and character maps (copied from pdfjs-dist into
 * public/pdfjs, same version — test `pdfjs-assets`). Without them pdf.js 5 silently skips
 * scanned black-and-white images (JBIG2 / CCITT / JPEG 2000), so office scans show only their
 * stamps and signatures with every line of text missing. Pass to every getDocument call.
 */
export const PDFJS_ASSETS = {
  wasmUrl: "/pdfjs/wasm/",
  iccUrl: "/pdfjs/iccs/",
  standardFontDataUrl: "/pdfjs/standard_fonts/",
  cMapUrl: "/pdfjs/cmaps/",
  cMapPacked: true,
} as const;

/** Longest side, in pixels, a page is drawn at for on-screen viewing (sharp when zoomed). */
export const PDF_VIEW_LONG_SIDE = 3000;
