import { toast as sonnerToast } from "sonner";

// A save refused by the database because the role is not on the site's contract opens a pop-up instead of a small toast.
export const OFF_CONTRACT_EVENT = "radiant:off-contract-role";

/** Database marker in front of the message, for places that show plain text. */
export const withoutOffContractMark = (text: string) => text.replace(/^.*(?:OFF_CONTRACT_ROLE|NO_POST):\s*/s, "");

export const toast = Object.assign((...args: Parameters<typeof sonnerToast>) => sonnerToast(...args), sonnerToast, {
  error: (message: Parameters<typeof sonnerToast.error>[0], opts?: Parameters<typeof sonnerToast.error>[1]) => {
    const text = typeof message === "string" ? message : "";
    if (/OFF_CONTRACT_ROLE|NO_POST/.test(text)) {
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OFF_CONTRACT_EVENT, { detail: withoutOffContractMark(text) }));
      return "";
    }
    return sonnerToast.error(message, opts);
  },
}) as typeof sonnerToast;
