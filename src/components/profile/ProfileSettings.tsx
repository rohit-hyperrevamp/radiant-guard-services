import { useEffect, useState } from "react";
import { ChevronDown, Languages, LogOut, Moon, Settings2, Smartphone, Sparkles, Sun, Vibrate } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { ChangeLoginCodeCard } from "@/components/ChangeLoginCodeCard";
import { MyLiveStatusCard } from "@/components/MyLiveStatusCard";
import { RecordPanel } from "@/components/RecordFacts";
import { SettingRow } from "@/components/profile/SettingRow";
import { Button } from "@/components/ui/button";
import { readEffectsChoice, setEffectsChoice, type EffectsChoice } from "@/lib/device-perf";
import { useI18n, LANG_LABELS, type LangCode } from "@/lib/i18n";
import { haptic, hapticsAvailable, readHapticsOn, setHapticsOn } from "@/lib/haptics";
import { useTheme, type Theme } from "@/lib/use-theme";
import { cn } from "@/lib/utils";

/** Pick one of a few: 44px high, the chosen one filled. */
function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex max-w-full flex-wrap gap-1 rounded-[1.4rem] bg-secondary p-1">
      {options.map((o) => (
        <Button key={o.value} type="button" role="radio" aria-checked={value === o.value} variant="ghost" data-no-confirm="true"
          className={cn("h-11 rounded-full px-3.5 text-[13px]", value === o.value ? "bg-card text-foreground shadow-sm hover:bg-card" : "text-muted-foreground")}
          onClick={() => onChange(o.value)}>
          {o.label}
        </Button>
      ))}
    </div>
  );
}

function LanguageRow({ candidateId }: { candidateId: string }) {
  const { lang, setLang, enabled } = useI18n();
  useEffect(() => {
    let alive = true;
    (async () => {
      const { data } = await supabase.from("candidates").select("preferred_language").eq("id", candidateId).maybeSingle();
      if (!alive) return;
      const code = (data as { preferred_language?: string } | null)?.preferred_language as LangCode | undefined;
      if (code && ["en", "hi", "mr"].includes(code)) setLang(code);
    })();
    return () => { alive = false; };
  }, [candidateId, setLang]);
  async function change(code: LangCode) {
    setLang(code);
    const { error } = await supabase.from("candidates").update({ preferred_language: code } as never).eq("id", candidateId);
    if (error) toast.error("The language changed here, but could not be saved for your other devices.");
    else toast.success("Language updated");
  }
  return (
    <SettingRow icon={Languages} title="Language" hint="Used on every screen">
      <Choice label="Language" value={lang} options={enabled.map((code) => ({ value: code, label: LANG_LABELS[code] }))} onChange={(c) => void change(c)} />
    </SettingRow>
  );
}

/** This device only: blur and motion. Automatic already picks Light on weak devices. */
function EffectsRow() {
  const [choice, setChoice] = useState<EffectsChoice>("auto");
  useEffect(() => setChoice(readEffectsChoice()), []);
  return (
    <SettingRow icon={Sparkles} title="Effects" hint="Blur and movement on this device">
      <Choice<EffectsChoice> label="Effects" value={choice}
        options={[{ value: "auto", label: "Automatic" }, { value: "full", label: "Full" }, { value: "light", label: "Light" }]}
        onChange={(v) => { setChoice(v); setEffectsChoice(v); }} />
    </SettingRow>
  );
}

/** Phones that can vibrate: on by default, kept on this device. */
function VibrationRow() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { if (hapticsAvailable()) setOn(readHapticsOn()); }, []);
  if (on === null) return null;
  return (
    <SettingRow icon={Vibrate} title="Vibration" hint="A light touch when you tap">
      <Choice<"on" | "off"> label="Vibration" value={on ? "on" : "off"} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]}
        onChange={(v) => { setHapticsOn(v === "on"); setOn(v === "on"); if (v === "on") haptic("success"); }} />
    </SettingRow>
  );
}

/** Battery, network and location of this phone; read only while it is open. */
function DeviceRow() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SettingRow icon={Smartphone} title="This device" hint="Battery, network and location right now">
        <Button variant="outline" className="h-11 rounded-full" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Hide" : "Check"}<ChevronDown className={cn("ml-1 h-4 w-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
        </Button>
      </SettingRow>
      {open ? <div className="px-3 pb-3"><MyLiveStatusCard /></div> : null}
    </>
  );
}

/** Settings together. Without a linked employee record only appearance, effects and log out show. */
export function ProfileSettings({ candidateId, mobile, onLogOut }: { candidateId?: string; mobile?: string | null; onLogOut: () => void }) {
  const { theme, setTheme, mounted } = useTheme();
  return (
    <RecordPanel title="Settings" icon={Settings2}>
      {candidateId ? <LanguageRow candidateId={candidateId} /> : null}
      <SettingRow icon={mounted && theme === "dark" ? Moon : Sun} title="Appearance">
        <Choice<Theme> label="Appearance" value={mounted ? theme : null} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} onChange={setTheme} />
      </SettingRow>
      <EffectsRow />
      <VibrationRow />
      {candidateId ? <ChangeLoginCodeCard mobile={mobile ?? null} /> : null}
      {candidateId ? <DeviceRow /> : null}
      <div className="border-t border-border/60 p-3">
        <Button type="button" variant="ghost" onClick={onLogOut} className="h-11 w-full gap-2 rounded-full bg-destructive/5 text-destructive hover:bg-destructive/10 hover:text-destructive">
          <LogOut className="h-4 w-4" /> Log out of Radiant
        </Button>
      </div>
    </RecordPanel>
  );
}
