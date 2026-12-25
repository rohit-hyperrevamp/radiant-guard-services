/** Control Center → Login Codes: typed calls and small rules (all checks are repeated in the database). */
import { supabase } from "@/integrations/supabase/client";

export const LOGIN_CODE_LENGTHS = [4, 6, 8] as const;
export type LoginCodeSettings = {
  method: "otp" | "code";
  code_length: number;
  updated_at: string | null;
  updated_by: string | null;
  can_switch: boolean;
};
export type LoginCodePerson = {
  id: string;
  name: string | null;
  code: string | null;
  mobile: string | null;
  role: string | null;
  role_name: string | null;
  designation: string | null;
  department: string | null;
  own: boolean;
  length: number | null;
  set_at: string | null;
  set_by: string | null;
  can_set: boolean;
};
export type LoginCodeFilter = "all" | "default" | "own" | "nomobile";
export type LoginCodePage = { counts: Record<LoginCodeFilter, number>; rows: LoginCodePerson[] };

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

export const getLoginCodeSettings = () => call<LoginCodeSettings>("login_code_settings_get");
export const saveLoginCodeSettings = (method: "otp" | "code", length: number) =>
  call<LoginCodeSettings>("login_code_settings_save", { _method: method, _length: length });
export const listLoginCodePeople = (
  q: string,
  filter: LoginCodeFilter,
  limit: number,
  offset: number,
) =>
  call<LoginCodePage>("login_code_people", {
    _q: q,
    _filter: filter,
    _limit: limit,
    _offset: offset,
  });
export const setLoginCode = (candidateId: string, code: string | null) =>
  call<null>("login_code_set", { _candidate: candidateId, _code: code });

/** Easy-to-guess codes are allowed only after a warning. */
export function weakLoginCode(code: string, mobile: string | null): string | null {
  if (!code) return null;
  if (mobile && mobile.endsWith(code))
    return "This is the end of the mobile number, so it is easy to guess.";
  if (/^(\d)\1+$/.test(code)) return "All digits are the same, so it is easy to guess.";
  if ("01234567890".includes(code) || "09876543210".includes(code))
    return "The digits are in order, so it is easy to guess.";
  return null;
}

/** A random code from the browser's secure generator, never a weak one. */
export function randomLoginCode(length: number, mobile: string | null): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 4));
    const code = Array.from(bytes)
      .filter((b) => b < 250)
      .slice(0, length)
      .map((b) => b % 10)
      .join("");
    if (code.length === length && !weakLoginCode(code, mobile)) return code;
  }
}

/** Profile → Change my login code. `can_change` is false while SMS codes are used and for the Super Admin. */
export type MyLoginCodeInfo = { can_change: boolean; length?: number; lengths?: number[]; own?: boolean; set_at?: string | null };
export type LoginCodeResult = { status: "ok" | "wrong" | "locked" | "off"; left?: number };
export const getMyLoginCodeInfo = () => call<MyLoginCodeInfo>("my_login_code_info");
export const changeMyLoginCode = (current: string, next: string) =>
  call<LoginCodeResult>("change_my_login_code", { _current: current, _new: next });

export const codeLengthsText = (lengths: number[]) => `${lengths.join(" or ")} digits`;

/** What is still wrong with the form, in words; null = ready to save. The database repeats every check. */
export function myLoginCodeProblem(
  f: { current: string; next: string; again: string },
  info: Pick<MyLoginCodeInfo, "length" | "lengths">,
  mobile: string | null,
): string | null {
  const lengths = info.lengths ?? [4, 6];
  if (f.current.length !== (info.length ?? 4)) return `Enter your current ${info.length ?? 4}-digit code.`;
  if (!lengths.includes(f.next.length)) return `The new code must be ${codeLengthsText(lengths)}.`;
  if (weakLoginCode(f.next, mobile)) return `${weakLoginCode(f.next, mobile)} Choose another one.`;
  if (f.next === f.current) return "The new code is the same as the current one.";
  if (f.again !== f.next) return "Type the new code again — the two do not match.";
  return null;
}

export function myLoginCodeRefused(r: LoginCodeResult): string | null {
  if (r.status === "ok") return null;
  if (r.status === "locked") return "Too many wrong tries. Please wait 15 minutes.";
  if (r.status === "off") return "Login codes are switched off just now.";
  return r.left ? `Your current code is wrong. ${r.left} ${r.left === 1 ? "try" : "tries"} left.` : "Your current code is wrong. Please wait 15 minutes.";
}
