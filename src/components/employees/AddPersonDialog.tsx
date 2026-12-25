import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Camera, CheckCircle2, Clock, Loader2, Upload, UserCheck, UserPlus, XCircle } from "lucide-react";
import { toast } from "sonner";
import { CameraCaptureDialog } from "@/components/CameraCaptureDialog";
import { FormField, useFormErrors } from "@/components/FormField";
import { RehireRequestDialog, type ExistingCandidateMatch } from "@/components/RehireRequestDialog";
import { SearchSelect } from "@/components/SearchSelect";
import { SensitiveInput } from "@/components/SensitiveValue";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { errorText } from "@/lib/form-copy";
import { useUnitDesignations } from "@/lib/unit-designations";
import { cn } from "@/lib/utils";
import {
  checkPerson,
  createTemporaryEmployee,
  digits,
  findSameName,
  isAadhaar,
  isMobile,
  personCheckText,
  uploadPersonPhoto,
  type CheckedPerson,
  type CreatedPerson,
  type PersonCheck,
} from "@/lib/person-check";

export type AddPersonPrefill = { aadhaar: string; mobile: string; fullName: string };
/** The attendance sheet the person is wanted on. */
export type SheetPlace = {
  unitId: string;
  siteName: string;
  name?: string;
  /** ID written on the sheet, kept as a note when nobody has it. */
  sheetCode?: string | null;
  /** Already chosen on the sheet; asked here when empty. */
  designationId: string | null;
  shiftHours?: number | null;
  reliever: boolean;
  startDate: string;
  /** e.g. "24 days on the sheet". */
  note?: string;
  /** Put this person (new, or found in the records) on the sheet. */
  onPlace: (person: CreatedPerson & { created: boolean }, designationId: string) => Promise<void>;
};

type Step = "check" | "choose" | "details" | "done";

/**
 * The start of adding anyone: Aadhaar first (mobile when it is not at hand), then Regular or Temporary.
 * Somebody already in the records is shown here instead of being added twice: people who left go to the
 * rehire request, people still working are opened (or put on the sheet), blacklisted people stop here.
 */
export function AddPersonDialog({
  open,
  onOpenChange,
  onRegular,
  onOpenRecord,
  units,
  temporaryReady,
  sheet,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Regular on the Employees side: carry on in the full form. */
  onRegular?: (prefill: AddPersonPrefill) => void;
  onOpenRecord?: (person: CheckedPerson, how: "view" | "continue") => void;
  units?: ReadonlyArray<{ id: string; name: string; code?: string | null }>;
  /** False = only regular people can be added here (internal staff, or the database is not ready). */
  temporaryReady: boolean;
  sheet?: SheetPlace;
  onCreated?: (person: CreatedPerson) => void;
}) {
  const [step, setStep] = useState<Step>("check");
  const [noAadhaar, setNoAadhaar] = useState(false);
  const [aadhaar, setAadhaar] = useState("");
  const [mobile, setMobile] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"temporary" | "regular">("temporary");
  const [unitId, setUnitId] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [camera, setCamera] = useState(false);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [result, setResult] = useState<PersonCheck | null>(null);
  const [rehire, setRehire] = useState<ExistingCandidateMatch | null>(null);
  const [made, setMade] = useState<CreatedPerson | null>(null);
  const requestKey = useRef("");
  const photoUrl = useRef<{ file: File; url: string } | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const asked = useRef(0);

  // A fresh start every time it opens; what the sheet knows is already filled.
  useEffect(() => {
    if (!open) return;
    asked.current += 1;
    requestKey.current = crypto.randomUUID();
    photoUrl.current = null;
    setStep("check");
    setNoAadhaar(false);
    setAadhaar("");
    setMobile("");
    setName(sheet?.name ?? "");
    setKind("temporary");
    setUnitId(sheet?.unitId ?? (units?.length === 1 ? units[0]!.id : ""));
    setDesignationId(sheet?.designationId ?? "");
    setPhoto(null);
    setCheckError(null);
    setResult(null);
    setRehire(null);
    setMade(null);
    setChecking(false);
    setSaving(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : ""), [photo]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const rolesQ = useUnitDesignations(open && unitId ? unitId : null);
  const roles = useMemo(() => (rolesQ.data ?? []).filter((d) => d.inContract), [rolesQ.data]);
  useEffect(() => {
    if (!designationId && roles.length === 1) setDesignationId(roles[0]!.id);
  }, [roles, designationId]);

  // Neither number at hand: people with exactly this name are shown before a new one is made.
  const byNameOnly = !!sheet && step !== "check" && !result;
  const sameQ = useQuery({
    queryKey: ["person-same-name", name.trim().toLowerCase()],
    enabled: open && byNameOnly && name.trim().length >= 3,
    staleTime: 60_000,
    queryFn: () => findSameName(name),
  });

  const check = async (by: "aadhaar" | "mobile", value: string) => {
    const mine = ++asked.current;
    setCheckError(null);
    setResult(null);
    setChecking(true);
    try {
      const r = await checkPerson(by === "aadhaar" ? { aadhaar: value } : { mobile: value });
      if (mine !== asked.current) return;
      setResult(r);
      if (r.verdict === "new") next();
    } catch (e) {
      if (mine === asked.current) setCheckError(errorText(e, "Could not check the records. Please try again."));
    } finally {
      if (mine === asked.current) setChecking(false);
    }
  };
  /** After "not in our records": choose the type, or straight to the form when there is no choice. */
  const next = () => {
    if (temporaryReady) return setStep("choose");
    goRegular();
  };
  const goRegular = () => {
    onRegular?.({ aadhaar: digits(aadhaar), mobile: digits(mobile), fullName: name.trim() });
    onOpenChange(false);
  };
  const choose = (k: "temporary" | "regular") => {
    if (k === "regular" && !sheet) return goRegular();
    setKind(k);
    setStep("details");
  };

  const lenient = !!sheet;
  const form = useFormErrors({
    name: name.trim().length < 2 && "Enter the full name",
    mobile: mobile ? !isMobile(mobile) && "Enter a 10-digit mobile number" : !lenient && "Enter the mobile number",
    photo: !lenient && !photo && "Take a photo of the person",
    unit: !unitId && "Choose the client site",
    role: !designationId && "Choose the role",
  });

  const place = async (person: CreatedPerson & { created: boolean }) => {
    await sheet!.onPlace(person, designationId);
    onOpenChange(false);
  };
  const save = async () => {
    if (saving || !form.check()) return;
    setSaving(true);
    try {
      // The mobile typed here was not checked yet when the person started with the Aadhaar.
      if (mobile && result?.by !== "mobile") {
        const r = await checkPerson({ mobile });
        if (r.verdict !== "new" && r.verdict !== "left") {
          setResult(r);
          setStep("check");
          setNoAadhaar(true);
          return;
        }
      }
      let url = "";
      if (photo) {
        if (photoUrl.current?.file !== photo) photoUrl.current = { file: photo, url: await uploadPersonPhoto(photo) };
        url = photoUrl.current.url;
      }
      const person = await createTemporaryEmployee({
        fullName: name, mobile, aadhaar, photoUrl: url, unitId, designationId,
        shiftHours: sheet && designationId === sheet.designationId ? sheet.shiftHours : null, reliever: sheet?.reliever, startDate: sheet?.startDate,
        kind, fromAttendance: !!sheet, sheetCode: sheet?.sheetCode, requestKey: requestKey.current,
      });
      onCreated?.(person);
      if (sheet) {
        toast.success(`${person.full_name} created with ID ${person.employee_code}`);
        await place({ ...person, created: true });
      } else {
        setMade(person);
        setStep("done");
      }
    } catch (e) {
      toast.error(errorText(e, "Could not add this person"));
    } finally {
      setSaving(false);
    }
  };
  const placeExisting = async (p: { id: string; full_name: string; employee_code: string | null }) => {
    if (!designationId) return void toast.error("Choose the role first");
    setSaving(true);
    try {
      await place({ id: p.id, full_name: p.full_name, employee_code: p.employee_code ?? "", created: false });
    } catch (e) {
      toast.error(errorText(e, "Could not put this person on the sheet"));
    } finally {
      setSaving(false);
    }
  };

  const text = result ? personCheckText(result) : null;
  const person = result?.person;
  const RoleField = (
    <FormField label="Role" required error={step === "details" ? form.errors.role : undefined}
      hint={unitId && rolesQ.isSuccess && !roles.length ? "This site has no roles on its contract yet. Ask the contracts team." : undefined}>
      <SearchSelect value={designationId} onChange={setDesignationId} disabled={!unitId || rolesQ.isLoading}
        placeholder={!unitId ? "Choose the site first" : rolesQ.isLoading ? "Loading roles…" : "Choose the role"}
        options={roles.map((d) => ({ value: d.id, label: d.name }))} className="h-11 w-full" />
    </FormField>
  );

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{sheet ? "Create employee" : step === "done" ? "Temporary employee added" : "Add a person"}</DialogTitle>
            <DialogDescription>
              {step === "check" ? "First we check if this person is already in our records."
                : step === "choose" ? "How is this person joining?"
                : step === "details" ? (kind === "temporary" ? "Only the basics. The rest can be filled later." : "Save what you know. The rest goes to the To complete list.")
                : "Attendance can be marked for them now."}
              {sheet?.note ? ` ${sheet.note}` : ""}
            </DialogDescription>
          </DialogHeader>

          {step === "check" && (
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void check(noAadhaar ? "mobile" : "aadhaar", noAadhaar ? mobile : aadhaar); }}>
              {noAadhaar ? (
                <FormField label="Mobile number" required hint="Used only to find old records.">
                  <Input key="mobile" autoFocus inputMode="numeric" autoComplete="off" value={mobile} maxLength={10} className="h-12 text-base tabular-nums"
                    onChange={(e) => { setMobile(digits(e.target.value).slice(0, 10)); setResult(null); }} />
                </FormField>
              ) : (
                <FormField label="Aadhaar number" required hint="12 digits, from the card.">
                  <SensitiveInput field="aadhaar_number" value={aadhaar}
                    inputProps={{ format: "aadhaar", autoFocus: true, className: "h-12 text-base" }}
                    onChange={(v) => {
                      const clean = digits(v).slice(0, 12);
                      if (clean === aadhaar) return;
                      setAadhaar(clean);
                      setResult(null);
                      if (isAadhaar(clean)) void check("aadhaar", clean);
                    }} />
                </FormField>
              )}

              {checkError && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{checkError}</p>}
              {text && result!.verdict !== "new" && person && (
                <div role="status" className={cn("grid gap-3 rounded-2xl border p-4", text.tone === "stop" ? "border-destructive/40 bg-destructive/10" : "border-amber-500/40 bg-amber-500/10")}>
                  <div className="flex items-start gap-3">
                    {text.tone === "stop" ? <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" /> : <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />}
                    <div className="min-w-0">
                      <p className="font-semibold">{text.title}</p>
                      <p className="mt-0.5 break-words text-sm">{text.detail}</p>
                      {!!result!.other_records?.length && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Same number on {result!.other_records.length} older record{result!.other_records.length === 1 ? "" : "s"}: {result!.other_records.map((r) => r.employee_code || "no ID").join(", ")}
                        </p>
                      )}
                    </div>
                  </div>
                  {sheet && result!.verdict === "active" && !sheet.designationId && RoleField}
                  <div className="flex flex-wrap gap-2">
                    {result!.verdict === "left" && !result!.open_rehire && (
                      <Button type="button" className="h-11" onClick={() => setRehire({
                        ...person, mobile: digits(mobile), aadhaar_number: digits(aadhaar), status: "inactive",
                      })}>Send for rehire</Button>
                    )}
                    {sheet && result!.verdict === "active" && (
                      <Button type="button" className="h-11" disabled={saving} onClick={() => void placeExisting(person)}>
                        {saving ? <Loader2 className="animate-spin" /> : <UserCheck />} Put on this sheet
                      </Button>
                    )}
                    {onOpenRecord && (result!.verdict === "active" || result!.verdict === "in_progress") && (
                      <Button type="button" variant={sheet ? "outline" : "default"} className="h-11"
                        onClick={() => { onOpenRecord(person, result!.verdict === "active" ? "view" : "continue"); onOpenChange(false); }}>
                        {result!.verdict === "active" ? "View employee" : "Open it"}
                      </Button>
                    )}
                    {/* A mobile number changes hands; an Aadhaar never does. */}
                    {result!.verdict === "left" && result!.by === "mobile" && (
                      <Button type="button" variant="outline" className="h-11" onClick={next}>It is a different person</Button>
                    )}
                  </div>
                </div>
              )}

              <DialogFooter className="gap-2 sm:justify-between">
                <Button type="button" variant="ghost" className="h-11" onClick={() => { asked.current += 1; setChecking(false); setNoAadhaar((v) => !v); setResult(null); setCheckError(null); }}>
                  {noAadhaar ? "I have the Aadhaar" : "Aadhaar not at hand"}
                </Button>
                {sheet && noAadhaar && !mobile ? (
                  <Button type="button" variant="outline" className="h-11" onClick={() => { setResult(null); setStep("choose"); }}>Continue without a number</Button>
                ) : (
                  <Button type="submit" className="h-11" disabled={checking || !(noAadhaar ? isMobile(mobile) : isAadhaar(aadhaar)) || (!!result && result.verdict !== "new")}>
                    {checking && <Loader2 className="animate-spin" />} {checking ? "Checking…" : "Check"}
                  </Button>
                )}
              </DialogFooter>
            </form>
          )}

          {step === "choose" && (
            <div className="grid gap-3">
              {result && <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="h-4 w-4" /> {result.verdict === "new" ? "Not in our records — a new person." : "Adding as a different person."}</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                {([
                  { k: "temporary", icon: Clock, title: "Temporary", text: "Name, mobile, photo, site and role. Gets a TEMP number and can start today." },
                  { k: "regular", icon: UserPlus, title: "Regular", text: sheet ? "Save what you know now. Shown under To complete until every detail is filled." : "Full form with documents and bank details, then approval." },
                ] as const).map(({ k, icon: Icon, title, text: line }) => (
                  <button key={k} type="button" onClick={() => choose(k)}
                    className="flex min-h-28 flex-col items-start gap-1.5 rounded-2xl border border-border bg-card p-4 text-left transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-primary">
                    <Icon className="h-5 w-5 text-primary" />
                    <span className="text-base font-semibold">{title}</span>
                    <span className="text-xs leading-relaxed text-muted-foreground">{line}</span>
                  </button>
                ))}
              </div>
              <DialogFooter className="sm:justify-start">
                <Button type="button" variant="ghost" className="h-11" onClick={() => { setStep("check"); setResult(null); }}><ArrowLeft /> Back</Button>
              </DialogFooter>
            </div>
          )}

          {step === "details" && (
            <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <FormField label="Full name" required error={form.errors.name}>
                <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="off" className="h-11" />
              </FormField>
              {byNameOnly && !!sameQ.data?.length && (
                <div className="grid gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3">
                  <p className="text-sm font-semibold">Same name in our records. Is it one of them?</p>
                  {sameQ.data.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-sm">{p.employee_code || "no ID"} · {p.last_site || "no site"} · {p.blocked ? "do not rehire" : p.working ? "working" : "left"}</span>
                      {p.working && !p.blocked && <Button type="button" size="sm" variant="outline" className="h-11 shrink-0" disabled={saving} onClick={() => void placeExisting(p)}>Use this person</Button>}
                    </div>
                  ))}
                </div>
              )}
              <FormField label="Mobile number" required={!lenient} optional={lenient} error={form.errors.mobile}>
                <Input value={mobile} inputMode="numeric" autoComplete="off" maxLength={10} className="h-11 tabular-nums"
                  onChange={(e) => setMobile(digits(e.target.value).slice(0, 10))} />
              </FormField>
              <FormField label="Photo" required={!lenient} optional={lenient} error={form.errors.photo}>
                <div className="flex items-center gap-3">
                  {preview
                    ? <img src={preview} alt="Photo taken" className="h-20 w-20 shrink-0 rounded-2xl border border-border object-cover" />
                    : <span className="grid h-20 w-20 shrink-0 place-items-center rounded-2xl border border-dashed border-border text-muted-foreground"><Camera className="h-6 w-6" /></span>}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" className="h-11" variant={photo ? "outline" : "default"} onClick={() => setCamera(true)}><Camera /> {photo ? "Take again" : "Take photo"}</Button>
                    <Button type="button" className="h-11" variant="outline" onClick={() => pick.current?.click()}><Upload /> Choose</Button>
                  </div>
                  <input ref={pick} type="file" accept="image/*" className="hidden" aria-label="Choose a photo"
                    onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f?.type.startsWith("image/")) setPhoto(f); else if (f) toast.error("Choose a picture"); }} />
                </div>
              </FormField>
              {sheet ? (
                <FormField label="Client site"><Input value={sheet.siteName} readOnly className="h-11 bg-muted/40" /></FormField>
              ) : (
                <FormField label="Client site" required error={form.errors.unit}>
                  <SearchSelect value={unitId} onChange={(v) => { setUnitId(v); setDesignationId(""); }} placeholder="Choose the site" className="h-11 w-full"
                    options={(units ?? []).map((u) => ({ value: u.id, label: u.name, hint: u.code ?? undefined }))} />
                </FormField>
              )}
              {RoleField}
              <DialogFooter className="gap-2 sm:justify-between">
                <Button type="button" variant="ghost" className="h-11" disabled={saving} onClick={() => setStep("choose")}><ArrowLeft /> Back</Button>
                <Button type="submit" className="h-11" disabled={saving}>
                  {saving && <Loader2 className="animate-spin" />}
                  {saving ? "Saving…" : sheet ? "Create and put on sheet" : "Add temporary employee"}
                </Button>
              </DialogFooter>
            </form>
          )}

          {step === "done" && made && (
            <div className="grid gap-4">
              <div className="flex items-center gap-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4">
                <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div className="min-w-0"><p className="truncate font-semibold">{made.full_name}</p><p className="text-sm">Temporary ID {made.employee_code}</p></div>
              </div>
              <p className="text-sm text-muted-foreground">Find them on the Employees page under Temporary. Press Make regular there when their papers are ready. Bank details are needed before they can be paid by bank.</p>
              <DialogFooter><Button type="button" className="h-11" onClick={() => onOpenChange(false)}>Done</Button></DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <CameraCaptureDialog open={camera} onOpenChange={setCamera} onCapture={(f) => { setCamera(false); setPhoto(f); }} />
      <RehireRequestDialog confirmed open={!!rehire} match={rehire} onOpenChange={(o) => !o && setRehire(null)} onSubmitted={() => onOpenChange(false)} />
    </>
  );
}
