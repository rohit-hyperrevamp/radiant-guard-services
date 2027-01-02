import { ReadFailed } from "@/components/ReadFailed";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { History, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { RegisterCard, RegisterNameCell } from "@/components/RegisterCard";
import { EmptyHint } from "@/components/legal/EmptyHint";
import { matchesSearch, rankBySearch } from "@/lib/search-match";

const db = supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any
const d = (v?: string | null) => (v ? format(new Date(v), "dd MMM yyyy") : "—");
const esc = (s: string) => s.replace(/[%_,()]/g, " ").trim();

type CaseLite = { id: string; party_name?: string | null; opposing_party: string | null; status: string };
type NoticeLite = { to_name: string; status: string };

/** Look up any client / party name and see every case and notice we've had with them. */
export function PartyHistoryTab({
  onOpenCase,
  cases,
  notices,
}: {
  onOpenCase: (id: string) => void;
  cases: CaseLite[];
  notices: NoticeLite[];
}) {
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [listQ, setListQ] = useState("");
  const q = useQuery({
    queryKey: ["legal-party-history", term],
    enabled: term.length >= 2,
    queryFn: async () => {
      const t = esc(term);
      const like = `%${t}%`;
      const cust = await db.from("customers").select("id").ilike("name", like).limit(50);
      if (cust.error) throw cust.error;
      const custIds = ((cust.data ?? []) as { id: string }[]).map((x) => x.id);
      // A site is found by its invoice name, its old name and its organisation.
      const units = await db.from("units").select("id").or([`name.ilike.${like}`, `alias_name.ilike.${like}`, ...(custIds.length ? [`customer_id.in.(${custIds.join(",")})`] : [])].join(",")).limit(200);
      if (units.error) throw units.error;
      const unitIds = ((units.data ?? []) as { id: string }[]).map((x) => x.id);
      const ors = [`party_name.ilike.${like}`, `opposing_party.ilike.${like}`, `title.ilike.${like}`];
      if (custIds.length) ors.push(`customer_id.in.(${custIds.join(",")})`);
      if (unitIds.length) ors.push(`unit_id.in.(${unitIds.join(",")})`);
      const [cases, notices] = await Promise.all([
        db
          .from("legal_cases")
          .select("id,case_number,title,status,party_name,opposing_party,court_or_authority,amount_involved,filed_on,closed_at,outcome")
          .or(ors.join(","))
          .order("created_at", { ascending: false })
          .limit(500),
        db
          .from("legal_notices")
          .select("id,notice_number,subject,status,to_name,notice_date")
          .or([`to_name.ilike.${like}`, ...(custIds.length ? [`customer_id.in.(${custIds.join(",")})`] : [])].join(","))
          .order("notice_date", { ascending: false })
          .limit(500),
      ]);
      // "A clean record" is said only when both lists were really read.
      if (cases.error) throw cases.error;
      if (notices.error) throw notices.error;
      return {
        cases: (cases.data ?? []) as {
          id: string;
          case_number: string;
          title: string;
          status: string;
          party_name: string | null;
          opposing_party: string | null;
          court_or_authority: string | null;
          amount_involved: number | null;
          filed_on: string | null;
          closed_at: string | null;
          outcome: string | null;
        }[],
        notices: (notices.data ?? []) as {
          id: string;
          notice_number: string;
          subject: string;
          status: string;
          to_name: string;
          notice_date: string;
        }[],
      };
    },
  });
  const open = q.data?.cases.filter((c) => c.status !== "closed").length ?? 0;
  // Everyone already on record, so the page is useful before anyone types.
  const parties = useMemo(() => {
    const m = new Map<string, { name: string; cases: number; open: number; notices: number; roles: Set<string> }>();
    const add = (raw: string | null | undefined, role: string) => {
      const name = (raw ?? "").trim();
      if (!name || name === "—") return null;
      const k = name.toLowerCase();
      const v = m.get(k) ?? { name, cases: 0, open: 0, notices: 0, roles: new Set<string>() };
      v.roles.add(role);
      m.set(k, v);
      return v;
    };
    for (const c of cases) {
      for (const [n, role] of [
        [c.party_name, "Client / party"],
        [c.opposing_party, "Opposite party"],
      ] as const) {
        const v = add(n, role);
        if (v) {
          v.cases++;
          if (c.status !== "closed") v.open++;
        }
      }
    }
    for (const n of notices) {
      const v = add(n.to_name, "Notice recipient");
      if (v) v.notices++;
    }
    return Array.from(m.values()).sort((a, b) => b.cases + b.notices - (a.cases + a.notices) || a.name.localeCompare(b.name));
  }, [cases, notices]);
  const shown = rankBySearch(parties, listQ, (p) => [p.name]);
  const check = (name: string) => {
    setText(name);
    setTerm(name.trim());
  };
  return (
    <RegisterCard
      title="Party history"
      subtitle="Before taking on a client or replying to a claim, check every case and notice we have had with them."
      search={
        <form
          className="flex w-full min-w-0 gap-2 sm:w-[30rem]"
          onSubmit={(e) => {
            e.preventDefault();
            setTerm(text.trim());
          }}
        >
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-10 rounded-full pl-10"
              aria-label="Client, party or person's name"
              placeholder="Type a client, party or person's name…"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (!e.target.value.trim()) setTerm("");
              }}
            />
          </div>
          <Button type="submit" className="rounded-full" disabled={text.trim().length < 2}>
            Check history
          </Button>
        </form>
      }
      count={term ? undefined : `${parties.length} on record`}
    >
      {term ? (
        <div className="p-4 text-sm sm:p-5">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <History className="h-4 w-4 text-primary" />
            <span className="font-medium">“{term}”</span>
            {q.data && (
              <span className="text-muted-foreground">
                {q.data.cases.length} case{q.data.cases.length === 1 ? "" : "s"} ({open} not closed) · {q.data.notices.length} notice
                {q.data.notices.length === 1 ? "" : "s"}
              </span>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto rounded-full"
              onClick={() => {
                setTerm("");
                setText("");
              }}
            >
              Back to all parties
            </Button>
          </div>
          {q.isLoading && <div className="text-sm text-muted-foreground">Searching…</div>}
          {q.error && !q.data && <ReadFailed what="The history" onRetry={() => void q.refetch()} />}
          {q.data && q.data.cases.length + q.data.notices.length === 0 && (
            <EmptyHint icon={History} title="No history with this name" text="No case or notice with us — a clean record." />
          )}
          <div className="space-y-1.5">
            {q.data?.cases.map((c) => (
              <button
                data-panel="true"
                type="button"
                key={c.id}
                onClick={() => onOpenCase(c.id)}
                className="block w-full rounded-xl bg-secondary/60 px-3 py-2 text-left text-xs hover:bg-secondary"
              >
                <div className="font-medium text-foreground">
                  {c.case_number} · {c.title} · <span className="capitalize">{c.status.replace("_", " ")}</span>
                </div>
                <div className="text-muted-foreground">
                  {c.party_name || c.opposing_party || "—"} · {c.court_or_authority || "—"} · filed {d(c.filed_on)}
                  {c.amount_involved != null ? ` · ₹${Number(c.amount_involved).toLocaleString("en-IN")}` : ""}
                  {c.closed_at ? ` · closed ${d(c.closed_at)}` : ""}
                  {c.outcome ? ` · ${c.outcome}` : ""}
                </div>
              </button>
            ))}
            {q.data?.notices.map((n) => (
              <div key={n.id} className="rounded-xl border border-border px-3 py-2 text-xs">
                <span className="font-medium">{n.notice_number}</span> · Notice to {n.to_name} · {n.subject} · {d(n.notice_date)} ·{" "}
                <span className="capitalize">{n.status}</span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          {parties.length > 8 && (
            <div className="border-b border-border px-4 py-2 sm:px-5">
              <Input
                className="h-9 max-w-xs"
                placeholder="Filter this list…"
                aria-label="Filter parties on record"
                value={listQ}
                onChange={(e) => setListQ(e.target.value)}
              />
            </div>
          )}
          {shown.map((p) => (
            <button
              key={p.name}
              type="button"
              data-panel="true"
              onClick={() => check(p.name)}
              className="flex w-full flex-col gap-2 border-b border-border px-4 py-3 text-left last:border-0 hover:bg-secondary/60 sm:flex-row sm:items-center sm:gap-4 sm:px-5"
            >
              <div className="min-w-0 flex-1">
                <RegisterNameCell name={p.name} secondary={Array.from(p.roles).join(" · ")} />
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-12 sm:pl-0">
                {p.open > 0 && (
                  <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">{p.open} open</span>
                )}
                <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium tabular-nums text-foreground">
                  {p.cases} case{p.cases === 1 ? "" : "s"}
                </span>
                {p.notices > 0 && (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                    {p.notices} notice{p.notices === 1 ? "" : "s"}
                  </span>
                )}
              </div>
            </button>
          ))}
          {parties.length === 0 && (
            <EmptyHint
              icon={History}
              title="No parties on record yet"
              text="Parties appear here as cases and notices are logged. You can still search any name above — customers and sites are checked too."
            />
          )}
        </>
      )}
    </RegisterCard>
  );
}
