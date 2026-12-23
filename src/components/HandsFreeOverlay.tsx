import {
  AlarmClock,
  BellOff,
  ExternalLink,
  Loader2,
  Music2,
  Phone,
  Play,
  X,
} from "lucide-react";
import {
  ActiveMediaItem,
  AlarmItem,
  QuickActionLink,
  formatAlarmTime,
  formatCountdown,
} from "../lib/handsFree";

interface HandsFreeOverlayProps {
  alarms: AlarmItem[];
  nowMs: number;
  activeMedia: ActiveMediaItem | null;
  mediaLoading: boolean;
  activeLink: QuickActionLink | null;
  wakeStatus: string | null;
  onStopMedia: () => void;
  onDismissLink: () => void;
  onDeleteAlarm: (id: string) => void;
  onSnoozeAlarm: (id: string) => void;
  onDismissAlarm: (id: string) => void;
  onDismissStatus: () => void;
  liveOpen?: boolean;
}

export function HandsFreeOverlay({
  alarms,
  nowMs,
  activeMedia,
  mediaLoading,
  activeLink,
  wakeStatus,
  onStopMedia,
  onDismissLink,
  onDeleteAlarm,
  onSnoozeAlarm,
  onDismissAlarm,
  onDismissStatus,
  liveOpen = false,
}: HandsFreeOverlayProps) {
  const ringingAlarms = alarms.filter((a) => a.ringing);
  const upcomingAlarms = alarms
    .filter((a) => !a.ringing)
    .sort((a, b) => a.triggerAt - b.triggerAt);

  if (
    ringingAlarms.length === 0 &&
    upcomingAlarms.length === 0 &&
    !activeMedia &&
    !mediaLoading &&
    !activeLink &&
    !wakeStatus
  ) {
    return null;
  }

  return (
    <>
      {/* Ringing Alarm Alert */}
      {ringingAlarms.length > 0 && (
        <div
          role="alertdialog"
          aria-live="assertive"
          aria-label="Alarm ringing"
          className="fixed inset-x-4 top-20 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-sm z-50 rounded-3xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-2xl border border-sky-200 dark:border-sky-800 p-5"
        >
          {ringingAlarms.map((alarm) => (
            <div key={alarm.id} className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-sky-500 text-white flex items-center justify-center shrink-0 animate-pulse">
                  <AlarmClock className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <div className="font-display font-semibold text-base text-slate-900 dark:text-white truncate">
                    {alarm.label || "Alarm"}
                  </div>
                  <div className="text-sm text-sky-600 dark:text-sky-400 tabular-nums">
                    {formatAlarmTime(alarm.triggerAt)}
                  </div>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onSnoozeAlarm(alarm.id)}
                  className="flex-1 h-10 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-sm font-medium text-slate-800 dark:text-slate-100 transition cursor-pointer"
                >
                  Snooze 5m
                </button>
                <button
                  type="button"
                  onClick={() => onDismissAlarm(alarm.id)}
                  className="flex-1 h-10 rounded-full bg-sky-500 hover:bg-sky-600 text-sm font-medium text-white flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <BellOff className="w-4 h-4" />
                  <span>Stop</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Compact Upcoming Alarm Strip (only shown when alarms exist) */}
      {upcomingAlarms.length > 0 && (
        <div className="fixed left-4 top-18 sm:left-6 z-30 flex flex-wrap gap-2 max-w-[82vw] sm:max-w-sm">
          {upcomingAlarms.slice(0, 3).map((alarm) => (
            <div
              key={alarm.id}
              className="h-8 pl-2.5 pr-1 rounded-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-md shadow-sm border border-slate-200/70 dark:border-slate-800 flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-200"
            >
              <AlarmClock className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span className="font-medium tabular-nums">
                {alarm.label === "Timer" ? "Timer" : formatAlarmTime(alarm.triggerAt)}
              </span>
              <span className="text-slate-400 tabular-nums">
                · {formatCountdown(alarm.triggerAt - nowMs)}
              </span>
              <button
                type="button"
                onClick={() => onDeleteAlarm(alarm.id)}
                aria-label={`Cancel alarm for ${formatAlarmTime(alarm.triggerAt)}`}
                className="w-6 h-6 rounded-full hover:bg-slate-200/80 dark:hover:bg-slate-700 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Embedded YouTube / Spotify Player Card */}
      {(mediaLoading || activeMedia) && (
        <div className="fixed right-3 left-3 sm:left-auto sm:right-6 bottom-24 sm:w-[380px] z-40 rounded-3xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200/60 dark:border-slate-800 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {mediaLoading ? (
                <Loader2 className="w-4 h-4 animate-spin text-sky-500 shrink-0" />
              ) : activeMedia?.provider === "spotify" ? (
                <Music2 className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <Play className="w-4 h-4 text-red-500 fill-current shrink-0" />
              )}
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                {mediaLoading
                  ? "Finding track..."
                  : activeMedia?.title || "Now Playing"}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {activeMedia && (
                <a
                  href={activeMedia.webUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={
                    activeMedia.provider === "spotify"
                      ? "Open in Spotify"
                      : "Open in YouTube"
                  }
                  aria-label={
                    activeMedia.provider === "spotify"
                      ? "Open in Spotify"
                      : "Open in YouTube"
                  }
                  className="w-7 h-7 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-100"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={onStopMedia}
                aria-label="Close media player"
                className="w-7 h-7 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {mediaLoading ? (
            <div className="h-28 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
              <span>Loading playback...</span>
            </div>
          ) : activeMedia?.embedUrl ? (
            activeMedia.provider === "youtube" ? (
              <div className="aspect-video w-full bg-black">
                <iframe
                  title={activeMedia.title}
                  src={activeMedia.embedUrl}
                  allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                  allowFullScreen
                  className="w-full h-full border-0"
                />
              </div>
            ) : (
              <div className="w-full bg-slate-950">
                <iframe
                  title={activeMedia.title}
                  src={activeMedia.embedUrl}
                  allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                  loading="lazy"
                  className="w-full h-[152px] border-0"
                />
              </div>
            )
          ) : activeMedia ? (
            <div className="p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {activeMedia.provider === "spotify" ? "Spotify" : "YouTube"}
                </div>
                <div className="text-sm font-medium text-slate-800 dark:text-slate-100 truncate">
                  {activeMedia.query}
                </div>
              </div>
              <a
                href={activeMedia.webUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`h-9 px-4 rounded-full text-xs font-medium text-white flex items-center gap-1.5 shrink-0 ${
                  activeMedia.provider === "spotify"
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-red-600 hover:bg-red-700"
                }`}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open</span>
              </a>
            </div>
          ) : null}
        </div>
      )}

      {/* Quick App / Call Action Card */}
      {activeLink && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 z-50 w-[90vw] max-w-xs rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-xl border border-slate-200/80 dark:border-slate-800 p-3 flex items-center justify-between gap-2.5 ${
            liveOpen ? "top-20" : "bottom-36"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              {activeLink.url.startsWith("tel:") ? (
                <Phone className="w-4 h-4" />
              ) : (
                <ExternalLink className="w-4 h-4" />
              )}
            </div>
            <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
              {activeLink.label}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <a
              href={activeLink.url}
              target={activeLink.url.startsWith("tel:") ? undefined : "_blank"}
              rel={activeLink.url.startsWith("tel:") ? undefined : "noopener noreferrer"}
              onClick={onDismissLink}
              className="h-8 px-3.5 rounded-full bg-sky-500 hover:bg-sky-600 text-white text-xs font-medium flex items-center justify-center transition"
            >
              {activeLink.url.startsWith("tel:") ? "Call" : "Open"}
            </a>
            <button
              type="button"
              onClick={onDismissLink}
              aria-label="Close quick action"
              className="w-7 h-7 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Brief Floating Feedback for Hands-Free Commands */}
      {wakeStatus && (
        <div
          role="status"
          className="fixed left-1/2 -translate-x-1/2 bottom-24 z-50 max-w-[90vw] sm:max-w-md px-4 py-2 rounded-full bg-slate-900/95 dark:bg-white/95 text-white dark:text-slate-900 text-xs font-medium shadow-lg flex items-center gap-2"
        >
          <span className="truncate">{wakeStatus}</span>
          <button
            type="button"
            onClick={onDismissStatus}
            aria-label="Dismiss notification"
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </>
  );
}
