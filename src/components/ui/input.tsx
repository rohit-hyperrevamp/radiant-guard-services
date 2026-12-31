import * as React from "react";
import { format, parse, isValid } from "date-fns";
import { CalendarIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { useDialogDirty } from "@/components/ui/dialog";
import { useFieldControl } from "@/components/ui/field-context";

const baseClasses =
  "flex h-11 w-full rounded-full border border-input bg-card px-4 py-2 text-base shadow-none transition-[border-color,box-shadow,background-color] duration-150 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground/55 placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal hover:border-foreground/20 focus-visible:border-accent focus-visible:bg-card focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/10 aria-invalid:border-destructive aria-invalid:ring-destructive/10 disabled:cursor-not-allowed disabled:bg-muted/45 disabled:opacity-60 md:text-sm";

const DateInput = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, value, defaultValue, onChange, disabled, name, id, placeholder, min, max, "aria-label": ariaLabel, "aria-labelledby": ariaLabelledBy, "aria-describedby": describedBy, "aria-invalid": invalid, ...props }, ref) => {
    const [open, setOpen] = React.useState(false);
    const { markDirty } = useDialogDirty();
    const [internal, setInternal] = React.useState<string>(
      typeof value === "string" ? value : typeof defaultValue === "string" ? defaultValue : "",
    );
    const hiddenRef = React.useRef<HTMLInputElement>(null);
    React.useImperativeHandle(ref, () => hiddenRef.current as HTMLInputElement);

    React.useEffect(() => {
      if (typeof value === "string") {
        setInternal(value);
      }
    }, [value]);

    const strValue = internal;
    const parsed = strValue ? parse(strValue, "yyyy-MM-dd", new Date()) : undefined;
    const selected = parsed && isValid(parsed) ? parsed : undefined;
    const display = selected ? format(selected, "dd/MM/yyyy") : "";

    const fireChange = (v: string) => {
      setInternal(v);
      const el = hiddenRef.current;
      if (el) {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        )?.set;
        setter?.call(el, v);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        onChange?.({
          target: el,
          currentTarget: el,
        } as React.ChangeEvent<HTMLInputElement>);
      } else {
        onChange?.({
          target: { value: v, name, id } as EventTarget & HTMLInputElement,
          currentTarget: { value: v, name, id } as EventTarget & HTMLInputElement,
        } as React.ChangeEvent<HTMLInputElement>);
      }
    };

    const minDate = typeof min === "string" && min ? parse(min, "yyyy-MM-dd", new Date()) : undefined;
    const maxDate = typeof max === "string" && max ? parse(max, "yyyy-MM-dd", new Date()) : undefined;

    return (
      <Popover open={open} onOpenChange={(o) => !disabled && setOpen(o)}>
        <PopoverTrigger asChild>
          <button
            data-slot="input"
            type="button"
            id={id}
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            aria-description={display || undefined}
            disabled={disabled}
            className={cn(baseClasses, "flex items-center justify-between text-left font-normal", !selected && "text-muted-foreground", className)}
          >
            <span>{display || placeholder || "dd/mm/yyyy"}</span>
            <CalendarIcon className="ml-2 h-4 w-4 opacity-60" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          className="max-h-(--radix-popover-content-available-height) w-auto overflow-x-hidden overflow-y-auto border-0 bg-transparent p-0 pointer-events-auto shadow-none"
          align="start"
          collisionPadding={16}
        >
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected ?? new Date()}
            captionLayout="dropdown"
            startMonth={minDate ?? new Date(new Date().getFullYear() - 100, 0)}
            endMonth={maxDate ?? new Date(new Date().getFullYear() + 50, 11)}
            className="text-sm"
            onSelect={(d) => {
              markDirty();
              if (d) {
                fireChange(format(d, "yyyy-MM-dd"));
                setOpen(false);
              } else {
                fireChange("");
              }
            }}
            disabled={
              minDate || maxDate
                ? (date) => (minDate && date < minDate) || (maxDate && date > maxDate) || false
                : undefined
            }
          />
        </PopoverContent>
        <input
          ref={hiddenRef}
          type="hidden"
          name={name}
          value={strValue}
          onChange={onChange}
          {...props}
        />
      </Popover>
    );
  },
);
DateInput.displayName = "DateInput";

const DECIMAL_RE = /^-?\d*\.?\d*$/;

// Types/modes where auto-capitalising the first letter would corrupt the value.
const NO_CAP_TYPES = new Set(["email", "password", "tel", "url", "number", "search", "date", "hidden", "file", "time", "month", "week", "datetime-local", "color", "range", "checkbox", "radio"]);
const NO_CAP_MODES = new Set(["numeric", "decimal", "tel", "email", "url"]);

function shouldCapitalize(
  type: string | undefined,
  inputMode: React.HTMLAttributes<HTMLInputElement | HTMLTextAreaElement>["inputMode"],
  autoCapitalize: string | undefined,
): boolean {
  if (autoCapitalize === "off" || autoCapitalize === "none") return false;
  if (type && NO_CAP_TYPES.has(type)) return false;
  if (inputMode && NO_CAP_MODES.has(inputMode)) return false;
  return true;
}

// Uppercase the first letter as the user types (names, addresses, etc.).
function capitalizeFirstLetter(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
  const el = e.target;
  const v = el.value;
  if (!v) return;
  const first = v.charAt(0);
  const up = first.toUpperCase();
  if (first !== up) {
    el.value = up + v.slice(1);
  }
}

const NumberInput = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, value, defaultValue, onChange, onBlur, onFocus, ...props }, ref) => {
    const toStr = (v: unknown) =>
      v === undefined || v === null || (typeof v === "number" && Number.isNaN(v)) ? "" : String(v);
    const [draft, setDraft] = React.useState<string>(() =>
      value !== undefined ? toStr(value) : toStr(defaultValue),
    );

    React.useEffect(() => {
      if (value === undefined) return;
      const incoming = toStr(value);
      // Avoid clobbering an in-progress decimal like "1." when parent echoes 1
      if (parseFloat(incoming) !== parseFloat(draft) || (draft === "" && incoming !== "")) {
        setDraft(incoming);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const v = e.target.value;
      if (v !== "" && !DECIMAL_RE.test(v)) return;
      setDraft(v);
      onChange?.(e);
    };

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      if (draft.endsWith(".") || draft === "-" || draft === "-.") {
        const cleaned = draft.replace(/\.$/, "").replace(/^-\.?$/, "");
        setDraft(cleaned);
      }
      onBlur?.(e);
    };

    const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
      // A prefilled 0 is a placeholder, not data: select it so typing replaces it
      // (typing "500" over "0" must give 500, not 0500).
      if (draft !== "" && parseFloat(draft) === 0) {
        e.target.select();
      }
      onFocus?.(e);
    };

    return (
      <input
        data-slot="input"
        {...props}
        ref={ref}
        type="text"
        inputMode="decimal"
        value={draft}
        onChange={handleChange}
        onBlur={handleBlur}
        onFocus={handleFocus}
        className={cn(baseClasses, className)}
      />
    );
  },
);
NumberInput.displayName = "NumberInput";

export type InputFormat =
  | "pan"
  | "gstin"
  | "aadhaar"
  | "uan"
  | "esic"
  | "mobile"
  | "ifsc"
  | "pincode";

type FormatSpec = {
  sanitize: (v: string) => string;
  validate: (v: string) => boolean;
  maxLength: number;
  inputMode: React.HTMLAttributes<HTMLInputElement>["inputMode"];
  placeholder: string;
  mono: boolean;
  title: string;
};

const L = /[A-Z]/;
const D = /[0-9]/;
const ALNUM = /[A-Z0-9]/;
const NZ_ALNUM = /[1-9A-Z]/;
const Z_ONLY = /Z/;
const ZERO_ONLY = /0/;
const NZ_DIGIT = /[1-9]/;
const AADH_FIRST = /[2-9]/;

// Position-aware sanitiser: walks the input and only keeps chars that match
// the regex at the *current accepted position*, so a wrong-class character
// (e.g. a digit where a letter is required) is rejected instead of appended.
const bySlot = (slots: RegExp[], raw: string): string => {
  const src = (raw ?? "").toUpperCase();
  let out = "";
  for (const ch of src) {
    if (out.length >= slots.length) break;
    if (slots[out.length].test(ch)) out += ch;
  }
  return out;
};

const PAN_SLOTS = [L, L, L, L, L, D, D, D, D, L];
const GSTIN_SLOTS = [D, D, L, L, L, L, L, D, D, D, D, L, NZ_ALNUM, Z_ONLY, ALNUM];
const IFSC_SLOTS = [L, L, L, L, ZERO_ONLY, ALNUM, ALNUM, ALNUM, ALNUM, ALNUM, ALNUM];
const AADHAAR_SLOTS = [AADH_FIRST, D, D, D, D, D, D, D, D, D, D, D];
const PINCODE_SLOTS = [NZ_DIGIT, D, D, D, D, D];
const UAN_SLOTS = Array.from({ length: 12 }, () => D);
const ESIC_SLOTS = Array.from({ length: 17 }, () => D);

const FORMAT_SPECS: Record<InputFormat, FormatSpec> = {
  pan: {
    sanitize: (v) => bySlot(PAN_SLOTS, v),
    validate: (v) => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v),
    maxLength: 10,
    inputMode: "text",
    placeholder: "ABCDE1234F",
    mono: true,
    title: "PAN must be 10 chars: 5 letters + 4 digits + 1 letter (e.g. ABCDE1234F)",
  },
  gstin: {
    sanitize: (v) => bySlot(GSTIN_SLOTS, v),
    validate: (v) =>
      /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(v),
    maxLength: 15,
    inputMode: "text",
    placeholder: "22ABCDE1234F1Z5",
    mono: true,
    title: "GSTIN must be 15 chars: 2-digit state + 10-char PAN + entity + Z + checksum",
  },
  aadhaar: {
    sanitize: (v) => bySlot(AADHAAR_SLOTS, v),
    validate: (v) => /^[2-9]\d{11}$/.test(v),
    maxLength: 12,
    inputMode: "numeric",
    placeholder: "12-digit Aadhaar",
    mono: true,
    title: "Aadhaar must be 12 digits (cannot start with 0 or 1)",
  },
  uan: {
    sanitize: (v) => bySlot(UAN_SLOTS, v),
    validate: (v) => /^\d{12}$/.test(v),
    maxLength: 12,
    inputMode: "numeric",
    placeholder: "12-digit UAN",
    mono: true,
    title: "UAN must be exactly 12 digits",
  },
  esic: {
    sanitize: (v) => bySlot(ESIC_SLOTS, v),
    validate: (v) => /^\d{17}$/.test(v),
    maxLength: 17,
    inputMode: "numeric",
    placeholder: "17-digit ESIC IP",
    mono: true,
    title: "ESIC IP number must be exactly 17 digits",
  },
  mobile: {
    sanitize: (v) => (v ?? "").replace(/\D/g, "").slice(0, 10),
    validate: (v) => /^\d{10}$/.test(v),
    maxLength: 10,
    inputMode: "tel",
    placeholder: "10-digit mobile",
    mono: false,
    title: "Mobile numbers must contain exactly 10 digits",
  },
  ifsc: {
    sanitize: (v) => bySlot(IFSC_SLOTS, v),
    validate: (v) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v),
    maxLength: 11,
    inputMode: "text",
    placeholder: "SBIN0001234",
    mono: true,
    title: "IFSC must be 11 chars: 4 letters + 0 + 6 alphanumerics",
  },
  pincode: {
    sanitize: (v) => bySlot(PINCODE_SLOTS, v),
    validate: (v) => /^[1-9]\d{5}$/.test(v),
    maxLength: 6,
    inputMode: "numeric",
    placeholder: "6-digit PIN",
    mono: false,
    title: "Pincode must be 6 digits (cannot start with 0)",
  },
};

type FormattedInputProps = React.ComponentProps<"input"> & { format: InputFormat };

const FormattedInput = React.forwardRef<HTMLInputElement, FormattedInputProps>(
  ({ className, format, onChange, onBlur, value, placeholder, title, ...props }, ref) => {
    const spec = FORMAT_SPECS[format];
    const [touched, setTouched] = React.useState(false);
    const str = value == null ? "" : String(value);
    const invalid = touched && str.length > 0 && !spec.validate(str);

    return (
      <input
        data-slot="input"
        {...props}
        ref={ref}
        type="text"
        value={value as never}
        inputMode={spec.inputMode}
        maxLength={spec.maxLength}
        placeholder={placeholder ?? spec.placeholder}
        title={title ?? spec.title}
        aria-invalid={invalid || props["aria-invalid"]}
        autoCapitalize={spec.mono ? "characters" : undefined}
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => {
          const cleaned = spec.sanitize(e.target.value);
          if (cleaned !== e.target.value) {
            e.target.value = cleaned;
          }
          onChange?.(e);
        }}
        onBlur={(e) => {
          setTouched(true);
          onBlur?.(e);
        }}
        className={cn(
          baseClasses,
          spec.mono && "font-mono tracking-wide uppercase placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-muted-foreground/60",
          invalid &&
            "border-destructive focus-visible:border-destructive focus-visible:ring-destructive/20",
          className,
        )}
      />
    );
  },
);
FormattedInput.displayName = "FormattedInput";

const Input = React.forwardRef<
  HTMLInputElement,
  React.ComponentProps<"input"> & { format?: InputFormat }
>(({ className, type, format, onChange, inputMode, autoCapitalize, ...rest }, ref) => {
  const props = { ...rest, ...useFieldControl(rest, type === "hidden" || type === "checkbox" || type === "radio") };
  if (format) {
    return (
      <FormattedInput
        className={className}
        format={format}
        inputMode={inputMode}
        onChange={onChange}
        {...props}
        ref={ref}
      />
    );
  }
  // onChange is destructured above, so it must be forwarded explicitly —
  // otherwise date and number boxes look filled but never report the value.
  if (type === "date") {
    return <DateInput className={className} onChange={onChange} {...props} ref={ref} />;
  }
  if (type === "number") {
    return <NumberInput className={className} onChange={onChange} {...props} ref={ref} />;
  }
  const capOff = !shouldCapitalize(type, inputMode, autoCapitalize);
  return (
    <input
      data-slot="input"
      type={type}
      inputMode={inputMode}
      autoCapitalize={autoCapitalize ?? (capOff ? undefined : "sentences")}
      onChange={(e) => {
        if (!capOff) capitalizeFirstLetter(e);
        onChange?.(e);
      }}
      className={cn(baseClasses, className)}
      ref={ref}
      {...props}
    />
  );
});
Input.displayName = "Input";

export { Input };
