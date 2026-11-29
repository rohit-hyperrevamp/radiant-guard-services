import { createFileRoute } from "@tanstack/react-router";
import { ArrowUpRight, Bell, Download, Filter, Search, Settings2, ShieldCheck, Users } from "lucide-react";

import { PageHeader } from "@/components/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

/**
 * Living reference for the Radiant Glass design system (docs/design-system/MASTER.md).
 * Every sample renders from the real tokens and components, so this page is the
 * quickest way to check a token change across light and dark mode.
 */
export const Route = createFileRoute("/admin/design-system")({
  component: DesignSystemPage,
});

const SWATCHES: Array<{ name: string; token: string; note: string }> = [
  { name: "Canvas", token: "--background", note: "Page field behind glass" },
  { name: "Glass", token: "--card", note: "Translucent panel" },
  { name: "Ink", token: "--ink", note: "Active pill, dark hero" },
  { name: "Radiant blue", token: "--accent", note: "The one accent" },
  { name: "Navy", token: "--accent-secondary", note: "Second data colour" },
  { name: "Brand soft", token: "--brand-soft", note: "Tinted chip fill" },
  { name: "Success", token: "--success", note: "Fine / on target" },
  { name: "Warning", token: "--warning", note: "Needs attention" },
  { name: "Danger", token: "--destructive", note: "Over limit / error" },
  { name: "Muted text", token: "--muted-foreground", note: "Labels, captions" },
];

const BARS = [
  { label: "Mon", v: 62, tone: "bg-ink" },
  { label: "Tue", v: 48, tone: "bg-accent-secondary" },
  { label: "Wed", v: 88, tone: "bg-accent" },
  { label: "Thu", v: 70, tone: "bg-chart-4" },
  { label: "Fri", v: 54, tone: "bg-ink" },
];

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-medium text-foreground">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function DesignSystemPage() {
  return (
    <div className="space-y-8">
      <PageHeader
        title="Design system"
        description="Radiant Glass: frosted panels on a lit canvas, ink pills, Radiant blue, big calm numerals."
        actions={
          <>
            <Button variant="outline">
              <Download /> Export
            </Button>
            <Button variant="ink">
              <Filter /> Filter
            </Button>
          </>
        }
      />

      <Section title="Colour" hint="Semantic tokens only. Components never use raw hex.">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {SWATCHES.map((s) => (
            <Card key={s.token} className="p-3">
              <div
                className="h-16 rounded-2xl ring-1 ring-border"
                style={{ background: `var(${s.token})` }}
              />
              <div className="mt-2 text-sm font-medium text-foreground">{s.name}</div>
              <div className="font-mono text-[11px] text-muted-foreground">{s.token}</div>
              <div className="text-xs text-muted-foreground">{s.note}</div>
            </Card>
          ))}
        </div>
      </Section>

      <Section title="Type" hint="Geist throughout. Medium weight, tight tracking for display sizes.">
        <Card className="space-y-3 p-6">
          <div className="display-num text-[56px] text-foreground">₹ 5,32,921</div>
          <div className="text-[34px] font-medium leading-tight tracking-[-0.025em] text-foreground">Page title 34</div>
          <div className="text-xl font-medium tracking-[-0.02em] text-foreground">Card title 20</div>
          <div className="text-[15px] text-foreground">Body 15: attendance, payroll and invoices for every site.</div>
          <div className="text-[13px] text-muted-foreground">Caption 13: last updated 2 minutes ago</div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Section label 10</div>
        </Card>
      </Section>

      <Section title="Surfaces" hint="Glass for everything; ink and brand panels for one hero per screen.">
        <div className="grid gap-4 md:grid-cols-3">
          <Card className="flex min-h-[180px] flex-col p-5">
            <div className="flex items-start justify-between">
              <span className="text-lg font-medium">Glass card</span>
              <span className="icon-chip"><ArrowUpRight className="h-4 w-4" /></span>
            </div>
            <div className="mt-auto display-num text-[40px]">4,667</div>
            <div className="text-sm text-muted-foreground">people with attendance</div>
          </Card>
          <div className="glass-ink flex min-h-[180px] flex-col p-5">
            <div className="flex items-start justify-between">
              <Badge className="border-white/15 bg-white/10 text-white">Track and print</Badge>
              <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-ink"><ArrowUpRight className="h-4 w-4" /></span>
            </div>
            <div className="mt-auto text-[28px] font-medium tracking-[-0.02em]">Payroll report</div>
          </div>
          <div className="glass-brand flex min-h-[180px] flex-col p-5">
            <ShieldCheck className="h-6 w-6" />
            <div className="mt-auto text-[28px] font-medium leading-tight tracking-[-0.02em]">548 above 31 duties</div>
            <div className="text-sm text-white/80">Compliance, September 2026</div>
          </div>
        </div>
      </Section>

      <Section title="Controls" hint="Pills everywhere. 40px minimum height, 44px on touch.">
        <Card className="space-y-5 p-6">
          <div className="flex flex-wrap items-center gap-2">
            <Button>Primary</Button>
            <Button variant="ink">Ink</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="destructive">Delete</Button>
            <Button size="icon" variant="outline" aria-label="Settings"><Settings2 /></Button>
            <span className="icon-chip" aria-hidden><Bell className="h-4 w-4" /></span>
          </div>
          <Tabs defaultValue="dashboard">
            <TabsList>
              <TabsTrigger value="dashboard">Dashboard</TabsTrigger>
              <TabsTrigger value="attendance">Attendance</TabsTrigger>
              <TabsTrigger value="payroll">Payroll</TabsTrigger>
              <TabsTrigger value="invoice">Invoice</TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Search employees by name or ID" className="pl-10" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge>Default</Badge>
            <Badge variant="secondary">Secondary</Badge>
            <Badge variant="outline">Outline</Badge>
            <Badge variant="destructive">Over limit</Badge>
          </div>
        </Card>
      </Section>

      <Section title="Data" hint="Striped bars, ink + blue + navy series, values labelled on the bar.">
        <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-lg font-medium">Duties this week</span>
              <span className="rounded-full bg-ink px-3 py-1 text-xs text-ink-foreground">30 days</span>
            </div>
            <div className="mt-6 flex h-44 items-end gap-3">
              {BARS.map((b) => (
                <div key={b.label} className="flex flex-1 flex-col items-center gap-2">
                  <div className={`stripes w-full rounded-2xl ${b.tone}`} style={{ height: `${b.v}%` }} />
                  <span className="text-xs text-muted-foreground">{b.label}</span>
                </div>
              ))}
            </div>
          </Card>
          <Card className="overflow-hidden p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Site</TableHead>
                  <TableHead className="text-right">Duties</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {[
                  ["Sadam · 44240", "CLI3512", "27.44"],
                  ["Sandeep · 49531", "CLI4094", "26"],
                  ["Ravindra Divte · 43064", "CLI3530", "61.38"],
                ].map(([n, s, d]) => (
                  <TableRow key={n}>
                    <TableCell>
                      <span className="flex items-center gap-2">
                        <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-soft text-accent"><Users className="h-4 w-4" /></span>
                        {n}
                      </span>
                    </TableCell>
                    <TableCell>{s}</TableCell>
                    <TableCell className={`text-right tabular-nums ${Number(d) > 31 ? "text-destructive" : ""}`}>{d}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </div>
      </Section>
    </div>
  );
}
