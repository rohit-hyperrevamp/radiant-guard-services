import { useEffect, useRef, useState } from "react";
import { Camera, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Take a person's photograph with the device camera (employee form, temporary hiring). */
export function CameraCaptureDialog({
  open,
  onOpenChange,
  onCapture,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCapture: (file: File) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [facing, setFacing] = useState<"user" | "environment">("user");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError(null);
    setReady(false);

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Camera API not available in this browser");
        }
        if (!window.isSecureContext) {
          throw new Error("Camera requires a secure (HTTPS) context.");
        }
        // On many Windows laptops / desktop webcams the `facingMode` constraint
        // is not supported and getUserMedia rejects with OverconstrainedError.
        // Try the preferred constraints first, then progressively relax.
        const attempts: MediaStreamConstraints[] = [
          {
            video: {
              facingMode: { ideal: facing },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          },
          { video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
          { video: true, audio: false },
        ];
        let stream: MediaStream | null = null;
        let lastErr: unknown = null;
        for (const constraints of attempts) {
          try {
            stream = await navigator.mediaDevices.getUserMedia(constraints);
            break;
          } catch (err) {
            lastErr = err;
            const name = (err as { name?: string })?.name;
            // Retry on constraint/availability failures — e.g. a phone-as-webcam
            // disconnects (NotReadableError/AbortError) or doesn't match the
            // requested facingMode (OverconstrainedError).
            if (
              name !== "OverconstrainedError" &&
              name !== "ConstraintNotSatisfiedError" &&
              name !== "NotFoundError" &&
              name !== "NotReadableError" &&
              name !== "AbortError"
            ) {
              throw err;
            }
          }
        }
        if (!stream) throw lastErr ?? new Error("Could not start camera");
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        // The <video> element lives inside a Radix Dialog portal that mounts
        // asynchronously — poll briefly for the ref before attaching the stream.
        const attach = async () => {
          for (let i = 0; i < 40; i++) {
            if (cancelled) return;
            const v = videoRef.current;
            if (v) {
              v.srcObject = stream;
              v.onloadedmetadata = () => {
                v.play().catch(() => {});
                setReady(true);
              };
              try {
                await v.play();
              } catch {
                /* autoplay may need user gesture */
              }
              if (v.readyState >= 1) setReady(true);
              return;
            }
            await new Promise((r) => setTimeout(r, 50));
          }
        };
        await attach();
      } catch (e: unknown) {
        const err = e as { name?: string; message?: string };
        if (err.name === "NotAllowedError" || err.name === "SecurityError") {
          setError(
            "Camera permission denied. Click the camera icon in the browser address bar and allow access, then retry.",
          );
        } else if (err.name === "NotFoundError" || err.name === "OverconstrainedError") {
          setError("No compatible camera found on this device.");
        } else if (err.name === "NotReadableError") {
          setError(
            "Camera is in use by another application (e.g. Teams, Zoom). Close it and retry.",
          );
        } else {
          setError(err.message || "Could not start camera");
        }
      }
    })();

    return () => {
      cancelled = true;
      const s = streamRef.current;
      if (s) {
        s.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) videoRef.current.srcObject = null;
    };
  }, [open, facing]);

  const snap = () => {
    const video = videoRef.current;
    if (!video || !ready) return;
    const w = video.videoWidth || 1280;
    const h = video.videoHeight || 720;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `photo-${Date.now()}.jpg`, { type: "image/jpeg" });
        onCapture(file);
      },
      "image/jpeg",
      0.92,
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="z-[200] max-w-2xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Take Photograph</DialogTitle>
          <DialogDescription>Position the subject and click Capture.</DialogDescription>
        </DialogHeader>
        <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-md bg-black">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`h-full w-full object-contain ${error ? "hidden" : ""}`}
          />
          {error && (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-rose-300">
              {error}
            </div>
          )}
          {!ready && !error && (
            <div className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Starting camera…
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
            disabled={!!error}
          >
            Switch camera ({facing === "user" ? "front" : "back"})
          </Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={snap} disabled={!ready || !!error}>
              <Camera className="mr-1.5 h-4 w-4" /> Capture
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
