import { useState, useMemo, useRef, useEffect } from "react";
import {
  MessageSquarePlus,
  Search,
  Trash2,
  X,
  Sun,
  Moon,
  Volume2,
  MessageSquare,
  Info,
  Pencil,
  Pin,
  PinOff,
  Check,
  LogIn,
  LogOut,
  User as UserIcon,
} from "lucide-react";
import type { User } from "firebase/auth";
import { Conversation, VoiceName, VOICE_OPTIONS } from "../types";
import { RobotMascot } from "./RobotMascot";

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  conversations: Conversation[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
  darkMode: boolean;
  onToggleDark: () => void;
  voice: VoiceName;
  onChangeVoice: (voice: VoiceName) => void;
  onOpenAbout: () => void;
  user: User | null;
  onOpenAuth: () => void;
  onSignOut: () => void;
}

export function Sidebar({
  open,
  onClose,
  conversations,
  activeId,
  onSelect,
  onNewChat,
  onRename,
  onTogglePin,
  onDelete,
  onClearAll,
  darkMode,
  onToggleDark,
  voice,
  onChangeVoice,
  onOpenAbout,
  user,
  onOpenAuth,
  onSignOut,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const editInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? conversations.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.messages.some((m) => m.content.toLowerCase().includes(q))
        )
      : conversations;

    return [...list].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }, [conversations, query]);

  const startRename = (conv: Conversation) => {
    setEditingId(conv.id);
    setEditingTitle(conv.title || "");
  };

  const commitRename = () => {
    if (editingId) {
      const cleaned = editingTitle.trim();
      if (cleaned) {
        onRename(editingId, cleaned.slice(0, 64));
      }
    }
    setEditingId(null);
    setEditingTitle("");
  };

  const formatTime = (ts: number) => {
    const diff = Date.now() - ts;
    const min = Math.floor(diff / 60000);
    if (min < 1) return "Just now";
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const days = Math.floor(hr / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(ts).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  };

  return (
    <>
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-slate-900/25 dark:bg-black/50 backdrop-blur-[2px] transition-opacity duration-200 ${
          open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
      />

      {/* Slide-out Drawer */}
      <aside
        aria-label="Chat history"
        className={`fixed top-0 left-0 bottom-0 z-50 w-[308px] max-w-[86vw] flex flex-col bg-white/95 dark:bg-slate-950/95 backdrop-blur-xl border-r border-slate-200/70 dark:border-slate-800/80 shadow-2xl shadow-sky-900/10 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between px-4 pt-4 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <RobotMascot size="xs" />
            <span className="font-display font-semibold text-base tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              DOT AI
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            aria-label="Close sidebar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* New Chat Button */}
        <div className="px-4 pb-3">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onClose();
            }}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/60 dark:hover:bg-sky-900/60 text-sky-900 dark:text-sky-100 font-medium text-sm flex items-center gap-2.5 transition-colors cursor-pointer"
          >
            <MessageSquarePlus className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>New chat</span>
          </button>
        </div>

        {/* Search Input */}
        <div className="px-4 pb-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats"
              className="w-full h-10 pl-9 pr-3 rounded-xl bg-slate-100/80 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400/50 transition"
            />
          </div>
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto px-3 nova-scroll">
          <div className="px-2 py-1.5 text-xs font-medium text-slate-400 dark:text-slate-500 flex items-center justify-between">
            <span>Chats</span>
            {conversations.length > 0 &&
              (confirmClear ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClearAll();
                      setConfirmClear(false);
                    }}
                    className="text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                  >
                    Clear all
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="text-slate-500 hover:underline cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  Clear
                </button>
              ))}
          </div>

          {filtered.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-slate-400 dark:text-slate-500">
              {query ? "No matching chats." : "Your conversations appear here."}
            </div>
          ) : (
            <ul className="space-y-1 pb-4">
              {filtered.map((conv) => {
                const active = conv.id === activeId;
                const isEditing = editingId === conv.id;

                if (isEditing) {
                  return (
                    <li
                      key={conv.id}
                      className="px-2 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/50 flex items-center gap-1.5"
                    >
                      <input
                        ref={editInputRef}
                        type="text"
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitRename();
                          } else if (e.key === "Escape") {
                            setEditingId(null);
                          }
                        }}
                        onBlur={commitRename}
                        maxLength={64}
                        aria-label="Rename chat title"
                        className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400"
                      />
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          commitRename();
                        }}
                        aria-label="Save title"
                        className="w-8 h-8 rounded-lg bg-sky-500 text-white flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  );
                }

                return (
                  <li key={conv.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(conv.id);
                        onClose();
                      }}
                      className={`w-full text-left px-3 py-2.5 pr-20 rounded-xl transition-colors cursor-pointer flex items-start gap-2.5 min-h-[46px] ${
                        active
                          ? "bg-sky-100/80 dark:bg-sky-900/40 text-slate-900 dark:text-white"
                          : "hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-700 dark:text-slate-300"
                      }`}
                    >
                      {conv.pinned ? (
                        <Pin className="w-3.5 h-3.5 mt-1 shrink-0 text-sky-500" />
                      ) : (
                        <MessageSquare className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">
                          {conv.title || "Untitled chat"}
                        </div>
                        <div className="text-xs text-slate-400 dark:text-slate-500 tabular-nums mt-0.5">
                          {conv.pinned ? "Pinned · " : ""}
                          {formatTime(conv.updatedAt)}
                        </div>
                      </div>
                    </button>

                    <div className="opacity-80 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-0.5 transition">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          startRename(conv);
                        }}
                        aria-label={`Rename ${conv.title}`}
                        title="Rename"
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/60 transition cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePin(conv.id);
                        }}
                        aria-label={conv.pinned ? "Unpin chat" : "Pin chat"}
                        title={conv.pinned ? "Unpin" : "Pin"}
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-950/60 transition cursor-pointer"
                      >
                        {conv.pinned ? (
                          <PinOff className="w-3.5 h-3.5" />
                        ) : (
                          <Pin className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDelete(conv.id);
                        }}
                        aria-label={`Delete ${conv.title}`}
                        title="Delete"
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer Account & Preferences */}
        <div className="p-4 border-t border-slate-200/70 dark:border-slate-800/80 space-y-2.5">
          {user ? (
            <div className="p-2.5 rounded-2xl bg-slate-100/80 dark:bg-slate-900 flex items-center gap-2.5">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || "User avatar"}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-full object-cover shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-sky-100 dark:bg-sky-900/60 text-sky-600 dark:text-sky-300 flex items-center justify-center shrink-0">
                  <UserIcon className="w-4 h-4" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {user.displayName || user.email?.split("@")[0] || user.phoneNumber || "Signed in"}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {user.email || user.phoneNumber || "Synced account"}
                </div>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                aria-label="Sign out"
                title="Sign out"
                className="w-8 h-8 rounded-full hover:bg-white dark:hover:bg-slate-800 flex items-center justify-center text-slate-500 hover:text-red-500 transition cursor-pointer shrink-0"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAuth();
              }}
              className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-sm font-medium flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>Sign in</span>
            </button>
          )}

          <div>
            <label
              htmlFor="voice-select"
              className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Voice</span>
            </label>
            <select
              id="voice-select"
              value={voice}
              onChange={(e) => onChangeVoice(e.target.value as VoiceName)}
              className="w-full h-10 px-3 rounded-xl bg-slate-100/80 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-400/50 cursor-pointer"
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label} — {v.tone}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onToggleDark}
            className="w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              {darkMode ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-sky-600" />
              )}
              <span>{darkMode ? "Light mode" : "Dark mode"}</span>
            </span>
            <span className="text-xs text-slate-400">
              {darkMode ? "On" : "Off"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenAbout();
            }}
            className="w-full min-h-[40px] px-3 py-1.5 rounded-xl flex items-center gap-2.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors cursor-pointer"
          >
            <Info className="w-3.5 h-3.5" />
            <span>About DOT AI</span>
          </button>
        </div>
      </aside>
    </>
  );
}
