import { useEffect, useRef, useState, useCallback } from "react";
import { Camera, Check, RefreshCw, RotateCcw, X } from "lucide-react";
import { Attachment } from "../types";

interface CameraCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onCapture: (attachment: Attachment) => void;
}

export function CameraCaptureModal({
  open,
  onClose,
  onCapture,
}: CameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [capturedBase64, setCapturedBase64] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (mode: "environment" | "user") => {
      stopStream();
      setError(null);
      setLoading(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not access camera.";
        setError(msg.includes("Permission") || msg.includes("NotAllowed")
          ? "Camera permission denied. Please allow camera access in your browser."
          : msg);
      } finally {
        setLoading(false);
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (!open) {
      stopStream();
      setCapturedUrl(null);
      setCapturedBase64(null);
      setError(null);
      return;
    }
    startCamera(facingMode);
    return stopStream;
  }, [open, facingMode, startCamera, stopStream]);

  if (!open) return null;

  const handleSnap = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (facingMode === "user") {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
    const base64 = dataUrl.split(",")[1];
    setCapturedUrl(dataUrl);
    setCapturedBase64(base64);
    stopStream();
  };

  const handleRetake = () => {
    setCapturedUrl(null);
    setCapturedBase64(null);
    startCamera(facingMode);
  };

  const handleUsePhoto = () => {
    if (!capturedUrl || !capturedBase64) return;
    const attachment: Attachment = {
      id: `cam-${Date.now()}`,
      name: `photo-${new Date().toTimeString().slice(0, 8).replace(/:/g, "")}.jpg`,
      mimeType: "image/jpeg",
      kind: "image",
      data: capturedBase64,
      previewUrl: capturedUrl,
      size: Math.round((capturedBase64.length * 3) / 4),
    };
    onCapture(attachment);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Take a photo"
      className="fixed inset-0 z-50 bg-black flex flex-col"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between px-4 py-4 bg-gradient-to-b from-black/70 to-transparent z-10">
        <button
          type="button"
          onClick={onClose}
          className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center backdrop-blur-md transition cursor-pointer"
          aria-label="Close camera"
        >
          <X className="w-5 h-5" />
        </button>
        <span className="text-sm font-medium text-white">Camera</span>
        <button
          type="button"
          onClick={() => setFacingMode((m) => (m === "environment" ? "user" : "environment"))}
          disabled={Boolean(capturedUrl)}
          className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-40 text-white flex items-center justify-center backdrop-blur-md transition cursor-pointer"
          aria-label="Flip camera"
        >
          <RefreshCw className="w-5 h-5" />
        </button>
      </div>

      {/* Viewport */}
      <div className="flex-1 relative flex items-center justify-center overflow-hidden bg-black">
        {error ? (
          <div className="px-6 text-center max-w-sm">
            <p className="text-white/90 text-sm mb-4">{error}</p>
            <button
              type="button"
              onClick={() => startCamera(facingMode)}
              className="px-5 py-2.5 rounded-full bg-sky-500 text-white text-sm font-medium cursor-pointer"
            >
              Try again
            </button>
          </div>
        ) : capturedUrl ? (
          <img
            src={capturedUrl}
            alt="Captured preview"
            className="w-full h-full object-contain"
          />
        ) : (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover ${facingMode === "user" ? "scale-x-[-1]" : ""}`}
          />
        )}
        {loading && !error && !capturedUrl && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40 text-white text-sm">
            Starting camera...
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="py-6 px-6 bg-gradient-to-t from-black/80 to-transparent flex items-center justify-center gap-8">
        {capturedUrl ? (
          <>
            <button
              type="button"
              onClick={handleRetake}
              className="min-h-[48px] px-5 rounded-full bg-white/15 hover:bg-white/25 text-white text-sm font-medium flex items-center gap-2 backdrop-blur-md transition cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Retake</span>
            </button>
            <button
              type="button"
              onClick={handleUsePhoto}
              className="min-h-[48px] px-6 rounded-full bg-sky-500 hover:bg-sky-400 text-white text-sm font-medium flex items-center gap-2 shadow-lg transition cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>Use photo</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={handleSnap}
            disabled={Boolean(error) || loading}
            aria-label="Take photo"
            className="w-18 h-18 rounded-full border-4 border-white p-1 flex items-center justify-center active:scale-95 transition disabled:opacity-40 cursor-pointer"
          >
            <div className="w-full h-full rounded-full bg-white flex items-center justify-center">
              <Camera className="w-6 h-6 text-slate-900" />
            </div>
          </button>
        )}
      </div>
    </div>
  );
}
