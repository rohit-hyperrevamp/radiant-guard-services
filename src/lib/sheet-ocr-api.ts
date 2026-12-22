import { supabase } from "@/integrations/supabase/client";

import type {
  AttendanceOcrInput,
  AttendanceOcrResult,
  MigrationSheetInput,
  MigrationSheetResult,
} from "./sheet-ocr-types";
import { fitSheetOcrPayload } from "./sheet-ocr-fit";

const SHEET_OCR_PATH = "/api/public/sheet-ocr";
const PRODUCTION_ORIGIN = "https://radiant.hyperrevamp.com";

function urls() {
  const origin = typeof window !== "undefined" ? window.location.origin : PRODUCTION_ORIGIN;
  return [`${origin}${SHEET_OCR_PATH}`];
}

async function accessToken() {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Please sign in again, then retry the upload.");
  return session.access_token;
}

async function callSheetOcr<T>(
  action: "migration" | "muster",
  payload: { imageDataUrl?: string; imageDataUrls?: string[] },
): Promise<T> {
  // Phone photos can exceed the server's 4.5 MB request limit — shrink them first.
  const fitted = await fitSheetOcrPayload(payload);
  const bodyText = JSON.stringify({ action, accessToken: await accessToken(), payload: fitted });
  let lastError: Error | null = null;

  for (const url of urls()) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "text/plain;charset=UTF-8" },
        body: bodyText,
      });
      const text = await response.text();
      let body: unknown = {};
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        body = { error: text.slice(0, 300) };
      }
      if (response.status === 413) {
        throw new Error("The photo is too large to read. Take it again a little closer, then retry.");
      }
      if (!response.ok) {
        const message =
          (body as { error?: string }).error || `Sheet reading failed (${response.status}).`;
        throw new Error(message);
      }
      return body as T;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }

  throw lastError ?? new Error("Sheet reading failed.");
}

export function extractMigrationSheetViaApi(payload: MigrationSheetInput) {
  return callSheetOcr<MigrationSheetResult>("migration", payload);
}

export function extractAttendanceViaApi(payload: AttendanceOcrInput) {
  return callSheetOcr<AttendanceOcrResult>("muster", payload);
}
