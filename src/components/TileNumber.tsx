import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { rollIfPlain } from "@/components/viz/RollingNumber";

/** Fit the complete value to the space remaining beside icons and labels. */
export function TileNumber({
  children,
  className,
  variant = "number",
  after,
}: {
  children: ReactNode;
  /** Sits right after the text and is measured with it (the small "i" of a tile). */
  after?: ReactNode;
  className?: string;
  variant?: "number" | "label";
}) {
  const container = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = container.current;
    const content = text.current;
    if (!box || !content) return;
    let active = true;
    const fit = () => {
      if (!active || box.clientWidth === 0) return;
      const base = parseFloat(getComputedStyle(box).fontSize);
      content.style.setProperty("font-size", `${base}px`, "important");
      content.style.whiteSpace = "";
      content.style.width = "";
      const natural = content.getBoundingClientRect().width;
      // A label is read: below 11px it goes onto two lines instead of shrinking (when its words fit).
      if (variant === "label" && natural > box.clientWidth && (base * box.clientWidth) / natural < 11) {
        content.style.setProperty("font-size", `${Math.min(base, 11)}px`, "important");
        content.style.whiteSpace = "normal";
        content.style.width = "100%";
        if (content.scrollWidth <= box.clientWidth) return;
        content.style.setProperty("font-size", `${base}px`, "important");
        content.style.whiteSpace = "";
        content.style.width = "";
      }
      if (natural > box.clientWidth)
        content.style.setProperty(
          "font-size",
          `${(base * (box.clientWidth - 1)) / natural}px`,
          "important",
        );
    };
    fit();
    let lastWidth = box.clientWidth;
    const observer = new ResizeObserver(() => {
      if (lastWidth !== box.clientWidth) {
        lastWidth = box.clientWidth;
        fit();
      }
    });
    observer.observe(box);
    window.addEventListener("resize", fit);
    document.fonts.ready.then(fit);
    return () => {
      active = false;
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [children, variant]);
  return (
    <span
      ref={container}
      data-tile-number={variant === "number" ? "" : undefined}
      data-tile-label={variant === "label" ? "" : undefined}
      className={cn(
        "block w-full min-w-0 leading-none",
        variant === "number" && "tabular-nums",
        className,
      )}
    >
      <span ref={text} className="relative inline-block w-max whitespace-nowrap tracking-normal">
        {variant === "number" && (typeof children === "string" || typeof children === "number") ? (
          <>
            {/* Final value keeps the measured width; the rolling figure sits on top of it. */}
            <span className="invisible">{children}</span>
            <span className="absolute inset-y-0 left-0">{rollIfPlain(children)}</span>
          </>
        ) : (
          children
        )}
        {after}
      </span>
    </span>
  );
}
