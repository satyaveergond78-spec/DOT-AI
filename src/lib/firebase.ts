import { initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  FacebookAuthProvider,
  User,
} from "firebase/auth";
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";
import { ChatMessage, Conversation } from "../types";
import {
  sanitizeId,
  buildUserProfileCreateFields,
  buildUserProfileMutableFields,
  buildConversationMutableFields,
  buildMessageMutableFields,
} from "./firestorePayloads";

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export const facebookProvider = new FacebookAuthProvider();
facebookProvider.addScope("email");
facebookProvider.addScope("public_profile");

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup connection check
export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  const message = (error as { message?: unknown }).message;
  return (
    code === "permission-denied" ||
    (typeof message === "string" && message.includes("Missing or insufficient permissions"))
  );
}

function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  const message = (error as { message?: unknown }).message;
  return code === "not-found" || (typeof message === "string" && message.includes("No document to update"));
}

async function upsertWithServerFallback(
  ref: ReturnType<typeof doc>,
  path: string,
  createPayload: Record<string, unknown>,
  updatePayload: Record<string, unknown>
): Promise<void> {
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (snap.exists()) {
    try {
      await updateDoc(ref, updatePayload);
      return;
    } catch (updateError) {
      if (isNotFoundError(updateError)) {
        try {
          await setDoc(ref, createPayload);
          return;
        } catch (createAfterMissingError) {
          handleFirestoreError(createAfterMissingError, OperationType.CREATE, path);
        }
      }
      handleFirestoreError(updateError, OperationType.UPDATE, path);
    }
  }

  try {
    await setDoc(ref, createPayload);
  } catch (createError) {
    // Handle stale local cache where the doc already exists on the server
    // (Firestore evaluates setDoc on an existing doc as an update, rejecting changed createdAt)
    if (isPermissionDeniedError(createError)) {
      let serverSnap;
      try {
        serverSnap = await getDocFromServer(ref);
      } catch (readError) {
        handleFirestoreError(readError, OperationType.GET, path);
      }
      if (serverSnap.exists()) {
        try {
          await updateDoc(ref, updatePayload);
          return;
        } catch (retryUpdateError) {
          handleFirestoreError(retryUpdateError, OperationType.UPDATE, path);
        }
      }
    }
    handleFirestoreError(createError, OperationType.CREATE, path);
  }
}

export async function syncUserProfile(user: User): Promise<void> {
  const safeUid = sanitizeId(user.uid);
  const path = `users/${safeUid}`;
  const ref = doc(db, "users", safeUid);

  const mutableFields = buildUserProfileMutableFields(user);
  const createPayload = {
    ...buildUserProfileCreateFields(user, safeUid),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const updatePayload = {
    ...mutableFields,
    updatedAt: serverTimestamp(),
  };

  await upsertWithServerFallback(ref, path, createPayload, updatePayload);
}

export async function loadCloudConversations(userId: string): Promise<Conversation[]> {
  const safeUid = sanitizeId(userId);
  const convPath = `users/${safeUid}/conversations`;
  try {
    const q = query(
      collection(db, convPath),
      where("ownerId", "==", safeUid),
      orderBy("updatedAt", "desc"),
      limit(50)
    );
    const snap = await getDocs(q);
    const convs: Conversation[] = [];

    for (const d of snap.docs) {
      const data = d.data();
      const createdAtMs =
        data.createdAt && typeof data.createdAt.toMillis === "function"
          ? data.createdAt.toMillis()
          : Date.now();
      const updatedAtMs =
        data.updatedAt && typeof data.updatedAt.toMillis === "function"
          ? data.updatedAt.toMillis()
          : Date.now();

      convs.push({
        id: d.id,
        title: typeof data.title === "string" ? data.title : "Untitled chat",
        pinned: Boolean(data.pinned),
        messages: [],
        createdAt: createdAtMs,
        updatedAt: updatedAtMs,
      });
    }
    return convs;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, convPath);
  }
}

export async function loadCloudMessages(
  userId: string,
  convId: string
): Promise<ChatMessage[]> {
  const safeUid = sanitizeId(userId);
  const safeConvId = sanitizeId(convId);
  const msgPath = `users/${safeUid}/conversations/${safeConvId}/messages`;
  try {
    const q = query(
      collection(db, msgPath),
      where("ownerId", "==", safeUid),
      orderBy("createdAt", "asc"),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        role: data.role === "assistant" ? "assistant" : "user",
        content: typeof data.content === "string" ? data.content : "",
        modelLabel: typeof data.modelLabel === "string" ? data.modelLabel : undefined,
        createdAt:
          data.createdAt && typeof data.createdAt.toMillis === "function"
            ? data.createdAt.toMillis()
            : Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, msgPath);
  }
}

export async function upsertCloudConversation(
  userId: string,
  conv: Conversation
): Promise<void> {
  const safeUid = sanitizeId(userId);
  const safeConvId = sanitizeId(conv.id);
  const convRef = doc(db, "users", safeUid, "conversations", safeConvId);
  const convPath = `users/${safeUid}/conversations/${safeConvId}`;

  const convMutable = buildConversationMutableFields(conv);
  await upsertWithServerFallback(
    convRef,
    convPath,
    {
      ownerId: safeUid,
      ...convMutable,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    {
      ...convMutable,
      updatedAt: serverTimestamp(),
    }
  );

  // Persist the latest messages (skip empty/error placeholders & heavy binary blobs)
  const toSave = conv.messages.filter((m) => !m.error && m.content.trim().length > 0).slice(-4);
  for (const msg of toSave) {
    const safeMsgId = sanitizeId(msg.id);
    const msgRef = doc(db, "users", safeUid, "conversations", safeConvId, "messages", safeMsgId);
    const msgPath = `${convPath}/messages/${safeMsgId}`;
    const msgMutable = buildMessageMutableFields(msg);

    let msgSnap;
    try {
      msgSnap = await getDoc(msgRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, msgPath);
    }

    if (!msgSnap.exists()) {
      try {
        await setDoc(msgRef, {
          ownerId: safeUid,
          role: msg.role,
          ...msgMutable,
          createdAt: serverTimestamp(),
        });
      } catch (createError) {
        if (isPermissionDeniedError(createError)) {
          try {
            const serverSnap = await getDocFromServer(msgRef);
            if (serverSnap.exists()) {
              if (serverSnap.data().content !== msgMutable.content) {
                await updateDoc(msgRef, msgMutable);
              }
              continue;
            }
          } catch (retryError) {
            handleFirestoreError(retryError, OperationType.UPDATE, msgPath);
          }
        }
        handleFirestoreError(createError, OperationType.CREATE, msgPath);
      }
    } else if (msgSnap.data().content !== msgMutable.content) {
      try {
        await updateDoc(msgRef, msgMutable);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, msgPath);
      }
    }
  }
}

export async function renameCloudConversation(
  userId: string,
  convId: string,
  title: string
): Promise<void> {
  const safeUid = sanitizeId(userId);
  const safeConvId = sanitizeId(convId);
  const convPath = `users/${safeUid}/conversations/${safeConvId}`;
  try {
    await updateDoc(doc(db, "users", safeUid, "conversations", safeConvId), {
      title: title.trim().slice(0, 80) || "Untitled chat",
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, convPath);
  }
}

export async function togglePinCloudConversation(
  userId: string,
  convId: string,
  pinned: boolean
): Promise<void> {
  const safeUid = sanitizeId(userId);
  const safeConvId = sanitizeId(convId);
  const convPath = `users/${safeUid}/conversations/${safeConvId}`;
  try {
    await updateDoc(doc(db, "users", safeUid, "conversations", safeConvId), {
      pinned,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, convPath);
  }
}

export async function deleteCloudConversation(
  userId: string,
  convId: string
): Promise<void> {
  const safeUid = sanitizeId(userId);
  const safeConvId = sanitizeId(convId);
  const convPath = `users/${safeUid}/conversations/${safeConvId}`;
  try {
    const msgSnap = await getDocs(
      query(
        collection(db, `${convPath}/messages`),
        where("ownerId", "==", safeUid),
        limit(100)
      )
    );
    const batch = writeBatch(db);
    msgSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, "users", safeUid, "conversations", safeConvId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, convPath);
  }
}

export async function clearAllCloudConversations(userId: string): Promise<void> {
  const safeUid = sanitizeId(userId);
  const convPath = `users/${safeUid}/conversations`;
  try {
    const snap = await getDocs(
      query(collection(db, convPath), where("ownerId", "==", safeUid), limit(50))
    );
    for (const d of snap.docs) {
      await deleteCloudConversation(safeUid, d.id);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, convPath);
  }
}

export function deleteDocRef(path: string): Promise<void> {
  return deleteDoc(doc(db, path));
}
