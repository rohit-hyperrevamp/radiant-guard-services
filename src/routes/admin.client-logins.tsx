import { useDeferredValue, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Copy, KeyRound, Loader2, Pencil, Plus, Power, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import {
  RegisterCard,
  RegisterNameCell,
  RegisterSearch,
  RowActionsMenu,
} from "@/components/RegisterCard";
import { confirmAction } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  closeClientQuery,
  getClientLogins,
  newClientCode,
  saveClientLogin,
  searchClientSites,
  setClientLoginActive,
  type ClientLoginPerson,
  type ClientLoginSite,
} from "@/lib/client-logins";
import { clientDate, clientPeriod } from "@/lib/client-portal";
import { rankBySearch } from "@/lib/search-match";
import { useHasSupabaseSession } from "@/lib/supabase-ready";
import { useSessionState } from "@/lib/use-session-state";
import { errorText } from "@/lib/form-copy";

export const Route = createFileRoute("/admin/client-logins")({
  head: () => ({
    meta: [
      { title: "Client Logins | Radiant Guard Services" },
      {
        name: "description",
        content: "Let a client see their own approved attendance and invoices.",
      },
    ],
  }),
  component: ClientLoginsPage,
});

const QK = ["client-logins"] as const;

function ClientLoginsPage() {
  const ready = useHasSupabaseSession();
  const qc = useQueryClient();
  const [query, setQuery] = useSessionState("client-logins:search", "");
  const [editing, setEditing] = useState<ClientLoginPerson | "new" | null>(null);
  const [code, setCode] = useState<{ name: string; mobile: string; code: string } | null>(null);
  const list = useQuery({ queryKey: QK, queryFn: getClientLogins, enabled: ready });
  const refresh = () => qc.invalidateQueries({ queryKey: QK });
  const people = rankBySearch(
    list.data?.people ?? [],
    query,
    (p) => [p.name, p.mobile, ...p.sites.flatMap((s) => [s.code, s.name])],
    (p) => (p.active ? 0 : 1),
  );
  const queries = list.data?.queries ?? [];

  const makeCode = async (p: Pick<ClientLoginPerson, "id" | "name" | "mobile" | "code_set_at">) => {
    if (p.code_set_at) {
      const ok = await confirmAction({
        title: `New code for ${p.name}?`,
        description: "The old code stops working and they are logged out everywhere.",
        confirmText: "Make new code",
      });
      if (!ok) return;
    }
    try {
      setCode({ name: p.name, mobile: p.mobile, code: await newClientCode(p.id) });
      await refresh();
    } catch (e) {
      toast.error(errorText(e, "Could not make a code. Please try again."));
    }
  };
  const toggle = async (p: ClientLoginPerson) => {
    if (p.active) {
      const ok = await confirmAction({
        title: `Switch off ${p.name}?`,
        description:
          "They are logged out at once and cannot log in until you switch them on again.",
        confirmText: "Switch off",
      });
      if (!ok) return;
    }
    try {
      await setClientLoginActive(p.id, !p.active);
      toast.success(p.active ? `${p.name} is switched off` : `${p.name} is switched on`);
      await refresh();
    } catch (e) {
      toast.error(errorText(e, "Could not change this. Please try again."));
    }
  };
  const close = useMutation({
    mutationFn: closeClientQuery,
    onSuccess: () => {
      toast.success("Query closed");
      return refresh();
    },
    onError: (e) => toast.error(errorText(e, "Could not close the query. Please try again.")),
  });

  return (
    <div className="page-shell space-y-4">
      <PageHeader
        icon={Building2}
        title="Client Logins"
        description="A client sees only their own sites: approved attendance and issued invoices."
        crumbs={[
          { label: "Control Center", to: "/admin/control-center" },
          { label: "Client Logins" },
        ]}
        actions={
          list.data && (
            <Button onClick={() => setEditing("new")}>
              <Plus className="mr-1.5 h-4 w-4" />
              Add person
            </Button>
          )
        }
      />
      {list.isError ? (
        <div role="alert" className="rounded-[22px] bg-card px-6 py-12 text-center">
          <p className="text-sm font-medium text-foreground">
            {errorText(list.error, "Could not open client logins.")}
          </p>
          <Button variant="outline" size="sm" className="mt-4" onClick={() => list.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          {queries.length > 0 && (
            <section className="rounded-[22px] bg-card p-4 sm:p-6">
              <h2 className="text-lg font-medium text-foreground">
                Open queries ({queries.length})
              </h2>
              <ul className="mt-2 divide-y divide-border">
                {queries.map((q) => (
                  <li key={q.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1 basis-72">
                      <p className="break-words text-sm text-foreground">“{q.note}”</p>
                      <p className="mt-0.5 text-[13px] text-muted-foreground">
                        {q.by} · {q.site} ({q.site_code}) · {clientPeriod(q.start, q.end)} · sent{" "}
                        {clientDate(q.at)}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button asChild size="sm" variant="outline">
                        <Link
                          to="/admin/attendance/$unitId"
                          params={{ unitId: q.unit_id }}
                          search={{ start: q.start, end: q.end } as never}
                        >
                          Open attendance
                        </Link>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={close.isPending}
                        onClick={() => close.mutate(q.id)}
                      >
                        Close query
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <RegisterCard
            title="People"
            subtitle="They log in at /client on this website, with their mobile number and their own code."
            search={
              <RegisterSearch
                value={query}
                onChange={setQuery}
                placeholder="Name, mobile or site"
              />
            }
            count={
              list.data
                ? `${people.length} ${people.length === 1 ? "person" : "people"}`
                : "Loading…"
            }
          >
            <table className="ios-table w-full text-left text-sm" aria-busy={list.isFetching}>
              <thead>
                <tr className="border-b border-border text-[12px] text-muted-foreground">
                  <th className="px-4 py-3 font-medium">Person</th>
                  <th className="px-4 py-3 font-medium">Sites</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Last login</th>
                  <th className="px-4 py-3 font-medium">Open queries</th>
                  <th className="px-4 py-3 text-right font-medium" data-col="actions">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {people.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-12 text-center text-sm text-muted-foreground"
                    >
                      {!list.data
                        ? "Loading…"
                        : query
                          ? `Nobody matches “${query}”`
                          : "No client can log in yet. Add a person to give a client access."}
                    </td>
                  </tr>
                ) : (
                  people.map((p) => (
                    <tr
                      key={p.id}
                      className="border-t border-border transition-colors hover:bg-secondary/60"
                    >
                      <td data-label="Person" className="px-4 py-3">
                        <RegisterNameCell name={p.name} secondary={p.mobile} />
                      </td>
                      <td
                        data-label="Sites"
                        className="px-4 py-3"
                        title={p.sites.map((s) => `${s.code} ${s.name}`).join(", ")}
                      >
                        {p.sites.length === 1
                          ? `${p.sites[0]!.code} · ${p.sites[0]!.name}`
                          : `${p.sites.length} sites`}
                      </td>
                      <td data-label="Status" className="px-4 py-3">
                        {!p.active ? (
                          <span className="text-muted-foreground">Switched off</span>
                        ) : p.code_set_at ? (
                          "Can log in"
                        ) : (
                          <span className="text-amber-700 dark:text-amber-400">No code yet</span>
                        )}
                      </td>
                      <td data-label="Last login" className="px-4 py-3 tabular-nums">
                        {p.last_login ? (
                          clientDate(p.last_login)
                        ) : (
                          <span className="text-muted-foreground">Never</span>
                        )}
                      </td>
                      <td data-label="Open queries" className="px-4 py-3 tabular-nums">
                        {p.open_queries}
                      </td>
                      <td data-label="" data-col="actions" className="px-4 py-2">
                        <div className="flex items-center justify-end gap-1">
                          <Button size="sm" variant="outline" onClick={() => setEditing(p)}>
                            <Pencil className="mr-1.5 h-3.5 w-3.5" />
                            Edit
                          </Button>
                          <RowActionsMenu
                            actions={[
                              {
                                label: p.code_set_at ? "Change code" : "Make code",
                                icon: KeyRound,
                                onClick: () => void makeCode(p),
                              },
                              {
                                label: p.active ? "Switch off" : "Switch on",
                                icon: Power,
                                onClick: () => void toggle(p),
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
        </>
      )}
      {editing && (
        <PersonDialog
          person={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async (saved) => {
            setEditing(null);
            await refresh();
            if (saved.isNew) await makeCode({ ...saved, code_set_at: null });
          }}
        />
      )}
      <CodeDialog code={code} onClose={() => setCode(null)} />
    </div>
  );
}

function PersonDialog({
  person,
  onClose,
  onSaved,
}: {
  person: ClientLoginPerson | null;
  onClose: () => void;
  onSaved: (p: { id: string; name: string; mobile: string; isNew: boolean }) => Promise<void>;
}) {
  const [name, setName] = useState(person?.name ?? "");
  const [mobile, setMobile] = useState(person?.mobile ?? "");
  const [sites, setSites] = useState<ClientLoginSite[]>(person?.sites ?? []);
  const [q, setQ] = useState("");
  const term = useDeferredValue(q.trim());
  const hits = useQuery({
    queryKey: ["client-logins", "sites", term],
    queryFn: () => searchClientSites(term),
    enabled: term.length >= 2,
    placeholderData: keepPreviousData,
  });
  const chosen = new Set(sites.map((s) => s.id));
  const save = useMutation({
    mutationFn: () =>
      saveClientLogin(
        person?.id ?? null,
        name.trim(),
        mobile,
        sites.map((s) => s.id),
      ),
    onSuccess: async (id) => {
      toast.success(person ? "Saved" : `${name.trim()} added`);
      await onSaved({ id, name: name.trim(), mobile, isNew: !person });
    },
    onError: (e) => toast.error(errorText(e, "Could not save. Please try again.")),
  });
  const valid = name.trim().length >= 2 && /^[6-9]\d{9}$/.test(mobile) && sites.length > 0;
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{person ? `Edit ${person.name}` : "Add a client person"}</DialogTitle>
          <DialogDescription>
            They will see every approved month and issued invoice of the sites you choose.
          </DialogDescription>
        </DialogHeader>
        <form
          id="client-login-form"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid && !save.isPending) save.mutate();
          }}
        >
          <label className="block text-[13px] font-medium text-foreground">
            Name
            <Input
              className="mt-1.5"
              value={name}
              maxLength={120}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="block text-[13px] font-medium text-foreground">
            Mobile number
            <Input
              className="mt-1.5 tabular-nums"
              inputMode="numeric"
              autoComplete="off"
              value={mobile}
              onChange={(e) => setMobile(e.target.value.replace(/\D/g, "").slice(-10))}
              placeholder="10 digits"
            />
          </label>
          <div>
            <label className="block text-[13px] font-medium text-foreground">
              Sites ({sites.length})
              <Input
                className="mt-1.5"
                value={q}
                autoComplete="off"
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search client name or CLI code"
              />
            </label>
            {term.length >= 2 && (
              <ul
                className="mt-2 max-h-52 overflow-y-auto rounded-[14px] border border-border"
                data-lenis-prevent
              >
                {(hits.data ?? []).map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      data-panel
                      disabled={chosen.has(s.id)}
                      onClick={() =>
                        setSites((l) => [...l, { id: s.id, name: s.name, code: s.code }])
                      }
                      className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-secondary disabled:opacity-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-foreground">{s.name}</span>
                        <span className="block truncate text-[12px] text-muted-foreground">
                          {[s.code, s.client, s.live ? "" : "Inactive"].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className="shrink-0 text-[12px] text-muted-foreground">
                        {chosen.has(s.id) ? "Added" : "Add"}
                      </span>
                    </button>
                  </li>
                ))}
                {!hits.data?.length && (
                  <li className="px-3 py-3 text-sm text-muted-foreground">
                    {hits.isError
                      ? "Could not search. Please try again."
                      : hits.isFetching
                        ? "Searching…"
                        : "No client site found."}
                  </li>
                )}
              </ul>
            )}
            {sites.length > 0 && (
              <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto" data-lenis-prevent>
                {sites.map((s) => (
                  <li
                    key={s.id}
                    className="flex items-center justify-between gap-2 rounded-[12px] bg-secondary/60 py-1 pl-3 pr-1 text-sm"
                  >
                    <span className="min-w-0 truncate" title={s.name}>
                      {s.code} · {s.name}
                    </span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${s.code}`}
                      onClick={() => setSites((l) => l.filter((x) => x.id !== s.id))}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="client-login-form" disabled={!valid || save.isPending}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {person ? "Save" : "Save and make code"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CodeDialog({
  code,
  onClose,
}: {
  code: { name: string; mobile: string; code: string } | null;
  onClose: () => void;
}) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code!.code);
      toast.success("Code copied");
    } catch {
      toast.error("Could not copy. Please note the code down.");
    }
  };
  return (
    <Dialog open={!!code} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Code for {code?.name}</DialogTitle>
          <DialogDescription>
            Give this code to them yourself; Radiant sends no message. It is shown only now, and you
            can make a new one any time.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between gap-3 rounded-[18px] bg-secondary/60 px-5 py-4">
          <span className="text-2xl font-semibold tracking-[0.2em] tabular-nums text-foreground">
            {code?.code}
          </span>
          <Button variant="outline" size="sm" onClick={copy}>
            <Copy className="mr-1.5 h-3.5 w-3.5" />
            Copy
          </Button>
        </div>
        <p className="text-[13px] text-muted-foreground">
          Mobile {code?.mobile} · they log in at /client on this website.
        </p>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
