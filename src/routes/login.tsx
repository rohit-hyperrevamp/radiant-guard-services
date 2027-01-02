import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Fingerprint, Loader2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NumberPad } from "@/components/NumberPad";
import { useAuth } from "@/lib/auth";
import { useServerFn } from "@tanstack/react-start";
import { thisDevice } from "@/lib/login-codes";
import { sendLoginOtp, verifyLoginOtp } from "@/lib/otp.functions";
import { OTP_LENGTH } from "@/lib/otp-config";
import { enableBiometric, getBiometricStatus, signInWithBiometric } from "@/lib/biometric";
import { markNativeAppSessionUnlocked } from "@/lib/native-app-lock";
import { supabase } from "@/integrations/supabase/client";
import logo from "@/assets/radiant-logo-192.png.asset.json";
import { DotMatrix, SlitDial, WaveChart } from "@/components/viz/Viz";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Log in — Radiant Guard Services" },
      {
        name: "description",
        content: "Log in to Radiant Guard Services with your mobile number.",
      },
      { property: "og:title", content: "Log in — Radiant Guard Services" },
      {
        property: "og:description",
        content: "Log in to Radiant Guard Services with your mobile number.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: "Log in — Radiant Guard Services" },
      {
        name: "twitter:description",
        content: "Log in to Radiant Guard Services with your mobile number.",
      },
    ],
  }),
  component: LoginPage,
});

type Step = "phone" | "otp";

function normalizeIndianMobile(value: string) {
  let digits = value.replace(/\D/g, "");
  if (digits.length > 10 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length > 10 && digits.startsWith("0")) digits = digits.slice(1);
  return digits.slice(-10);
}

function LoginPage() {
  const navigate = useNavigate();
  const { user, login } = useAuth();
  const requestOtp = useServerFn(sendLoginOtp);
  const checkOtp = useServerFn(verifyLoginOtp);
  const verifyInFlightRef = useRef(false);

  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Digits of this person's login code (Control Center → Login Codes). No SMS is ever sent.
  const [digits, setDigits] = useState(OTP_LENGTH);
  const [revealing, setRevealing] = useState(false);
  const [bioAvailable, setBioAvailable] = useState(false);
  const [bioEnabled, setBioEnabled] = useState(false);
  // Face ID unlocks an existing session on this device; it cannot start a new
  // one. After Log out (or an expired session) only the login code can.
  const [hasDeviceSession, setHasDeviceSession] = useState(false);
  useEffect(() => {
    let alive = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (alive) setHasDeviceSession(!!data.session?.user);
    });
    return () => {
      alive = false;
    };
  }, []);
  const [bioBusy, setBioBusy] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const [splashGone, setSplashGone] = useState(false);

  useEffect(() => {
    const t1 = setTimeout(() => setSplashDone(true), 700);
    const t2 = setTimeout(() => setSplashGone(true), 1100);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  useEffect(() => {
    if (user && !revealing) navigate({ to: "/", replace: true });
  }, [user, navigate, revealing]);

  useEffect(() => {
    void getBiometricStatus().then((status) => {
      setBioAvailable(status.available);
      setBioEnabled(status.enabled);
    });
  }, []);

  const phoneValid = /^\d{10}$/.test(phone);
  const previewRef = useRef(false);

  // ?preview=otp (training videos): the code screen for a sample number — no server call.
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get("preview") !== "otp") return;
      previewRef.current = true;
      setPhone("9876543210");
      setStep("otp");
    } catch {
      /* ignore */
    }
  }, []);

  async function askCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (!phoneValid || sending || previewRef.current) return;
    setSending(true);
    setError(null);
    try {
      const { codeLength } = await requestOtp({ data: { phone } });
      setDigits(codeLength ?? OTP_LENGTH);
      setOtp("");
      setStep("otp");
    } catch (err) {
      setError(errorText(err, "Could not log in. Please try again."));
    } finally {
      setSending(false);
    }
  }

  function typeCode(typed: string) {
    const v = typed.replace(/\D/g, "").slice(0, digits);
    setOtp(v);
    setError(null);
    if (v.length === digits) handleVerify(v);
  }

  async function handleVerify(value?: string) {
    const code = value ?? otp;
    if (code.length !== digits || verifyInFlightRef.current || previewRef.current) return;
    verifyInFlightRef.current = true;
    setVerifying(true);
    try {
      const tokens = await checkOtp({ data: { phone, otp: code, loginCode: true, device: thisDevice() } });
      await login(`+91${phone}`, tokens);
      markNativeAppSessionUnlocked();
      toast.success("Logged in");
      // Offer to enable Face ID on first successful sign-in on a device.
      const biometricStatus = await getBiometricStatus();
      if (biometricStatus.available && !biometricStatus.enabled) {
        try {
          await enableBiometric(`+91${phone}`);
          setBioAvailable(true);
          setBioEnabled(true);
          toast.success("Face ID enabled for this device");
        } catch (bioErr) {
          console.warn("[biometric] enable failed", bioErr);
          toast.info(
            bioErr instanceof Error && bioErr.message
              ? `Face ID not enabled: ${bioErr.message}`
              : "Face ID not enabled (you can enable it later from Profile).",
          );
        }
      }
      setRevealing(true);
      setTimeout(() => navigate({ to: "/", replace: true }), 640);
    } catch (err) {
      setError(errorText(err, "Could not start session. Try again."));
      setOtp("");
    } finally {
      verifyInFlightRef.current = false;
      setVerifying(false);
    }
  }

  async function handleBiometricLogin() {
    if (!bioAvailable || bioBusy) return;
    setBioBusy(true);
    setError(null);
    try {
      const savedPhone = await signInWithBiometric();
      if (!savedPhone) {
        setBioBusy(false);
        return;
      }
      markNativeAppSessionUnlocked();
      await login(savedPhone);
      toast.success("Logged in with Face ID");
      setRevealing(true);
      setTimeout(() => navigate({ to: "/", replace: true }), 640);
    } catch (err) {
      setError(errorText(err, "Face ID login failed. Use your mobile number instead."));
      void getBiometricStatus().then((status) => {
        setBioAvailable(status.available);
        setBioEnabled(status.enabled);
      });
    } finally {
      setBioBusy(false);
    }
  }

  return (
    <div className="login-shell relative min-h-dvh w-full overflow-x-clip bg-background text-foreground">
      {/* Entrance keyframes */}
      <style>{`
        @keyframes login-splash-fade { from { opacity: 0; transform: scale(0.92); } to { opacity: 1; transform: scale(1); } }
        @keyframes login-splash-out { from { opacity: 1; } to { opacity: 0; visibility: hidden; } }
        @keyframes login-panel-in { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes login-brand-in { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes login-loader-bar { from { width: 0%; } to { width: 100%; } }
      `}</style>

      {/* Splash screen */}
      {!splashGone && (
        <div
          aria-hidden={splashDone}
          className={`fixed inset-0 z-50 grid place-items-center bg-background ${
            splashDone ? "[animation:login-splash-out_0.4s_ease_forwards]" : ""
          }`}
        >
          <div className="relative flex flex-col items-center gap-6 [animation:login-splash-fade_0.35s_ease-out_both]">
            <div className="grid h-20 w-20 place-items-center rounded-[26px] bg-white shadow-xl ring-1 ring-black/5">
              <img src={logo.url} alt="Radiant Guard Services" className="h-12 w-12 object-contain" />
            </div>
            <div className="text-center">
              <div className="font-display text-xl font-semibold tracking-tight text-foreground">
                Radiant Guard
              </div>
              <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.28em] text-muted-foreground">
                Services Pvt. Ltd.
              </div>
            </div>
            <div className="h-[3px] w-44 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-brand [animation:login-loader-bar_0.65s_ease-in-out_forwards]" />
            </div>
          </div>
        </div>
      )}

      {/* Content wrapper — slides up on successful sign-in to reveal the CRM */}
      <div className={revealing ? "animate-slide-out-up" : ""}>
        <div className="relative z-10 grid min-h-dvh grid-cols-1 gap-3 p-3 pt-[max(0.75rem,var(--safe-top))] pb-[max(0.75rem,var(--safe-bottom))] sm:gap-4 sm:p-4 lg:grid-cols-[minmax(0,1fr)_minmax(420px,500px)] lg:p-5">
          {/* Left — brand hero, same look as the dashboards' insight band */}
          <section
            aria-label="Radiant Guard"
            data-login-rise={splashDone || undefined}
            className="login-hero relative hidden overflow-hidden rounded-[28px] p-10 text-white lg:flex lg:flex-col xl:p-12"
            style={{
              animation: splashDone ? "login-brand-in 0.7s ease-out both" : "none",
              opacity: splashDone ? undefined : 0,
            }}
          >
            <div className="inline-flex items-center gap-3 self-start rounded-2xl bg-white px-3.5 py-2.5 shadow-lg shadow-black/10">
              <img
                src={logo.url}
                alt="Radiant Guard Services logo"
                className="h-10 w-10 shrink-0 object-contain"
              />
              <div>
                <div className="font-display text-[15px] font-semibold leading-none tracking-tight text-neutral-900">
                  Radiant Guard
                </div>
                <div className="mt-1 text-[9px] font-medium uppercase tracking-[0.16em] text-neutral-500">
                  Services Pvt. Ltd.
                </div>
              </div>
            </div>

            <div className="mt-auto max-w-xl pt-10">
              <h1 className="font-display text-[44px] font-semibold leading-[1.05] tracking-tight xl:text-[56px]">
                Security operations,
                <br />
                <span className="text-white/65">managed.</span>
              </h1>
              <p className="mt-4 max-w-md text-[15px] leading-relaxed text-white/75">
                One portal for attendance, payroll, contracts and field teams — built for the people
                who keep every site running.
              </p>
            </div>

            {/* Module preview tiles — the same slit dial, dot matrix and pill columns used inside */}
            <div aria-hidden className="mt-8 grid grid-cols-3 gap-3">
              <div className="login-glass flex flex-col rounded-[22px] p-4">
                <span className="text-[12px] font-medium text-white/80">Attendance</span>
                <div className="mt-auto pt-3">
                  <DotMatrix
                    series={[
                      { label: "Present", value: 86 },
                      { label: "Leave", value: 14 },
                    ]}
                    cols={10}
                    rows={4}
                  />
                </div>
              </div>
              <div className="login-glass flex flex-col rounded-[22px] p-4">
                <span className="text-[12px] font-medium text-white/80">Payroll</span>
                <div className="mt-auto pt-2">
                  <SlitDial value={72} segments={22} className="max-w-[170px]" />
                </div>
              </div>
              <div className="login-glass flex flex-col rounded-[22px] p-4">
                <span className="text-[12px] font-medium text-white/80">Invoices</span>
                <div className="mt-auto pt-3">
                  <WaveChart
                    series={[
                      { label: "a", value: 30 },
                      { label: "b", value: 52 },
                      { label: "c", value: 41 },
                      { label: "d", value: 66 },
                      { label: "e", value: 58 },
                      { label: "f", value: 80 },
                    ]}
                    className="h-[86px]"
                  />
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {["Attendance", "Payroll", "Contracts", "Invoices", "Field teams"].map((label) => (
                <span
                  key={label}
                  className="rounded-full bg-white/12 px-3.5 py-1.5 text-[12px] font-medium text-white/85 ring-1 ring-white/15"
                >
                  {label}
                </span>
              ))}
            </div>
          </section>

          {/* Right — sign-in card */}
          <section
            className="relative flex flex-col rounded-[28px] bg-card px-6 py-8 shadow-[0_1px_0_rgb(0_0_0/0.02)] sm:px-12 lg:py-12"
            style={{
              animation: splashDone
                ? "login-panel-in 0.7s cubic-bezier(0.22,1,0.36,1) 0.1s both"
                : "none",
              opacity: splashDone ? undefined : 0,
            }}
          >
            <div className="flex items-center gap-3">
              <div className="grid h-11 w-11 place-items-center rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
                <img src={logo.url} alt="" className="h-8 w-8 object-contain" />
              </div>
              <div className="leading-tight">
                <div className="font-display text-[15px] font-semibold tracking-tight text-foreground">
                  Radiant Guard
                </div>
                <div className="text-[11px] text-muted-foreground">Operations portal</div>
              </div>
            </div>

            <div className="mx-auto my-auto w-full max-w-[380px] py-10">
              <div data-login-rise={splashDone || undefined}>
                <div className="mb-6 grid h-14 w-14 place-items-center rounded-[18px] bg-brand/10 text-brand">
                  <UserRound className="h-7 w-7" strokeWidth={1.8} />
                </div>
                <h2 className="font-display text-[30px] font-semibold leading-[1.1] tracking-tight text-foreground">
                  {step === "phone"
                    ? "Welcome back"
                    : "Enter your login code"}
                </h2>
                <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">
                  {step === "phone"
                    ? "Log in with your registered mobile number."
                    : "No SMS or OTP is sent. Type your own login code."}
                </p>
              </div>

              <div
                className="mt-6 sm:mt-8"
                style={splashDone ? { animation: "login-rise 520ms cubic-bezier(0.22,1,0.36,1) 380ms both" } : undefined}
              >
                {step === "phone" ? (
                  <form onSubmit={askCode} className="space-y-5">
                    <label className="block">
                      <span className="mb-2 block text-[13px] font-medium text-muted-foreground">
                        Mobile number
                      </span>
                      <div className="flex h-14 w-full items-center overflow-hidden rounded-2xl border border-transparent bg-muted transition-all focus-within:border-brand focus-within:bg-card focus-within:ring-4 focus-within:ring-brand/15">
                        <div className="flex items-center gap-3 pl-4 pr-3">
                          <span className="whitespace-nowrap text-[15px] font-semibold text-foreground">
                            +91
                          </span>
                          <span className="h-6 w-px bg-border" />
                        </div>
                        <input
                          id="mobile-number"
                          name="tel-national"
                          type="tel"
                          inputMode="numeric"
                          autoComplete="tel-national"
                          placeholder="98765 43210"
                          value={phone}
                          onChange={(e) => setPhone(normalizeIndianMobile(e.target.value))}
                          className="h-13 min-w-0 flex-1 bg-transparent pr-4 text-[16px] font-medium tracking-wide text-foreground placeholder:font-normal placeholder:text-muted-foreground/60 focus:outline-none focus-visible:!bg-transparent focus-visible:!shadow-none"
                        />
                      </div>
                    </label>
                    <div className="!mt-0">
                      <NumberPad value={phone} max={10} onChange={setPhone} disabled={sending} />
                    </div>

                    {error && (
                      <p
                        role="alert"
                        className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-[13px] font-medium text-destructive"
                      >
                        {error}
                      </p>
                    )}

                    <Button
                      type="submit"
                      disabled={!phoneValid || sending}
                      className="group h-13 !w-full rounded-full bg-brand text-[15px] font-semibold text-white transition-all hover:bg-brand/90 disabled:opacity-50"
                    >
                      {sending ? (
                        <Loader2 className="h-5 w-5 animate-spin" />
                      ) : (
                        <>
                          Continue
                          <ArrowRight className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                        </>
                      )}
                    </Button>

                    {bioAvailable && bioEnabled && hasDeviceSession && (
                      <button
                        type="button"
                        onClick={handleBiometricLogin}
                        disabled={bioBusy}
                        className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-border bg-card text-[14px] font-semibold text-foreground transition hover:bg-muted disabled:opacity-60"
                      >
                        {bioBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <>
                            <Fingerprint className="h-4 w-4 text-brand" />
                            Log in with Face ID
                          </>
                        )}
                      </button>
                    )}
                  </form>
                ) : (
                  <div className="space-y-5">
                    <div className={error ? "animate-shake" : ""}>
                      {/* Plain native input: a multi-box code field uses a hidden
                          overlay input that some Android keyboards (e.g. realme UI /
                          Android 13) refuse to type into. */}
                      <input
                        type="tel"
                        inputMode="numeric"
                        autoComplete="off"
                        pattern="[0-9]*"
                        name="login-code"
                        aria-label="Login code"
                        autoFocus
                        maxLength={digits}
                        value={otp}
                        placeholder={"•".repeat(digits)}
                        onChange={(e) => typeCode(e.target.value)}
                        className="h-14 w-full rounded-2xl border border-transparent bg-muted px-4 text-center text-2xl font-semibold tracking-[0.4em] tabular-nums text-foreground outline-none focus:border-brand focus:bg-card focus:ring-4 focus:ring-brand/15"
                      />

                      {error ? (
                        <p className="mt-3 text-center text-sm font-medium text-destructive">
                          {error}
                        </p>
                      ) : (
                        <p className="mt-3 text-center text-[13px] text-muted-foreground">
                          {`Your ${digits}-digit login code. If you forgot it, ask your office to set a new one. You can change it in My Profile.`}
                        </p>
                      )}
                      <NumberPad value={otp} max={digits} onChange={typeCode} disabled={verifying} />
                    </div>

                    <Button
                      onClick={() => handleVerify()}
                      disabled={otp.length !== digits || verifying}
                      className="h-13 !w-full rounded-full bg-brand text-[15px] font-semibold text-white hover:bg-brand/90 disabled:opacity-50"
                    >
                      {verifying ? <Loader2 className="h-5 w-5 animate-spin" /> : "Log in"}
                    </Button>

                    <div className="flex items-center justify-between text-sm">
                      <button
                        type="button"
                        onClick={() => {
                          setStep("phone");
                          setOtp("");
                          setError(null);
                        }}
                        className="font-medium text-muted-foreground hover:text-foreground"
                      >
                        ← Change number
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Footer credit */}
            <div className="text-center text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Designed &amp; Developed by{" "}
              <a
                href="https://hyperrevamp.com"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-foreground underline underline-offset-2 hover:text-brand"
              >
                HyperRevamp
              </a>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
