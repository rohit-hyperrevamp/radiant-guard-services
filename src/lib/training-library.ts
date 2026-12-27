export type TrainingDocument = {
  id: string; role_key: string; title: string; description: string | null;
  file_path: string; file_name: string; size_bytes: number | null; sort_order: number;
  is_active?: boolean;
};

export const TRAINING_CATEGORIES = [
  { key: "leadership", name: "Leadership", roles: ["leadership", "admin", "super_admin", "vp_operations"], tint: "tile-tint-blue" },
  { key: "hr", name: "HR & Payroll", roles: ["hr", "payroll", "hr_executive"], tint: "tile-tint-rose" },
  { key: "recruitment", name: "Hiring & Recruitment", roles: ["recruitment"], tint: "tile-tint-violet" },
  { key: "attendance", name: "Attendance & Duties", roles: ["attendance"], tint: "tile-tint-sky" },
  { key: "contracts", name: "Contracts & Rates", roles: ["contracts"], tint: "tile-tint-amber" },
  { key: "finance", name: "Invoices & Finance", roles: ["finance", "accounts"], tint: "tile-tint-emerald" },
  { key: "sales", name: "Sales & Clients", roles: ["sales", "sales_marketing"], tint: "tile-tint-rose" },
  { key: "compliance", name: "Compliance & Registers", roles: ["compliance"], tint: "tile-tint-violet" },
  { key: "inventory", name: "Inventory", roles: ["inventory", "branch_manager"], tint: "tile-tint-amber" },
  { key: "transport", name: "Vehicle & Transport", roles: ["transport"], tint: "tile-tint-sky" },
  { key: "legal", name: "Legal", roles: ["legal"], tint: "tile-tint-violet" },
  { key: "field_officer", name: "Field Officers", roles: ["field_officer"], tint: "tile-tint-emerald" },
  { key: "guard", name: "Security Guards", roles: ["guard"], tint: "tile-tint-blue" },
  { key: "control_center", name: "Control Center & Access", roles: ["control_center", "control_center_head", "operations", "operations_manager"], tint: "tile-tint-amber" },
  { key: "assets", name: "Assets & Property", roles: ["assets"], tint: "tile-tint-emerald" },
  { key: "everyday", name: "Everyday Use & Tasks", roles: ["everyday", "tasks"], tint: "tile-tint-sky" },
  { key: "general", name: "Other Topics", roles: [], tint: "tile-tint-slate" },
] as const;

export function trainingCategory(roleKey: string): string {
  return TRAINING_CATEGORIES.find((c) => (c.roles as readonly string[]).includes(roleKey))?.key ?? "general";
}

export function categoryDocuments<T extends TrainingDocument>(documents: T[], category: string): T[] {
  return documents.filter((d) => trainingCategory(d.role_key) === category);
}

/** Phone-app videos ("mobile") vs computer videos ("desktop"); rows without a platform are for computers. */
export type TrainingPlatform = "mobile" | "desktop";

export function trainingPlatformOf(m: { platform?: string | null }): TrainingPlatform {
  return m.platform === "mobile" ? "mobile" : "desktop";
}

export function isTrainingVideo(m: { mime_type?: string | null; file_path?: string | null }): boolean {
  return (m.mime_type ?? "").startsWith("video/") || /\.(mp4|webm|mov)$/i.test(m.file_path ?? "");
}

/** A training row as the app reads it. `problems`, `module_key` and `page_path` may not exist yet. */
export type TrainingVideo = TrainingDocument & {
  title_hi?: string | null; description_hi?: string | null; file_path_hi?: string | null; file_name_hi?: string | null;
  mime_type?: string | null; platform?: string | null; duration_seconds?: number | null; search_text?: string | null;
  problems?: string[] | null; module_key?: string | null; page_path?: string | null;
};

/** File, title and summary in the chosen language — English while a video has no Hindi film. */
export function trainingInLang(m: TrainingVideo, lang: "en" | "hi") {
  const hi = lang === "hi" && !!m.file_path_hi;
  return {
    title: hi && m.title_hi ? m.title_hi : m.title,
    description: hi && m.description_hi ? m.description_hi : m.description,
    path: hi ? (m.file_path_hi as string) : m.file_path,
    fileName: hi ? m.file_name_hi || m.file_name : m.file_name,
  };
}

/** 95 → "1:35". */
export function videoLength(seconds: number | null | undefined): string {
  if (!seconds || seconds < 0) return "";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
