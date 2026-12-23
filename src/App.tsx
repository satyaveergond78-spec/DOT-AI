import {
  useState,
  useRef,
  useEffect,
  useCallback,
  KeyboardEvent,
  ChangeEvent,
} from "react";
import {
  Menu,
  ChevronDown,
  MessageSquarePlus,
  Pencil,
  Plus,
  Mic,
  Square,
  AudioLines,
  ArrowUp,
  ImagePlus,
  Camera,
  Globe,
  MapPin,
  Video,
  Copy,
  Check,
  Volume2,
  VolumeX,
  RotateCcw,
  FileText,
  Music,
  Film,
  Download,
  X,
  Loader2,
  ExternalLink,
  AlertCircle,
  EyeOff,
  LogIn,
  User as UserIcon,
} from "lucide-react";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import {
  Attachment,
  ChatMessage,
  CitationSource,
  Conversation,
  MODEL_OPTIONS,
  ModelMode,
  VoiceName,
} from "./types";
import { RobotMascot } from "./components/RobotMascot";
import { MarkdownMessage } from "./components/MarkdownMessage";
import { Sidebar } from "./components/Sidebar";
import { CameraCaptureModal } from "./components/CameraCaptureModal";
import { LiveModal, LiveTranscriptEntry } from "./components/LiveModal";
import { AuthModal } from "./components/AuthModal";
import { HandsFreeOverlay } from "./components/HandsFreeOverlay";
import { blobToBase64, fileToAttachmentBase64 } from "./lib/audio";
import {
  ActiveMediaItem,
  AlarmItem,
  HandsFreeIntent,
  QuickActionLink,
  buildSpotifySearchUrl,
  buildYouTubeSearchUrl,
  detectWakeWord,
  formatAlarmTime,
  parseHandsFreeCommand,
} from "./lib/handsFree";
import {
  speakShortFeedback,
  startAlarmSound,
  stopAlarmSound,
} from "./lib/alarmAudio";
import {
  auth,
  testConnection,
  syncUserProfile,
  loadCloudConversations,
  loadCloudMessages,
  upsertCloudConversation,
  renameCloudConversation,
  togglePinCloudConversation,
  deleteCloudConversation,
  clearAllCloudConversations,
} from "./lib/firebase";

const STORAGE_KEY = "nova_conversations_v1";
const PREFS_KEY = "nova_prefs_v1";
const ALARMS_KEY = "dot_ai_alarms_v1";

function loadAlarms(): AlarmItem[] {
  try {
    const raw = localStorage.getItem(ALARMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (a): a is AlarmItem =>
        Boolean(a) &&
        typeof a.id === "string" &&
        typeof a.triggerAt === "number" &&
        Number.isFinite(a.triggerAt)
    );
  } catch {
    return [];
  }
}

function saveAlarms(alarms: AlarmItem[]): void {
  try {
    localStorage.setItem(ALARMS_KEY, JSON.stringify(alarms));
  } catch {
    // Ignore storage errors
  }
}

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}
interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}
interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}
interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}
interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function createId(prefix = "id"): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function dedupeMessagesById(messages: ChatMessage[]): ChatMessage[] {
  const seen = new Map<string, number>();
  const result: ChatMessage[] = [];
  for (const msg of messages) {
    const existingIdx = seen.get(msg.id);
    if (existingIdx !== undefined) {
      result[existingIdx] = msg;
    } else {
      seen.set(msg.id, result.length);
      result.push(msg);
    }
  }
  return result;
}

function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((conv) => ({
      ...conv,
      messages: Array.isArray(conv?.messages) ? dedupeMessagesById(conv.messages) : [],
    }));
  } catch {
    return [];
  }
}

function saveConversations(convs: Conversation[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(convs));
  } catch {
    // Strip heavy base64 attachments if localStorage quota is full
    try {
      const lean = convs.map((c) => ({
        ...c,
        messages: c.messages.map((m) => ({
          ...m,
          attachments: m.attachments?.map((a) => ({ ...a, data: "", previewUrl: undefined })),
        })),
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lean));
    } catch {
      // Storage unavailable
    }
  }
}

function formatDuration(ms?: number): string | null {
  if (!ms || ms <= 0) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export default function App() {
  const [conversations, setConversations] = useState<Conversation[]>(() => loadConversations());
  const [activeId, setActiveId] = useState<string | null>(null);
  const [temporaryMode, setTemporaryMode] = useState(false);
  const [tempMessages, setTempMessages] = useState<ChatMessage[]>([]);

  const [modelMode, setModelMode] = useState<ModelMode>("fast");
  const [useSearch, setUseSearch] = useState(false);
  const [useMaps, setUseMaps] = useState(false);
  const [voice, setVoice] = useState<VoiceName>("Zephyr");
  const [darkMode, setDarkMode] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [liveOpen, setLiveOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgDraft, setEditingMsgDraft] = useState("");
  const robotTapRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const conversationsRef = useRef<Conversation[]>(conversations);

  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordSec, setRecordSec] = useState(0);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [ttsLoadingId, setTtsLoadingId] = useState<string | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [alarms, setAlarms] = useState<AlarmItem[]>(() => loadAlarms());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [activeMedia, setActiveMedia] = useState<ActiveMediaItem | null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [activeLink, setActiveLink] = useState<QuickActionLink | null>(null);
  const [wakeStatus, setWakeStatus] = useState<string | null>(null);
  const [robotSpinning, setRobotSpinning] = useState(false);
  const robotSpinTimerRef = useRef<number | null>(null);
  const robotSpinLockRef = useRef(false);

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const shouldAutoScrollRef = useRef(true);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);
  const modelMenuRef = useRef<HTMLDivElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const wakeStatusTimerRef = useRef<number | null>(null);
  const awaitingCommandUntilRef = useRef<number>(0);
  const lastWakeExecRef = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const executeIntentRef = useRef<((intent: HandsFreeIntent, fromVoice: boolean) => void) | null>(null);
  const micBusyRef = useRef<boolean>(false);

  // Load saved preferences
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const prefs = JSON.parse(raw) as {
          modelMode?: ModelMode;
          voice?: VoiceName;
          darkMode?: boolean;
        };
        if (prefs.modelMode) setModelMode(prefs.modelMode);
        if (prefs.voice) setVoice(prefs.voice);
        if (typeof prefs.darkMode === "boolean") setDarkMode(prefs.darkMode);
      }
    } catch {
      // Ignore
    }
  }, []);

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ modelMode, voice, darkMode }));
    } catch {
      // Ignore
    }
  }, [darkMode, modelMode, voice]);

  // Keep ref pointing to latest conversations for async cloud sync
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  // Firebase connection test and auth state sync
  useEffect(() => {
    testConnection().catch(() => {});
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        try {
          await syncUserProfile(nextUser);
          const cloudConvs = await loadCloudConversations(nextUser.uid);
          setConversations(cloudConvs);
          setActiveId((prev) =>
            prev && cloudConvs.some((c) => c.id === prev) ? prev : null
          );
        } catch {
          setToastError("Couldn't sync your cloud chats right now.");
        }
      } else {
        setConversations(loadConversations());
        setActiveId(null);
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  // Persist guest conversations locally when signed out
  useEffect(() => {
    if (!authReady || user) return;
    saveConversations(conversations);
  }, [conversations, authReady, user]);

  // Dismiss menus on outside click
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (modelMenuOpen && modelMenuRef.current && !modelMenuRef.current.contains(target)) {
        setModelMenuOpen(false);
      }
      if (attachMenuOpen && attachMenuRef.current && !attachMenuRef.current.contains(target)) {
        setAttachMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [modelMenuOpen, attachMenuOpen]);

  // Auto-dismiss transient toast error
  useEffect(() => {
    if (!toastError) return;
    const t = window.setTimeout(() => setToastError(null), 5000);
    return () => window.clearTimeout(t);
  }, [toastError]);

  const activeConversation = conversations.find((c) => c.id === activeId) || null;
  const messages: ChatMessage[] = temporaryMode
    ? tempMessages
    : activeConversation?.messages || [];

  // Auto-resize textarea smoothly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 152)}px`;
  }, [input]);

  // Scroll smoothly during streaming when user is near bottom
  useEffect(() => {
    if (!shouldAutoScrollRef.current) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [messages, isStreaming]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 120;
  };

  const stopTts = useCallback(() => {
    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current.src = "";
      ttsAudioRef.current = null;
    }
    setSpeakingId(null);
    setTtsLoadingId(null);
  }, []);

  const stopStreaming = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsStreaming(false);
    setStreamingMsgId(null);
  }, []);

  const handleNewChat = useCallback(() => {
    stopStreaming();
    stopTts();
    setActiveId(null);
    setTemporaryMode(false);
    setTempMessages([]);
    setAttachments([]);
    setInput("");
    setToastError(null);
    textareaRef.current?.focus();
  }, [stopStreaming, stopTts]);

  const handleToggleTemporary = () => {
    stopStreaming();
    stopTts();
    if (temporaryMode) {
      setTemporaryMode(false);
      setTempMessages([]);
    } else {
      setActiveId(null);
      setTemporaryMode(true);
      setTempMessages([]);
    }
    setAttachments([]);
    setInput("");
    textareaRef.current?.focus();
  };

  const updateMessages = useCallback(
    (
      targetConvId: string | null,
      isTemp: boolean,
      updater: (prev: ChatMessage[]) => ChatMessage[]
    ) => {
      if (isTemp) {
        setTempMessages(updater);
        return;
      }
      if (!targetConvId) return;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? { ...c, messages: updater(c.messages), updatedAt: Date.now() }
            : c
        )
      );
    },
    []
  );

  const showWakeStatus = useCallback((message: string, durationMs = 4200) => {
    setWakeStatus(message);
    if (wakeStatusTimerRef.current !== null) {
      window.clearTimeout(wakeStatusTimerRef.current);
    }
    wakeStatusTimerRef.current = window.setTimeout(() => {
      setWakeStatus(null);
      wakeStatusTimerRef.current = null;
    }, durationMs);
  }, []);

  const playMediaForQuery = useCallback(
    async (provider: "youtube" | "spotify", query: string, fromVoice: boolean) => {
      const cleanQuery = query.trim() || (provider === "spotify" ? "trending music" : "music");
      const label = provider === "spotify" ? "Spotify" : "YouTube";
      setMediaLoading(true);
      showWakeStatus(`Playing "${cleanQuery}" on ${label}...`, 5000);
      if (fromVoice) {
        speakShortFeedback(`Playing on ${label}`);
      }

      const fallbackSearchUrl =
        provider === "spotify"
          ? buildSpotifySearchUrl(cleanQuery)
          : buildYouTubeSearchUrl(cleanQuery);

      try {
        const res = await fetch("/api/media-search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider, query: cleanQuery }),
        });
        const data = (await res.json()) as ActiveMediaItem;
        if (!res.ok) throw new Error("lookup failed");
        setActiveMedia({
          provider: data.provider === "spotify" ? "spotify" : "youtube",
          title: data.title || cleanQuery,
          query: cleanQuery,
          embedUrl: data.embedUrl || null,
          webUrl: data.webUrl || fallbackSearchUrl,
          fallbackSearchUrl: data.fallbackSearchUrl || fallbackSearchUrl,
        });
      } catch {
        setActiveMedia({
          provider,
          title: cleanQuery,
          query: cleanQuery,
          embedUrl: null,
          webUrl: fallbackSearchUrl,
          fallbackSearchUrl,
        });
      } finally {
        setMediaLoading(false);
      }
    },
    [showWakeStatus]
  );

  // Persist alarms to localStorage
  useEffect(() => {
    saveAlarms(alarms);
  }, [alarms]);

  // Trigger ringing alarms and update countdown timers
  useEffect(() => {
    if (alarms.length === 0) return;
    const interval = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      setAlarms((prev) => {
        let changed = false;
        const next = prev.map((alarm) => {
          if (!alarm.ringing && alarm.triggerAt <= current) {
            changed = true;
            return { ...alarm, ringing: true };
          }
          return alarm;
        });
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [alarms.length]);

  const hasRingingAlarm = alarms.some((a) => a.ringing);
  useEffect(() => {
    if (hasRingingAlarm) {
      startAlarmSound();
      speakShortFeedback("Alarm ringing");
    } else {
      stopAlarmSound();
    }
    return () => {
      stopAlarmSound();
    };
  }, [hasRingingAlarm]);

  const sendMessage = useCallback(
    async (
      overrideText?: string,
      overrideAttachments?: Attachment[],
      baseHistoryOverride?: ChatMessage[],
      skipIntentCheck = false
    ) => {
      const text = (overrideText ?? input).trim();
      const atts = overrideAttachments ?? attachments;

      if ((!text && atts.length === 0) || isStreaming) return;

      // Handle explicit action commands (alarm, Spotify, YouTube, stop media) immediately
      if (!skipIntentCheck && text && atts.length === 0 && !baseHistoryOverride && executeIntentRef.current) {
        const directIntent = parseHandsFreeCommand(text);
        if (directIntent && directIntent.type !== "chat") {
          if (overrideText === undefined) setInput("");
          executeIntentRef.current(directIntent, false);
          return;
        }
      }

      stopTts();
      setToastError(null);
      shouldAutoScrollRef.current = true;

      const userMsg: ChatMessage = {
        id: createId("user"),
        role: "user",
        content: text,
        createdAt: Date.now(),
        attachments: atts.length > 0 ? atts : undefined,
      };

      const assistantId = createId("assistant");
      const currentModeOption = MODEL_OPTIONS.find((m) => m.id === modelMode) || MODEL_OPTIONS[0];
      const placeholderAssistant: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        createdAt: Date.now(),
        modelLabel: currentModeOption.label,
      };

      const isTemp = temporaryMode;
      let targetConvId = activeId;
      let priorHistory: ChatMessage[] = [];

      if (isTemp) {
        priorHistory = baseHistoryOverride ?? tempMessages;
        setTempMessages([...priorHistory, userMsg, placeholderAssistant]);
      } else if (!targetConvId) {
        targetConvId = createId("conv");
        const titleSource = text || atts[0]?.name || "New chat";
        const newConv: Conversation = {
          id: targetConvId,
          title: titleSource.slice(0, 48),
          messages: [userMsg, placeholderAssistant],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        setConversations((prev) => [newConv, ...prev]);
        setActiveId(targetConvId);
        priorHistory = [];
      } else {
        const existing = conversations.find((c) => c.id === targetConvId);
        priorHistory = baseHistoryOverride ?? existing?.messages ?? [];
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  messages: [...priorHistory, userMsg, placeholderAssistant],
                  updatedAt: Date.now(),
                }
              : c
          )
        );
      }

      if (overrideText === undefined) setInput("");
      if (overrideAttachments === undefined) setAttachments([]);

      setIsStreaming(true);
      setStreamingMsgId(assistantId);

      const controller = new AbortController();
      abortRef.current = controller;

      const payloadMessages = [...priorHistory, userMsg].map((m) => ({
        role: m.role,
        content: m.content,
        attachments: m.attachments?.map((a) => ({
          name: a.name,
          mimeType: a.mimeType,
          kind: a.kind,
          data: a.data,
          textContent: a.textContent,
        })),
      }));

      try {
        // Optional geolocation coordinates when Google Maps mode is active
        let coords: { latitude: number; longitude: number } | undefined;
        if (useMaps && typeof navigator !== "undefined" && navigator.geolocation) {
          coords = await new Promise<{ latitude: number; longitude: number } | undefined>(
            (resolve) => {
              navigator.geolocation.getCurrentPosition(
                (pos) =>
                  resolve({
                    latitude: pos.coords.latitude,
                    longitude: pos.coords.longitude,
                  }),
                () => resolve(undefined),
                { timeout: 3500, maximumAge: 120000 }
              );
            }
          );
        }

        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: payloadMessages,
            modelMode,
            useSearch: useMaps ? false : useSearch,
            useMaps,
            coords,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          let errText = "Failed to get a response.";
          try {
            const data = (await response.json()) as { error?: string };
            if (data.error) errText = data.error;
          } catch {
            // Keep default
          }
          throw new Error(errText);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let accumulatedText = "";
        let accumulatedThought = "";
        let sources: CitationSource[] = [];
        let firstTokenMs: number | undefined;
        let latencyMs: number | undefined;
        let streamError: string | null = null;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const parts = buffer.split("\n\n");
          buffer = parts.pop() || "";

          for (const part of parts) {
            const line = part.trim();
            if (!line.startsWith("data:")) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;

            try {
              const event = JSON.parse(jsonStr) as {
                type: string;
                text?: string;
                ms?: number;
                latencyMs?: number;
                firstTokenMs?: number;
                sources?: CitationSource[];
                message?: string;
              };

              if (event.type === "delta" && event.text) {
                accumulatedText += event.text;
                updateMessages(targetConvId, isTemp, (prev) =>
                  prev.map((m) =>
                    m.id === assistantId
                      ? { ...m, content: accumulatedText, firstTokenMs }
                      : m
                  )
                );
              } else if (event.type === "thought" && event.text) {
                accumulatedThought += event.text;
                updateMessages(targetConvId, isTemp, (prev) =>
                  prev.map((m) =>
                    m.id === assistantId
                      ? { ...m, thoughtSummary: accumulatedThought }
                      : m
                  )
                );
              } else if (event.type === "ttft" && typeof event.ms === "number") {
                firstTokenMs = event.ms;
              } else if (event.type === "sources" && event.sources) {
                sources = event.sources;
                updateMessages(targetConvId, isTemp, (prev) =>
                  prev.map((m) => (m.id === assistantId ? { ...m, sources } : m))
                );
              } else if (event.type === "done") {
                latencyMs = event.latencyMs;
                firstTokenMs = event.firstTokenMs ?? firstTokenMs;
                updateMessages(targetConvId, isTemp, (prev) =>
                  prev.map((m) =>
                    m.id === assistantId
                      ? {
                          ...m,
                          content: accumulatedText,
                          sources: sources.length > 0 ? sources : m.sources,
                          firstTokenMs,
                          latencyMs,
                        }
                      : m
                  )
                );
              } else if (event.type === "error") {
                streamError = event.message || "Streaming error occurred.";
              }
            } catch {
              // Skip invalid chunk
            }
          }
        }

        if (streamError) {
          throw new Error(streamError);
        }

        // Persist finished conversation to Firestore for signed-in users
        if (user && !isTemp && targetConvId && accumulatedText.trim().length > 0) {
          const existingConv = conversationsRef.current.find((c) => c.id === targetConvId);
          const titleSource = text || atts[0]?.name || "New chat";
          const finalConv: Conversation = {
            id: targetConvId,
            title: existingConv?.title || titleSource.slice(0, 48),
            pinned: existingConv?.pinned,
            messages: [
              ...priorHistory,
              userMsg,
              {
                ...placeholderAssistant,
                content: accumulatedText,
                sources: sources.length > 0 ? sources : undefined,
                firstTokenMs,
                latencyMs,
              },
            ],
            createdAt: existingConv?.createdAt || Date.now(),
            updatedAt: Date.now(),
          };
          upsertCloudConversation(user.uid, finalConv).catch(() => {
            setToastError("Couldn't save this chat to your account.");
          });
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") {
          // User stopped generation intentionally
          return;
        }
        const message =
          err instanceof Error ? err.message : "Something went wrong. Please try again.";
        updateMessages(targetConvId, isTemp, (prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: m.content
                    ? `${m.content}\n\n_${message}_`
                    : message,
                  error: !m.content,
                }
              : m
          )
        );
      } finally {
        setIsStreaming(false);
        setStreamingMsgId(null);
        abortRef.current = null;
      }
    },
    [
      activeId,
      attachments,
      conversations,
      input,
      isStreaming,
      modelMode,
      stopTts,
      tempMessages,
      temporaryMode,
      updateMessages,
      useMaps,
      useSearch,
      user,
    ]
  );

  // Execute parsed hands-free voice or typed commands
  const executeHandsFreeIntent = useCallback(
    (intent: HandsFreeIntent, fromVoice: boolean) => {
      switch (intent.type) {
        case "alarm": {
          const item: AlarmItem = {
            id: createId("alarm"),
            label: intent.label || "Alarm",
            triggerAt: intent.triggerAt,
            createdAt: Date.now(),
          };
          setAlarms((prev) => [...prev, item]);
          setNowMs(Date.now());
          const formatted = formatAlarmTime(item.triggerAt);
          const kind = item.label === "Timer" ? "Timer" : "Alarm";
          showWakeStatus(`${kind} set for ${formatted}`);
          if (fromVoice) speakShortFeedback(`${kind} set for ${formatted}`);
          break;
        }
        case "alarm_missing_time": {
          showWakeStatus("Say a time, like 'set alarm for 7 AM' or 'in 10 minutes'.");
          if (fromVoice) speakShortFeedback("Please tell me the alarm time.");
          break;
        }
        case "cancel_alarm": {
          setAlarms([]);
          stopAlarmSound();
          showWakeStatus("All alarms cleared.");
          if (fromVoice) speakShortFeedback("Alarms canceled.");
          break;
        }
        case "show_alarms": {
          const activeCount = alarms.length;
          if (activeCount === 0) {
            showWakeStatus("No alarms set right now.");
            if (fromVoice) speakShortFeedback("You have no alarms set.");
          } else {
            const soonest = [...alarms].sort((a, b) => a.triggerAt - b.triggerAt)[0];
            const msg = `${activeCount} alarm${activeCount > 1 ? "s" : ""} · next at ${formatAlarmTime(soonest.triggerAt)}`;
            showWakeStatus(msg);
            if (fromVoice) speakShortFeedback(`Next alarm is at ${formatAlarmTime(soonest.triggerAt)}.`);
          }
          break;
        }
        case "spotify": {
          void playMediaForQuery("spotify", intent.query, fromVoice);
          break;
        }
        case "youtube": {
          void playMediaForQuery("youtube", intent.query, fromVoice);
          break;
        }
        case "stop_media": {
          setActiveMedia(null);
          setMediaLoading(false);
          setActiveLink(null);
          showWakeStatus("Playback stopped.");
          if (fromVoice) speakShortFeedback("Stopped.");
          break;
        }
        case "open_link": {
          setActiveLink({ label: intent.label, url: intent.url });
          showWakeStatus(`Ready: ${intent.label}`, 6000);
          if (fromVoice) speakShortFeedback(`Tap to open ${intent.label}`);
          break;
        }
        case "chat": {
          showWakeStatus(`"${intent.prompt}"`, 3000);
          void sendMessage(intent.prompt, [], undefined, true);
          break;
        }
      }
    },
    [alarms, playMediaForQuery, sendMessage, showWakeStatus]
  );

  useEffect(() => {
    executeIntentRef.current = executeHandsFreeIntent;
  }, [executeHandsFreeIntent]);

  useEffect(() => {
    micBusyRef.current = isRecording || isTranscribing || liveOpen;
  }, [isRecording, isTranscribing, liveOpen]);

  // Automatic always-on hands-free wake-word listener ("Hey DOT AI", "Hello.i", "Hey AI", etc.)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      SpeechRecognition?: BrowserSpeechRecognitionCtor;
      webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) return;

    let stopped = false;
    let blocked = false;
    let recognition: BrowserSpeechRecognition | null = null;
    let restartTimer: number | null = null;

    const handleTranscript = (raw: string, isFinal: boolean) => {
      const cleaned = raw.trim();
      if (!cleaned) return;

      const wake = detectWakeWord(cleaned);
      const now = Date.now();
      let commandToRun = "";

      if (wake.matched) {
        if (wake.command.length >= 2 && isFinal) {
          commandToRun = wake.command;
          awaitingCommandUntilRef.current = 0;
        } else if (wake.command.length === 0) {
          awaitingCommandUntilRef.current = now + 7500;
          showWakeStatus("Listening...", 7000);
          speakShortFeedback("Yes?");
          return;
        }
      } else if (isFinal && now < awaitingCommandUntilRef.current) {
        commandToRun = cleaned;
        awaitingCommandUntilRef.current = 0;
      }

      if (!commandToRun) return;

      const normalized = commandToRun.toLowerCase();
      if (
        lastWakeExecRef.current.text === normalized &&
        now - lastWakeExecRef.current.at < 3500
      ) {
        return;
      }
      lastWakeExecRef.current = { text: normalized, at: now };

      const intent = parseHandsFreeCommand(commandToRun);
      if (intent && executeIntentRef.current) {
        executeIntentRef.current(intent, true);
      }
    };

    const scheduleRestart = (delayMs = 500) => {
      if (stopped || blocked || restartTimer !== null) return;
      restartTimer = window.setTimeout(() => {
        restartTimer = null;
        startRecognizer();
      }, delayMs);
    };

    const startRecognizer = () => {
      if (stopped || blocked || micBusyRef.current) return;
      try {
        if (!recognition) {
          recognition = new SpeechRec();
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.lang = navigator.language || "en-IN";

          recognition.onresult = (ev) => {
            if (micBusyRef.current) return;
            for (let i = ev.resultIndex; i < ev.results.length; i++) {
              const result = ev.results[i];
              const transcript = result?.[0]?.transcript || "";
              handleTranscript(transcript, Boolean(result?.isFinal));
            }
          };

          recognition.onerror = (ev) => {
            const err = ev?.error || "";
            if (err === "not-allowed" || err === "service-not-allowed") {
              blocked = true;
            }
          };

          recognition.onend = () => {
            if (!stopped && !blocked) {
              scheduleRestart(micBusyRef.current ? 1200 : 450);
            }
          };
        }
        recognition.start();
      } catch {
        // Ignore InvalidStateError or pre-gesture browser block; retry on next gesture
      }
    };

    const onFirstGesture = () => {
      if (!blocked && !micBusyRef.current) {
        startRecognizer();
      }
    };

    startRecognizer();
    window.addEventListener("pointerdown", onFirstGesture, { passive: true });
    window.addEventListener("keydown", onFirstGesture, { passive: true });

    const watchdog = window.setInterval(() => {
      if (stopped || blocked) return;
      if (!micBusyRef.current) {
        startRecognizer();
      } else if (recognition) {
        try {
          recognition.stop();
        } catch {
          // Ignore
        }
      }
    }, 3000);

    return () => {
      stopped = true;
      window.removeEventListener("pointerdown", onFirstGesture);
      window.removeEventListener("keydown", onFirstGesture);
      window.clearInterval(watchdog);
      if (restartTimer !== null) window.clearTimeout(restartTimer);
      if (recognition) {
        recognition.onend = null;
        try {
          recognition.abort();
        } catch {
          // Ignore
        }
      }
    };
  }, [showWakeStatus]);

  const handleRegenerate = (assistantMsgIndex: number) => {
    if (isStreaming) return;
    const prevUserIndex = assistantMsgIndex - 1;
    if (prevUserIndex < 0) return;
    const prevUser = messages[prevUserIndex];
    if (!prevUser || prevUser.role !== "user") return;
    const historyBefore = messages.slice(0, prevUserIndex);
    sendMessage(prevUser.content, prevUser.attachments || [], historyBefore);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const handleFilesSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;

    const next: Attachment[] = [];
    for (const file of files.slice(0, 6)) {
      if (file.size > 15 * 1024 * 1024) {
        setToastError(`"${file.name}" is larger than 15 MB.`);
        continue;
      }

      const mime = file.type || "application/octet-stream";
      if (mime.startsWith("image/")) {
        const data = await fileToAttachmentBase64(file);
        next.push({
          id: createId("att"),
          name: file.name,
          mimeType: mime,
          kind: "image",
          data,
          previewUrl: `data:${mime};base64,${data}`,
          size: file.size,
        });
      } else if (mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(file.name)) {
        const data = await fileToAttachmentBase64(file);
        const audioMime = mime && mime !== "application/octet-stream" ? mime : "audio/mpeg";
        next.push({
          id: createId("att"),
          name: file.name,
          mimeType: audioMime,
          kind: "audio",
          data,
          previewUrl: `data:${audioMime};base64,${data}`,
          size: file.size,
        });
      } else if (mime.startsWith("video/") || /\.(mp4|mov|webm|mkv)$/i.test(file.name)) {
        const data = await fileToAttachmentBase64(file);
        const videoMime = mime && mime !== "application/octet-stream" ? mime : "video/mp4";
        next.push({
          id: createId("att"),
          name: file.name,
          mimeType: videoMime,
          kind: "video",
          data,
          previewUrl: `data:${videoMime};base64,${data}`,
          size: file.size,
        });
      } else if (
        mime.startsWith("text/") ||
        /\.(txt|md|json|csv|js|ts|tsx|jsx|py|html|css)$/i.test(file.name)
      ) {
        const textContent = await file.text();
        next.push({
          id: createId("att"),
          name: file.name,
          mimeType: mime,
          kind: "text",
          data: "",
          textContent: textContent.slice(0, 120000),
          size: file.size,
        });
      } else {
        const data = await fileToAttachmentBase64(file);
        next.push({
          id: createId("att"),
          name: file.name,
          mimeType: mime || "application/pdf",
          kind: "document",
          data,
          size: file.size,
        });
      }
    }

    if (next.length) {
      setAttachments((prev) => [...prev, ...next].slice(0, 6));
    }
  };

  // Voice Dictation (MediaRecorder -> /api/transcribe)
  const stopDictation = useCallback(() => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  }, []);

  const startDictation = async () => {
    if (isRecording) {
      stopDictation();
      return;
    }
    setToastError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recordChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        if (blob.size < 600) return;

        setIsTranscribing(true);
        try {
          const base64 = await blobToBase64(blob);
          const cleanMime = (recorder.mimeType || "audio/webm").split(";")[0];
          const res = await fetch("/api/transcribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ audioBase64: base64, mimeType: cleanMime }),
          });
          const data = (await res.json()) as { text?: string; error?: string };
          if (!res.ok) throw new Error(data.error || "Transcription failed.");
          if (data.text) {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${data.text}` : data.text!));
            textareaRef.current?.focus();
          }
        } catch (err) {
          setToastError(err instanceof Error ? err.message : "Could not transcribe audio.");
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSec(0);
      recordTimerRef.current = window.setInterval(() => setRecordSec((s) => s + 1), 1000);
    } catch {
      setToastError("Microphone permission denied. Please allow microphone access.");
    }
  };

  // Copy message text
  const handleCopy = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore
    }
  };

  // Read aloud via Gemini TTS (/api/tts)
  const handleReadAloud = async (msg: ChatMessage) => {
    if (speakingId === msg.id || ttsLoadingId === msg.id) {
      stopTts();
      return;
    }
    stopTts();
    setTtsLoadingId(msg.id);
    setToastError(null);

    try {
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: msg.content, voice }),
      });
      const data = (await res.json()) as {
        audioBase64?: string;
        mimeType?: string;
        error?: string;
      };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || "Speech playback failed.");
      }

      const audio = new Audio(`data:${data.mimeType || "audio/wav"};base64,${data.audioBase64}`);
      ttsAudioRef.current = audio;
      setTtsLoadingId(null);
      setSpeakingId(msg.id);

      audio.onended = () => stopTts();
      audio.onerror = () => {
        stopTts();
        setToastError("Unable to play generated audio.");
      };
      await audio.play();
    } catch (err) {
      stopTts();
      setToastError(err instanceof Error ? err.message : "Could not read message aloud.");
    }
  };

  // Save transcript back to chat when Live session ends
  const handleLiveClose = (transcript: LiveTranscriptEntry[]) => {
    setLiveOpen(false);
    if (transcript.length === 0) return;

    const newMsgs: ChatMessage[] = transcript.map((t) => ({
      id: createId(t.role),
      role: t.role,
      content: t.text,
      createdAt: Date.now(),
      isLiveTranscript: true,
      modelLabel: t.role === "assistant" ? "Live" : undefined,
    }));

    if (temporaryMode) {
      setTempMessages((prev) => [...prev, ...newMsgs]);
      return;
    }

    if (!activeId) {
      const id = createId("conv");
      const firstUser = transcript.find((t) => t.role === "user")?.text || "Live conversation";
      const conv: Conversation = {
        id,
        title: firstUser.slice(0, 48),
        messages: newMsgs,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      setConversations((prev) => [conv, ...prev]);
      setActiveId(id);
      if (user) {
        upsertCloudConversation(user.uid, conv).catch(() => {
          setToastError("Couldn't save live transcript to your account.");
        });
      }
    } else {
      const existing = conversationsRef.current.find((c) => c.id === activeId);
      const updatedConv: Conversation | null = existing
        ? { ...existing, messages: [...existing.messages, ...newMsgs], updatedAt: Date.now() }
        : null;
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeId
            ? { ...c, messages: [...c.messages, ...newMsgs], updatedAt: Date.now() }
            : c
        )
      );
      if (user && updatedConv) {
        upsertCloudConversation(user.uid, updatedConv).catch(() => {
          setToastError("Couldn't save live transcript to your account.");
        });
      }
    }
  };

  const currentModel = MODEL_OPTIONS.find((m) => m.id === modelMode) || MODEL_OPTIONS[0];
  const hasComposerContent = input.trim().length > 0 || attachments.length > 0;
  const isEmptyState = messages.length === 0;

  return (
    <div className="relative h-full w-full flex flex-col nova-ambient-bg overflow-hidden">
      {/* Hidden file picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,audio/*,video/*,application/pdf,.txt,.md,.csv,.json,.js,.ts,.tsx,.jsx,.py,.html,.css"
        className="hidden"
        onChange={handleFilesSelected}
      />

      {/* Top Floating Header matching reference layout */}
      <header className="relative z-30 flex items-center justify-between px-4 sm:px-6 pt-3.5 pb-2 shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          {/* Menu circle button */}
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open chat history"
            className="w-11 h-11 rounded-full bg-white/85 dark:bg-slate-900/80 hover:bg-white dark:hover:bg-slate-800 backdrop-blur-md shadow-[0_2px_12px_rgba(15,23,42,0.07)] border border-slate-200/50 dark:border-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 transition active:scale-95 cursor-pointer shrink-0"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* Model selector dropdown */}
          <div ref={modelMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setModelMenuOpen((o) => !o)}
              aria-haspopup="listbox"
              aria-expanded={modelMenuOpen}
              className="h-10 px-3 rounded-full hover:bg-slate-900/5 dark:hover:bg-white/10 flex items-center gap-1.5 text-[15px] font-medium text-slate-800 dark:text-slate-100 transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>DOT AI {currentModel.label}</span>
              <ChevronDown
                className={`w-4 h-4 text-slate-500 transition-transform duration-150 ${
                  modelMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {modelMenuOpen && (
              <div
                role="listbox"
                className="absolute left-0 top-12 w-64 p-1.5 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-[0_14px_38px_rgba(15,23,42,0.14)] border border-slate-200/70 dark:border-slate-800 z-40"
              >
                {MODEL_OPTIONS.map((opt) => {
                  const selected = opt.id === modelMode;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setModelMode(opt.id);
                        setModelMenuOpen(false);
                      }}
                      className={`w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between transition cursor-pointer ${
                        selected
                          ? "bg-sky-50 dark:bg-sky-950/60 text-sky-900 dark:text-sky-100"
                          : "hover:bg-slate-100/80 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200"
                      }`}
                    >
                      <div>
                        <div className="text-sm font-medium">{opt.label}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {opt.subtitle}
                        </div>
                      </div>
                      {selected && <Check className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Rename (Pencil), Export, New Chat, Temporary Chat */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {messages.length > 0 && !temporaryMode && activeConversation && (
            <>
              <button
                type="button"
                onClick={() => {
                  setRenameDraft(activeConversation.title || "");
                  setRenameOpen(true);
                }}
                aria-label="Rename this chat"
                title="Rename chat"
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/85 dark:bg-slate-900/80 hover:bg-white dark:hover:bg-slate-800 backdrop-blur-md shadow-[0_2px_12px_rgba(15,23,42,0.07)] border border-slate-200/50 dark:border-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 transition active:scale-95 cursor-pointer"
              >
                <Pencil className="w-[17px] h-[17px]" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const md = [
                    `# ${activeConversation.title || "DOT AI Chat"}`,
                    "",
                    ...activeConversation.messages.map(
                      (m) => `### ${m.role === "user" ? "You" : "DOT AI"}\n\n${m.content}`
                    ),
                  ].join("\n\n");
                  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `${(activeConversation.title || "dot-ai-chat").replace(/[^a-z0-9-_]+/gi, "-").toLowerCase()}.md`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                aria-label="Export chat"
                title="Export chat"
                className="hidden sm:flex w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/85 dark:bg-slate-900/80 hover:bg-white dark:hover:bg-slate-800 backdrop-blur-md shadow-[0_2px_12px_rgba(15,23,42,0.07)] border border-slate-200/50 dark:border-slate-800 items-center justify-center text-slate-700 dark:text-slate-200 transition active:scale-95 cursor-pointer"
              >
                <Download className="w-[17px] h-[17px]" />
              </button>
            </>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleNewChat}
              aria-label="New chat"
              title="New chat"
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/85 dark:bg-slate-900/80 hover:bg-white dark:hover:bg-slate-800 backdrop-blur-md shadow-[0_2px_12px_rgba(15,23,42,0.07)] border border-slate-200/50 dark:border-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 transition active:scale-95 cursor-pointer"
            >
              <MessageSquarePlus className="w-[18px] h-[18px]" />
            </button>
          )}
          {messages.length === 0 && (
            <button
              type="button"
              onClick={handleToggleTemporary}
              aria-label={temporaryMode ? "Exit temporary chat" : "Start temporary chat"}
              title={temporaryMode ? "Exit temporary chat" : "Temporary chat"}
              className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full backdrop-blur-md shadow-[0_2px_12px_rgba(15,23,42,0.07)] border flex items-center justify-center transition active:scale-95 cursor-pointer shrink-0 ${
                temporaryMode
                  ? "bg-sky-500 text-white border-sky-400"
                  : "bg-white/85 dark:bg-slate-900/80 hover:bg-white dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-dashed border-slate-300 dark:border-slate-700"
              }`}
            >
              <EyeOff className="w-[18px] h-[18px]" />
            </button>
          )}
          {user ? (
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Account and settings"
              title={user.displayName || user.email || user.phoneNumber || "Account"}
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full overflow-hidden bg-sky-500 text-white shadow-[0_2px_12px_rgba(15,23,42,0.12)] border-2 border-white/90 dark:border-slate-700 flex items-center justify-center text-sm font-semibold transition active:scale-95 cursor-pointer shrink-0"
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || "Profile"}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : user.displayName || user.email ? (
                <span>
                  {(user.displayName || user.email || "U").trim().charAt(0).toUpperCase()}
                </span>
              ) : (
                <UserIcon className="w-[18px] h-[18px]" />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              aria-label="Sign in"
              className="h-10 sm:h-11 px-3.5 rounded-full bg-white/90 dark:bg-slate-900/85 hover:bg-white dark:hover:bg-slate-800 backdrop-blur-md shadow-[0_2px_12px_rgba(15,23,42,0.08)] border border-slate-200/60 dark:border-slate-800 flex items-center gap-1.5 text-[13px] font-medium text-slate-800 dark:text-slate-100 transition active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogIn className="w-4 h-4 text-sky-500 shrink-0" />
              <span>Sign in</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <main
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="relative z-10 flex-1 overflow-y-auto nova-scroll"
      >
        {isEmptyState ? (
          /* Centered Empty State — Robot Mascot + "What should we focus on?" */
          <div className="min-h-full flex flex-col items-center justify-center px-6 pb-10 pt-2">
            <button
              type="button"
              onClick={() => {
                const now = Date.now();
                const state = robotTapRef.current;
                if (now - state.lastAt < 420 && !robotSpinLockRef.current) {
                  state.count = 0;
                  state.lastAt = 0;
                  robotSpinLockRef.current = true;
                  setRobotSpinning(true);
                  if (robotSpinTimerRef.current !== null) {
                    window.clearTimeout(robotSpinTimerRef.current);
                  }
                  robotSpinTimerRef.current = window.setTimeout(() => {
                    setRobotSpinning(false);
                    robotSpinLockRef.current = false;
                    robotSpinTimerRef.current = null;
                    setLiveOpen(true);
                  }, 560);
                } else {
                  state.count = 1;
                  state.lastAt = now;
                }
              }}
              onDoubleClick={() => {
                if (robotSpinLockRef.current) return;
                robotTapRef.current = { count: 0, lastAt: 0 };
                robotSpinLockRef.current = true;
                setRobotSpinning(true);
                if (robotSpinTimerRef.current !== null) {
                  window.clearTimeout(robotSpinTimerRef.current);
                }
                robotSpinTimerRef.current = window.setTimeout(() => {
                  setRobotSpinning(false);
                  robotSpinLockRef.current = false;
                  robotSpinTimerRef.current = null;
                  setLiveOpen(true);
                }, 560);
              }}
              aria-label="Double-tap DOT AI to start Live Mode"
              title="Double-tap to start Live Mode"
              className="mb-3 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 cursor-pointer"
            >
              <RobotMascot size="lg" animated spinning={robotSpinning} showShadow />
            </button>

            <h1
              className="text-center font-display font-medium text-slate-900 dark:text-white tracking-tight max-w-md"
              style={{
                fontSize: "clamp(1.7rem, 3.4vw, 2.35rem)",
                lineHeight: 1.2,
                textWrap: "balance",
              }}
            >
              {temporaryMode ? "Temporary chat" : "What should we focus on?"}
            </h1>

            {temporaryMode && (
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400 text-center max-w-xs">
                Messages in this chat won’t be saved to your history.
              </p>
            )}

            {/* Quick action starters */}
            <div className="mt-7 flex flex-wrap items-center justify-center gap-2 max-w-xl">
              <button
                type="button"
                onClick={() => setLiveOpen(true)}
                className="min-h-[42px] px-4 py-2 rounded-full bg-white/75 dark:bg-slate-900/70 hover:bg-white dark:hover:bg-slate-800 backdrop-blur-md text-sm text-slate-700 dark:text-slate-200 shadow-[0_2px_10px_rgba(14,116,184,0.08)] flex items-center gap-2 transition active:scale-[0.98] cursor-pointer whitespace-nowrap"
              >
                <AudioLines className="w-4 h-4 text-sky-500" />
                <span>Talk live</span>
              </button>
              <button
                type="button"
                onClick={() => setCameraOpen(true)}
                className="min-h-[42px] px-4 py-2 rounded-full bg-white/75 dark:bg-slate-900/70 hover:bg-white dark:hover:bg-slate-800 backdrop-blur-md text-sm text-slate-700 dark:text-slate-200 shadow-[0_2px_10px_rgba(14,116,184,0.08)] flex items-center gap-2 transition active:scale-[0.98] cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-4 h-4 text-sky-500" />
                <span>Show camera</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setUseMaps(false);
                  setUseSearch(true);
                  textareaRef.current?.focus();
                }}
                className="min-h-[42px] px-4 py-2 rounded-full bg-white/75 dark:bg-slate-900/70 hover:bg-white dark:hover:bg-slate-800 backdrop-blur-md text-sm text-slate-700 dark:text-slate-200 shadow-[0_2px_10px_rgba(14,116,184,0.08)] flex items-center gap-2 transition active:scale-[0.98] cursor-pointer whitespace-nowrap"
              >
                <Globe className="w-4 h-4 text-sky-500" />
                <span>Search web</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setUseSearch(false);
                  setUseMaps(true);
                  textareaRef.current?.focus();
                }}
                className="min-h-[42px] px-4 py-2 rounded-full bg-white/75 dark:bg-slate-900/70 hover:bg-white dark:hover:bg-slate-800 backdrop-blur-md text-sm text-slate-700 dark:text-slate-200 shadow-[0_2px_10px_rgba(14,116,184,0.08)] flex items-center gap-2 transition active:scale-[0.98] cursor-pointer whitespace-nowrap"
              >
                <MapPin className="w-4 h-4 text-sky-500" />
                <span>Nearby places</span>
              </button>
            </div>
          </div>
        ) : (
          /* Active Conversation Thread */
          <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-4 pb-10 space-y-6">
            {messages.map((msg, idx) => {
              const isUser = msg.role === "user";
              const isThisStreaming = streamingMsgId === msg.id;

              if (isUser) {
                const isEditingMsg = editingMsgId === msg.id;
                return (
                  <div key={msg.id} className="group flex flex-col items-end gap-2">
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap justify-end gap-2 max-w-[85%]">
                        {msg.attachments.map((att) =>
                          att.kind === "image" && att.previewUrl ? (
                            <button
                              key={att.id}
                              type="button"
                              onClick={() => setLightboxUrl(att.previewUrl!)}
                              className="rounded-2xl overflow-hidden border border-sky-200/70 dark:border-sky-800 shadow-sm cursor-pointer"
                            >
                              <img
                                src={att.previewUrl}
                                alt={att.name}
                                className="max-h-52 max-w-[240px] object-cover"
                              />
                            </button>
                          ) : att.kind === "audio" && att.previewUrl ? (
                            <div
                              key={att.id}
                              className="px-3 py-2 rounded-2xl bg-white/85 dark:bg-slate-800/85 shadow-sm max-w-[280px] space-y-1.5"
                            >
                              <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                                <Music className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                                <span className="truncate">{att.name}</span>
                              </div>
                              <audio controls src={att.previewUrl} className="h-8 w-full max-w-[250px]" />
                            </div>
                          ) : att.kind === "video" && att.previewUrl ? (
                            <div
                              key={att.id}
                              className="rounded-2xl overflow-hidden border border-sky-200/70 dark:border-sky-800 shadow-sm max-w-[260px] bg-black"
                            >
                              <video controls src={att.previewUrl} className="max-h-48 w-full object-contain" />
                            </div>
                          ) : (
                            <div
                              key={att.id}
                              className="px-3 py-2 rounded-xl bg-white/80 dark:bg-slate-800/80 text-xs text-slate-700 dark:text-slate-200 flex items-center gap-2 shadow-sm"
                            >
                              <FileText className="w-4 h-4 text-sky-500 shrink-0" />
                              <span className="truncate max-w-[180px]">{att.name}</span>
                            </div>
                          )
                        )}
                      </div>
                    )}
                    {isEditingMsg ? (
                      <div className="w-full max-w-[85%] sm:max-w-[78%] p-3 rounded-2xl bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-700 shadow-md space-y-2.5">
                        <textarea
                          rows={3}
                          value={editingMsgDraft}
                          onChange={(e) => setEditingMsgDraft(e.target.value)}
                          className="w-full bg-transparent text-sm text-slate-900 dark:text-slate-100 resize-none focus:outline-none"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingMsgId(null)}
                            className="px-3 py-1.5 rounded-full text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextText = editingMsgDraft.trim();
                              setEditingMsgId(null);
                              if (!nextText || isStreaming) return;
                              sendMessage(nextText, msg.attachments || [], messages.slice(0, idx));
                            }}
                            className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-sky-500 hover:bg-sky-600 text-white cursor-pointer"
                          >
                            Save & send
                          </button>
                        </div>
                      </div>
                    ) : (
                      msg.content && (
                        <div className="flex items-end gap-1.5 max-w-[88%] sm:max-w-[80%]">
                          {!isStreaming && !msg.isLiveTranscript && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditingMsgDraft(msg.content);
                              }}
                              aria-label="Edit message"
                              title="Edit message"
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-7 h-7 rounded-full hover:bg-slate-900/5 dark:hover:bg-white/10 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 flex items-center justify-center shrink-0 transition cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <div className="px-4 py-3 rounded-[22px] rounded-br-md bg-[#EBF4FF] dark:bg-sky-950/75 text-slate-900 dark:text-slate-100 text-[0.96rem] leading-relaxed whitespace-pre-wrap">
                            {msg.content}
                          </div>
                        </div>
                      )
                    )}
                    {msg.isLiveTranscript && (
                      <span className="text-[11px] text-slate-400">Live voice</span>
                    )}
                  </div>
                );
              }

              // Assistant Message
              return (
                <div key={msg.id} className="flex items-start gap-3">
                  <div className="shrink-0 mt-0.5">
                    <RobotMascot size="xs" animated={isThisStreaming} />
                  </div>
                  <div className="flex-1 min-w-0">
                    {msg.thoughtSummary && (
                      <details className="mb-2 text-xs text-slate-500 dark:text-slate-400">
                        <summary className="cursor-pointer hover:text-slate-700 dark:hover:text-slate-200 select-none font-medium">
                          Thinking steps
                        </summary>
                        <p className="mt-1.5 pl-3 text-slate-500 dark:text-slate-400 whitespace-pre-wrap leading-relaxed">
                          {msg.thoughtSummary}
                        </p>
                      </details>
                    )}

                    {msg.error ? (
                      <div className="px-4 py-3 rounded-2xl bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-sm flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{msg.content}</span>
                      </div>
                    ) : msg.content ? (
                      <div>
                        <MarkdownMessage content={msg.content} />
                        {isThisStreaming && (
                          <span
                            aria-hidden="true"
                            className="inline-block w-2 h-4 ml-1 align-middle rounded-sm bg-sky-500 animate-pulse"
                          />
                        )}
                      </div>
                    ) : isThisStreaming ? (
                      <div className="flex items-center gap-1.5 py-2 text-sm text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                        <span>Thinking...</span>
                      </div>
                    ) : null}

                    {/* Grounded Web & Maps Sources */}
                    {msg.sources && msg.sources.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-slate-200/60 dark:border-slate-800/70">
                        <div className="text-xs font-medium text-slate-400 dark:text-slate-500 mb-1.5">
                          Sources
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                          {msg.sources.slice(0, 8).map((src) => (
                            <a
                              key={src.url}
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline max-w-[260px] truncate"
                            >
                              {src.kind === "map" ? (
                                <MapPin className="w-3 h-3 shrink-0" />
                              ) : (
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              )}
                              <span className="truncate">
                                {src.title || extractDomain(src.url)}
                              </span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Message Actions & Quiet Metadata */}
                    {!isThisStreaming && msg.content && (
                      <div className="mt-2 flex flex-wrap items-center gap-1 text-slate-400 dark:text-slate-500">
                        {!msg.error && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleCopy(msg)}
                              aria-label="Copy response"
                              className="w-8 h-8 rounded-full hover:bg-slate-900/5 dark:hover:bg-white/10 hover:text-slate-700 dark:hover:text-slate-200 flex items-center justify-center transition cursor-pointer"
                            >
                              {copiedId === msg.id ? (
                                <Check className="w-4 h-4 text-sky-500" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => handleReadAloud(msg)}
                              aria-label={
                                speakingId === msg.id ? "Stop reading aloud" : "Read aloud"
                              }
                              className="w-8 h-8 rounded-full hover:bg-slate-900/5 dark:hover:bg-white/10 hover:text-slate-700 dark:hover:text-slate-200 flex items-center justify-center transition cursor-pointer"
                            >
                              {ttsLoadingId === msg.id ? (
                                <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                              ) : speakingId === msg.id ? (
                                <VolumeX className="w-4 h-4 text-sky-500" />
                              ) : (
                                <Volume2 className="w-4 h-4" />
                              )}
                            </button>
                          </>
                        )}

                        {idx > 0 && messages[idx - 1]?.role === "user" && !msg.isLiveTranscript && (
                          <button
                            type="button"
                            onClick={() => handleRegenerate(idx)}
                            aria-label="Regenerate response"
                            className="w-8 h-8 rounded-full hover:bg-slate-900/5 dark:hover:bg-white/10 hover:text-slate-700 dark:hover:text-slate-200 flex items-center justify-center transition cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {(msg.modelLabel || msg.firstTokenMs) && (
                          <span className="ml-1 text-[11px] tabular-nums text-slate-400/90 dark:text-slate-500">
                            {msg.modelLabel}
                            {msg.firstTokenMs ? ` · ${formatDuration(msg.firstTokenMs)}` : ""}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Toast Error Banner */}
      {toastError && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-40 max-w-[90vw] sm:max-w-md px-4 py-2.5 rounded-2xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm shadow-xl flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-400 dark:text-amber-600" />
          <span className="truncate">{toastError}</span>
          <button
            type="button"
            onClick={() => setToastError(null)}
            aria-label="Dismiss message"
            className="p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Bottom Floating Composer matching reference */}
      <footer className="relative z-20 shrink-0 px-3 sm:px-6 pb-4 sm:pb-6 pt-2">
        <div className="max-w-3xl mx-auto">
          {/* Active Tool Toggle Indicator / Attachment Previews */}
          {(attachments.length > 0 || useSearch || useMaps) && (
            <div className="mb-2 px-2 flex flex-wrap items-center gap-2">
                  {useSearch && (
                    <button
                      type="button"
                      onClick={() => setUseSearch(false)}
                      className="h-8 px-3 rounded-full bg-white/85 dark:bg-slate-900/85 text-xs font-medium text-sky-700 dark:text-sky-300 shadow-sm flex items-center gap-1.5 backdrop-blur-md cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>Web search</span>
                      <X className="w-3 h-3 opacity-60" />
                    </button>
                  )}

                  {useMaps && (
                    <button
                      type="button"
                      onClick={() => setUseMaps(false)}
                      className="h-8 px-3 rounded-full bg-white/85 dark:bg-slate-900/85 text-xs font-medium text-sky-700 dark:text-sky-300 shadow-sm flex items-center gap-1.5 backdrop-blur-md cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>Maps</span>
                      <X className="w-3 h-3 opacity-60" />
                    </button>
                  )}

              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="relative group h-12 rounded-xl bg-white/90 dark:bg-slate-900/90 shadow-sm flex items-center gap-2 pr-8 pl-1.5 backdrop-blur-md overflow-hidden"
                >
                  {att.kind === "image" && att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.name}
                      className="w-9 h-9 rounded-lg object-cover shrink-0"
                    />
                  ) : att.kind === "audio" ? (
                    <div className="w-9 h-9 rounded-lg bg-sky-100 dark:bg-sky-900/50 flex items-center justify-center shrink-0">
                      <Music className="w-4 h-4 text-sky-600 dark:text-sky-300" />
                    </div>
                  ) : att.kind === "video" ? (
                    <div className="w-9 h-9 rounded-lg bg-sky-100 dark:bg-sky-900/50 flex items-center justify-center shrink-0">
                      <Film className="w-4 h-4 text-sky-600 dark:text-sky-300" />
                    </div>
                  ) : (
                    <div className="w-9 h-9 rounded-lg bg-sky-100 dark:bg-sky-900/50 flex items-center justify-center shrink-0">
                      <FileText className="w-4 h-4 text-sky-600 dark:text-sky-300" />
                    </div>
                  )}
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200 max-w-[130px] truncate">
                    {att.name}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                    }
                    aria-label={`Remove ${att.name}`}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full hover:bg-slate-200/80 dark:hover:bg-slate-700 flex items-center justify-center text-slate-500 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Capsule Composer Bar */}
          <div className="relative flex items-end gap-1.5 sm:gap-2 px-2 py-1.5 rounded-[28px] bg-white/86 dark:bg-slate-900/86 backdrop-blur-xl shadow-[0_8px_32px_rgba(32,120,210,0.14)] dark:shadow-[0_10px_36px_rgba(0,0,0,0.45)] border border-white/80 dark:border-slate-800/80">
            {/* + Attachment Menu */}
            <div ref={attachMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setAttachMenuOpen((o) => !o)}
                aria-label="Add attachment or tool"
                aria-expanded={attachMenuOpen}
                className="w-11 h-11 rounded-full hover:bg-slate-900/5 dark:hover:bg-white/10 flex items-center justify-center text-slate-700 dark:text-slate-200 transition active:scale-95 cursor-pointer"
              >
                <Plus
                  className={`w-5 h-5 transition-transform duration-150 ${
                    attachMenuOpen ? "rotate-45" : ""
                  }`}
                />
              </button>

              {attachMenuOpen && (
                <div className="absolute left-0 bottom-14 w-56 p-1.5 rounded-2xl bg-white/96 dark:bg-slate-900/96 backdrop-blur-xl shadow-[0_14px_40px_rgba(15,23,42,0.18)] border border-slate-200/70 dark:border-slate-800 z-40">
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm text-slate-800 dark:text-slate-100 flex items-center gap-3 transition cursor-pointer"
                  >
                    <ImagePlus className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    <span>Photos & files</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      setCameraOpen(true);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm text-slate-800 dark:text-slate-100 flex items-center gap-3 transition cursor-pointer"
                  >
                    <Camera className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    <span>Take a photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      setUseMaps(false);
                      setUseSearch((s) => !s);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm text-slate-800 dark:text-slate-100 flex items-center justify-between transition cursor-pointer"
                  >
                    <span className="flex items-center gap-3">
                      <Globe className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                      <span>Web search</span>
                    </span>
                    {useSearch && <Check className="w-4 h-4 text-sky-500" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      setUseSearch(false);
                      setUseMaps((m) => !m);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm text-slate-800 dark:text-slate-100 flex items-center justify-between transition cursor-pointer"
                  >
                    <span className="flex items-center gap-3">
                      <MapPin className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                      <span>Google Maps</span>
                    </span>
                    {useMaps && <Check className="w-4 h-4 text-sky-500" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      setLiveOpen(true);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm text-slate-800 dark:text-slate-100 flex items-center gap-3 transition cursor-pointer"
                  >
                    <Video className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    <span>Live with camera</span>
                  </button>
                </div>
              )}
            </div>

            {/* Text Input */}
            <div className="flex-1 min-w-0 flex items-center min-h-[44px]">
              {isRecording ? (
                <div className="flex items-center gap-2.5 px-2 text-sm text-red-600 dark:text-red-400 font-medium">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse" />
                  <span className="tabular-nums">
                    Recording 0:{recordSec.toString().padStart(2, "0")}
                  </span>
                </div>
              ) : isTranscribing ? (
                <div className="flex items-center gap-2 px-2 text-sm text-sky-600 dark:text-sky-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Transcribing...</span>
                </div>
              ) : (
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask DOT AI"
                  aria-label="Ask DOT AI"
                  className="w-full py-2.5 px-1 bg-transparent text-[15px] leading-snug text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-none focus:outline-none max-h-[152px] nova-scroll"
                />
              )}
            </div>

            {/* Right Controls: Mic + (Stop | Send | Live Waveform) */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={startDictation}
                disabled={isTranscribing}
                aria-label={isRecording ? "Stop recording" : "Voice dictation"}
                className={`w-11 h-11 rounded-full flex items-center justify-center transition active:scale-95 cursor-pointer disabled:opacity-50 ${
                  isRecording
                    ? "bg-red-500 text-white shadow-sm"
                    : "hover:bg-slate-900/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200"
                }`}
              >
                {isRecording ? (
                  <Square className="w-4 h-4 fill-current" />
                ) : (
                  <Mic className="w-5 h-5" />
                )}
              </button>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={stopStreaming}
                  aria-label="Stop generating"
                  className="w-11 h-11 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 flex items-center justify-center shadow-sm transition active:scale-95 cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                </button>
              ) : hasComposerContent ? (
                <button
                  type="button"
                  onClick={() => sendMessage()}
                  aria-label="Send message"
                  className="w-11 h-11 rounded-full bg-sky-500 hover:bg-sky-600 text-white flex items-center justify-center shadow-md shadow-sky-500/25 transition active:scale-95 cursor-pointer"
                >
                  <ArrowUp className="w-5 h-5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setLiveOpen(true)}
                  aria-label="Open Live voice and camera"
                  className="w-11 h-11 rounded-full bg-sky-100/90 hover:bg-sky-200/90 dark:bg-sky-900/60 dark:hover:bg-sky-800/70 text-sky-700 dark:text-sky-200 flex items-center justify-center transition active:scale-95 cursor-pointer"
                >
                  <AudioLines className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </footer>

      {/* Image Lightbox */}
      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4 cursor-zoom-out"
        >
          <img
            src={lightboxUrl}
            alt="Full preview"
            className="max-w-full max-h-full rounded-xl object-contain"
          />
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="Close image preview"
            className="absolute top-4 right-4 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      {/* Slide-out History Sidebar */}
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        conversations={conversations}
        activeId={activeId}
        onSelect={(id) => {
          stopStreaming();
          stopTts();
          setTemporaryMode(false);
          setActiveId(id);
          const target = conversationsRef.current.find((c) => c.id === id);
          if (user && target && target.messages.length === 0) {
            loadCloudMessages(user.uid, id)
              .then((msgs) => {
                setConversations((prev) =>
                  prev.map((c) => (c.id === id ? { ...c, messages: msgs } : c))
                );
              })
              .catch(() => {
                setToastError("Couldn't load messages for this chat.");
              });
          }
        }}
        onNewChat={handleNewChat}
        onRename={(id, title) => {
          setConversations((prev) =>
            prev.map((c) => (c.id === id ? { ...c, title } : c))
          );
          if (user) {
            renameCloudConversation(user.uid, id, title).catch(() => {
              setToastError("Couldn't rename chat in cloud.");
            });
          }
        }}
        onTogglePin={(id) => {
          const target = conversationsRef.current.find((c) => c.id === id);
          const nextPinned = !target?.pinned;
          setConversations((prev) =>
            prev.map((c) => (c.id === id ? { ...c, pinned: nextPinned } : c))
          );
          if (user) {
            togglePinCloudConversation(user.uid, id, nextPinned).catch(() => {
              setToastError("Couldn't update pin status in cloud.");
            });
          }
        }}
        onDelete={(id) => {
          setConversations((prev) => prev.filter((c) => c.id !== id));
          if (activeId === id) setActiveId(null);
          if (user) {
            deleteCloudConversation(user.uid, id).catch(() => {
              setToastError("Couldn't delete chat from cloud.");
            });
          }
        }}
        onClearAll={() => {
          setConversations([]);
          setActiveId(null);
          if (user) {
            clearAllCloudConversations(user.uid).catch(() => {
              setToastError("Couldn't clear all cloud chats.");
            });
          }
        }}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        voice={voice}
        onChangeVoice={setVoice}
        onOpenAbout={() => setAboutOpen(true)}
        user={user}
        onOpenAuth={() => {
          setSidebarOpen(false);
          setAuthOpen(true);
        }}
        onSignOut={async () => {
          try {
            await signOut(auth);
            setActiveId(null);
            setSidebarOpen(false);
          } catch {
            setToastError("Could not sign out right now.");
          }
        }}
      />

      {/* Photo Capture Modal */}
      <CameraCaptureModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={(att) => setAttachments((prev) => [...prev, att].slice(0, 6))}
      />

      {/* Full-Screen Gemini Live Voice & Camera Overlay */}
      <LiveModal
        open={liveOpen}
        voice={voice}
        onChangeVoice={setVoice}
        onVoiceCommand={(spokenText) => {
          const intent = parseHandsFreeCommand(spokenText);
          if (intent && intent.type !== "chat" && executeIntentRef.current) {
            executeIntentRef.current(intent, true);
          }
        }}
        onClose={handleLiveClose}
      />

      {/* Sign-In Modal (Google, Phone OTP, Facebook) */}
      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
      />

      {/* About / Creator Credit Modal (hidden from main screen; opened from Sidebar > About DOT AI or 5 taps on robot) */}
      {aboutOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="About DOT AI"
          onClick={() => setAboutOpen(false)}
          className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-white/95 dark:bg-slate-900/95 border border-slate-200/70 dark:border-slate-800 shadow-2xl shadow-sky-900/15 p-6 text-center relative"
          >
            <button
              type="button"
              onClick={() => setAboutOpen(false)}
              aria-label="Close about dialog"
              className="absolute right-3.5 top-3.5 w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex justify-center mb-2">
              <RobotMascot size="md" animated showShadow />
            </div>

            <h2 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
              DOT AI
            </h2>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
              Fast multimodal assistant with live voice, camera vision, and instant answers.
            </p>

            <div className="mt-5 pt-4 border-t border-slate-200/70 dark:border-slate-800">
              <div className="text-xs text-slate-400 dark:text-slate-500">
                Created &amp; designed by
              </div>
              <div className="mt-1 font-display text-base font-semibold tracking-wide text-sky-600 dark:text-sky-400">
                Soorya Pratap Gond
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rename Chat Modal (opened by top-right Pencil button) */}
      {renameOpen && activeConversation && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Rename chat"
          onClick={() => setRenameOpen(false)}
          className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const next = renameDraft.trim();
              if (next) {
                const trimmed = next.slice(0, 64);
                setConversations((prev) =>
                  prev.map((c) =>
                    c.id === activeConversation.id
                      ? { ...c, title: trimmed }
                      : c
                  )
                );
                if (user) {
                  renameCloudConversation(user.uid, activeConversation.id, trimmed).catch(() => {
                    setToastError("Couldn't rename chat in cloud.");
                  });
                }
              }
              setRenameOpen(false);
            }}
            className="w-full max-w-sm rounded-3xl bg-white/95 dark:bg-slate-900/95 border border-slate-200/70 dark:border-slate-800 shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Rename chat
              </h2>
              <button
                type="button"
                onClick={() => setRenameOpen(false)}
                aria-label="Close rename dialog"
                className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              maxLength={64}
              placeholder="Enter chat name"
              className="w-full h-11 px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameOpen(false)}
                className="px-4 py-2 rounded-full text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-full text-sm font-medium bg-sky-500 hover:bg-sky-600 text-white cursor-pointer"
              >
                Save name
              </button>
            </div>
          </form>
        </div>
      )}
      <HandsFreeOverlay
        alarms={alarms}
        nowMs={nowMs}
        activeMedia={activeMedia}
        mediaLoading={mediaLoading}
        activeLink={activeLink}
        wakeStatus={wakeStatus}
        liveOpen={liveOpen}
        onStopMedia={() => {
          setActiveMedia(null);
          setMediaLoading(false);
        }}
        onDismissLink={() => setActiveLink(null)}
        onDeleteAlarm={(id) =>
          setAlarms((prev) => prev.filter((a) => a.id !== id))
        }
        onSnoozeAlarm={(id) => {
          stopAlarmSound();
          setAlarms((prev) =>
            prev.map((a) =>
              a.id === id
                ? { ...a, ringing: false, triggerAt: Date.now() + 5 * 60_000 }
                : a
            )
          );
          showWakeStatus("Snoozed for 5 minutes.");
        }}
        onDismissAlarm={(id) => {
          stopAlarmSound();
          setAlarms((prev) => prev.filter((a) => a.id !== id));
        }}
        onDismissStatus={() => setWakeStatus(null)}
      />
    </div>
  );
}
