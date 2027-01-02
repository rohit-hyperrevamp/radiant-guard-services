// Rate revision (owner 21-Dec):
//  • ReviseRatesDialog — opens as soon as leadership allows the revision: every role of the contract; picking a
//    role copies the present rate as the revised draft and opens the rate editor on it. "Next: send to client".
//  • SendToClientWizard — 1 Email (editable, prefilled) → 2 Attachments (rate comparison: current | revised |
//    difference, generated from the drafts; notification documents of the statutory / government change, any
//    number) → 3 Recipients (client email(s), cc; colleagues told inside Radiant — leadership + invoice team ticked)
//    → 4 Review & send. Sends from Radiant's company email when it is set up, else from the rep's own email
//    (attachments downloaded, email app opened), then records it (crm_rate_revision_send) — the journey moves to
//    "Did the client accept?".
import { matchesSearch } from "@/lib/search-match";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  Mail,
  Paperclip,
  Search,
  Send,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { GuidedForm, useGuidedFormCloseGuard } from "@/components/GuidedForm";
import { ResourceRateRevisions } from "@/components/ResourceRateRevisions";
import { ResourceFormDialog } from "@/components/contracts/ResourceFormDialog";
import { mapContractResourceRow } from "@/lib/contract-lines";
import {
  compareTotals,
  defaultRevisionEmail,
  emailBodyHtml,
  parseEmails,
  type RoleCompare,
} from "@/lib/rate-revision-compare";
import { rateComparisonPdf } from "@/lib/rate-revision-pdf";
import { runExport } from "@/lib/export-progress";
import { saveFile } from "@/lib/save-file";
import { sendRateRevisionEmail } from "@/lib/rate-revision-email.functions";
import { errorText } from "@/lib/form-copy";
import { inrExact as inr } from "@/lib/crm";
import { cn } from "@/lib/utils";

type Row = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as {
  from: (t: string) => any;
  rpc: (fn: string, args?: Record<string, unknown>) => any;
};
const BUCKET = "contract-copies";
const MAX_FILE = 15 * 1024 * 1024;

export type WizardRevision = {
  id: string;
  contract_id?: string;
  status: string;
  reason: string;
  effective_from: string | null;
  round: number;
  email_subject?: string;
  email_body?: string;
  client_emails?: string[];
  cc_emails?: string[];
  notice_files?: { path: string; name: string; size: number }[];
  notify_ids?: string[];
};
export type WizardRole = {
  id: string;
  name: string;
  res: Row;
  hasDraft: boolean;
  people: number;
  shiftHours: number;
};

const fmtSize = (n: number) =>
  n > 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;
const safeName = (s: string) =>
  s
    .replace(/[^\w.\- ]+/g, "_")
    .replace(/\s+/g, " ")
    .slice(0, 120);
const longDate = (iso: string) =>
  iso
    ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";
/** Step after leadership allows: revise each role (old rate already filled in), then go on to send. */
export function ReviseRatesDialog({
  roles,
  contractStart,
  contractEnd,
  clientName,
  onChanged,
  onNext,
  onClose,
}: {
  roles: WizardRole[];
  contractStart: string;
  contractEnd: string;
  clientName: string;
  onChanged: () => void;
  onNext: () => void;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const role = roles.find((r) => r.id === picked) ?? null;
  const drafted = roles.filter((r) => r.hasDraft).length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Revise the rates · {clientName}</DialogTitle>
          <DialogDescription>
            Pick a designation — its present rate is copied in. Change what is being revised (billing and
            salary) and save. Do this for every designation that changes, then send it to the client.
          </DialogDescription>
        </DialogHeader>
        <ul className="grid gap-2 sm:grid-cols-2">
          {roles.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => setPicked(r.id)}
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors",
                  picked === r.id
                    ? "border-accent/60 bg-accent/10 ring-1 ring-accent/30"
                    : "border-border hover:bg-muted/50",
                )}
              >
                <span>
                  <span className="block text-sm font-semibold">{r.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {r.shiftHours}-hour duty · {r.people} {r.people === 1 ? "person" : "people"}
                  </span>
                </span>
                {r.hasDraft ? (
                  <span className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Revised
                  </span>
                ) : (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                    Not revised
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
        {role ? (
          <div className="rounded-xl border border-dashed border-primary/40 bg-primary/5 p-3">
            <div className="text-sm font-semibold">{role.name}</div>
            <ResourceRateRevisions
              key={role.id}
              resource={{ ...mapContractResourceRow(role.res), id: role.id }}
              label={role.name}
              canEdit
              approveViaWorkflow
              autoEdit
              Editor={ResourceFormDialog}
              contractStartDate={contractStart}
              contractEndDate={contractEnd}
              onDraftSaved={onChanged}
              onPresentChanged={onChanged}
            />
          </div>
        ) : null}
        <DialogFooter className="items-center gap-2 sm:justify-between">
          <span className="text-xs text-muted-foreground">
            {drafted} of {roles.length} {roles.length === 1 ? "designation" : "designations"} revised
          </span>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button disabled={drafted === 0} onClick={onNext}>
              <Send className="mr-1.5 h-4 w-4" /> Next: send to client
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Person = {
  candidate_id: string;
  full_name: string;
  department: string;
  role_key: string;
  default_pick: boolean;
};
type Notice = { path: string; name: string; size: number };

const STEPS = [
  { key: "email", label: "Email", caption: "Start date and the message" },
  { key: "files", label: "Attachments", caption: "Rate comparison and notifications" },
  { key: "people", label: "Recipients", caption: "Client and colleagues" },
  { key: "review", label: "Review & send", caption: "Check and send" },
];

export function SendToClientWizard({
  revision,
  client,
  contractCode,
  repName,
  roles,
  onDone,
  onClose,
}: {
  revision: WizardRevision;
  client: string;
  contractCode: string;
  repName: string;
  roles: RoleCompare[];
  onDone: () => void;
  onClose: () => void;
}) {
  const closeGuard = useGuidedFormCloseGuard(onClose);
  const [step, setStep] = useState("email");
  const [from, setFrom] = useState(revision.effective_from ?? "");
  const [notices, setNotices] = useState<Notice[]>(revision.notice_files ?? []);
  const draftEmail = (d: string, n: number) =>
    defaultRevisionEmail({
      client,
      contractCode,
      effectiveFrom: d,
      reason: revision.reason,
      repName,
      roles,
      noticeCount: n,
    });
  const [subject, setSubject] = useState(
    revision.email_subject || (from ? draftEmail(from, notices.length).subject : ""),
  );
  const [body, setBody] = useState(
    revision.email_body || (from ? draftEmail(from, notices.length).body : ""),
  );
  const [emailEdited, setEmailEdited] = useState(!!revision.email_body);
  const [toText, setToText] = useState((revision.client_emails ?? []).join(", "));
  const [ccText, setCcText] = useState((revision.cc_emails ?? []).join(", "));
  const [uploading, setUploading] = useState(0);
  const [roleTab, setRoleTab] = useState(0);
  const [peopleQuery, setPeopleQuery] = useState("");
  const [picked, setPicked] = useState<Set<string> | null>(
    revision.notify_ids?.length ? new Set(revision.notify_ids) : null,
  );
  const [ownMail, setOwnMail] = useState<null | {
    comparison: string;
    blob: Blob;
    fileName: string;
  }>(null);

  const peopleQ = useQuery({
    queryKey: ["crm", "rate-revision-people"],
    queryFn: async (): Promise<Person[]> => {
      const { data, error } = await db.rpc("crm_rate_revision_people");
      if (error) throw new Error(error.message);
      return (data ?? []) as Person[];
    },
  });
  const people = peopleQ.data ?? [];
  const chosen = picked ?? new Set(people.filter((p) => p.default_pick).map((p) => p.candidate_id));
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const deferredPeopleQuery = useDeferredValue(peopleQuery);
  const shownPeople = useMemo(() => {
    const q = deferredPeopleQuery.trim().toLowerCase();
    const list = q
      ? people.filter((p) => matchesSearch(q, [p.full_name, p.department, p.role_key]))
      : people.filter((p) => p.default_pick || chosen.has(p.candidate_id));
    return list.slice(0, 80);
  }, [people, deferredPeopleQuery, chosen]);

  const to = parseEmails(toText);
  const cc = parseEmails(ccText);
  const t = compareTotals(roles);
  const done = {
    email: !!from && subject.trim().length >= 3 && body.trim().length >= 10,
    files: roles.length > 0 && uploading === 0,
    people: to.ok.length > 0 && to.bad.length === 0 && cc.bad.length === 0,
    review: false,
  } as Record<string, boolean>;

  // Changing the date (or the number of notices) refreshes the standard text until the rep edits it.
  const setDate = (d: string) => {
    setFrom(d);
    if (!emailEdited && d) {
      const m = draftEmail(d, notices.length);
      setSubject(m.subject);
      setBody(m.body);
    }
  };
  const refreshText = (n: number) => {
    if (!emailEdited && from) {
      const m = draftEmail(from, n);
      setSubject(m.subject);
      setBody(m.body);
    }
  };

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files);
    setUploading((n) => n + list.length);
    const added: Notice[] = [];
    for (const f of list) {
      try {
        if (f.size > MAX_FILE) throw new Error(`${f.name} is larger than 15 MB`);
        const path = `rate-revision-files/${revision.id}/notices/${Date.now()}-${safeName(f.name)}`;
        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(path, f, { contentType: f.type || "application/octet-stream", upsert: false });
        if (error) throw new Error(error.message);
        added.push({ path, name: f.name, size: f.size });
      } catch (e) {
        toast.error(errorText(e, `Could not upload ${f.name}`));
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (added.length) {
      setNotices((cur) => {
        const next = [...cur, ...added];
        refreshText(next.length);
        return next;
      });
    }
  }
  const removeNotice = (p: string) => {
    setNotices((cur) => {
      const next = cur.filter((n) => n.path !== p);
      refreshText(next.length);
      return next;
    });
    void supabase.storage.from(BUCKET).remove([p]);
  };
  const openNotice = async (p: string) => {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrl(p, 300);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
  };
  const comparisonFileName = `Rate comparison - ${safeName(client)} - from ${from || "date"}.pdf`;
  const previewPdf = () =>
    runExport({ title: "Rate comparison" }, async (progress) => {
      await progress.step("Making the PDF");
      await saveFile(await rateComparisonPdf({ client, contractCode, effectiveFrom: from, roles }), comparisonFileName);
    });

  const record = async (comparison: string, delivery: "radiant" | "own_mail", messageId = "") =>
    (await db.rpc("crm_rate_revision_send", {
      _id: revision.id,
      _effective_from: from,
      _subject: subject,
      _body: body,
      _to: to.ok,
      _cc: cc.ok,
      _comparison: comparison,
      _files: notices,
      _notify: Array.from(chosen),
      _delivery: delivery,
      _message_id: messageId,
    })) as { data: number | null; error: { message: string } | null };

  // The email went out but saving that failed: trying again only saves it, the client is not emailed twice.
  const mailed = useRef<{ comparison: string; id: string } | null>(null);
  const send = useMutation({
    mutationFn: async () => {
      if (mailed.current) {
        const r = await record(mailed.current.comparison, "radiant", mailed.current.id);
        if (r.error) throw new Error(`The email was sent, but it could not be recorded. Try again: ${r.error.message}`);
        return { mode: "radiant" as const, told: r.data ?? 0 };
      }
      const blob = await rateComparisonPdf({ client, contractCode, effectiveFrom: from, roles });
      const comparison = `rate-revision-files/${revision.id}/comparison-${Date.now()}.pdf`;
      const up = await supabase.storage
        .from(BUCKET)
        .upload(comparison, blob, { contentType: "application/pdf" });
      if (up.error) throw new Error(up.error.message);
      try {
        const sent = await sendRateRevisionEmail({
          data: {
            revisionId: revision.id,
            to: to.ok,
            cc: cc.ok,
            subject,
            html: emailBodyHtml(body),
            text: body,
            files: [
              { path: comparison, name: comparisonFileName },
              ...notices.map((n) => ({ path: n.path, name: n.name })),
            ],
          },
        });
        mailed.current = { comparison, id: sent.id };
        const r = await record(comparison, "radiant", sent.id);
        if (r.error) throw new Error(`The email was sent, but it could not be recorded. Press Send again to record it (no second email). ${r.error.message}`);
        return { mode: "radiant" as const, told: r.data ?? 0 };
      } catch (e) {
        if (/EMAIL_NOT_CONFIGURED|refused the message \[40[13]\]/.test(String((e as Error)?.message ?? ""))) {
          setOwnMail({ comparison, blob, fileName: comparisonFileName });
          return { mode: "own" as const, told: 0 };
        }
        throw e;
      }
    },
    onSuccess: (r) => {
      if (r.mode === "radiant") {
        toast.success(
          `Emailed to ${to.ok.join(", ")}${r.told ? ` · ${r.told} colleague${r.told === 1 ? "" : "s"} informed` : ""}`,
        );
        onDone();
      }
    },
    onError: (e) => toast.error(errorText(e, "Could not send")),
  });
  const recordOwn = useMutation({
    mutationFn: async () => {
      const r = await record(ownMail!.comparison, "own_mail");
      if (r.error) throw new Error(r.error.message);
      return r.data ?? 0;
    },
    onSuccess: (told) => {
      toast.success(
        `Recorded as sent${told ? ` · ${told} colleague${told === 1 ? "" : "s"} informed` : ""}`,
      );
      onDone();
    },
    onError: (e) => toast.error(errorText(e, "Could not save")),
  });

  if (ownMail) {
    const mailto = `mailto:${to.ok.join(",")}?${cc.ok.length ? `cc=${encodeURIComponent(cc.ok.join(","))}&` : ""}subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Send it from your own email</DialogTitle>
            <DialogDescription>
              Radiant's company email is not set up yet, so the email cannot go out from here.
              Download the attachments, open your email, attach them and send — then press “I sent
              it”.
            </DialogDescription>
          </DialogHeader>
          <ol className="space-y-2 text-sm">
            <li className="rounded-xl border border-border p-3">
              <div className="mb-2 font-medium">1. Download the attachments</div>
              <Button
                variant="outline"
                className="w-full justify-start"
                onClick={() => void saveFile(ownMail.blob, ownMail.fileName)}
              >
                <Download className="mr-1.5 h-4 w-4" /> {ownMail.fileName}
              </Button>
              {notices.map((n) => (
                <Button
                  key={n.path}
                  variant="outline"
                  className="mt-1.5 w-full justify-start"
                  onClick={() => void openNotice(n.path)}
                >
                  <Download className="mr-1.5 h-4 w-4" /> {n.name}
                </Button>
              ))}
            </li>
            <li className="rounded-xl border border-border p-3">
              <div className="mb-2 font-medium">2. Open the email (text already filled in)</div>
              <Button asChild variant="outline" className="w-full">
                <a href={mailto}>
                  <Mail className="mr-1.5 h-4 w-4" /> Open email to {to.ok.join(", ")}
                </a>
              </Button>
            </li>
          </ol>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Not yet
            </Button>
            <Button disabled={recordOwn.isPending} onClick={() => recordOwn.mutate()}>
              <Send className="mr-1.5 h-4 w-4" /> {recordOwn.isPending ? "Saving…" : "I sent it"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const role = roles[Math.min(roleTab, roles.length - 1)];
  const missing = [
    !done.email && "start date and email",
    !done.people && "client email address",
  ].filter(Boolean) as string[];
  return (
    <Dialog open onOpenChange={closeGuard.onOpenChange}>
      <DialogContent className="p-0">
        <DialogHeader className="sr-only">
          <DialogTitle>Send revised rates to the client</DialogTitle>
          <DialogDescription>
            {client} · {contractCode}
          </DialogDescription>
        </DialogHeader>
        <GuidedForm
          closeGuardRef={closeGuard.ref}
          title={`Send revised rates · ${client}`}
          steps={STEPS}
          stepKey={step}
          onStepChange={setStep}
          isStepComplete={(k) => !!done[k]}
          onCancel={onClose}
          entityLabel="email"
          onSubmit={() => {
            if (missing.length) {
              toast.warning(`Still needed: ${missing.join(", ")}`);
              return;
            }
            send.mutate();
          }}
          saving={send.isPending}
          submitLabel={send.isPending ? "Sending…" : "Send to client"}
          submitConfirms
        >
          {step === "email" ? (
            <div className="space-y-4">
              <label className="block max-w-xs space-y-1.5">
                <span className="text-sm font-medium">Revised rates start on *</span>
                <Input type="date" value={from} onChange={(e) => setDate(e.target.value)} />
                <span className="block text-xs text-muted-foreground">
                  The new rate applies from this day once leadership approves.
                </span>
              </label>
              <ClosedMonthNote contractId={revision.contract_id} from={from} />
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">Subject *</span>
                <Input
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    setEmailEdited(true);
                  }}
                  placeholder="Revised rates…"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="flex items-center justify-between text-sm font-medium">
                  Message *
                  {emailEdited && from ? (
                    <button
                      type="button"
                      className="text-xs font-normal text-primary hover:underline"
                      onClick={() => {
                        const m = draftEmail(from, notices.length);
                        setSubject(m.subject);
                        setBody(m.body);
                        setEmailEdited(false);
                      }}
                    >
                      Use the standard text again
                    </button>
                  ) : null}
                </span>
                <Textarea
                  rows={16}
                  value={body}
                  onChange={(e) => {
                    setBody(e.target.value);
                    setEmailEdited(true);
                  }}
                  placeholder={
                    from ? "" : "Choose the start date first — the standard text fills in."
                  }
                  className="font-[inherit] text-sm leading-relaxed"
                />
                <span className="block text-xs text-muted-foreground">
                  Change anything you like — this is exactly what the client receives.
                </span>
              </label>
            </div>
          ) : null}

          {step === "files" ? (
            <div className="space-y-5">
              <section className="rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <FileText className="h-4 w-4 text-primary" /> Attachment 1 · Rate comparison
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    disabled={!from}
                    onClick={() => void previewPdf()}
                  >
                    <Download className="mr-1.5 h-4 w-4" /> Download PDF
                  </Button>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Made from the revised rates — current rate, revised rate and the difference, line
                  by line. Attached automatically.
                </p>
                {roles.length > 1 ? (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {roles.map((r, i) => (
                      <button
                        key={r.role + i}
                        type="button"
                        onClick={() => setRoleTab(i)}
                        className={cn(
                          "rounded-full border px-3 py-1 text-xs",
                          i === roleTab
                            ? "border-accent bg-accent/10 font-semibold"
                            : "border-border text-muted-foreground",
                        )}
                      >
                        {r.role}
                      </button>
                    ))}
                  </div>
                ) : null}
                {role ? (
                  <table className="mt-3 w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs text-muted-foreground">
                        <th className="py-1.5 text-left font-medium">
                          {role.role} · per person / month
                        </th>
                        <th className="py-1.5 text-right font-medium">Current rate</th>
                        <th className="py-1.5 text-right font-medium">Revised rate</th>
                        <th className="py-1.5 text-right font-medium">Difference</th>
                      </tr>
                    </thead>
                    <tbody>
                      {role.rows.map((r, i) => (
                        <tr
                          key={i}
                          className={cn(
                            "border-b border-border/50",
                            r.total && "bg-muted/40 font-semibold",
                          )}
                        >
                          <td className="py-1.5 pr-2">{r.name}</td>
                          <td className="py-1.5 text-right tabular-nums">{inr(r.current)}</td>
                          <td className="py-1.5 text-right tabular-nums">{inr(r.revised)}</td>
                          <td
                            className={cn(
                              "py-1.5 text-right tabular-nums",
                              r.diff > 0
                                ? "text-amber-700 dark:text-amber-300"
                                : r.diff < 0
                                  ? "text-emerald-700 dark:text-emerald-300"
                                  : "text-muted-foreground",
                            )}
                          >
                            {r.diff === 0
                              ? "—"
                              : `${r.diff > 0 ? "+" : "−"}${inr(Math.abs(r.diff))}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
                <div className="mt-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
                  Total per month (all roles × people): <b>{inr(t.current)}</b> →{" "}
                  <b>{inr(t.revised)}</b>{" "}
                  <span className="text-muted-foreground">
                    ({t.diff >= 0 ? "+" : "−"}
                    {inr(Math.abs(t.diff))}, {t.pct}%)
                  </span>
                </div>
              </section>

              <section className="rounded-xl border border-border p-4">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Paperclip className="h-4 w-4 text-primary" /> Attachment 2 · Notification of the
                  change
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Upload the government / statutory notification behind the revision (minimum wage,
                  PF, ESIC…). You can add several documents.
                </p>
                <label
                  className={cn(
                    "mt-3 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border px-4 py-6 text-center text-sm hover:bg-muted/40",
                    uploading > 0 && "opacity-60",
                  )}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void upload(e.dataTransfer.files);
                  }}
                >
                  {uploading > 0 ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Upload className="h-5 w-5 text-muted-foreground" />
                  )}
                  <span className="font-medium">
                    {uploading > 0 ? `Uploading ${uploading}…` : "Choose files or drop them here"}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    PDF, photos, Word or Excel · up to 15 MB each
                  </span>
                  <input
                    type="file"
                    multiple
                    className="sr-only"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx"
                    onChange={(e) => {
                      void upload(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
                {notices.length ? (
                  <ul className="mt-3 space-y-1.5">
                    {notices.map((n) => (
                      <li
                        key={n.path}
                        className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                      >
                        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <button
                          type="button"
                          className="min-w-0 flex-1 truncate text-left hover:underline"
                          onClick={() => void openNotice(n.path)}
                        >
                          {n.name}
                        </button>
                        <span className="text-xs text-muted-foreground">{fmtSize(n.size)}</span>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          aria-label={`Remove ${n.name}`}
                          onClick={() => removeNotice(n.path)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                    No notification attached yet.
                  </p>
                )}
              </section>
            </div>
          ) : null}

          {step === "people" ? (
            <div className="space-y-5">
              <section className="space-y-3 rounded-xl border border-border p-4">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Mail className="h-4 w-4 text-primary" /> Client
                </div>
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium">Client email address *</span>
                  <Input
                    value={toText}
                    onChange={(e) => setToText(e.target.value)}
                    placeholder="name@client.com — several? separate with commas"
                  />
                  {to.bad.length ? (
                    <span className="block text-xs text-destructive">
                      Not an email address: {to.bad.join(", ")}
                    </span>
                  ) : null}
                </label>
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium">
                    CC <span className="font-normal text-muted-foreground">(optional)</span>
                  </span>
                  <Input
                    value={ccText}
                    onChange={(e) => setCcText(e.target.value)}
                    placeholder="Others at the client or at Radiant"
                  />
                  {cc.bad.length ? (
                    <span className="block text-xs text-destructive">
                      Not an email address: {cc.bad.join(", ")}
                    </span>
                  ) : null}
                </label>
              </section>
              <section className="space-y-3 rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Users className="h-4 w-4 text-primary" /> Inform inside Radiant · {chosen.size}{" "}
                    selected
                  </div>
                  <span className="text-xs text-muted-foreground">
                    Leadership and the invoice team are selected for you
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  They get a notice with the client, start date, reason and attachments.
                </p>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    className="pl-9"
                    value={peopleQuery}
                    onChange={(e) => setPeopleQuery(e.target.value)}
                    placeholder="Add someone from another department — search name or department"
                  />
                </div>
                {peopleQ.isLoading ? (
                  <p className="text-xs text-muted-foreground">Loading people…</p>
                ) : null}
                <ul className="grid max-h-72 gap-1.5 overflow-y-auto sm:grid-cols-2">
                  {shownPeople.map((p) => {
                    const on = chosen.has(p.candidate_id);
                    return (
                      <li key={p.candidate_id}>
                        <label
                          className={cn(
                            "flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm",
                            on ? "border-accent/50 bg-accent/10" : "border-border",
                          )}
                        >
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-[var(--accent)]"
                            checked={on}
                            onChange={() => toggle(p.candidate_id)}
                          />
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{p.full_name}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {p.department || p.role_key.replace(/_/g, " ")}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                {peopleQuery && !shownPeople.length ? (
                  <p className="text-xs text-muted-foreground">No one found.</p>
                ) : null}
              </section>
            </div>
          ) : null}

          {step === "review" ? (
            <div className="space-y-3 text-sm">
              {missing.length ? (
                <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-amber-800 dark:text-amber-200">
                  Still needed: {missing.join(", ")}
                </p>
              ) : null}
              <dl className="grid gap-x-4 gap-y-2 rounded-xl border border-border p-4 sm:grid-cols-[10rem_1fr]">
                <dt className="text-muted-foreground">Starts on</dt>
                <dd className="font-medium">{longDate(from) || "—"}</dd>
                <dt className="text-muted-foreground">To</dt>
                <dd>{to.ok.join(", ") || "—"}</dd>
                {cc.ok.length ? (
                  <>
                    <dt className="text-muted-foreground">CC</dt>
                    <dd>{cc.ok.join(", ")}</dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">Subject</dt>
                <dd>{subject}</dd>
                <dt className="text-muted-foreground">Attachments</dt>
                <dd>
                  <div>
                    Rate comparison (PDF) — {roles.length} {roles.length === 1 ? "designation" : "designations"},{" "}
                    {inr(t.current)} → {inr(t.revised)} / month
                  </div>
                  {notices.map((n) => (
                    <div key={n.path}>{n.name}</div>
                  ))}
                  {!notices.length ? (
                    <div className="text-amber-700 dark:text-amber-300">
                      No notification document
                    </div>
                  ) : null}
                </dd>
                <dt className="text-muted-foreground">Inform</dt>
                <dd>
                  {chosen.size
                    ? people
                        .filter((p) => chosen.has(p.candidate_id))
                        .map((p) => p.full_name)
                        .join(", ")
                    : "No one"}
                </dd>
              </dl>
              <div className="rounded-xl border border-border bg-muted/30 p-4">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Message
                </div>
                <div className="whitespace-pre-wrap">{body}</div>
              </div>
              <p className="text-xs text-muted-foreground">
                After sending, record the client's answer: accepted, or changes asked. Then it goes
                to leadership for the final approval.
              </p>
            </div>
          ) : null}
        </GuidedForm>
      </DialogContent>
    </Dialog>
  );
}


/** Tells the rep, while picking the date, that a day in an invoiced / paid month becomes arrears. */
function ClosedMonthNote({ contractId, from }: { contractId?: string; from: string }) {
  const q = useQuery({
    queryKey: ["crm", "contract-closed-info", contractId, from],
    enabled: !!contractId && /^\d{4}-\d{2}-\d{2}$/.test(from),
    queryFn: async () => {
      const { data, error } = await db.rpc("crm_contract_closed_info", { _contract: contractId, _from: from });
      if (error) throw new Error(error.message);
      return data as { closed: boolean; reason?: string; first_open?: string };
    },
  });
  if (!q.data?.closed) return null;
  return (
    <div className="max-w-xl rounded-xl border-2 border-amber-500/60 bg-amber-500/10 p-3 text-sm">
      <div className="font-semibold">This day is in a month already closed</div>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {(q.data.reason ?? "").replace(/^Closed month: /, "")}. That is fine: after approval the new rate runs from{" "}
        <b>{q.data.first_open ? new Date(`${q.data.first_open}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : ""}</b>, and the difference for the earlier days becomes arrears — billed to the client and paid
        to the staff separately or with the next invoice / payroll.
      </p>
    </div>
  );
}
