import { useEffect, useRef, useState, useCallback } from "react";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  RefreshCw,
  X,
  Subtitles,
  AlertCircle,
} from "lucide-react";
import { VoiceName, VOICE_OPTIONS } from "../types";
import { RobotMascot } from "./RobotMascot";
import {
  base64Int16ToFloat32,
  computeRms,
  downsampleTo16k,
  float32ToInt16Base64,
} from "../lib/audio";

export interface LiveTranscriptEntry {
  role: "user" | "assistant";
  text: string;
}

interface LiveModalProps {
  open: boolean;
  voice: VoiceName;
  onChangeVoice: (voice: VoiceName) => void;
  onVoiceCommand?: (spokenText: string) => void;
  onClose: (transcript: LiveTranscriptEntry[]) => void;
}

type ConnectionState = "connecting" | "listening" | "speaking" | "error" | "closed";

export function LiveModal({
  open,
  voice,
  onChangeVoice,
  onVoiceCommand,
  onClose,
}: LiveModalProps) {
  const [status, setStatus] = useState<ConnectionState>("connecting");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [videoMode, setVideoMode] = useState<"none" | "camera" | "screen">("none");
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [showCaptions, setShowCaptions] = useState(true);
  const [userCaption, setUserCaption] = useState("");
  const [assistantCaption, setAssistantCaption] = useState("");
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const frameIntervalRef = useRef<number | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const mutedRef = useRef(false);
  const statusRef = useRef<ConnectionState>("connecting");
  const transcriptRef = useRef<LiveTranscriptEntry[]>([]);
  const currentUserRef = useRef("");
  const currentAssistantRef = useRef("");
  const speakingTimerRef = useRef<number | null>(null);
  const onVoiceCommandRef = useRef(onVoiceCommand);

  useEffect(() => {
    onVoiceCommandRef.current = onVoiceCommand;
  }, [onVoiceCommand]);

  const canScreenShare =
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function";

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Elapsed session timer
  useEffect(() => {
    if (!open || status === "error" || status === "closed") return;
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [open, status]);

  const flushTranscriptTurn = useCallback((role: "user" | "assistant") => {
    if (role === "user") {
      const text = currentUserRef.current.trim();
      if (text) {
        transcriptRef.current.push({ role: "user", text });
        onVoiceCommandRef.current?.(text);
      }
      currentUserRef.current = "";
    } else {
      const text = currentAssistantRef.current.trim();
      if (text) {
        transcriptRef.current.push({ role: "assistant", text });
      }
      currentAssistantRef.current = "";
    }
  }, []);

  const stopPlayback = useCallback(() => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
      } catch {
        // Already ended
      }
    });
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
    if (speakingTimerRef.current) {
      window.clearTimeout(speakingTimerRef.current);
      speakingTimerRef.current = null;
    }
  }, []);

  const stopVideo = useCallback(() => {
    if (frameIntervalRef.current) {
      window.clearInterval(frameIntervalRef.current);
      frameIntervalRef.current = null;
    }
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((t) => t.stop());
      videoStreamRef.current = null;
    }
    if (videoElRef.current) {
      videoElRef.current.srcObject = null;
    }
    setVideoMode("none");
  }, []);

  const teardownAll = useCallback(() => {
    stopVideo();
    stopPlayback();

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: "stop" }));
        }
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
  }, [stopPlayback, stopVideo]);

  const playPcm24k = useCallback((base64Data: string) => {
    let ctx = outputCtxRef.current;
    if (!ctx) {
      ctx = new AudioContext({ sampleRate: 24000 });
      outputCtxRef.current = ctx;
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const float32 = base64Int16ToFloat32(base64Data);
    const rms = computeRms(float32);
    setAudioLevel((prev) => Math.max(prev * 0.4, Math.min(1, rms * 5.2)));

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;

    activeSourcesRef.current.add(source);
    setStatus("speaking");

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        if (speakingTimerRef.current) window.clearTimeout(speakingTimerRef.current);
        speakingTimerRef.current = window.setTimeout(() => {
          if (activeSourcesRef.current.size === 0 && statusRef.current === "speaking") {
            setStatus("listening");
            setAudioLevel(0);
          }
        }, 140);
      }
    };
  }, []);

  const startSession = useCallback(
    async (selectedVoice: VoiceName) => {
      teardownAll();
      setErrorMsg(null);
      setStatus("connecting");
      setElapsedSec(0);
      setUserCaption("");
      setAssistantCaption("");
      transcriptRef.current = [];
      currentUserRef.current = "";
      currentAssistantRef.current = "";

      // Prepare 24kHz playback context early inside user gesture flow
      try {
        outputCtxRef.current = new AudioContext({ sampleRate: 24000 });
        nextStartTimeRef.current = outputCtxRef.current.currentTime;
      } catch {
        // Browser fallback
      }

      let micStream: MediaStream;
      try {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        micStreamRef.current = micStream;
      } catch {
        setStatus("error");
        setErrorMsg("Microphone permission is required for Live voice conversations.");
        return;
      }

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${window.location.host}/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "start", voice: selectedVoice }));

        // Capture 16kHz PCM mic input
        try {
          const inputCtx = new AudioContext({ sampleRate: 16000 });
          inputCtxRef.current = inputCtx;
          const source = inputCtx.createMediaStreamSource(micStream);
          const processor = inputCtx.createScriptProcessor(2048, 1, 1);
          processorRef.current = processor;

          source.connect(processor);
          processor.connect(inputCtx.destination);

          processor.onaudioprocess = (event) => {
            if (ws.readyState !== WebSocket.OPEN || mutedRef.current) return;
            const raw = event.inputBuffer.getChannelData(0);
            const pcm16k = downsampleTo16k(raw, inputCtx.sampleRate);
            const rms = computeRms(pcm16k);
            if (statusRef.current !== "speaking") {
              setAudioLevel((prev) => prev * 0.55 + Math.min(1, rms * 6) * 0.45);
            }
            const base64 = float32ToInt16Base64(pcm16k);
            ws.send(JSON.stringify({ audio: base64 }));
          };
        } catch {
          setStatus("error");
          setErrorMsg("Could not initialize microphone audio stream.");
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            data?: string;
            text?: string;
            message?: string;
          };

          if (msg.type === "ready") {
            setStatus("listening");
          } else if (msg.type === "audio" && msg.data) {
            playPcm24k(msg.data);
          } else if (msg.type === "inputTranscript" && msg.text) {
            // If assistant was speaking before, flush assistant turn
            if (currentAssistantRef.current.trim()) {
              flushTranscriptTurn("assistant");
            }
            currentUserRef.current += msg.text;
            setUserCaption(currentUserRef.current.trim());
          } else if (msg.type === "outputTranscript" && msg.text) {
            if (currentUserRef.current.trim()) {
              flushTranscriptTurn("user");
            }
            currentAssistantRef.current += msg.text;
            setAssistantCaption(currentAssistantRef.current.trim());
          } else if (msg.type === "interrupted") {
            stopPlayback();
            flushTranscriptTurn("assistant");
            setStatus("listening");
          } else if (msg.type === "turnComplete") {
            flushTranscriptTurn("user");
            flushTranscriptTurn("assistant");
          } else if (msg.type === "error") {
            setStatus("error");
            setErrorMsg(msg.message || "Live session encountered an error.");
          } else if (msg.type === "closed") {
            if (statusRef.current !== "error") {
              setStatus("closed");
            }
          }
        } catch {
          // Ignore malformed server message
        }
      };

      ws.onerror = () => {
        setStatus("error");
        setErrorMsg("Unable to connect to the Live voice server.");
      };
    },
    [flushTranscriptTurn, playPcm24k, stopPlayback, teardownAll]
  );

  useEffect(() => {
    if (!open) {
      teardownAll();
      return;
    }
    startSession(voice);
    return teardownAll;
    // Intentionally reconnect only when open or voice changes
  }, [open, voice, startSession, teardownAll]);

  const startVideoStream = useCallback(
    async (mode: "camera" | "screen", cameraFacing: "environment" | "user") => {
      stopVideo();
      setErrorMsg(null);
      try {
        const stream =
          mode === "camera"
            ? await navigator.mediaDevices.getUserMedia({
                video: {
                  facingMode: { ideal: cameraFacing },
                  width: { ideal: 640 },
                  height: { ideal: 480 },
                },
                audio: false,
              })
            : await navigator.mediaDevices.getDisplayMedia({
                video: true,
                audio: false,
              });

        videoStreamRef.current = stream;
        setVideoMode(mode);

        // Stop gracefully if user ends screen share via browser chrome
        const [track] = stream.getVideoTracks();
        if (track) {
          track.onended = () => stopVideo();
        }

        // Wait a tick for the <video> element to mount
        window.setTimeout(() => {
          const video = videoElRef.current;
          if (!video) return;
          video.srcObject = stream;
          video.play().catch(() => {});
        }, 40);

        // Send 1 FPS JPEG frames to Gemini Live API
        const canvas = document.createElement("canvas");
        frameIntervalRef.current = window.setInterval(() => {
          const video = videoElRef.current;
          const ws = wsRef.current;
          if (!video || !video.videoWidth || !ws || ws.readyState !== WebSocket.OPEN) {
            return;
          }
          const maxW = 640;
          const scale = Math.min(1, maxW / video.videoWidth);
          canvas.width = Math.round(video.videoWidth * scale);
          canvas.height = Math.round(video.videoHeight * scale);
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
          const base64 = dataUrl.split(",")[1];
          if (base64) {
            ws.send(JSON.stringify({ video: base64 }));
          }
        }, 1000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        if (!msg.includes("Abort") && !msg.includes("cancel")) {
          setErrorMsg(
            mode === "camera"
              ? "Camera access denied. Check your browser permissions."
              : "Screen share could not be started."
          );
        }
        setVideoMode("none");
      }
    },
    [stopVideo]
  );

  const handleToggleCamera = () => {
    if (videoMode === "camera") {
      stopVideo();
    } else {
      startVideoStream("camera", facingMode);
    }
  };

  const handleFlipCamera = () => {
    const next = facingMode === "environment" ? "user" : "environment";
    setFacingMode(next);
    if (videoMode === "camera") {
      startVideoStream("camera", next);
    }
  };

  const handleToggleScreen = () => {
    if (videoMode === "screen") {
      stopVideo();
    } else {
      startVideoStream("screen", facingMode);
    }
  };

  const handleEnd = () => {
    flushTranscriptTurn("user");
    flushTranscriptTurn("assistant");
    const saved = [...transcriptRef.current];
    teardownAll();
    onClose(saved);
  };

  if (!open) return null;

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const hasVideo = videoMode !== "none";
  const statusLabel =
    status === "connecting"
      ? "Connecting..."
      : status === "speaking"
        ? "Speaking"
        : status === "error"
          ? "Connection issue"
          : muted
            ? "Muted"
            : videoMode === "camera"
              ? "Watching camera"
              : videoMode === "screen"
                ? "Viewing screen"
                : "Listening";

  const robotScale = 1 + audioLevel * 0.1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Live voice and camera conversation"
      className={`fixed inset-0 z-50 flex flex-col overflow-hidden ${
        hasVideo ? "bg-slate-950" : "nova-live-bg"
      }`}
    >
      {/* Full-bleed live camera / screen feed when active */}
      {hasVideo && (
        <>
          <video
            ref={videoElRef}
            autoPlay
            playsInline
            muted
            className={`absolute inset-0 w-full h-full object-cover ${
              videoMode === "camera" && facingMode === "user" ? "scale-x-[-1]" : ""
            }`}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/75 pointer-events-none"
          />
        </>
      )}

      {/* Top Bar */}
      <div className="relative z-10 flex items-center justify-between px-4 sm:px-6 pt-4 pb-3">
        <div className="flex items-center gap-3">
          <select
            value={voice}
            onChange={(e) => onChangeVoice(e.target.value as VoiceName)}
            aria-label="Assistant voice"
            className={`h-10 px-3.5 rounded-full text-sm font-medium focus:outline-none focus:ring-2 focus:ring-sky-400/60 cursor-pointer backdrop-blur-md transition ${
              hasVideo
                ? "bg-black/40 text-white border border-white/20"
                : "bg-white/80 dark:bg-slate-900/80 text-slate-800 dark:text-slate-100 border border-slate-200/70 dark:border-slate-800 shadow-sm"
            }`}
          >
            {VOICE_OPTIONS.map((v) => (
              <option key={v.id} value={v.id} className="text-slate-900 bg-white">
                {v.label}
              </option>
            ))}
          </select>

          <span
            className={`text-xs font-mono tabular-nums ${
              hasVideo ? "text-white/85" : "text-slate-500 dark:text-slate-400"
            }`}
          >
            {formatTimer(elapsedSec)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowCaptions((c) => !c)}
          aria-label="Toggle live captions"
          className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-md transition cursor-pointer ${
            showCaptions
              ? "bg-sky-500 text-white shadow-sm"
              : hasVideo
                ? "bg-black/40 text-white/80 border border-white/20 hover:bg-black/60"
                : "bg-white/80 dark:bg-slate-900/80 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-800"
          }`}
        >
          <Subtitles className="w-5 h-5" />
        </button>
      </div>

      {/* Center Stage */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-6">
        {hasVideo ? (
          // Floating compact robot badge when camera/screen is full-bleed
          <div className="mt-auto mb-6 flex flex-col items-center gap-3">
            <div
              className="relative flex items-center justify-center transition-transform duration-100 ease-out"
              style={{ transform: `scale(${robotScale})` }}
            >
              {status === "speaking" && (
                <div
                  aria-hidden="true"
                  className="absolute w-24 h-24 rounded-full bg-sky-400/40 animate-nova-halo"
                />
              )}
              <div className="w-20 h-20 rounded-full bg-white/85 backdrop-blur-md p-2 shadow-xl">
                <RobotMascot size="sm" className="w-full h-full flex justify-center items-center" />
              </div>
            </div>
            <span className="text-sm font-medium text-white drop-shadow">
              {statusLabel}
            </span>
          </div>
        ) : (
          // Full centerpiece robot companion with luminous voice halos
          <div className="flex flex-col items-center">
            <div className="relative flex items-center justify-center mb-6">
              {/* Outer audio-reactive ripple rings */}
              {(status === "listening" || status === "speaking") && !muted && (
                <>
                  <div
                    aria-hidden="true"
                    className={`absolute w-56 h-56 sm:w-64 sm:h-64 rounded-full border ${
                      status === "speaking"
                        ? "border-sky-400/60 bg-sky-300/20"
                        : "border-sky-300/45 bg-sky-200/15"
                    } animate-nova-halo`}
                  />
                  <div
                    aria-hidden="true"
                    className="absolute w-48 h-48 sm:w-56 sm:h-56 rounded-full bg-sky-300/25 blur-2xl transition-transform duration-100"
                    style={{ transform: `scale(${1 + audioLevel * 0.45})` }}
                  />
                </>
              )}

              <div
                className="relative z-10 transition-transform duration-100 ease-out"
                style={{ transform: `scale(${robotScale})` }}
              >
                <RobotMascot size="xl" animated={status === "connecting" || audioLevel < 0.08} showShadow />
              </div>
            </div>

            <div className="flex items-center gap-2 text-base font-medium text-slate-800 dark:text-slate-100">
              <span>{statusLabel}</span>
            </div>

            {/* Subtle audio equalizer bars */}
            <div className="h-7 flex items-center gap-1 mt-3" aria-hidden="true">
              {[0.35, 0.7, 1, 0.65, 0.4].map((weight, i) => (
                <span
                  key={i}
                  className={`w-1 rounded-full bg-sky-500 dark:bg-sky-400 transition-transform duration-100 ${
                    status === "speaking" || (status === "listening" && !muted && audioLevel > 0.06)
                      ? "opacity-90"
                      : "opacity-30"
                  }`}
                  style={{
                    height: "22px",
                    transform: `scaleY(${
                      muted || status === "connecting"
                        ? 0.2
                        : Math.max(0.18, Math.min(1, audioLevel * 1.4 * weight + 0.14))
                    })`,
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {/* Error banner inside Live mode */}
        {errorMsg && (
          <div className="mt-4 max-w-md px-4 py-3 rounded-2xl bg-red-500/90 text-white text-sm flex items-start gap-2.5 shadow-lg">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p>{errorMsg}</p>
              {status === "error" && (
                <button
                  type="button"
                  onClick={() => startSession(voice)}
                  className="mt-2 underline font-medium text-xs cursor-pointer"
                >
                  Reconnect
                </button>
              )}
            </div>
          </div>
        )}

        {/* Live Captions */}
        {showCaptions && (userCaption || assistantCaption) && (
          <div
            className={`mt-4 w-full max-w-xl max-h-32 overflow-y-auto px-4 py-3 rounded-2xl text-sm space-y-1.5 backdrop-blur-md nova-scroll ${
              hasVideo
                ? "bg-black/45 text-white"
                : "bg-white/75 dark:bg-slate-900/75 text-slate-800 dark:text-slate-100 shadow-sm"
            }`}
          >
            {userCaption && (
              <p className="opacity-80">
                <span className="font-medium">You: </span>
                {userCaption}
              </p>
            )}
            {assistantCaption && (
              <p>
                <span className="font-medium text-sky-600 dark:text-sky-400">DOT AI: </span>
                {assistantCaption}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Bottom Thumb-Zone Controls */}
      <div className="relative z-10 px-6 pb-8 pt-4 flex items-center justify-center gap-3 sm:gap-4">
        {/* Camera Toggle */}
        <button
          type="button"
          onClick={handleToggleCamera}
          aria-label={videoMode === "camera" ? "Turn off camera" : "Turn on camera"}
          className={`w-14 h-14 rounded-full flex items-center justify-center transition active:scale-95 cursor-pointer backdrop-blur-md ${
            videoMode === "camera"
              ? "bg-white text-slate-900 shadow-lg"
              : hasVideo
                ? "bg-black/45 text-white border border-white/25 hover:bg-black/65"
                : "bg-white/85 dark:bg-slate-900/85 text-slate-800 dark:text-slate-100 shadow-md hover:bg-white dark:hover:bg-slate-800"
          }`}
        >
          {videoMode === "camera" ? (
            <VideoOff className="w-6 h-6" />
          ) : (
            <Video className="w-6 h-6" />
          )}
        </button>

        {/* Flip camera when camera is live */}
        {videoMode === "camera" && (
          <button
            type="button"
            onClick={handleFlipCamera}
            aria-label="Flip camera"
            className="w-14 h-14 rounded-full bg-black/45 text-white border border-white/25 hover:bg-black/65 flex items-center justify-center transition active:scale-95 cursor-pointer backdrop-blur-md"
          >
            <RefreshCw className="w-5 h-5" />
          </button>
        )}

        {/* Screen Share Toggle */}
        {canScreenShare && (
          <button
            type="button"
            onClick={handleToggleScreen}
            aria-label={videoMode === "screen" ? "Stop sharing screen" : "Share screen"}
            className={`hidden sm:flex w-14 h-14 rounded-full items-center justify-center transition active:scale-95 cursor-pointer backdrop-blur-md ${
              videoMode === "screen"
                ? "bg-sky-500 text-white shadow-lg"
                : hasVideo
                  ? "bg-black/45 text-white border border-white/25 hover:bg-black/65"
                  : "bg-white/85 dark:bg-slate-900/85 text-slate-800 dark:text-slate-100 shadow-md hover:bg-white dark:hover:bg-slate-800"
            }`}
          >
            <MonitorUp className="w-6 h-6" />
          </button>
        )}

        {/* Mute Toggle */}
        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          aria-label={muted ? "Unmute microphone" : "Mute microphone"}
          className={`w-14 h-14 rounded-full flex items-center justify-center transition active:scale-95 cursor-pointer backdrop-blur-md ${
            muted
              ? "bg-amber-500 text-white shadow-lg"
              : hasVideo
                ? "bg-black/45 text-white border border-white/25 hover:bg-black/65"
                : "bg-white/85 dark:bg-slate-900/85 text-slate-800 dark:text-slate-100 shadow-md hover:bg-white dark:hover:bg-slate-800"
          }`}
        >
          {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
        </button>

        {/* End Live Call */}
        <button
          type="button"
          onClick={handleEnd}
          aria-label="End live conversation"
          className="w-14 h-14 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center shadow-lg transition active:scale-95 cursor-pointer"
        >
          <X className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
}
