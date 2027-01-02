/**
 * Phones with a large font size setting (owner 2-Jan-2027). The Android app draws every word larger by that setting (up to
 * 200%) but not the boxes around it, so buttons ran off the screen and over each other. App 1.8+ limits this itself; older
 * apps cannot be changed from here, so the page measures how much the phone enlarges and takes back what is above 115%.
 */
export const MAX_TEXT_ZOOM = 1.15;

/** What every font size is multiplied by: 1 = nothing to correct. */
export const textFit = (zoom: number): number =>
  Number.isFinite(zoom) && zoom > MAX_TEXT_ZOOM + 0.01 ? Math.round((MAX_TEXT_ZOOM / zoom) * 1000) / 1000 : 1;

/** Runs before the first drawing. The phone reports its enlarged size for a 100px letter. */
export const TEXT_FIT_BOOT = `(function(){try{var r=document.documentElement,d=document.createElement("i");d.style.cssText="position:absolute;visibility:hidden;font-size:100px";r.appendChild(d);var z=parseFloat(getComputedStyle(d).fontSize)/100;r.removeChild(d);if(z>${MAX_TEXT_ZOOM + 0.01})r.style.setProperty("--text-fit",String(Math.round(${MAX_TEXT_ZOOM}/z*1000)/1000));}catch(x){}})();`;

/** Sizes that follow their parent (em, %, inherit) are corrected there already. */
const FOLLOWS_PARENT = /^(inherit|initial|unset|revert|revert-layer|smaller|larger|0|[\d.]+(em|%))$/i;

/** Build step: every font size in the finished style files follows `--text-fit`. */
export function fitFontSizes(css: string): string {
  return css.replace(/(^|[{;\s])font-size:\s*([^;{}!]+?)\s*(!important)?(?=[;}])/g, (all, before: string, value: string, important?: string) =>
    FOLLOWS_PARENT.test(value) || value.includes("--text-fit") ? all : `${before}font-size:calc(${value}*var(--text-fit,1))${important ?? ""}`);
}
