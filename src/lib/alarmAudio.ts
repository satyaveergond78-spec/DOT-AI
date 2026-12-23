let alarmIntervalId: number | null = null;
let alarmCtx: AudioContext | null = null;

function playSingleChime(ctx: AudioContext) {
  const now = ctx.currentTime;
  const freqs = [880, 1174.66, 1396.91];
  freqs.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now + idx * 0.14);
    gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
    gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.14 + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.42);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + idx * 0.14);
    osc.stop(now + idx * 0.14 + 0.45);
  });
}

export function startAlarmSound(): void {
  stopAlarmSound();
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    alarmCtx = new AudioCtx();
    if (alarmCtx.state === "suspended") {
      alarmCtx.resume().catch(() => {});
    }
    playSingleChime(alarmCtx);
    alarmIntervalId = window.setInterval(() => {
      if (alarmCtx && alarmCtx.state === "running") {
        playSingleChime(alarmCtx);
      }
    }, 1800);
  } catch {
    // Audio playback unavailable in this environment
  }
}

export function stopAlarmSound(): void {
  if (alarmIntervalId !== null) {
    window.clearInterval(alarmIntervalId);
    alarmIntervalId = null;
  }
  if (alarmCtx) {
    alarmCtx.close().catch(() => {});
    alarmCtx = null;
  }
}

export function speakShortFeedback(text: string): void {
  try {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.05;
    utter.pitch = 1.0;
    utter.volume = 0.85;
    window.speechSynthesis.speak(utter);
  } catch {
    // Speech synthesis unavailable
  }
}
