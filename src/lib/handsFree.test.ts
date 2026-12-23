import test from "node:test";
import assert from "node:assert/strict";
import {
  detectWakeWord,
  parseHandsFreeCommand,
  extractYouTubeVideoId,
  extractSpotifyEmbedInfo,
  buildSpotifySearchUrl,
  buildYouTubeSearchUrl,
  formatCountdown,
} from "./handsFree";

test("detectWakeWord matches English, dotted speech-to-text variants, and Hindi", () => {
  assert.deepEqual(detectWakeWord("Hey DOT AI play music on Spotify"), {
    matched: true,
    wakePhrase: "hey dot ai",
    command: "play music on Spotify",
  });

  assert.deepEqual(detectWakeWord("hello.i set alarm for 7 am"), {
    matched: true,
    wakePhrase: "hey ai",
    command: "set alarm for 7 am",
  });

  assert.deepEqual(detectWakeWord("he.i play a music on Spotify"), {
    matched: true,
    wakePhrase: "hey ai",
    command: "play a music on Spotify",
  });

  assert.deepEqual(detectWakeWord("हेलो डॉट एआई अलार्म लगाओ 6 बजे"), {
    matched: true,
    wakePhrase: "hey dot ai (hi)",
    command: "अलार्म लगाओ 6 बजे",
  });

  assert.equal(detectWakeWord("what is the capital of India").matched, false);
});

test("parseHandsFreeCommand parses Spotify and YouTube media intents", () => {
  const spotify = parseHandsFreeCommand("play a music on Spotify");
  assert.equal(spotify?.type, "spotify");
  if (spotify?.type === "spotify") {
    assert.equal(spotify.query, "music");
  }

  const yt = parseHandsFreeCommand("play English video related to goodbye dear sir");
  assert.equal(yt?.type, "youtube");
  if (yt?.type === "youtube") {
    assert.match(yt.query, /english video.*goodbye dear sir/i);
  }

  const genericChat = parseHandsFreeCommand("what is the weather in Mumbai");
  assert.equal(genericChat?.type, "chat");
});

test("parseHandsFreeCommand parses relative and clock alarms accurately", () => {
  const base = new Date("2026-12-22T10:00:00.000Z");

  const rel = parseHandsFreeCommand("set alarm in 5 minutes", base);
  assert.equal(rel?.type, "alarm");
  if (rel?.type === "alarm") {
    assert.equal(rel.triggerAt, base.getTime() + 5 * 60_000);
  }

  const clock = parseHandsFreeCommand("alarm lagao subah 6 baje", base);
  assert.equal(clock?.type, "alarm");
  if (clock?.type === "alarm") {
    const dt = new Date(clock.triggerAt);
    assert.equal(dt.getHours(), 6);
    assert.equal(dt.getMinutes(), 0);
    assert.ok(dt.getTime() > base.getTime());
  }

  assert.equal(parseHandsFreeCommand("cancel alarm", base)?.type, "cancel_alarm");
  assert.equal(parseHandsFreeCommand("stop music", base)?.type, "stop_media");
});

test("URL helpers strictly validate YouTube and Spotify IDs", () => {
  assert.equal(extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?t=10"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeVideoId("https://evil.example.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(extractYouTubeVideoId("javascript:alert(1)"), null);

  const sp = extractSpotifyEmbedInfo("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=abc");
  assert.equal(sp?.type, "track");
  assert.equal(sp?.id, "4cOdK2wGLETKBW3PvgPWqT");
  assert.equal(
    sp?.embedUrl,
    "https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT?utm_source=generator"
  );
  assert.equal(extractSpotifyEmbedInfo("https://open.spotify.com/search/lofi"), null);
  assert.equal(buildSpotifySearchUrl("Arijit Singh"), "https://open.spotify.com/search/Arijit%20Singh");
  assert.equal(buildYouTubeSearchUrl("goodbye dear sir"), "https://www.youtube.com/results?search_query=goodbye%20dear%20sir");
  assert.equal(formatCountdown(125_000), "2m 5s");
});

test("parseHandsFreeCommand supports timers, allowlisted apps, and dialer links", () => {
  const base = new Date("2026-12-22T10:00:00.000Z");

  const timer = parseHandsFreeCommand("set timer for 3 minutes", base);
  assert.equal(timer?.type, "alarm");
  if (timer?.type === "alarm") {
    assert.equal(timer.label, "Timer");
    assert.equal(timer.triggerAt, base.getTime() + 3 * 60_000);
  }

  const wa = parseHandsFreeCommand("open WhatsApp", base);
  assert.deepEqual(wa, {
    type: "open_link",
    label: "WhatsApp",
    url: "https://web.whatsapp.com/",
    raw: "open WhatsApp",
  });

  const gmail = parseHandsFreeCommand("gmail kholo", base);
  assert.equal(gmail?.type, "open_link");
  if (gmail?.type === "open_link") {
    assert.equal(gmail.url, "https://mail.google.com/");
  }

  const call = parseHandsFreeCommand("call +91 98765 43210", base);
  assert.deepEqual(call, {
    type: "open_link",
    label: "Call +919876543210",
    url: "tel:+919876543210",
    raw: "call +91 98765 43210",
  });
});
