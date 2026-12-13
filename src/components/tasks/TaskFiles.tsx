import { useRef } from "react";
import { Camera, Download, Eye, Paperclip, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFileViewer } from "@/components/FileViewer";
import {
  documentNames,
  documentPath,
  downloadDocument,
  type PendingDocument,
} from "@/lib/named-documents";
import { prepareUpload, withUploadRetry } from "@/lib/robust-upload";
import {
  TASK_FILE_ACCEPT,
  TASK_FILE_MAX_BYTES,
  taskFileContentType,
  taskFileProblem,
} from "@/lib/task-ui";
import { errorText } from "@/lib/form-copy";

const BUCKET = "task-proofs";

/** Pick files (or take a photo on a phone) and give each a name. Type/size are checked here and in storage. */
export function TaskFilePicker({
  value,
  onChange,
  disabled,
  compact,
}: {
  value: PendingDocument[];
  onChange: (v: PendingDocument[]) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const add = (files: FileList | null) => {
    const next: PendingDocument[] = [];
    for (const file of Array.from(files ?? [])) {
      // Photos are shrunk before upload, so a large photo is still accepted here.
      const bigPhoto =
        file.type.startsWith("image/") && !!taskFileContentType(file.name, file.type);
      const problem = bigPhoto ? null : taskFileProblem(file);
      if (problem) {
        toast.error(problem);
        continue;
      }
      next.push({ id: crypto.randomUUID(), file, title: file.name.replace(/\.[^.]+$/, "") });
    }
    if (next.length) onChange([...value, ...next]);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="gap-1.5"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          <Paperclip className="h-4 w-4" /> Attach files
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="gap-1.5 sm:hidden"
          disabled={disabled}
          onClick={() => camera.current?.click()}
        >
          <Camera className="h-4 w-4" /> Photo
        </Button>
        {!compact && (
          <span className="text-[11px] text-muted-foreground">
            PDF, photos, Office files, audio/video · up to 20 MB each
          </span>
        )}
        <input
          ref={input}
          type="file"
          multiple
          className="hidden"
          accept={TASK_FILE_ACCEPT}
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      {value.map((doc) => (
        <div key={doc.id} className="flex items-center gap-2 rounded-xl bg-muted/50 px-2 py-1.5">
          <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <Input
            className="h-8 min-w-0 flex-1 bg-background text-xs"
            aria-label="File name"
            disabled={disabled}
            value={doc.title}
            placeholder="Name this file"
            onChange={(e) =>
              onChange(value.map((d) => (d.id === doc.id ? { ...d, title: e.target.value } : d)))
            }
          />
          <span
            className="hidden max-w-[10rem] truncate text-[11px] text-muted-foreground sm:block"
            title={doc.file.name}
          >
            {doc.file.name}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            disabled={disabled}
            aria-label={`Remove ${doc.title}`}
            onClick={() => onChange(value.filter((d) => d.id !== doc.id))}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      ))}
    </div>
  );
}

/** Uploads into the task (or task group) folder; removes what it uploaded when a later step fails. */
export async function uploadTaskFiles(folder: string, docs: PendingDocument[]): Promise<string[]> {
  if (docs.some((d) => !d.title.trim())) throw new Error("Enter a name for every file");
  const paths: string[] = [];
  try {
    for (const doc of docs) {
      const { blob, contentType } = await prepareUpload(doc.file);
      const type = taskFileContentType(doc.file.name, blob.type || contentType || doc.file.type);
      if (!type) throw new Error(`${doc.file.name}: this file type cannot be attached`);
      if (blob.size > TASK_FILE_MAX_BYTES) throw new Error(`${doc.file.name} is larger than 20 MB`);
      const path = documentPath(folder, doc.title, doc.file.name);
      await withUploadRetry(async () => {
        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(path, blob, { contentType: type });
        if (error) throw error;
      });
      paths.push(path);
    }
    return paths;
  } catch (e) {
    await removeTaskFiles(paths);
    throw new Error(errorText(e));
  }
}
export async function removeTaskFiles(paths: string[]) {
  if (paths.length)
    await supabase.storage
      .from(BUCKET)
      .remove(paths)
      .catch(() => undefined);
}

async function signed(path: string, download?: string) {
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(path, 300, download ? { download } : undefined);
  if (error || !data?.signedUrl)
    throw new Error("Could not open the file. You may not have access to it.");
  return data.signedUrl;
}

/** Saved task files; each link is signed for five minutes only when opened. */
export function TaskFileList({
  paths,
  caption,
}: {
  paths: string[];
  caption?: (path: string) => string | undefined;
}) {
  const viewFile = useFileViewer();
  if (!paths.length) return null;
  return (
    <ul className="divide-y divide-border rounded-2xl border border-border">
      {paths.map((p) => {
        const doc = documentNames(p);
        return (
          <li key={p} className="flex items-center gap-2 px-3 py-2">
            <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium" title={doc.title}>
                {doc.title}
              </div>
              <div className="truncate text-[11px] text-muted-foreground" title={doc.filename}>
                {doc.filename}
                {caption?.(p) ? ` · ${caption(p)}` : ""}
              </div>
            </div>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              title="View"
              aria-label={`View ${doc.title}`}
              data-no-confirm="true"
              onClick={() =>
                void signed(p)
                  .then((url) => viewFile({ url, name: `${doc.title} · ${doc.filename}` }))
                  .catch((e) => toast.error(e.message))
              }
            >
              <Eye className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              title="Download"
              aria-label={`Download ${doc.title}`}
              data-no-confirm="true"
              onClick={() =>
                void signed(p)
                  .then((url) => downloadDocument(url, doc.filename))
                  .catch((e) => toast.error(e.message))
              }
            >
              <Download className="h-4 w-4" />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
