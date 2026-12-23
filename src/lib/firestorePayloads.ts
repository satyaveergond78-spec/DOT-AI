import { Conversation } from "../types";

export type AuthProviderKind = "google.com" | "phone" | "facebook.com" | "other";

export interface MinimalUserInfo {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  photoURL?: string | null;
  providerData?: Array<{ providerId?: string | null }>;
}

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 128) || "id_fallback";
}

export function isValidFirestoreId(id: string): boolean {
  return typeof id === "string" && id.length >= 1 && id.length <= 128 && ID_PATTERN.test(id);
}

export function normalizeProvider(user: MinimalUserInfo): AuthProviderKind {
  const primary = user.providerData?.[0]?.providerId;
  if (primary === "google.com" || primary === "phone" || primary === "facebook.com") {
    return primary;
  }
  if (user.phoneNumber && !user.email) return "phone";
  return "other";
}

function clampString(value: string, maxLen: number): string {
  return value.length <= maxLen ? value : value.slice(0, maxLen);
}

export function buildUserProfileMutableFields(user: MinimalUserInfo): Record<string, string> {
  const displayNameSource =
    user.displayName?.trim() ||
    user.email?.split("@")[0]?.trim() ||
    user.phoneNumber?.trim() ||
    "DOT AI User";

  const fields: Record<string, string> = {
    displayName: clampString(displayNameSource, 100),
    provider: normalizeProvider(user),
  };

  if (user.email) {
    fields.email = clampString(user.email, 150);
  }
  if (user.phoneNumber) {
    fields.phoneNumber = clampString(user.phoneNumber, 30);
  }
  if (user.photoURL) {
    fields.photoURL = clampString(user.photoURL, 500);
  }

  return fields;
}

export function buildUserProfileCreateFields(
  user: MinimalUserInfo,
  safeUid: string
): Record<string, string> {
  return {
    uid: safeUid,
    ...buildUserProfileMutableFields(user),
  };
}

export function buildConversationMutableFields(conv: Conversation): {
  title: string;
  pinned: boolean;
  messageCount: number;
  lastPreview: string;
} {
  const lastMsg = conv.messages[conv.messages.length - 1];
  const lastPreview = clampString(
    (lastMsg?.content || "").replace(/\s+/g, " ").trim(),
    200
  );
  const title = clampString((conv.title || "Untitled chat").trim(), 80) || "Untitled chat";

  return {
    title,
    pinned: Boolean(conv.pinned),
    messageCount: Math.max(0, Math.min(Math.floor(conv.messages.length), 10000)),
    lastPreview,
  };
}

export function buildMessageMutableFields(msg: {
  content: string;
  modelLabel?: string;
}): Record<string, string> {
  const fields: Record<string, string> = {
    content: clampString(msg.content, 20000),
  };
  if (msg.modelLabel) {
    fields.modelLabel = clampString(msg.modelLabel, 40);
  }
  return fields;
}

const ALLOWED_PROFILE_KEYS = new Set([
  "uid",
  "displayName",
  "email",
  "phoneNumber",
  "photoURL",
  "provider",
  "createdAt",
  "updatedAt",
]);

const ALLOWED_PROFILE_UPDATE_KEYS = new Set([
  "displayName",
  "email",
  "phoneNumber",
  "photoURL",
  "provider",
  "updatedAt",
]);

const VALID_PROVIDERS = new Set(["google.com", "phone", "facebook.com", "other"]);

export function matchesUserProfileCreateRule(
  data: Record<string, unknown>,
  userId: string
): boolean {
  const keys = Object.keys(data);
  const required = ["uid", "displayName", "provider", "createdAt", "updatedAt"];
  if (!required.every((k) => k in data)) return false;
  if (!keys.every((k) => ALLOWED_PROFILE_KEYS.has(k))) return false;
  if (typeof data.uid !== "string" || data.uid !== userId || !isValidFirestoreId(data.uid)) {
    return false;
  }
  if (typeof data.displayName !== "string" || data.displayName.length > 100) return false;
  if (typeof data.provider !== "string" || !VALID_PROVIDERS.has(data.provider)) return false;
  if ("email" in data && (typeof data.email !== "string" || data.email.length > 150)) return false;
  if (
    "phoneNumber" in data &&
    (typeof data.phoneNumber !== "string" || data.phoneNumber.length > 30)
  ) {
    return false;
  }
  if ("photoURL" in data && (typeof data.photoURL !== "string" || data.photoURL.length > 500)) {
    return false;
  }
  return true;
}

export function matchesUserProfileUpdateKeysRule(updatePayload: Record<string, unknown>): boolean {
  return Object.keys(updatePayload).every((k) => ALLOWED_PROFILE_UPDATE_KEYS.has(k));
}

const ALLOWED_CONVERSATION_KEYS = new Set([
  "ownerId",
  "title",
  "pinned",
  "messageCount",
  "lastPreview",
  "createdAt",
  "updatedAt",
]);

const ALLOWED_CONVERSATION_UPDATE_KEYS = new Set([
  "title",
  "pinned",
  "messageCount",
  "lastPreview",
  "updatedAt",
]);

export function matchesConversationCreateRule(
  data: Record<string, unknown>,
  userId: string
): boolean {
  const keys = Object.keys(data);
  const required = ["ownerId", "title", "pinned", "messageCount", "lastPreview", "createdAt", "updatedAt"];
  if (!required.every((k) => k in data)) return false;
  if (!keys.every((k) => ALLOWED_CONVERSATION_KEYS.has(k))) return false;
  if (typeof data.ownerId !== "string" || data.ownerId !== userId || !isValidFirestoreId(data.ownerId)) {
    return false;
  }
  if (typeof data.title !== "string" || data.title.length < 1 || data.title.length > 80) return false;
  if (typeof data.pinned !== "boolean") return false;
  if (
    typeof data.messageCount !== "number" ||
    !Number.isInteger(data.messageCount) ||
    data.messageCount < 0 ||
    data.messageCount > 10000
  ) {
    return false;
  }
  if (typeof data.lastPreview !== "string" || data.lastPreview.length > 200) return false;
  return true;
}

export function matchesConversationUpdateKeysRule(updatePayload: Record<string, unknown>): boolean {
  return Object.keys(updatePayload).every((k) => ALLOWED_CONVERSATION_UPDATE_KEYS.has(k));
}
