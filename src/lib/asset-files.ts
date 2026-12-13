import { supabase } from "@/integrations/supabase/client";
import { openFileInViewer } from "@/components/FileViewer";
import { documentNames, documentPath } from "@/lib/named-documents";
import { prepareUpload, withUploadRetry } from "@/lib/robust-upload";

/**
 * Private `asset-files` bucket: properties/<property_id>/… (Asset Inventory) and
 * expenses/<expense_id>/… (Expense Manager). Storage policies check the same
 * Access Control rows (`asset_file_allowed`); files open through 5-minute signed links.
 */
export const ASSET_BUCKET = "asset-files";

export type AssetFolder = "properties" | "expenses";

export async function uploadAssetFile(folder: AssetFolder, parentId: string, title: string, file: File): Promise<string> {
  const { blob, contentType } = await prepareUpload(file);
  const path = `${folder}/${documentPath(parentId, title || file.name, file.name)}`;
  await withUploadRetry(async () => {
    const { error } = await supabase.storage.from(ASSET_BUCKET).upload(path, blob, { contentType });
    if (error) throw error;
  });
  return path;
}

export async function removeAssetFile(path: string | null | undefined) {
  if (!path) return;
  await supabase.storage.from(ASSET_BUCKET).remove([path]);
}

/** Opens a stored asset file in the in-app viewer (new tab only when no viewer is mounted). */
export async function openAssetFile(path: string, label?: string) {
  const { data, error } = await supabase.storage.from(ASSET_BUCKET).createSignedUrl(path, 300);
  if (error || !data) throw error ?? new Error("Could not open the file");
  const { filename, title } = documentNames(path);
  const name = label ? `${label} · ${filename}` : title === filename ? filename : `${title} · ${filename}`;
  if (!openFileInViewer({ url: data.signedUrl, name })) window.open(data.signedUrl, "_blank", "noopener");
}
