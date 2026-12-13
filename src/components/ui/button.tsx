import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "btn-sweep inline-flex min-w-0 items-center justify-center gap-1.5 rounded-full text-center text-sm font-medium leading-tight transition-[background-color,background-position,color,border-color,box-shadow,opacity,transform] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/15 disabled:pointer-events-none disabled:opacity-45 active:opacity-90 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 sm:gap-2",
  {
    variants: {
      variant: {
        default:
          "bg-accent text-accent-foreground shadow-[0_8px_20px_-10px_color-mix(in_oklab,var(--accent)_70%,transparent)] hover:bg-accent/90",
        ink: "bg-ink text-ink-foreground shadow-[0_8px_20px_-10px_rgba(15,23,42,0.5)] hover:bg-ink/90",
        destructive: "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
        outline:
          "border border-border bg-card shadow-none hover:border-foreground/15 hover:bg-card hover:text-foreground",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-foreground/[0.06] hover:text-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-10 px-4 py-2 sm:px-5",
        sm: "h-8 px-2.5 text-xs sm:px-3",
        lg: "h-11 px-5 sm:h-10 sm:px-6",
        icon: "h-10 w-10 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

// CSS :only-child ignores text nodes: <Download /> Export is not icon-only.
function hasLabel(children: React.ReactNode): boolean {
  return React.Children.toArray(children).some((child) => {
    if (typeof child === "string" || typeof child === "number") return String(child).trim().length > 0;
    if (!React.isValidElement<{ children?: React.ReactNode; text?: unknown; label?: unknown }>(child)) return false;
    return Boolean(child.props.text || child.props.label) || hasLabel(child.props.children);
  });
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    const buttonProps = asChild ? props : { type: type ?? "button", ...props };
    return (
      <Comp
        data-slot="button"
        data-variant={variant ?? "default"}
        data-size={size ?? "default"}
        data-icon-only={size === "icon" || (!hasLabel(props.children) && React.Children.count(props.children) > 0) ? "true" : "false"}
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...buttonProps}
      />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
