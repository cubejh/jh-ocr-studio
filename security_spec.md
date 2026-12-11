# Firestore Security Specification

## 1. Data Invariants
1. **User Isolation**: Every document in `userSettings/{userId}` and `userSecrets/{userId}` MUST have `userId == request.auth.uid` and `ownerId == request.auth.uid`. No user may read, list, create, update, or delete another user's settings or encrypted API key vault.
2. **Prompt Ownership**: Every document in `customPrompts/{promptId}` MUST belong strictly to `ownerId == request.auth.uid`. List queries MUST evaluate `resource.data.ownerId == request.auth.uid`.
3. **Verified Identity**: All read and write operations require an authenticated user with `request.auth.token.email_verified == true`.
4. **No PII & No Plaintext Secrets Storage**: User profile PII (email, phone, address) and plaintext API keys are never written to Firestore. `userSecrets/{userId}` ONLY accepts client-side AES-256-GCM encrypted payloads (`ciphertext`, `iv`, `salt`, `kdfIterations >= 100000`, `version == 1`).
5. **Immutable Audit Fields**: `ownerId` and `createdAt` cannot be modified after creation. `createdAt` (on create) and `updatedAt` (on create and update) MUST equal `request.time`.
6. **Strict Schema & Bounds**: Every string field enforces strict `.size()` bounds matching `firebase-blueprint.json`; no undocumented/shadow fields are permitted.
7. **Zero Host API Key Usage**: The application never reads or falls back to any server/developer `GEMINI_API_KEY`. All Gemini requests originate directly from the user's browser using the user's own API key.

## 2. The "Dirty Dozen" Attack Payloads (All MUST Return PERMISSION_DENIED)
1. **Unauthenticated Read** (`userSettings/uid1`): `auth = null` -> DENIED.
2. **Unverified Email Write** (`userSettings/uid1`): `auth.token.email_verified = false` -> DENIED.
3. **Cross-User Settings Read** (`userSettings/victimUid` as `attackerUid`): DENIED.
4. **Identity Spoofing on Create** (`customPrompts/p1` with `ownerId: "victimUid"` as `attackerUid`): DENIED.
5. **Shadow Field Injection** (`userSettings/uid1` create with extra field `isAdmin: true`): DENIED by `hasOnly`.
6. **ID Poisoning** (`customPrompts/bad$id..with..chars` or >128 chars): DENIED by `isValidId`.
7. **Oversized Payload / Denial of Wallet** (`customPrompts/p1` with 10KB `content`): DENIED by `content.size() <= 4000`.
8. **Invalid Hex Color Pattern** (`userSettings/uid1` with `defaultFontColor: "red"`): DENIED by regex `^#[0-9A-Fa-f]{6}$`.
9. **Immutable Field Tampering** (`customPrompts/p1` update changing `ownerId` or `createdAt`): DENIED by `affectedKeys().hasOnly` + immutability check.
10. **Client Timestamp Forgery** (`customPrompts/p1` create with `createdAt` != `request.time`): DENIED by temporal integrity check.
11. **Invalid Enum Category** (`customPrompts/p1` with `category: "admin_override"`): DENIED by `in ['append', 'full', 'quick']`.
12. **Blanket Collection Listing** (`userSettings` or `userSecrets` list query, or `customPrompts` list without `ownerId == uid`): DENIED (`userSettings` and `userSecrets` deny all `list`; `customPrompts` enforces `resource.data.ownerId == request.auth.uid`).
13. **Cross-User Vault Access** (`userSecrets/victimUid` get/update/delete as `attackerUid`): DENIED by `isOwner(userId)`.
14. **Weak KDF Downgrade** (`userSecrets/uid1` create/update with `kdfIterations: 1000`): DENIED by `kdfIterations >= 100000`.
15. **Plaintext Field Injection on Vault** (`userSecrets/uid1` with `apiKey: "AIza..."`): DENIED by `hasOnly`.
