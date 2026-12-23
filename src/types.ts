export type ModelMode = "fast" | "instant" | "thinking";

export type VoiceName =
  | "Zephyr"
  | "Puck"
  | "Charon"
  | "Kore"
  | "Fenrir"
  | "Aoede";

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  kind: "image" | "audio" | "video" | "document" | "text";
  data: string; // base64 without prefix
  previewUrl?: string; // object/data URL for thumbnails
  textContent?: string;
  size: number;
}

export interface CitationSource {
  url: string;
  title?: string;
  kind?: "web" | "map";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  attachments?: Attachment[];
  sources?: CitationSource[];
  thoughtSummary?: string;
  modelLabel?: string;
  firstTokenMs?: number;
  latencyMs?: number;
  error?: boolean;
  isLiveTranscript?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: number;
  createdAt: number;
  pinned?: boolean;
}

export const MODEL_OPTIONS: Array<{
  id: ModelMode;
  label: string;
  subtitle: string;
}> = [
  {
    id: "fast",
    label: "Fast",
    subtitle: "Balanced speed & intelligence",
  },
  {
    id: "instant",
    label: "Instant",
    subtitle: "Lowest delay for quick answers",
  },
  {
    id: "thinking",
    label: "Thinking",
    subtitle: "Deeper reasoning for tough tasks",
  },
];

export const VOICE_OPTIONS: Array<{
  id: VoiceName;
  label: string;
  tone: string;
}> = [
  { id: "Zephyr", label: "Zephyr", tone: "Bright & friendly" },
  { id: "Puck", label: "Puck", tone: "Upbeat & lively" },
  { id: "Kore", label: "Kore", tone: "Clear & warm" },
  { id: "Charon", label: "Charon", tone: "Calm & steady" },
  { id: "Fenrir", label: "Fenrir", tone: "Crisp & expressive" },
  { id: "Aoede", label: "Aoede", tone: "Soft & natural" },
];

export const ROBOT_AVATAR_URL =
  "/assets/aistudio/IMG_af3a0aae-b6ad-4a1f-93a1-b6bcd3b8f748_59ea9055.png";
