export type HandsFreeIntent =
  | {
      type: "alarm";
      triggerAt: number;
      label: string;
      rawTimeText: string;
    }
  | {
      type: "alarm_missing_time";
      raw: string;
    }
  | {
      type: "cancel_alarm";
      raw: string;
    }
  | {
      type: "show_alarms";
      raw: string;
    }
  | {
      type: "spotify";
      query: string;
      raw: string;
    }
  | {
      type: "youtube";
      query: string;
      raw: string;
    }
  | {
      type: "stop_media";
      raw: string;
    }
  | {
      type: "open_link";
      label: string;
      url: string;
      raw: string;
    }
  | {
      type: "chat";
      prompt: string;
      raw: string;
    };

export interface QuickActionLink {
  label: string;
  url: string;
}

export interface WakeDetectionResult {
  matched: boolean;
  wakePhrase?: string;
  command: string;
}

export interface AlarmItem {
  id: string;
  label: string;
  triggerAt: number;
  createdAt: number;
  ringing?: boolean;
}

export interface ActiveMediaItem {
  provider: "youtube" | "spotify";
  title: string;
  query: string;
  embedUrl: string | null;
  webUrl: string;
  fallbackSearchUrl: string;
}

export interface SpotifyEmbedInfo {
  type: "track" | "album" | "playlist" | "episode" | "show" | "artist";
  id: string;
  embedUrl: string;
  webUrl: string;
}

// Handles punctuation/dots that browser speech recognition produces (e.g. "hello.i", "hey.i", "dot.ai")
const WAKE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "hey dot ai", regex: /\b(?:hey|hello|hi|ok|okay|he)[\s.,!?-]*dot[\s.,!?-]*(?:ai|a\.?i\.?|eye|i)\b[\s,:;.!?-]*/i },
  { label: "dot ai", regex: /\bdot[\s.,!?-]*(?:ai|a\.?i\.?|eye)\b[\s,:;.!?-]*/i },
  { label: "hey ai", regex: /\b(?:hey|hello|hi|he)[\s.,!?-]*(?:ai|a\.?i\.?|i)\b[\s,:;.!?-]*/i },
  { label: "hey dot", regex: /\b(?:hey|hello|hi|ok|okay)[\s.,!?-]*dot\b[\s,:;.!?-]*/i },
  { label: "hey dot ai (hi)", regex: /(?:हे|हेलो|हैलो|हाय)[\s.,!?-]*(?:डॉट|दॉट)[\s.,!?-]*(?:एआई|ए\.?\s*आई\.?|आई)[\s,:;.!?-]*/i },
  { label: "hey ai (hi)", regex: /(?:हे|हेलो|हैलो)[\s.,!?-]*(?:एआई|ए\.?\s*आई\.?|आई)[\s,:;.!?-]*/i },
];

export function detectWakeWord(transcript: string): WakeDetectionResult {
  const cleaned = (transcript || "").trim();
  if (!cleaned) return { matched: false, command: "" };

  for (const entry of WAKE_PATTERNS) {
    const match = entry.regex.exec(cleaned);
    if (match) {
      const command = cleaned
        .slice(match.index + match[0].length)
        .replace(/^[,.:;!?-]+/, "")
        .trim();
      return {
        matched: true,
        wakePhrase: entry.label,
        command,
      };
    }
  }

  return { matched: false, command: "" };
}

function cleanMediaQuery(input: string, fallback: string): string {
  const q = input
    .replace(/\b(?:please|play|bajao|chalao|lagao|sunao|on\s+spotify|in\s+spotify|on\s+youtube|in\s+youtube|spotify\s+par|spotify\s+pe|youtube\s+par|youtube\s+pe)\b/gi, " ")
    .replace(/\b(?:related\s+to|about|ke\s+baare\s+mein)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:a|an|the|some|me|ek|koi|zara|mujhe)\s+/i, "")
    .trim();
  return q || fallback;
}

function parseAlarmTime(text: string, now: Date): { triggerAt: number; rawTimeText: string } | null {
  const lower = text.toLowerCase();

  // 1. Relative durations: "in 5 minutes", "10 minute baad", "2 hours", "30 seconds"
  const relMatch = lower.match(
    /(?:in\s+)?(\d+(?:\.\d+)?)\s*(seconds?|secs?|sec|s|minutes?|mins?|min|m|hours?|hrs?|hr|h|second|minute|ghante|ghanta)(?:\s*(?:from\s+now|later|baad|mein))?\b/i
  );
  if (relMatch) {
    const amount = Number(relMatch[1]);
    const unit = relMatch[2].toLowerCase();
    if (Number.isFinite(amount) && amount > 0) {
      let deltaMs = amount * 60_000;
      if (unit.startsWith("s")) {
        deltaMs = amount * 1_000;
      } else if (unit.startsWith("h") || unit.startsWith("ghant")) {
        deltaMs = amount * 3_600_000;
      }
      return {
        triggerAt: now.getTime() + Math.round(deltaMs),
        rawTimeText: relMatch[0].trim(),
      };
    }
  }

  // 2. Absolute times: "7 am", "7:30 pm", "subah 6 baje", "shaam 7:15", "19:30"
  const isMorningHint = /\b(?:am|a\.m\.|morning|subah|savere|bhor)\b/i.test(lower);
  const isEveningHint = /\b(?:pm|p\.m\.|evening|shaam|sham|night|raat|dopahar|afternoon)\b/i.test(lower);

  const absMatch = lower.match(/\b(\d{1,2})(?::|\.)(\d{2})\s*(a\.?m\.?|p\.?m\.?)?\b/i)
    || lower.match(/\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?|o'?clock|baje)\b/i);

  if (absMatch) {
    let hour = Number(absMatch[1]);
    let minute = 0;
    let meridiem = "";

    if (absMatch.length >= 4 && absMatch[2] && /^\d{2}$/.test(absMatch[2])) {
      minute = Number(absMatch[2]);
      meridiem = (absMatch[3] || "").toLowerCase().replace(/\./g, "");
    } else if (absMatch[2]) {
      meridiem = absMatch[2].toLowerCase().replace(/\./g, "");
    }

    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      if (meridiem === "pm" || (!meridiem && isEveningHint)) {
        if (hour < 12) hour += 12;
      } else if (meridiem === "am" || (!meridiem && isMorningHint)) {
        if (hour === 12) hour = 0;
      }

      const candidate = new Date(now.getTime());
      candidate.setSeconds(0, 0);
      candidate.setHours(hour, minute, 0, 0);

      // Roll forward to tomorrow if the requested clock time already passed
      if (candidate.getTime() <= now.getTime()) {
        candidate.setDate(candidate.getDate() + 1);
      }

      return {
        triggerAt: candidate.getTime(),
        rawTimeText: absMatch[0].trim(),
      };
    }
  }

  return null;
}

export function parseHandsFreeCommand(rawCommand: string, now: Date = new Date()): HandsFreeIntent | null {
  const raw = (rawCommand || "").trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();

  // Stop media
  if (
    /\b(?:stop|pause|close|band\s*karo|band\s*kar|off)\b/i.test(lower) &&
    /\b(?:music|song|songs|spotify|youtube|video|player|gana|gaana|audio)\b/i.test(lower)
  ) {
    return { type: "stop_media", raw };
  }

  // Cancel / delete alarm
  if (
    /\b(?:cancel|delete|remove|clear|stop|dismiss|band|hata)\b/i.test(lower) &&
    /\balarms?\b|अलार्म/i.test(lower)
  ) {
    return { type: "cancel_alarm", raw };
  }

  // List alarms
  if (
    /\b(?:show|list|view|check|what(?:'s| are)|dikhao|batao)\b/i.test(lower) &&
    /\balarms?\b|अलार्म/i.test(lower)
  ) {
    return { type: "show_alarms", raw };
  }

  // Set alarm or timer
  const isTimer = /\b(?:set\s+(?:a\s+)?timer|timer\s+(?:set|lagao|laga|for)|countdown)\b|टाइमर/i.test(lower);
  const isAlarm = /\b(?:set\s+(?:an?\s+)?alarm|alarm\s+(?:set|lagao|laga|for)|wake\s+me\s+up|uthana|utha\s+dena)\b|अलार्म/i.test(lower);
  if (isAlarm || isTimer) {
    const parsed = parseAlarmTime(raw, now);
    if (!parsed) {
      return { type: "alarm_missing_time", raw };
    }
    const labelMatch = raw.match(/\b(?:for|to|called|labeled|named)\s+([a-zA-Z0-9\s]{2,28})$/i);
    const defaultLabel = isTimer ? "Timer" : "Alarm";
    const label =
      labelMatch && !/\d|\bam\b|\bpm\b|\bminute\b|\bhour\b|\bsecond\b/i.test(labelMatch[1])
        ? labelMatch[1].trim()
        : defaultLabel;
    return {
      type: "alarm",
      triggerAt: parsed.triggerAt,
      label,
      rawTimeText: parsed.rawTimeText,
    };
  }

  // Phone call shortcut (dialer tel: link only when digits are spoken)
  const callDigitsMatch = raw.match(/\b(?:call|dial|phone)\s+(\+?[\d\s-]{7,18})\b/i);
  if (callDigitsMatch) {
    const cleanedPhone = callDigitsMatch[1].replace(/[^\d+]/g, "");
    if (cleanedPhone.length >= 7) {
      return {
        type: "open_link",
        label: `Call ${cleanedPhone}`,
        url: `tel:${cleanedPhone}`,
        raw,
      };
    }
  }

  // Allowlisted web app launch commands ("open WhatsApp", "gmail kholo", etc.)
  const wantsOpen = /\b(?:open|launch|kholo|khol|start)\b|खोलो|खोल/i.test(lower);
  if (wantsOpen) {
    const apps: Array<{ match: RegExp; label: string; url: string }> = [
      { match: /\bwhatsapp\b|व्हाट्सएप|व्हाट्सऐप/i, label: "WhatsApp", url: "https://web.whatsapp.com/" },
      { match: /\binstagram\b|इंस्टाग्राम/i, label: "Instagram", url: "https://www.instagram.com/" },
      { match: /\bgmail\b|\bemail\b|\bmail\b|जीमेल/i, label: "Gmail", url: "https://mail.google.com/" },
      { match: /\bgoogle\s*maps?\b|\bmaps?\b|मैप्स/i, label: "Google Maps", url: "https://maps.google.com/" },
      { match: /\bcalendar\b|कैलेंडर/i, label: "Google Calendar", url: "https://calendar.google.com/" },
      { match: /\bgithub\b/i, label: "GitHub", url: "https://github.com/" },
      { match: /\b(?:twitter|x\.com)\b/i, label: "X", url: "https://x.com/" },
      { match: /\bfacebook\b|फेसबुक/i, label: "Facebook", url: "https://www.facebook.com/" },
      { match: /\btelegram\b|टेलीग्राम/i, label: "Telegram", url: "https://web.telegram.org/" },
      { match: /\bnetflix\b|नेटफ्लिक्स/i, label: "Netflix", url: "https://www.netflix.com/" },
      { match: /\bamazon\b|अमेज़न|अमेजन/i, label: "Amazon", url: "https://www.amazon.in/" },
    ];
    for (const app of apps) {
      if (app.match.test(lower)) {
        return { type: "open_link", label: app.label, url: app.url, raw };
      }
    }
    if (/\bspotify\b|स्पॉटिफाई/i.test(lower)) {
      return { type: "spotify", query: cleanMediaQuery(raw.replace(/open|launch|kholo|khol|खोलो|खोल|स्पॉटिफाई/gi, " "), "trending music"), raw };
    }
    if (/\byoutube\b|यूट्यूब/i.test(lower)) {
      return { type: "youtube", query: cleanMediaQuery(raw.replace(/open|launch|kholo|khol|खोलो|खोल|यूट्यूब/gi, " "), "music"), raw };
    }
  }

  // Spotify playback
  if (/\bspotify\b|स्पॉटिफाई/i.test(lower)) {
    const query = cleanMediaQuery(
      raw.replace(/स्पॉटिफाई/gi, " "),
      "trending music"
    );
    return { type: "spotify", query, raw };
  }

  // YouTube / video / music playback
  const explicitYouTube = /\byoutube\b|यूट्यूब/i.test(lower);
  const explicitVideo = /\b(?:play|watch|chalao|lagao|dikhao|search)\b/i.test(lower) && /\bvideos?\b|वीडियो/i.test(lower);
  const explicitSong = /\b(?:play|bajao|sunao|chalao|lagao)\b/i.test(lower) && /\b(?:music|songs?|track|gaana|gana|audio|lofi|bhajan)\b|गाना/i.test(lower);
  const genericPlay = /^(?:please\s+)?play\s+.{2,}/i.test(raw);

  if (explicitYouTube || explicitVideo || explicitSong || genericPlay) {
    const cleaned = cleanMediaQuery(
      raw.replace(/यूट्यूब|वीडियो|गाना/gi, " "),
      "music"
    );
    return { type: "youtube", query: cleaned, raw };
  }

  // Default: send natural command straight to DOT AI chat
  return {
    type: "chat",
    prompt: raw,
    raw,
  };
}

export function extractYouTubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    let candidate = "";

    if (host === "youtu.be") {
      candidate = parsed.pathname.split("/").filter(Boolean)[0] || "";
    } else if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      if (parsed.pathname === "/watch") {
        candidate = parsed.searchParams.get("v") || "";
      } else if (
        parsed.pathname.startsWith("/embed/") ||
        parsed.pathname.startsWith("/shorts/") ||
        parsed.pathname.startsWith("/live/")
      ) {
        candidate = parsed.pathname.split("/")[2] || "";
      }
    }

    if (/^[a-zA-Z0-9_-]{11}$/.test(candidate)) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

export function extractSpotifyEmbedInfo(url: string): SpotifyEmbedInfo | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host !== "open.spotify.com") return null;

    const segments = parsed.pathname
      .split("/")
      .filter(Boolean)
      .filter((seg) => !/^intl-[a-z-]+$/i.test(seg) && seg !== "embed");

    const [type, id] = segments;
    const allowed = new Set(["track", "album", "playlist", "episode", "show", "artist"]);
    if (!type || !id || !allowed.has(type) || !/^[a-zA-Z0-9]{15,32}$/.test(id)) {
      return null;
    }

    return {
      type: type as SpotifyEmbedInfo["type"],
      id,
      embedUrl: `https://open.spotify.com/embed/${type}/${id}?utm_source=generator`,
      webUrl: `https://open.spotify.com/${type}/${id}`,
    };
  } catch {
    return null;
  }
}

export function buildSpotifySearchUrl(query: string): string {
  return `https://open.spotify.com/search/${encodeURIComponent(query.trim() || "music")}`;
}

export function buildYouTubeSearchUrl(query: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query.trim() || "music")}`;
}

export function formatAlarmTime(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatCountdown(remainingMs: number): string {
  const safeSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const hrs = Math.floor(safeSec / 3600);
  const mins = Math.floor((safeSec % 3600) / 60);
  const secs = safeSec % 60;
  if (hrs > 0) {
    return `${hrs}h ${mins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`;
  }
  return `${secs}s`;
}
