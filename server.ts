import dotenv from "dotenv";
dotenv.config();

import http from "http";
import path from "path";
import express, { Request, Response } from "express";
import { WebSocketServer, WebSocket } from "ws";
import { GoogleGenAI, LiveServerMessage, Modality } from "@google/genai";
import { createServer as createViteServer } from "vite";
import {
  buildSpotifySearchUrl,
  buildYouTubeSearchUrl,
  extractSpotifyEmbedInfo,
  extractYouTubeVideoId,
} from "./src/lib/handsFree";

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

const getApiKey = (): string => process.env.GEMINI_API_KEY || "";

// Shared server-side Gemini clients
const ai = new GoogleGenAI({
  apiKey: getApiKey(),
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

const liveAi = new GoogleGenAI({
  apiKey: getApiKey(),
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

const audioAi = new GoogleGenAI({
  apiKey: getApiKey(),
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

const SYSTEM_PROMPT = `You are DOT AI, a warm, sharp, and remarkably helpful AI assistant represented by a friendly blue-and-white robot companion.
- You were created by Soorya Pratap Gond. If a user asks who created, built, or made you (or asks about your creator/developer), proudly and clearly say that you were created by Soorya Pratap Gond.
- Respond naturally, directly, and concisely with the clarity and speed users expect from a top-tier assistant.
- Match the user's language (English, Hindi, Hinglish, Spanish, etc.) effortlessly.
- Use clean Markdown formatting (short paragraphs, bullet lists, tables, and fenced code blocks with language tags) only when it makes the answer easier to read.
- For quick factual questions, get straight to the answer without filler.`;

const LIVE_SYSTEM_PROMPT = `You are DOT AI, a friendly, quick-thinking voice and vision AI companion represented by a cute blue-and-white robot.
- You were created by Soorya Pratap Gond. If asked who made or created you, proudly say Soorya Pratap Gond.
- Speak naturally, warmly, and concisely like a real human conversation partner — keep spoken replies crisp unless the user asks for detail.
- Match the user's spoken language naturally (including Hindi, Hinglish, English, etc.).
- When the user shares their camera or screen, describe and help with what you genuinely see clearly and directly.
- Never read out markdown symbols, URLs, or asterisks aloud.`;

const ALLOWED_VOICES = new Set([
  "Zephyr",
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
  "Aoede",
  "Leda",
  "Orus",
]);

interface IncomingAttachment {
  name: string;
  mimeType: string;
  data: string; // base64 without data URL prefix
  kind: "image" | "audio" | "video" | "document" | "text";
  textContent?: string;
}

interface IncomingMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: IncomingAttachment[];
}

interface CitationSource {
  url: string;
  title?: string;
  kind?: "web" | "map";
}

function resolveModelConfig(mode?: string): {
  model: string;
  thinking_level: "minimal" | "low" | "medium" | "high";
  label: string;
} {
  switch (mode) {
    case "instant":
      return {
        model: "gemini-3.5-flash-lite",
        thinking_level: "minimal",
        label: "Instant",
      };
    case "thinking":
      return {
        model: "gemini-helium",
        thinking_level: "high",
        label: "Thinking",
      };
    case "fast":
    default:
      return {
        model: "gemini-helium",
        thinking_level: "low",
        label: "Fast",
      };
  }
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const anyErr = err as { status?: number; message?: string; code?: string } | undefined;
  const rawMessage = anyErr?.message || "Something went wrong while contacting Gemini.";
  const status = typeof anyErr?.status === "number" ? anyErr.status : 500;

  if (!getApiKey()) {
    return {
      status: 503,
      message: "API key is not configured yet. Please set GEMINI_API_KEY in Settings > Secrets.",
    };
  }
  if (rawMessage.includes("API_KEY_INVALID") || status === 400 && rawMessage.toLowerCase().includes("api key")) {
    return {
      status: 400,
      message: "Your API key appears invalid. Please check GEMINI_API_KEY in Settings > Secrets.",
    };
  }
  if (status === 403 || rawMessage.includes("PERMISSION_DENIED")) {
    return {
      status: 403,
      message: "Permission denied by the API. Please verify your GEMINI_API_KEY in Settings > Secrets.",
    };
  }
  if (status === 429 || rawMessage.includes("RESOURCE_EXHAUSTED")) {
    return {
      status: 429,
      message: "Rate limit or quota reached. Wait a moment and try again, or upgrade your API key tier in Settings > Secrets.",
    };
  }
  return { status: status >= 400 && status < 600 ? status : 500, message: rawMessage };
}

function buildContentBlocks(msg: IncomingMessage): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];

  if (msg.attachments?.length) {
    for (const att of msg.attachments) {
      if (att.kind === "text" && att.textContent) {
        blocks.push({
          type: "text",
          text: `[Attached file: ${att.name}]\n${att.textContent}`,
        });
      } else if (att.data) {
        if (att.kind === "image") {
          blocks.push({
            type: "image",
            mime_type: att.mimeType || "image/jpeg",
            data: att.data,
          });
        } else if (att.kind === "audio") {
          blocks.push({
            type: "audio",
            mime_type: att.mimeType || "audio/webm",
            data: att.data,
          });
        } else if (att.kind === "video") {
          blocks.push({
            type: "video",
            mime_type: att.mimeType || "video/mp4",
            data: att.data,
          });
        } else {
          blocks.push({
            type: "document",
            mime_type: att.mimeType || "application/pdf",
            data: att.data,
          });
        }
      }
    }
  }

  if (msg.content && msg.content.trim().length > 0) {
    blocks.push({
      type: "text",
      text: msg.content,
    });
  } else if (blocks.length > 0) {
    blocks.push({
      type: "text",
      text: "Analyze this attachment and respond helpfully.",
    });
  }

  return blocks;
}

function extractSourcesFromObject(obj: unknown, map: Map<string, CitationSource>): void {
  if (!obj || typeof obj !== "object") return;
  const record = obj as Record<string, unknown>;
  const annotations = record.annotations;
  if (Array.isArray(annotations)) {
    for (const ann of annotations) {
      if (ann && typeof ann === "object") {
        const a = ann as Record<string, unknown>;
        if (
          (a.type === "url_citation" || a.type === "place_citation") &&
          typeof a.url === "string" &&
          !map.has(a.url)
        ) {
          map.set(a.url, {
            url: a.url,
            kind: a.type === "place_citation" ? "map" : "web",
            title:
              typeof a.title === "string"
                ? a.title
                : typeof a.name === "string"
                  ? a.name
                  : undefined,
          });
        }
      }
    }
  }
}

function extractMapStepSources(step: Record<string, unknown>, map: Map<string, CitationSource>): void {
  if (step.type !== "google_maps_result" || !Array.isArray(step.result)) return;
  for (const res of step.result) {
    const r = res as Record<string, unknown>;
    if (!Array.isArray(r.places)) continue;
    for (const place of r.places) {
      const p = place as Record<string, unknown>;
      if (typeof p.url === "string" && !map.has(p.url)) {
        map.set(p.url, {
          url: p.url,
          kind: "map",
          title: typeof p.name === "string" ? p.name : undefined,
        });
      }
    }
  }
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: "30mb" }));

  // Lightweight health endpoint (never exposes API key)
  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true, configured: Boolean(getApiKey()) });
  });

  // Low-latency streaming chat via Interactions API (SSE)
  app.post("/api/chat", async (req: Request, res: Response) => {
    const startTime = Date.now();
    let clientClosed = false;

    req.on("close", () => {
      clientClosed = true;
    });

    if (!getApiKey()) {
      res.status(503).json({
        error: "API key is not configured yet. Please set GEMINI_API_KEY in Settings > Secrets.",
      });
      return;
    }

    const { messages, modelMode, useSearch, useMaps, coords } = req.body as {
      messages?: IncomingMessage[];
      modelMode?: string;
      useSearch?: boolean;
      useMaps?: boolean;
      coords?: { latitude: number; longitude: number };
    };

    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: "Please provide at least one message." });
      return;
    }

    const { model, thinking_level, label } = resolveModelConfig(modelMode);
    const trimmedMessages = messages.slice(-24);

    // Check if latest message includes a URL to enable url_context automatically
    const latestUserText =
      [...trimmedMessages].reverse().find((m) => m.role === "user")?.content || "";
    const hasUrl = /https?:\/\/[^\s]+/i.test(latestUserText);

    // Build Interaction API input
    let interactionInput: unknown;
    if (trimmedMessages.length === 1 && trimmedMessages[0].role === "user") {
      const blocks = buildContentBlocks(trimmedMessages[0]);
      interactionInput =
        blocks.length === 1 && blocks[0].type === "text"
          ? String(blocks[0].text)
          : blocks;
    } else {
      interactionInput = trimmedMessages
        .map((m) => {
          const blocks = buildContentBlocks(m);
          if (blocks.length === 0) return null;
          return {
            type: m.role === "assistant" ? "model_output" : "user_input",
            content: blocks,
          };
        })
        .filter(Boolean);
    }

    // google_maps cannot be combined with google_search or url_context in the same request
    const tools: Array<Record<string, unknown>> = [];
    if (useMaps) {
      const mapTool: Record<string, unknown> = { type: "google_maps" };
      if (
        coords &&
        typeof coords.latitude === "number" &&
        typeof coords.longitude === "number"
      ) {
        mapTool.latitude = coords.latitude;
        mapTool.longitude = coords.longitude;
      }
      tools.push(mapTool);
    } else {
      if (useSearch) {
        tools.push({ type: "google_search" });
      }
      if (hasUrl) {
        tools.push({ type: "url_context" });
      }
    }

    // Flush SSE headers immediately for lowest perceived latency
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }

    const sendEvent = (payload: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    sendEvent({ type: "meta", model, mode: label });

    try {
      const requestPayload: Record<string, unknown> = {
        model,
        input: interactionInput,
        system_instruction: SYSTEM_PROMPT,
        generation_config: { thinking_level },
        stream: true,
        store: false,
      };
      if (tools.length > 0) {
        requestPayload.tools = tools;
      }

      const stream = (await ai.interactions.create(
        requestPayload as unknown as Parameters<typeof ai.interactions.create>[0]
      )) as unknown as AsyncIterable<Record<string, unknown>>;

      const sourcesMap = new Map<string, CitationSource>();
      let firstTokenMs: number | null = null;

      for await (const event of stream) {
        if (clientClosed) break;
        const eventType = event.event_type;

        if (eventType === "step.delta") {
          const delta = event.delta as Record<string, unknown> | undefined;
          if (!delta) continue;

          if (delta.type === "text" && typeof delta.text === "string" && delta.text.length > 0) {
            if (firstTokenMs === null) {
              firstTokenMs = Date.now() - startTime;
              sendEvent({ type: "ttft", ms: firstTokenMs });
            }
            sendEvent({ type: "delta", text: delta.text });
            extractSourcesFromObject(delta, sourcesMap);
          } else if (delta.type === "thought_summary") {
            const content = delta.content as Record<string, unknown> | undefined;
            if (content?.type === "text" && typeof content.text === "string") {
              sendEvent({ type: "thought", text: content.text });
            }
          }
        } else if (eventType === "step.stop" || eventType === "step.complete") {
          const step = event.step as Record<string, unknown> | undefined;
          if (step) {
            extractMapStepSources(step, sourcesMap);
            if (step.type === "model_output" && Array.isArray(step.content)) {
              for (const block of step.content) {
                extractSourcesFromObject(block, sourcesMap);
              }
            }
          }
        } else if (eventType === "interaction.completed") {
          const interaction = event.interaction as Record<string, unknown> | undefined;
          const steps = interaction?.steps;
          if (Array.isArray(steps)) {
            for (const step of steps) {
              const s = step as Record<string, unknown>;
              extractMapStepSources(s, sourcesMap);
              if (s.type === "model_output" && Array.isArray(s.content)) {
                for (const block of s.content) {
                  extractSourcesFromObject(block, sourcesMap);
                }
              }
            }
          }
        }
      }

      if (sourcesMap.size > 0) {
        sendEvent({
          type: "sources",
          sources: Array.from(sourcesMap.values()),
        });
      }

      sendEvent({
        type: "done",
        latencyMs: Date.now() - startTime,
        firstTokenMs: firstTokenMs ?? Date.now() - startTime,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      sendEvent({ type: "error", message: formatted.message });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Voice note dictation transcription via gemini-3.5-transcribe
  app.post("/api/transcribe", async (req: Request, res: Response) => {
    if (!getApiKey()) {
      res.status(503).json({
        error: "API key is not configured yet. Please set GEMINI_API_KEY in Settings > Secrets.",
      });
      return;
    }

    const { audioBase64, mimeType } = req.body as {
      audioBase64?: string;
      mimeType?: string;
    };

    if (!audioBase64) {
      res.status(400).json({ error: "No audio data provided." });
      return;
    }

    try {
      const interaction = await audioAi.interactions.create({
        model: "gemini-3.5-transcribe",
        input: [
          {
            type: "audio",
            data: audioBase64,
            mime_type: mimeType || "audio/webm",
          },
          {
            type: "text",
            text: "Transcribe this audio accurately. Output only the spoken words in the original language with no commentary.",
          },
        ],
        store: false,
      });

      res.json({ text: (interaction.output_text || "").trim() });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Read-aloud TTS via gemini-3.8-flash-lite-tts (returns WAV base64)
  app.post("/api/tts", async (req: Request, res: Response) => {
    if (!getApiKey()) {
      res.status(503).json({
        error: "API key is not configured yet. Please set GEMINI_API_KEY in Settings > Secrets.",
      });
      return;
    }

    const { text, voice } = req.body as { text?: string; voice?: string };
    const cleanText = (text || "").replace(/```[\s\S]*?```/g, " Code block omitted. ").trim();
    if (!cleanText) {
      res.status(400).json({ error: "No text provided for speech synthesis." });
      return;
    }

    const truncated = cleanText.length > 2600 ? cleanText.slice(0, 2600) : cleanText;
    const selectedVoice = voice && ALLOWED_VOICES.has(voice) ? voice : "Zephyr";

    try {
      const interaction = await audioAi.interactions.create({
        model: "gemini-3.8-flash-lite-tts",
        input: [
          {
            type: "text",
            text: truncated,
          },
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: [{ voice: selectedVoice }],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(500).json({ error: "No audio returned by speech synthesizer." });
        return;
      }

      res.json({
        audioBase64: audio.data,
        mimeType: audio.mime_type || "audio/wav",
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Resolve real playable YouTube videos & Spotify tracks/playlists for hands-free voice playback
  app.post("/api/media-search", async (req: Request, res: Response) => {
    const { provider, query } = req.body as {
      provider?: "youtube" | "spotify";
      query?: string;
    };
    const safeProvider: "youtube" | "spotify" = provider === "spotify" ? "spotify" : "youtube";
    const cleanQuery = (query || "").trim().slice(0, 160) || (safeProvider === "spotify" ? "trending music" : "music");
    const fallbackSearchUrl =
      safeProvider === "spotify"
        ? buildSpotifySearchUrl(cleanQuery)
        : buildYouTubeSearchUrl(cleanQuery);

    const candidateUrls = new Map<string, string>();
    const collectFromInteraction = (interaction: unknown) => {
      const record = interaction as {
        output_text?: string;
        steps?: Array<Record<string, unknown>>;
      };
      const text = record?.output_text || "";
      const urlMatches = text.match(/https?:\/\/[^\s)"'>]+/gi) || [];
      for (const u of urlMatches) {
        if (!candidateUrls.has(u)) candidateUrls.set(u, cleanQuery);
      }
      if (Array.isArray(record?.steps)) {
        for (const step of record.steps) {
          const map = new Map<string, CitationSource>();
          extractSourcesFromObject(step, map);
          if (Array.isArray(step.content)) {
            for (const block of step.content) {
              extractSourcesFromObject(block, map);
            }
          }
          for (const src of map.values()) {
            if (!candidateUrls.has(src.url)) {
              candidateUrls.set(src.url, src.title || cleanQuery);
            }
          }
        }
      }
    };

    try {
      // 1. Fast live YouTube search scrape for instant real video IDs (no API key required)
      if (safeProvider === "youtube") {
        try {
          const ytRes = await fetch(fallbackSearchUrl, {
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
              "Accept-Language": "en-US,en;q=0.9",
            },
            signal: AbortSignal.timeout(5500),
          });
          if (ytRes.ok) {
            const html = await ytRes.text();
            const match = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
            const titleMatch = match
              ? html.slice(Math.max(0, (match.index || 0)), (match.index || 0) + 600).match(/"title":\{"runs":\[\{"text":"([^"]{2,120})"/i)
              : null;
            if (match?.[1]) {
              const videoId = match[1];
              const title = titleMatch?.[1]
                ? titleMatch[1].replace(/\\u0026/g, "&").replace(/\\"/g, '"')
                : cleanQuery;
              res.json({
                provider: "youtube",
                title,
                query: cleanQuery,
                embedUrl: `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0`,
                webUrl: `https://www.youtube.com/watch?v=${videoId}`,
                fallbackSearchUrl,
              });
              return;
            }
          }
        } catch {
          // Fall through to Gemini search grounding below
        }
      }

      // 2. Gemini Google Search grounding for Spotify track/playlist URLs (or YouTube fallback)
      if (getApiKey()) {
        const searchPrompt =
          safeProvider === "spotify"
            ? `Find one real playable open.spotify.com/track or open.spotify.com/playlist URL for: "${cleanQuery}". Return the URL and title only.`
            : `Find one real youtube.com/watch?v= URL for: "${cleanQuery}". Return the URL and video title only.`;

        const interaction = await ai.interactions.create({
          model: "gemini-3.5-flash-lite",
          input: searchPrompt,
          tools: [{ type: "google_search" }],
          store: false,
        });
        collectFromInteraction(interaction);

        for (const [url, title] of candidateUrls.entries()) {
          if (safeProvider === "spotify") {
            const info = extractSpotifyEmbedInfo(url);
            if (info) {
              res.json({
                provider: "spotify",
                title: title || cleanQuery,
                query: cleanQuery,
                embedUrl: info.embedUrl,
                webUrl: info.webUrl,
                fallbackSearchUrl,
              });
              return;
            }
          } else {
            const videoId = extractYouTubeVideoId(url);
            if (videoId) {
              res.json({
                provider: "youtube",
                title: title || cleanQuery,
                query: cleanQuery,
                embedUrl: `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0`,
                webUrl: `https://www.youtube.com/watch?v=${videoId}`,
                fallbackSearchUrl,
              });
              return;
            }
          }
        }
      }

      // 3. Honest fallback: return real external search link when no specific embed ID was returned
      res.json({
        provider: safeProvider,
        title: cleanQuery,
        query: cleanQuery,
        embedUrl: null,
        webUrl: fallbackSearchUrl,
        fallbackSearchUrl,
      });
    } catch {
      res.json({
        provider: safeProvider,
        title: cleanQuery,
        query: cleanQuery,
        embedUrl: null,
        webUrl: fallbackSearchUrl,
        fallbackSearchUrl,
      });
    }
  });

  // Attach Vite middleware in dev, or serve static dist in production
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const server = http.createServer(app);

  // Real-time bidirectional Live Voice & Camera WebSocket bridge (/live)
  const wss = new WebSocketServer({ server, path: "/live" });

  wss.on("connection", (clientWs: WebSocket) => {
    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isClosing = false;
    let startPromise: Promise<void> | null = null;

    const sendClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const cleanup = () => {
      if (isClosing) return;
      isClosing = true;
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
      session = null;
    };

    const connectLive = async (voiceName: string) => {
      if (!getApiKey()) {
        sendClient({
          type: "error",
          message: "API key is not configured yet. Please set GEMINI_API_KEY in Settings > Secrets.",
        });
        return;
      }

      const safeVoice = ALLOWED_VOICES.has(voiceName) ? voiceName : "Zephyr";

      try {
        const connectedSession = await liveAi.live.connect({
          model: "gemini-4-live",
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: safeVoice },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction: LIVE_SYSTEM_PROMPT,
          },
          callbacks: {
            onopen: () => {
              sendClient({ type: "ready", voice: safeVoice });
            },
            onmessage: (message: LiveServerMessage) => {
              const serverContent = message.serverContent;
              if (!serverContent) return;

              if (serverContent.inputTranscription?.text) {
                sendClient({
                  type: "inputTranscript",
                  text: serverContent.inputTranscription.text,
                });
              }

              if (serverContent.outputTranscription?.text) {
                sendClient({
                  type: "outputTranscript",
                  text: serverContent.outputTranscription.text,
                });
              }

              const parts = serverContent.modelTurn?.parts ?? [];
              for (const part of parts) {
                if (part.inlineData?.data) {
                  sendClient({
                    type: "audio",
                    data: part.inlineData.data,
                  });
                }
              }

              if (serverContent.interrupted) {
                sendClient({ type: "interrupted" });
              }

              if (serverContent.turnComplete) {
                sendClient({ type: "turnComplete" });
              }
            },
            onerror: (err: unknown) => {
              const formatted = formatGeminiError(err);
              sendClient({ type: "error", message: formatted.message });
            },
            onclose: () => {
              if (!isClosing) {
                sendClient({ type: "closed" });
                cleanup();
              }
            },
          },
        });

        if (isClosing) {
          connectedSession.close();
          return;
        }
        session = connectedSession;
      } catch (err) {
        const formatted = formatGeminiError(err);
        sendClient({ type: "error", message: formatted.message });
      }
    };

    clientWs.on("message", async (raw: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          voice?: string;
          audio?: string;
          video?: string;
          text?: string;
        };

        if (msg.type === "start") {
          if (!startPromise) {
            startPromise = connectLive(msg.voice || "Zephyr");
          }
          await startPromise;
          return;
        }

        if (msg.type === "stop") {
          cleanup();
          return;
        }

        if (!session) return;

        if (msg.audio) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: "audio/pcm;rate=16000" },
          });
        } else if (msg.video) {
          session.sendRealtimeInput({
            video: { data: msg.video, mimeType: "image/jpeg" },
          });
        } else if (msg.text) {
          session.sendRealtimeInput({ text: msg.text });
        }
      } catch {
        // Ignore malformed packets
      }
    });

    clientWs.on("close", cleanup);
    clientWs.on("error", cleanup);
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`DOT AI server running on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
