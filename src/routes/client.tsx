import { pickKey, queryNote } from "@/lib/client-query-note";
import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  ChevronDown,
  Loader2,
  LogOut,
  MessageSquareText,
  Moon,
  Sun,
} from "lucide-react";
import logo from "@/assets/radiant-logo-192.png.asset.json";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  CLIENT_CODE_LENGTH,
  CLIENT_NOTE_MAX,
  clientDate,
  clientMoney,
  clientPeriod,
  reviewLabel,
  type ClientFail,
  type ClientInvoice,
  type ClientReview,
  type ClientSheet,
  type ClientSheetRow,
} from "@/lib/client-portal";
import type { PortalResult } from "@/lib/client-portal.server";
import {
  clientAttendance,
  clientHome,
  clientLogin,
  clientLogout,
  clientReview,
  clientSite,
} from "@/lib/client-portal.functions";
import { useTheme } from "@/lib/use-theme";
import { cn } from "@/lib/utils";

type Search = { site?: string; from?: string; to?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const Route = createFileRoute("/client")({
  validateSearch: (s: Record<string, unknown>): Search => {
    const site = typeof s.site === "string" && UUID.test(s.site) ? s.site : undefined;
    const from = typeof s.from === "string" && DAY.test(s.from) ? s.from : undefined;
    const to = typeof s.to === "string" && DAY.test(s.to) ? s.to : undefined;
    return site ? (from && to ? { site, from, to } : { site }) : {};
  },
  head: () => ({
    meta: [
      { title: "Client Login | Radiant Guard Services" },
      {
        name: "description",
        content: "Attendance and invoices for clients of Radiant Guard Services.",
      },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: ClientPortal,
  errorComponent: () => (
    <Centered>
      <p className="text-base font-medium text-foreground">This page did not open.</p>
      <Button className="mt-4" onClick={() => window.location.assign("/client")}>
        Try again
      </Button>
    </Centered>
  ),
});

class PortalError extends Error {
  constructor(readonly fail: ClientFail) {
    super(fail.message);
  }
}
async function open<T>(call: Promise<PortalResult<T>>): Promise<T> {
  const r = await call;
  if (!r.ok) throw new PortalError({ reason: r.reason, message: r.message });
  return r.data;
}
const signedOut = (e: unknown) => e instanceof PortalError && e.fail.reason === "signed_out";
const words = (e: unknown) =>
  e instanceof PortalError
    ? e.message
    : "Could not reach Radiant. Check your internet and try again.";

function ClientPortal() {
  // Its own memory-only cache: nothing is shared with the staff app or kept after the tab closes.
  const [qc] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 5 * 60_000,
            retry: (n, e) => n < 1 && !(e instanceof PortalError),
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={qc}>
      <Portal />
    </QueryClientProvider>
  );
}

function Portal() {
  const { site, from, to } = Route.useSearch();
  const home = useQuery({ queryKey: ["home"], queryFn: () => open(clientHome()) });
  const qc = useQueryClient();
  const navigate = useNavigate();

  if (home.isError && signedOut(home.error))
    return (
      <LoginScreen
        onDone={() => {
          void qc.resetQueries();
        }}
      />
    );
  if (home.isError)
    return (
      <Centered>
        <Problem error={home.error} retry={() => void home.refetch()} />
      </Centered>
    );
  if (!home.data)
    return (
      <Centered>
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" />
      </Centered>
    );

  // A page that says "signed out" re-asks for the home data, which then shows the login screen.
  const onSignedOut = () => void qc.resetQueries({ queryKey: ["home"] });
  const back = () => void navigate({ to: "/client", search: from ? { site } : {} });
  return (
    <div className="min-h-dvh bg-background">
      <Header name={home.data.name} onBack={site ? back : undefined} />
      <main className="mx-auto w-full max-w-6xl px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-4 sm:px-6">
        {site && from && to ? (
          <SheetPage
            key={`${site}${from}`}
            unitId={site}
            start={from}
            end={to}
            onSignedOut={onSignedOut}
          />
        ) : site ? (
          <SitePage key={site} unitId={site} onSignedOut={onSignedOut} />
        ) : (
          <SitesPage sites={home.data.sites} />
        )}
      </main>
    </div>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-background px-4">
      <div className="flex flex-col items-center text-center">{children}</div>
    </div>
  );
}

function Problem({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div role="alert" className="rounded-[22px] bg-card px-6 py-10 text-center">
      <p className="text-sm font-medium text-foreground">{words(error)}</p>
      <Button variant="outline" size="sm" className="mt-4" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}

function ThemeButton() {
  const { theme, toggle } = useTheme();
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggle}
      aria-label={theme === "dark" ? "Use light colours" : "Use dark colours"}
    >
      {theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
    </Button>
  );
}

function Logo() {
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
      <img src={logo.url} alt="Radiant Guard Services" className="h-7 w-7 object-contain" />
    </span>
  );
}

function Header({ name, onBack }: { name: string; onBack?: () => void }) {
  const qc = useQueryClient();
  const leave = useMutation({
    mutationFn: () => open(clientLogout()),
    onSuccess: () => {
      qc.clear();
      window.location.replace("/client");
    },
  });
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-background/90 pt-[env(safe-area-inset-top)] backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-3 px-4 sm:px-6">
        {onBack ? (
          <Button variant="outline" size="icon" onClick={onBack} aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        ) : (
          <Logo />
        )}
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-[15px] font-semibold text-foreground">Radiant Guard</p>
          <p className="truncate text-[12px] text-muted-foreground">
            {leave.isError ? "Could not log out. Try again." : name}
          </p>
        </div>
        <ThemeButton />
        <Button
          variant="outline"
          size="sm"
          onClick={() => leave.mutate()}
          disabled={leave.isPending}
        >
          {leave.isPending ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <LogOut className="mr-1.5 h-4 w-4" />
          )}
          Log out
        </Button>
      </div>
    </header>
  );
}

function LoginScreen({ onDone }: { onDone: () => void }) {
  const [mobile, setMobile] = useState("");
  const [code, setCode] = useState("");
  const login = useMutation({
    mutationFn: () => open(clientLogin({ data: { mobile, code } })),
    onSuccess: onDone,
    onError: () => setCode(""),
  });
  const ready = mobile.length === 10 && code.length === CLIENT_CODE_LENGTH;
  const field =
    "h-14 w-full rounded-2xl border border-transparent bg-muted px-4 text-foreground outline-none transition-colors placeholder:text-muted-foreground/60 focus:border-brand focus:bg-card focus:ring-4 focus:ring-brand/15";
  return (
    <div className="grid min-h-dvh bg-background p-3 sm:place-items-center sm:p-6">
      <div className="flex w-full flex-col rounded-[28px] bg-card px-6 py-8 sm:max-w-[460px] sm:px-10">
        <div className="flex items-center gap-3">
          <Logo />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="text-[15px] font-semibold text-foreground">Radiant Guard</p>
            <p className="text-[12px] text-muted-foreground">Client login</p>
          </div>
          <ThemeButton />
        </div>
        <form
          className="my-auto space-y-5 py-10"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !login.isPending) login.mutate();
          }}
        >
          <div>
            <h1 className="font-display text-[28px] font-semibold leading-tight text-foreground">
              Your attendance and invoices
            </h1>
            <p className="mt-2 text-[14px] text-muted-foreground">
              Log in with the mobile number and code Radiant gave you.
            </p>
          </div>
          <label className="block">
            <span className="mb-2 block text-[13px] font-medium text-muted-foreground">
              Mobile number
            </span>
            <input
              type="tel"
              inputMode="numeric"
              autoComplete="username"
              value={mobile}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "");
                setMobile(digits.length > 10 ? digits.slice(-10) : digits);
              }}
              placeholder="10 digits"
              className={cn(field, "text-[16px] font-medium tracking-wide")}
            />
          </label>
          <label className="block">
            <span className="mb-2 block text-[13px] font-medium text-muted-foreground">
              Login code
            </span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              value={code}
              maxLength={CLIENT_CODE_LENGTH}
              onChange={(e) =>
                setCode(e.target.value.replace(/\D/g, "").slice(0, CLIENT_CODE_LENGTH))
              }
              placeholder={`${CLIENT_CODE_LENGTH} digits`}
              className={cn(
                field,
                "text-[18px] font-semibold tracking-[0.25em] tabular-nums placeholder:text-[16px] placeholder:font-normal placeholder:tracking-normal",
              )}
            />
          </label>
          {login.isError && (
            <p
              role="alert"
              className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-[13px] font-medium text-destructive"
            >
              {words(login.error)}
            </p>
          )}
          <Button
            type="submit"
            disabled={!ready || login.isPending}
            className="h-13 !w-full rounded-full bg-brand text-[15px] font-semibold text-white hover:bg-brand/90"
          >
            {login.isPending ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-label="Logging in" />
            ) : (
              "Log in"
            )}
          </Button>
          <p className="text-[13px] text-muted-foreground">
            No code, or lost it? Ask your Radiant contact for a new one.
          </p>
        </form>
      </div>
    </div>
  );
}

const TONE = {
  todo: "bg-accent/10 text-accent",
  ok: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-400",
  warn: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
} as const;
function ReviewChip({ review }: { review: ClientReview | null }) {
  const l = reviewLabel(review);
  return (
    <span className={cn("shrink-0 rounded-full px-3 py-1 text-[12px] font-medium", TONE[l.tone])}>
      {l.text}
    </span>
  );
}

function SitesPage({
  sites,
}: {
  sites: { id: string; name: string; code: string; city: string; to_check: number }[];
}) {
  const navigate = useNavigate();
  return (
    <>
      <h1 className="text-xl font-semibold text-foreground">Your sites</h1>
      {sites.length === 0 ? (
        <p className="mt-4 rounded-[22px] bg-card px-6 py-10 text-center text-sm text-muted-foreground">
          No site is on your login yet. Please ask your Radiant contact.
        </p>
      ) : (
        <ul className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {sites.map((s) => (
            <li key={s.id} className="flex min-w-0">
              <button
                type="button"
                data-panel
                onClick={() => void navigate({ to: "/client", search: { site: s.id } })}
                className="flex w-full min-w-0 items-center gap-3 rounded-[22px] bg-card p-4 text-left transition-colors hover:bg-secondary focus-visible:ring-4 focus-visible:ring-accent/20"
              >
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
                  <Building2 className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-[15px] font-medium text-foreground">
                    {s.name}
                  </span>
                  <span className="mt-0.5 block text-[13px] text-muted-foreground">
                    {[s.code, s.city].filter(Boolean).join(" · ")}
                  </span>
                  {s.to_check > 0 && (
                    <span className="mt-1 block text-[13px] font-medium text-accent">
                      {s.to_check} {s.to_check === 1 ? "month" : "months"} to check
                    </span>
                  )}
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Loading, trouble and "please log in again" in one place. */
function useGate(
  q: { isError: boolean; error: unknown; data: unknown; refetch: () => unknown },
  onSignedOut: () => void,
) {
  if (q.isError && signedOut(q.error))
    return (
      <div className="rounded-[22px] bg-card px-6 py-10 text-center">
        <p className="text-sm font-medium text-foreground">You have been logged out.</p>
        <Button size="sm" className="mt-4" onClick={onSignedOut}>
          Log in again
        </Button>
      </div>
    );
  if (q.isError) return <Problem error={q.error} retry={() => void q.refetch()} />;
  if (!q.data)
    return (
      <div
        className="h-64 animate-pulse rounded-[22px] bg-card motion-reduce:animate-none"
        aria-label="Loading"
      />
    );
  return null;
}

function SitePage({ unitId, onSignedOut }: { unitId: string; onSignedOut: () => void }) {
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ["site", unitId],
    queryFn: () => open(clientSite({ data: { unitId } })),
  });
  const gate = useGate(q, onSignedOut);
  if (gate || !q.data) return gate;
  const { site, periods, invoices } = q.data;
  return (
    <>
      <h1 className="break-words text-xl font-semibold text-foreground">{site.name}</h1>
      <p className="text-[13px] text-muted-foreground">{site.code}</p>
      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <section className="rounded-[22px] bg-card p-4 sm:p-5">
          <h2 className="text-lg font-medium text-foreground">Attendance</h2>
          {periods.length === 0 && (
            <p className="mt-3 text-sm text-muted-foreground">No approved attendance yet.</p>
          )}
          <ul className="mt-2 divide-y divide-border">
            {periods.map((p) => (
              <li key={`${p.start}${p.end}`}>
                <button
                  type="button"
                  data-panel
                  onClick={() =>
                    void navigate({
                      to: "/client",
                      search: { site: unitId, from: p.start, to: p.end },
                    })
                  }
                  className="flex min-h-14 w-full flex-wrap items-center justify-between gap-2 py-3 text-left focus-visible:ring-4 focus-visible:ring-accent/20"
                >
                  <span className="flex min-w-0 items-center gap-2 text-[15px] text-foreground">
                    <CalendarCheck2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                    {clientPeriod(p.start, p.end)}
                  </span>
                  <ReviewChip review={p.review} />
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section className="rounded-[22px] bg-card p-4 sm:p-5">
          <h2 className="text-lg font-medium text-foreground">Invoices</h2>
          {invoices.length === 0 && (
            <p className="mt-3 text-sm text-muted-foreground">No invoices yet.</p>
          )}
          <ul className="mt-2 divide-y divide-border">
            {invoices.map((i) => (
              <InvoiceRow key={`${i.no}${i.start}`} invoice={i} />
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

function InvoiceRow({ invoice: i }: { invoice: ClientInvoice }) {
  const a = i.amounts;
  const pay =
    a && { paid: "Paid", part: `${clientMoney(a.due)} left`, unpaid: "Not paid yet" }[a.payment];
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="break-all text-[15px] font-medium text-foreground">{i.no}</span>
        {a && (
          <span className="text-[15px] font-semibold tabular-nums text-foreground">
            {clientMoney(a.total)}
          </span>
        )}
      </div>
      <div className="mt-0.5 flex flex-wrap justify-between gap-x-3 text-[13px] text-muted-foreground">
        <span>
          Dated {clientDate(i.date)} · {clientPeriod(i.start, i.end)}
        </span>
        {a && (
          <span className={cn(a.payment === "paid" && "text-emerald-700 dark:text-emerald-400")}>
            {pay}
          </span>
        )}
      </div>
      <p className="mt-0.5 text-[13px] text-muted-foreground">
        {a
          ? `Before GST ${clientMoney(a.taxable)} · GST ${clientMoney(a.tax)}${i.sites > 1 ? ` · covers ${i.sites} sites` : ""}`
          : `One invoice for ${i.sites} sites, some not on your login, so the amount is not shown here.`}
      </p>
    </li>
  );
}

function SheetPage({
  unitId,
  start,
  end,
  onSignedOut,
}: {
  unitId: string;
  start: string;
  end: string;
  onSignedOut: () => void;
}) {
  const q = useQuery({
    queryKey: ["sheet", unitId, start, end],
    queryFn: () => open(clientAttendance({ data: { unitId, start, end } })),
  });
  const gate = useGate(q, onSignedOut);
  // Days the client tapped as wrong. A changed sheet starts clean: the taps belonged to the old one.
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const print = q.data?.fingerprint;
  useEffect(() => setPicked(new Set()), [print]);
  const toggle = (row: number, date: string) =>
    setPicked((old) => {
      const next = new Set(old);
      const key = pickKey(row, date);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  if (gate || !q.data) return gate;
  const sheet = q.data;
  const tiles = [
    ["Guards", new Set(sheet.rows.map((r) => r.employeeId || r.name)).size],
    ["Present", sheet.totals.present],
    ["Extra duty", sheet.totals.extra],
    ["Total duties", sheet.totals.total],
  ] as const;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-foreground">{clientPeriod(start, end)}</h1>
        <ReviewChip review={sheet.review} />
      </div>
      <p className="mt-0.5 break-words text-[13px] text-muted-foreground">
        {sheet.site.name} · {sheet.site.code}
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-[18px] bg-card px-4 py-3">
            <dt className="text-[13px] text-muted-foreground">{label}</dt>
            <dd className="text-xl font-semibold tabular-nums text-foreground">
              {value.toLocaleString("en-IN")}
            </dd>
          </div>
        ))}
      </dl>
      <ReviewBox sheet={sheet} unitId={unitId} picked={picked} onClear={() => setPicked(new Set())} />
      <section className="mt-4 rounded-[22px] bg-card p-4 sm:p-5">
        <h2 className="text-lg font-medium text-foreground">Day by day</h2>
        <p className="mt-1 text-[13px] text-foreground">Something wrong? Tap that day to ask Radiant about it.</p>
        <p className="mt-1 text-[13px] text-muted-foreground">
          {sheet.codes
            .filter((c) => c.code)
            .map((c) => `${c.code} = ${c.label}`)
            .join(" · ")}
          {sheet.totals.extra > 0 ? " · +1 = one extra duty" : ""}
        </p>
        <ul className="mt-2 divide-y divide-border lg:hidden">
          {sheet.rows.map((r, i) => (
            <GuardCard key={i} row={r} dates={sheet.dates} picked={(d) => picked.has(pickKey(i, d))} onPick={(d) => toggle(i, d)} />
          ))}
        </ul>
        <MusterTable sheet={sheet} picked={picked} onPick={toggle} />
        <p className="mt-3 text-[13px] text-muted-foreground">
          Totals count the marks shown here. Your invoice follows your contract, which can count
          weekly offs and extra duties differently.
        </p>
      </section>
    </>
  );
}

const roleText = (r: ClientSheetRow) =>
  [r.designation, r.shiftHours ? `${r.shiftHours} hours` : "", r.relief ? "Relief" : ""]
    .filter(Boolean)
    .join(" · ");

function GuardCard({ row, dates, picked, onPick }: { row: ClientSheetRow; dates: string[]; picked: (date: string) => boolean; onPick: (date: string) => void }) {
  return (
    <li>
      <details className="group py-3">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
          <span className="min-w-0">
            <span className="block break-words text-[15px] font-medium text-foreground">
              {row.name}
            </span>
            <span className="block text-[13px] text-muted-foreground">
              {[row.employeeId, roleText(row)].filter(Boolean).join(" · ")}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <span className="text-right">
              <span className="block text-lg font-semibold tabular-nums text-foreground">
                {row.totals.total}
              </span>
              <span className="block text-[11px] text-muted-foreground">duties</span>
            </span>
            <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
          </span>
        </summary>
        <p className="mt-2 text-[13px] text-muted-foreground">
          Present {row.totals.present} · Weekly off {row.totals.weeklyOff} · Holiday{" "}
          {row.totals.holiday} · Extra {row.totals.extra}
        </p>
        <ol className="mt-2 grid grid-cols-7 gap-1.5">
          {dates.map((d, i) => (
            <li key={d} className="flex">
              <button
                type="button"
                aria-pressed={picked(d)}
                aria-label={`${clientDate(d)}: ${row.marks[i] || "no mark"}${row.extra[i] ? `, ${row.extra[i]} extra` : ""}`}
                onClick={() => onPick(d)}
                className={cn("min-h-11 w-full rounded-xl bg-secondary/60 py-1.5 text-center", picked(d) && "bg-amber-500/20 ring-2 ring-amber-500")}
              >
              <span className="block text-[11px] tabular-nums text-muted-foreground">
                {Number(d.slice(8))}
              </span>
              <span className="block text-[13px] font-medium text-foreground">
                {row.marks[i] || "–"}
              </span>
              {row.extra[i] > 0 && (
                <span className="block text-[11px] font-medium text-accent">+{row.extra[i]}</span>
              )}
              </button>
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

function MusterTable({ sheet, picked, onPick }: { sheet: ClientSheet; picked: ReadonlySet<string>; onPick: (row: number, date: string) => void }) {
  const cell = "border-b border-border px-1.5 py-2 text-center tabular-nums";
  const total = (t: ClientSheetRow["totals"]) => [
    t.present,
    t.weeklyOff,
    t.holiday,
    t.extra,
    t.total,
  ];
  return (
    <div className="mt-3 hidden overflow-x-auto lg:block" data-lenis-prevent>
      <table className="w-full border-separate border-spacing-0 text-[12px] text-foreground">
        <thead>
          <tr className="text-muted-foreground">
            <th className="sticky left-0 z-10 min-w-52 border-b border-border bg-card py-2 pr-3 text-left font-medium">
              Guard
            </th>
            {sheet.dates.map((d) => (
              <th key={d} className={cn(cell, "font-medium")}>
                {Number(d.slice(8))}
              </th>
            ))}
            {["Present", "Off", "Holiday", "Extra", "Total"].map((h) => (
              <th key={h} className={cn(cell, "font-medium")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sheet.rows.map((r, n) => (
            <tr key={n}>
              <th
                scope="row"
                className="sticky left-0 z-10 border-b border-border bg-card py-2 pr-3 text-left font-normal"
              >
                <span className="block max-w-60 break-words text-[13px] font-medium">{r.name}</span>
                <span className="block text-muted-foreground">
                  {[r.employeeId, roleText(r)].filter(Boolean).join(" · ")}
                </span>
              </th>
              {r.marks.map((m, i) => (
                <td key={i} className={cn(cell, "p-0")}>
                  <button
                    type="button"
                    aria-pressed={picked.has(pickKey(n, sheet.dates[i]))}
                    aria-label={`${r.name}, ${clientDate(sheet.dates[i])}: ${m || "no mark"}`}
                    onClick={() => onPick(n, sheet.dates[i])}
                    className={cn("min-h-9 w-full rounded-lg px-1 hover:bg-secondary", picked.has(pickKey(n, sheet.dates[i])) && "bg-amber-500/20 ring-2 ring-inset ring-amber-500")}
                  >
                    {m || (r.extra[i] ? "" : "–")}
                    {r.extra[i] > 0 && (
                      <span className="block font-medium text-accent">+{r.extra[i]}</span>
                    )}
                  </button>
                </td>
              ))}
              {total(r.totals).map((v, i) => (
                <td key={i} className={cn(cell, i === 4 && "font-semibold")}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
          <tr className="font-semibold">
            <th scope="row" className="sticky left-0 z-10 bg-card py-2 pr-3 text-left">
              All guards
            </th>
            <td colSpan={sheet.dates.length} />
            {total(sheet.totals).map((v, i) => (
              <td key={i} className="px-1.5 py-2 text-center tabular-nums">
                {v}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function ReviewBox({ sheet, unitId, picked, onClear }: { sheet: ClientSheet; unitId: string; picked: ReadonlySet<string>; onClear: () => void }) {
  const qc = useQueryClient();
  const [wantsToAsk, setAsking] = useState(false);
  const asking = wantsToAsk || picked.size > 0;
  const [note, setNote] = useState("");
  const full = queryNote(sheet.rows, sheet.dates, picked, note);
  const fits = full.length >= 3 && full.length <= CLIENT_NOTE_MAX;
  const send = useMutation({
    mutationFn: (status: "approved" | "query") =>
      open(
        clientReview({
          data: {
            unitId,
            start: sheet.start,
            end: sheet.end,
            status,
            note: status === "query" ? full : "",
            fingerprint: sheet.fingerprint,
          },
        }),
      ),
    onSuccess: () => {
      setAsking(false);
      onClear();
      setNote("");
    },
    // Also after a refusal: the sheet may have changed, so show the present one.
    onSettled: () =>
      Promise.all(["sheet", "site", "home"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
  const r = sheet.review;
  const settled = r?.status === "approved" && !r.changed;
  return (
    <section className="mt-4 rounded-[22px] bg-card p-4 sm:p-5" aria-live="polite">
      <h2 className="text-lg font-medium text-foreground">
        {settled ? "Attendance approved" : "Is this attendance right?"}
      </h2>
      {r && (
        <p className="mt-1 text-[13px] text-muted-foreground">
          {r.status === "approved" ? "Approved" : "Query sent"} on {clientDate(r.at)} by{" "}
          {r.mine ? "you" : "another person at your company"}
          {r.changed ? ". The attendance has changed since then, please check it again." : "."}
          {r.closed && " Radiant has closed this query."}
        </p>
      )}
      {r?.status === "query" && r.note && (
        <p className="mt-2 break-words text-sm text-foreground">“{r.note}”</p>
      )}
      {asking ? (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (fits) send.mutate("query");
          }}
        >
          {picked.size > 0 && (
            <p className="mb-3 whitespace-pre-line break-words rounded-xl bg-amber-500/10 px-3 py-2 text-[13px] text-foreground">
              {queryNote(sheet.rows, sheet.dates, picked, "")}
            </p>
          )}
          <label className="block text-[13px] font-medium text-foreground" htmlFor="client-note">
            {picked.size > 0 ? "What is wrong? (you can leave this empty)" : "What should we check?"}
          </label>
          <Textarea
            id="client-note"
            autoFocus={wantsToAsk}
            rows={3}
            maxLength={CLIENT_NOTE_MAX}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="For example: the guard on the 5th was absent"
            className="mt-2 text-[16px]"
          />
          {full.length > CLIENT_NOTE_MAX && (
            <p className="mt-2 text-[13px] text-destructive">Too many days for one query. Send some of them first.</p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="submit" disabled={!fits || send.isPending}>
              {send.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Send query
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setAsking(false);
                onClear();
              }}
              disabled={send.isPending}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {!settled && (
            <Button onClick={() => send.mutate("approved")} disabled={send.isPending}>
              {send.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="mr-2 h-4 w-4" />
              )}
              Approve attendance
            </Button>
          )}
          <Button variant="outline" onClick={() => setAsking(true)} disabled={send.isPending}>
            <MessageSquareText className="mr-2 h-4 w-4" />
            Raise a query
          </Button>
        </div>
      )}
      {send.isError && (
        <p role="alert" className="mt-3 text-[13px] font-medium text-destructive">
          {words(send.error)}
        </p>
      )}
    </section>
  );
}
