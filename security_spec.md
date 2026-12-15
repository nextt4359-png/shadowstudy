# Firestore Security Specification

## 1. Data Invariants
1. **Admin-Only Mutations**: Only verified Admin users (`request.auth != null && request.auth.token.email_verified == true` and either `request.auth.token.email == 'nextt4359@gmail.com'` or an existing `/admins/$(request.auth.uid)` record) may create, update, or delete `portal_settings`, `portal_apps`, `portal_notifications`, `portal_backups`, `pw_batches`, `pw_subjects`, `pw_chapters`, `pw_contents`, `verification_settings`, `verification_batches`, `verification_credentials`, and `verification_verifier`.
2. **Public Read-Only Storefront & Non-Secret Settings**: Unauthenticated students and visitors may read (`get`, `list`) `portal_settings` (`main`), `portal_apps`, `portal_notifications`, `pw_batches`, `pw_subjects`, `pw_chapters`, `pw_contents`, `verification_settings` (`main`), and `verification_batches`, which contain zero PII or credentials.
3. **Strict Credential, PII & Verifier Isolation**:
   - `admins`, `portal_backups`, and `verification_credentials` (student names + hashes) are strictly admin-only (`isAdmin()`).
   - `verification_verifier` (keyed by irreversible SHA-256 digest of `nameLower::batchId`) strictly disables `list` (`allow list: if false`) to prevent enumeration and permits single-document `get` only with a valid ID.
   - `verification_logs` permits write-once `create` with strict schema/timestamp validation and zero PII, while restricting `get`, `list`, and `delete` strictly to `isAdmin()`.
4. **Schema & Size Boundaries**: Every string field has strict `.size()` bounds matching `firebase-blueprint.json` (including PW CMS optional fields `published`, `lectureNumber`, `description`, `notesUrl`, `notesTitle`, `locked`, and bounded thumbnail URLs/data URIs), every document ID matches `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), and shadow/ghost fields are blocked via `keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update.
5. **Temporal Integrity & Immutability**: `createdAt == request.time` on create; `createdAt`, `id`, `batchId`, and `subjectId` are immutable on update; `updatedAt == request.time` on every update.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. Unauthenticated write to `/portal_settings/main` or `/verification_settings/main`.
2. Signed-in non-admin user updating `/portal_apps/next-topper` or `/verification_batches/{id}` or `/pw_contents/{id}`.
3. Admin email spoofing where `request.auth.token.email == 'nextt4359@gmail.com'` but `email_verified == false`.
4. Shadow field injection (`{ ..., "isAdmin": true }`) on `/portal_apps/{appId}` or `/pw_chapters/{id}` create.
5. Ghost field injection on `/portal_settings/main`, `/verification_settings/main`, or `/pw_contents/{id}` update (`affectedKeys()` violation).
6. ID poisoning on `/pw_batches/../../evil` or 500-char document ID (`isValidId()` check).
7. Oversized `durationMinutes` (`< 1` or `> 43200`) on `/verification_settings/main`, oversized `studentName` (> 120 chars), or oversized `description` (> 2000 chars) on `/pw_contents/{id}`.
8. Wrong type (`orderIndex: "first"` or `locked: "yes"` instead of `number`/`bool`) on `/pw_chapters/{id}` or `/pw_contents/{id}`.
9. Spoofed client timestamp (`createdAt` != `request.time`) on `/verification_credentials/{id}` or `/verification_logs/{id}` create.
10. Modifying immutable `createdAt`, `batchId`, or `id` on `/pw_chapters/{id}` or `/verification_credentials/{id}` update.
11. Non-admin reading or listing `/portal_backups`, `/admins`, `/verification_credentials`, `/verification_logs`, or listing `/verification_verifier`.
12. Self-elevation: non-admin creating `/admins/{ownUid}` to grant themselves admin role.

