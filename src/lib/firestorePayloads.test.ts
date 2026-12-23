import test from "node:test";
import assert from "node:assert/strict";
import {
  sanitizeId,
  isValidFirestoreId,
  normalizeProvider,
  buildUserProfileCreateFields,
  buildUserProfileMutableFields,
  buildConversationMutableFields,
  buildMessageMutableFields,
  matchesUserProfileCreateRule,
  matchesUserProfileUpdateKeysRule,
  matchesConversationCreateRule,
  matchesConversationUpdateKeysRule,
} from "./firestorePayloads";

test("sanitizeId produces valid Firestore IDs matching rules regex", () => {
  const uid = "nDSKoy38LvZbjZT12wrMYBJUSKF2";
  assert.equal(sanitizeId(uid), uid);
  assert.equal(isValidFirestoreId(uid), true);

  const dirty = "bad$id! with spaces/and:colons";
  const cleaned = sanitizeId(dirty);
  assert.equal(isValidFirestoreId(cleaned), true);
  assert.equal(isValidFirestoreId(dirty), false);
});

test("buildUserProfileCreateFields matches create rule schema", () => {
  const user = {
    uid: "nDSKoy38LvZbjZT12wrMYBJUSKF2",
    displayName: "Satyaveer Gond",
    email: "satyaveergond78@gmail.com",
    photoURL: "https://lh3.googleusercontent.com/a/example",
    providerData: [{ providerId: "google.com" }],
  };
  const safeUid = sanitizeId(user.uid);
  const createPayload = {
    ...buildUserProfileCreateFields(user, safeUid),
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  assert.equal(matchesUserProfileCreateRule(createPayload, safeUid), true);
  assert.equal(normalizeProvider(user), "google.com");
});

test("buildUserProfileMutableFields omits immutable fields for updateDoc", () => {
  const user = {
    uid: "nDSKoy38LvZbjZT12wrMYBJUSKF2",
    displayName: null,
    email: "satyaveergond78@gmail.com",
    phoneNumber: null,
    photoURL: "https://example.com/" + "a".repeat(600),
    providerData: [{ providerId: "google.com" }],
  };
  const updatePayload: Record<string, unknown> = {
    ...buildUserProfileMutableFields(user),
    updatedAt: new Date(),
  };

  assert.equal("uid" in updatePayload, false);
  assert.equal("createdAt" in updatePayload, false);
  assert.equal("phoneNumber" in updatePayload, false);
  assert.equal(updatePayload.displayName, "satyaveergond78");
  assert.equal((updatePayload.photoURL as string).length, 500);
  assert.equal(matchesUserProfileUpdateKeysRule(updatePayload), true);
});

test("conversation and message mutable fields respect rules boundaries", () => {
  const convFields = buildConversationMutableFields({
    id: "c1",
    title: "   " + "T".repeat(120),
    pinned: true,
    createdAt: 1,
    updatedAt: 2,
    messages: [
      {
        id: "m1",
        role: "user",
        content: "hello   \n  world   " + "x".repeat(300),
        createdAt: 1,
      },
    ],
  });
  assert.equal(convFields.title.length, 80);
  assert.equal(convFields.lastPreview.length, 200);
  assert.equal(convFields.messageCount, 1);

  const msgFields = buildMessageMutableFields({
    content: "m".repeat(25000),
    modelLabel: "l".repeat(60),
  });
  assert.equal(msgFields.content.length, 20000);
  assert.equal(msgFields.modelLabel.length, 40);

  const safeUid = "nDSKoy38LvZbjZT12wrMYBJUSKF2";
  assert.equal(
    matchesConversationCreateRule(
      {
        ownerId: safeUid,
        ...convFields,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      safeUid
    ),
    true
  );
  assert.equal(
    matchesConversationUpdateKeysRule({ ...convFields, updatedAt: new Date() }),
    true
  );
  assert.equal(
    matchesConversationUpdateKeysRule({ title: "Renamed", updatedAt: new Date() }),
    true
  );
  assert.equal(
    matchesConversationUpdateKeysRule({ pinned: true, updatedAt: new Date() }),
    true
  );
  assert.equal(
    matchesConversationUpdateKeysRule({ ownerId: safeUid, updatedAt: new Date() }),
    false
  );
});
