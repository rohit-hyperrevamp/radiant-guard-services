import { useDeferredValue, useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  KeyRound,
  Loader2,
  MessageSquareText,
  RotateCcw,
  Shuffle,
  Smartphone,
  UserX,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import {
  RegisterCard,
  RegisterNameCell,
  RegisterSearch,
  RegisterTabs,
  RowActionsMenu,
} from "@/components/RegisterCard";
import { confirmAction } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getLoginCodeSettings,
  listLoginCodePeople,
  LOGIN_CODE_LENGTHS,
  randomLoginCode,
  saveLoginCodeSettings,
  savePrivateRoles,
  setLoginCode,
  weakLoginCode,
  type LoginCodeFilter,
  type LoginCodePerson,
  type LoginCodeSettings,
} from "@/lib/login-codes";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/login-codes")({
  head: () => ({
    meta: [
      { title: "Login Codes | Radiant Guard Services" },
      {
        name: "description",
        content: "Choose how people log in and set each person's login code.",
      },
    ],
  }),
  component: LoginCodesPage,
});

const PAGE = 50;
const SETTINGS_QK = ["login-codes", "settings"] as const;

function LoginCodesPage() {
  const ready = useHasSupabaseSession();
  const settings = useQuery({
    queryKey: SETTINGS_QK,
    queryFn: getLoginCodeSettings,
    enabled: ready,
  });
  return (
    <div className="page-shell space-y-4">
      <PageHeader
        icon={Smartphone}
        title="Login Codes"
        description="Choose how people log in, and set a code for anyone."
        crumbs={[
          { label: "Control Center", to: "/admin/control-center" },
          { label: "Login Codes" },
        ]}
      />
      {settings.isError ? (
        <div role="alert" className="rounded-[22px] bg-card px-6 py-12 text-center">
          <p className="text-sm font-medium text-foreground">
            {errorText(settings.error, "Could not open login codes.")}
          </p>
          <Button variant="outline" size="sm" className="mt-4" onClick={() => settings.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <MethodCard settings={settings.data} />
          {settings.data?.method === "code" && settings.data.private_roles ? <PrivateCodeCard settings={settings.data} /> : null}
          <PeopleCard settings={settings.data} />
        </>
      )}
    </div>
  );
}

function MethodCard({ settings }: { settings: LoginCodeSettings | undefined }) {
  const qc = useQueryClient();
  const [method, setMethod] = useState<"otp" | "code">("otp");
  const [length, setLength] = useState(4);
  useEffect(() => {
    if (!settings) return;
    setMethod(settings.method);
    setLength(settings.code_length);
  }, [settings]);
  const save = useMutation({
    mutationFn: () => saveLoginCodeSettings(method, length),
    onSuccess: (next) => {
      qc.setQueryData(SETTINGS_QK, next);
      toast.success(
        next.method === "code"
          ? `People now log in with a ${next.code_length}-digit code`
          : "People now log in with an SMS code",
      );
    },
    onError: (e) => toast.error(errorText(e, "Could not save. Please try again.")),
  });
  const locked = !settings?.can_switch || save.isPending;
  const changed = !!settings && (settings.method !== method || settings.code_length !== length);

  const submit = async () => {
    if (method === "code" && settings?.method !== "code") {
      const ok = await confirmAction({
        title: "Switch on login codes?",
        description: `Everyone without their own code will log in with the last ${length} digits of their mobile number. Anyone who knows a person's mobile number could then open that account, including salary and ID details. Set a private code for senior staff.`,
        confirmText: "Switch on",
      });
      if (!ok) return;
    }
    save.mutate();
  };

  const options = [
    {
      key: "code" as const,
      icon: KeyRound,
      title: "Mobile number + login code",
      text: "No SMS. Each person types their own code.",
    },
    {
      key: "otp" as const,
      icon: MessageSquareText,
      title: "Mobile number + SMS code",
      text: "A new code is sent to the phone each time.",
    },
  ];

  return (
    <section className="rounded-[22px] bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-medium leading-tight text-foreground">How people log in</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {!settings
              ? "Loading…"
              : `Now: ${settings.method === "code" ? `${settings.code_length}-digit login code` : "SMS code"}${settings.updated_by ? ` · set by ${settings.updated_by}` : ""}`}
          </p>
        </div>
        {settings?.can_switch && (
          <Button onClick={submit} disabled={!changed || locked}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        )}
      </div>
      <div
        role="radiogroup"
        aria-label="Login method"
        className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2"
      >
        {options.map((o) => {
          const on = method === o.key;
          return (
            <button
              key={o.key}
              type="button"
              role="radio"
              aria-checked={on}
              data-panel
              disabled={locked}
              onClick={() => setMethod(o.key)}
              className={cn(
                "flex min-w-0 items-center gap-3 rounded-[18px] p-4 text-left outline outline-1 -outline-offset-1 transition-[background-color,outline-color] duration-200 focus-visible:ring-4 focus-visible:ring-accent/20 disabled:cursor-not-allowed",
                on
                  ? "bg-accent/10 outline-accent"
                  : "bg-secondary/50 outline-transparent hover:bg-secondary",
              )}
            >
              <span
                className={cn(
                  "grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors",
                  on ? "bg-accent text-accent-foreground" : "bg-card text-muted-foreground",
                )}
              >
                <o.icon className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">{o.title}</span>
                <span className="mt-0.5 block text-[13px] text-muted-foreground">{o.text}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-300 motion-reduce:transition-none",
          method === "code" ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden" inert={method !== "code"}>
          <div className="flex flex-wrap items-center gap-2 pt-4">
            <span className="mr-1 text-[13px] font-medium text-foreground">Code length</span>
            {LOGIN_CODE_LENGTHS.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={length === n}
                disabled={locked}
                onClick={() => setLength(n)}
                className={cn(
                  "h-9 rounded-full px-4 text-[13px] transition-colors",
                  length === n
                    ? "bg-accent text-accent-foreground"
                    : "bg-secondary text-foreground hover:bg-secondary/70",
                )}
              >
                {n} digits
              </button>
            ))}
          </div>
          <p className="mt-3 text-[13px] text-muted-foreground">
            Until a person has their own code, it is the last {length} digits of their mobile
            number. A person&apos;s own code keeps working if you change the length.
          </p>
        </div>
      </div>
      {settings && !settings.can_switch && (
        <p className="mt-3 text-[13px] text-muted-foreground">
          Only the Super Admin or Leadership can change this.
        </p>
      )}
    </section>
  );
}

const PRIVATE_GROUPS = [
  { title: "Leadership & Admin", roles: ["leadership", "admin"] },
  { title: "Finance, Payroll & HR", roles: ["finance", "accounts", "payroll", "hr", "hr_executive"] },
  { title: "Other office staff", roles: null },
  { title: "Field officers", roles: ["field_officer"] },
  { title: "Guards & site staff", roles: ["guard", "driver", ""] },
] as const;

/** Who must choose a code only they know. A switch covers a group of roles; the next log in asks the person. */
function PrivateCodeCard({ settings }: { settings: LoginCodeSettings }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: savePrivateRoles,
    onSuccess: (next) => { qc.setQueryData(SETTINGS_QK, next); toast.success("Saved. People are asked the next time they open Radiant."); },
    onError: (e) => toast.error(errorText(e, "Could not save. Please try again.")),
  });
  const all = settings.roles ?? [];
  const on = settings.private_roles ?? [];
  const named = PRIVATE_GROUPS.flatMap((g) => g.roles ?? []) as string[];
  const flip = async (title: string, keys: string[], people: number, turnOn: boolean) => {
    const ok = await confirmAction(turnOn
      ? { title: `Ask ${title} for a private code?`, description: `${people} people must choose their own code of 6 digits the next time they open Radiant. The last digits of their mobile number then stop working for them.`, confirmText: "Switch on" }
      : { title: `Stop asking ${title}?`, description: "Codes already chosen keep working. People without one go on using the last digits of their mobile number.", confirmText: "Switch off" });
    if (ok) save.mutate(turnOn ? [...new Set([...on, ...keys])] : on.filter((r) => !keys.includes(r)));
  };
  return (
    <section className="rounded-[22px] bg-card p-4 sm:p-6">
      <h2 className="text-lg font-medium leading-tight text-foreground">Who must choose a private code</h2>
      <p className="mt-1 text-[13px] text-muted-foreground">Radiant asks each person once. Nobody else can see the code. If someone forgets it, use the default code below and they choose again.</p>
      <div className="mt-3 divide-y divide-border/60">
        {PRIVATE_GROUPS.map((g) => {
          const rows = all.filter((r) => (g.roles ? (g.roles as readonly string[]).includes(r.key) : !named.includes(r.key)));
          if (!rows.length) return null;
          const keys = rows.map((r) => r.key);
          const people = rows.reduce((n, r) => n + r.people, 0);
          const own = rows.reduce((n, r) => n + r.own, 0);
          const checked = keys.every((k) => on.includes(k));
          return (
            <div key={g.title} className="flex min-h-14 items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{g.title}</p>
                <p className="text-[13px] text-muted-foreground">{own} of {people} have their own code</p>
              </div>
              <Switch aria-label={`Private code for ${g.title}`} checked={checked} disabled={!settings.can_switch || save.isPending} onCheckedChange={(v) => void flip(g.title, keys, people, v)} />
            </div>
          );
        })}
      </div>
    </section>
  );
}

function PeopleCard({ settings }: { settings: LoginCodeSettings | undefined }) {
  const ready = useHasSupabaseSession();
  const [query, setQuery] = useSessionState("login-codes:search", "");
  const [filter, setFilter] = useSessionState<LoginCodeFilter>("login-codes:filter", "all");
  const [page, setPage] = useState(0);
  const [typed, setTyped] = useState(query);
  const q = useDeferredValue(typed.trim());
  useEffect(() => {
    const t = setTimeout(() => {
      setTyped(query);
      setPage(0);
    }, 180);
    return () => clearTimeout(t);
  }, [query]);
  const [editing, setEditing] = useState<LoginCodePerson | null>(null);
  const qc = useQueryClient();

  const people = useQuery({
    queryKey: ["login-codes", "people", q, filter, page],
    queryFn: () => listLoginCodePeople(q, filter, PAGE, page * PAGE),
    enabled: ready,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const rows = people.data?.rows ?? [];
  const total = people.data?.counts[filter] ?? 0;
  const length = settings?.code_length ?? 4;

  const reset = async (p: LoginCodePerson) => {
    const ok = await confirmAction({
      title: `Use the default code for ${p.name ?? "this person"}?`,
      description: `Their own code stops working. They will log in with the last ${length} digits of their mobile number.`,
      confirmText: "Use default code",
    });
    if (!ok) return;
    try {
      await setLoginCode(p.id, null);
      toast.success(`${p.name ?? "Employee"} is back on the default code`);
      await qc.invalidateQueries({ queryKey: ["login-codes", "people"] });
    } catch (e) {
      toast.error(errorText(e, "Could not change the code. Please try again."));
    }
  };

  const tab = (value: LoginCodeFilter, label: string) => ({
    value,
    label,
    count: people.data?.counts[value] ?? null,
  });
  return (
    <>
      <RegisterCard
        title="People"
        subtitle="Active employees only. Anyone deactivated leaves this list and cannot log in."
        tabs={
          <RegisterTabs
            label="Code type"
            value={filter}
            onChange={(v) => {
              setFilter(v as LoginCodeFilter);
              setPage(0);
            }}
            items={[
              tab("all", "All"),
              tab("default", "Default code"),
              tab("own", "Own code"),
              tab("nomobile", "No mobile"),
            ]}
          />
        }
        search={
          <RegisterSearch
            value={query}
            onChange={setQuery}
            placeholder="Name, mobile or employee ID"
          />
        }
        count={
          people.data
            ? `${total.toLocaleString("en-IN")} ${total === 1 ? "person" : "people"}`
            : "Loading…"
        }
      >
        <table
          className={cn(
            "ios-table w-full text-left text-sm transition-opacity duration-150",
            people.isPlaceholderData && "opacity-60",
          )}
          aria-busy={people.isFetching}
        >
          <thead>
            <tr className="border-b border-border text-[12px] text-muted-foreground">
              <th className="px-4 py-3 font-medium">Employee</th>
              <th className="px-4 py-3 font-medium">Mobile number</th>
              <th className="px-4 py-3 font-medium">Designation</th>
              <th className="px-4 py-3 font-medium">Access role</th>
              <th className="px-4 py-3 font-medium">Login code</th>
              <th className="px-4 py-3 text-right font-medium" data-col="actions">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {people.isLoading || !ready ? (
              Array.from({ length: 8 }, (_, i) => (
                <tr key={i} aria-hidden>
                  <td colSpan={6} className="px-4 py-2">
                    <div className="h-8 animate-pulse rounded-full bg-secondary motion-reduce:animate-none" />
                  </td>
                </tr>
              ))
            ) : people.isError ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center">
                  <p className="text-sm font-medium text-foreground">
                    {errorText(people.error, "Could not load the list.")}
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-3"
                    onClick={() => people.refetch()}
                  >
                    Try again
                  </Button>
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center">
                  <UserX className="mx-auto h-6 w-6 text-muted-foreground" />
                  <p className="mt-2 text-sm font-medium text-foreground">
                    {q ? `No active employee matches “${q}”` : "Nobody here"}
                  </p>
                  {q && (
                    <p className="mt-1 text-[13px] text-muted-foreground">
                      Check the spelling, or see if the employee is deactivated.
                    </p>
                  )}
                </td>
              </tr>
            ) : (
              rows.map((p) => (
                <tr
                  key={p.id}
                  className="border-t border-border transition-colors hover:bg-secondary/60"
                >
                  <td data-label="Employee" className="px-4 py-3">
                    <RegisterNameCell name={p.name ?? "—"} secondary={p.code ?? undefined} />
                  </td>
                  <td data-label="Mobile number" className="px-4 py-3 tabular-nums">
                    {p.mobile || <span className="text-destructive">Not added</span>}
                  </td>
                  <td data-label="Designation" className="px-4 py-3">
                    {p.designation ?? "—"}
                  </td>
                  <td data-label="Access role" className="px-4 py-3">
                    {p.role_name ?? "—"}
                  </td>
                  <td data-label="Login code" className="px-4 py-3">
                    {p.role === "super_admin" ? (
                      <span className="text-muted-foreground">Fixed on the server</span>
                    ) : p.own ? (
                      <span
                        className="inline-flex items-center gap-1.5 text-foreground"
                        title={p.set_by ? `Set by ${p.set_by}` : undefined}
                      >
                        <KeyRound className="h-3.5 w-3.5 text-accent" /> Own {p.length}-digit code
                      </span>
                    ) : p.mobile ? (
                      <span className="text-muted-foreground">Last {length} digits of mobile</span>
                    ) : (
                      <span className="text-muted-foreground">Cannot log in</span>
                    )}
                  </td>
                  <td data-label="" data-col="actions" className="px-4 py-2">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!p.can_set || !p.mobile}
                        title={
                          !p.can_set
                            ? "Only the Super Admin can change this account's code"
                            : !p.mobile
                              ? "Add a mobile number first"
                              : undefined
                        }
                        onClick={() => setEditing(p)}
                      >
                        {p.own ? "Change code" : "Set code"}
                      </Button>
                      <RowActionsMenu
                        actions={[
                          {
                            label: "Use default code",
                            icon: RotateCcw,
                            onClick: () => void reset(p),
                            hidden: !p.own || !p.can_set,
                          },
                        ]}
                      />
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </RegisterCard>
      {total > PAGE && (
        <div className="flex items-center justify-between gap-3 px-1">
          <span className="text-[13px] tabular-nums text-muted-foreground">
            {(page * PAGE + 1).toLocaleString("en-IN")}–
            {Math.min(total, (page + 1) * PAGE).toLocaleString("en-IN")} of{" "}
            {total.toLocaleString("en-IN")}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0}
              onClick={() => setPage((n) => n - 1)}
            >
              <ChevronLeft className="mr-1 h-4 w-4" />
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={(page + 1) * PAGE >= total}
              onClick={() => setPage((n) => n + 1)}
            >
              Next
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
      <CodeDialog
        key={editing?.id ?? "none"}
        person={editing}
        length={length}
        active={settings?.method === "code"}
        onClose={() => setEditing(null)}
      />
    </>
  );
}

function CodeDialog({
  person,
  length,
  active,
  onClose,
}: {
  person: LoginCodePerson | null;
  length: number;
  active: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [saved, setSaved] = useState(false);
  const warning = code.length === length ? weakLoginCode(code, person?.mobile ?? null) : null;
  const save = useMutation({
    mutationFn: () => setLoginCode(person!.id, code),
    onSuccess: () => {
      setSaved(true);
      void qc.invalidateQueries({ queryKey: ["login-codes", "people"] });
    },
    onError: (e) => toast.error(errorText(e, "Could not save the code. Please try again.")),
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success("Code copied");
    } catch {
      toast.error("Could not copy. Please note the code down.");
    }
  };
  return (
    <Dialog open={!!person} onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{saved ? "Code saved" : `Login code for ${person?.name ?? ""}`}</DialogTitle>
          <DialogDescription>
            {saved
              ? "Give this code to the person now. For safety it is not shown again, but you can set a new one any time."
              : `Mobile ${person?.mobile ?? ""}. Type ${length} digits, or let Radiant choose.`}
          </DialogDescription>
        </DialogHeader>
        {saved ? (
          <div className="flex items-center justify-between gap-3 rounded-[18px] bg-secondary/60 px-5 py-4">
            <span className="text-2xl font-semibold tracking-[0.3em] tabular-nums text-foreground">
              {code}
            </span>
            <Button variant="outline" size="sm" onClick={copy}>
              <Copy className="mr-1.5 h-3.5 w-3.5" />
              Copy
            </Button>
          </div>
        ) : (
          <form
            id="login-code-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (code.length === length) save.mutate();
            }}
          >
            <div className="flex gap-2">
              <Input
                autoFocus
                inputMode="numeric"
                autoComplete="off"
                aria-label={`${length}-digit login code`}
                placeholder={"•".repeat(length)}
                value={code}
                maxLength={length}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, length))}
                className="h-12 text-center text-xl font-semibold tracking-[0.3em] tabular-nums"
              />
              <Button
                type="button"
                variant="outline"
                className="h-12 shrink-0"
                onClick={() => setCode(randomLoginCode(length, person?.mobile ?? null))}
              >
                <Shuffle className="mr-1.5 h-4 w-4" />
                Choose for me
              </Button>
            </div>
            <p
              role="status"
              className={cn(
                "mt-2 min-h-5 text-[13px]",
                warning ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {warning ??
                (active
                  ? "The old code stops working at once."
                  : "It will be used once login codes are switched on.")}
            </p>
          </form>
        )}
        <DialogFooter>
          {saved ? (
            <Button onClick={onClose}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={onClose} disabled={save.isPending}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="login-code-form"
                disabled={code.length !== length || save.isPending}
              >
                {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {save.isPending ? "Saving…" : "Save code"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
