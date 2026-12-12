import { digitalAnswerLayout, digitalFieldLines, digitalKey, type DigitalPage } from './compliance-digital';
import { ANSWER_FONT } from './compliance-autofill';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ink = (rgb: number[] | null) => rgb ? `rgb(${rgb.map(c => Math.round(c * 255)).join(',')})` : 'none';
const textInk = (n: number) => `rgb(${n >> 16 & 255},${n >> 8 & 255},${n & 255})`;
type Measure = (text: string, size: number) => number;

/**
 * Print-ready SVG for one page of a digital form, drawn exactly like the on-screen editor
 * (ComplianceTemplateEditor) minus the selection boxes: white paper, black answers.
 * Used for bulk generation, where one form is filled for many employees at once.
 */
export function digitalSheetSvg(page: DigitalPage, pageIndex: number, values: Record<string, string>, measure?: Measure): string {
  const p = page;
  const out: string[] = [`<svg class="compliance-digital-sheet" xmlns="http://www.w3.org/2000/svg" width="${p.width}" height="${p.height}" viewBox="0 0 ${p.width} ${p.height}">`, `<rect width="${p.width}" height="${p.height}" fill="white"/>`];
  if (p.sourceArtwork) out.push(`<g>${p.sourceArtwork}</g>`);
  else for (const path of p.paths) out.push(`<path d="${esc(path.d)}" stroke="${ink(path.stroke)}" fill="${ink(path.fill)}" stroke-width="${path.width ?? .5}"/>`);
  for (const t of p.texts) {
    const value = values[digitalKey(pageIndex, t.id)] ?? t.text;
    const unchanged = value === t.text;
    const [x, y, x1, y1] = t.box;
    if (unchanged) {
      if (t.sourceMarkup) { out.push(`<g>${t.sourceMarkup}</g>`); continue; }
      if (t.outlined) continue;
      const angle = t.direction ? Math.atan2(t.direction[1], t.direction[0]) * 180 / Math.PI : 0;
      out.push(`<text x="${t.origin[0]}" y="${t.origin[1]}"${angle ? ` transform="rotate(${angle} ${t.origin[0]} ${t.origin[1]})"` : ''} font-size="${t.size}" font-family="${esc(t.family)}" font-weight="${t.bold ? 700 : 400}" font-style="${t.italic ? 'italic' : 'normal'}" fill="${textInk(t.color)}">${esc(value)}</text>`);
      continue;
    }
    const fitted = digitalFieldLines(value, t.box, t.size, measure);
    out.push(`<rect x="${x}" y="${y}" width="${x1 - x}" height="${y1 - y}" fill="white"/>`);
    out.push(`<text x="${x}" y="${y + fitted.size}" font-size="${fitted.size}" font-family="${esc(t.family)}" font-weight="${t.bold ? 700 : 400}" fill="${textInk(t.color)}">${fitted.lines.map((line, n) => `<tspan x="${x}" dy="${n ? fitted.size * 1.15 : 0}">${esc(line)}</tspan>`).join('')}</text>`);
  }
  for (const f of p.fields) {
    const value = values[digitalKey(pageIndex, f.id)] ?? '';
    if (!value) continue;
    const [x, y, x1, y1] = f.box;
    if (f.placeholder) out.push(`<rect x="${x}" y="${y}" width="${x1 - x}" height="${y1 - y}" fill="white"/><line x1="${x}" x2="${x1}" y1="${y1}" y2="${y1}" stroke="black" stroke-width=".5" stroke-dasharray="1 2"/>`);
    const fitted = digitalAnswerLayout(value, f.box, f.size, measure);
    out.push(`<text x="${fitted.x}" y="${fitted.baseline}" font-family="${ANSWER_FONT}" font-size="${fitted.size}" fill="black">${fitted.lines.map((line, n) => `<tspan x="${x}" dy="${n ? fitted.size * 1.15 : 0}">${esc(line)}</tspan>`).join('')}</text>`);
  }
  out.push('</svg>');
  return out.join('');
}

/** A page with nothing printed on it (some supplied originals end with an empty sheet): skipped in bulk output. */
export function isBlankDigitalPage(page: DigitalPage): boolean {
  if (page.texts.length || page.fields.length || page.paths.length) return false;
  // Artwork that is only its clip definition and an empty group draws nothing.
  return !(page.sourceArtwork ?? '').replace(/<defs[\s\S]*?<\/defs>/g, '').replace(/<g[^>]*>\s*<\/g>/g, '').trim();
}
