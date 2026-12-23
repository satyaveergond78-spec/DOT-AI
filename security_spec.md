# DOT AI Firestore Security Specification

## 1. Data Invariants
- A `UserProfile` at `/users/{userId}` can only be read, created, or updated by `request.auth.uid == userId` (strict PII isolation for email and phoneNumber).
- A `Conversation` at `/users/{userId}/conversations/{convId}` can only exist with `ownerId == userId == request.auth.uid`.
- A `ChatMessage` at `/users/{userId}/conversations/{convId}/messages/{messageId}` must belong to an existing parent `Conversation` owned by `request.auth.uid` (Master Gate).
- All timestamps (`createdAt`, `updatedAt`) must equal `request.time`; `createdAt`, `uid`, and `ownerId` are immutable on update.
- All document IDs must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.

## 2. Adversarial Payloads ("Dirty Dozen")
1. **Unauthenticated profile read**: `GET /users/alice` with `auth == null` -> `PERMISSION_DENIED`.
2. **Cross-user PII leak**: `GET /users/alice` as `bob` -> `PERMISSION_DENIED`.
3. **UID spoofing on create**: `CREATE /users/bob` with `{ uid: "alice", ... }` -> `PERMISSION_DENIED`.
4. **Shadow/ghost field injection on profile**: `CREATE /users/alice` with extra `{ isAdmin: true }` -> `PERMISSION_DENIED`.
5. **Cross-user conversation listing**: `LIST /users/alice/conversations` as `bob` -> `PERMISSION_DENIED`.
6. **Spoofed ownerId on conversation create**: `CREATE /users/alice/conversations/c1` with `{ ownerId: "bob" }` -> `PERMISSION_DENIED`.
7. **Immutable field mutation**: `UPDATE /users/alice/conversations/c1` changing `ownerId` or `createdAt` -> `PERMISSION_DENIED`.
8. **Fake client timestamp**: `CREATE /users/alice/conversations/c1` with `createdAt: "2020-01-01"` -> `PERMISSION_DENIED`.
9. **Oversized conversation title**: `UPDATE /users/alice/conversations/c1` with 200-char `title` -> `PERMISSION_DENIED`.
10. **Junk document ID**: `CREATE /users/alice/conversations/invalid$id!` -> `PERMISSION_DENIED`.
11. **Orphaned message without parent conversation**: `CREATE /users/alice/conversations/missing/messages/m1` -> `PERMISSION_DENIED`.
12. **Invalid message role**: `CREATE /users/alice/conversations/c1/messages/m1` with `role: "system"` -> `PERMISSION_DENIED`.
