# Phase 2 — Multi-user Foundation & Security Hardening — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server knows *who* is calling and what they may do (owner / trusted / user), every cloned voice belongs to one account, history audio is written only by the server and expires after 30 days, and the HTTP surface is hardened — with public sign-up still switched off until credits exist (Phase 3).

**Architecture:** Roles are resolved on the server from env allowlists (+ a `PUBLIC_SIGNUP` flag) and mirrored into a Firebase custom claim `vcRole`, so Firestore/Storage rules check uid + claim instead of an email. A server-only `voices/{voiceRef}` registry records ownership and is checked before every synthesis. `/api/tts/speak` saves the MP3 + record itself (Admin SDK) when asked; the browser no longer uploads to Storage. Rules files move into the repo and are deployed by a script.

**Tech Stack:** Node 24, Express 4, firebase-admin (Auth custom claims, Firestore, Storage), React client, Firebase Rules REST API via `gcloud auth print-access-token`, `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-12-14-voxcraft-public-launch-design.md` — this plan covers §5.1, §5.6, §5.9 items 1–4 and 6–8, §5.11 (history written by server, 5-voice cap, legacy voices → owner), and backlog BL-010…BL-017, BL-043 (TTL), BL-051, BL-053.

## Global Constraints

- No email addresses in code, tests, rules or docs. Owners = `OWNER_EMAILS`, trusted = `ALLOWED_EMAILS`; both empty → nobody signs in (fail closed). Tests use `@example.com`.
- `PUBLIC_SIGNUP` defaults to **false**. While false, a verified Google account outside the two lists gets `403 EMAIL_NOT_ALLOWED` (today's behavior).
- Role `user` (only when `PUBLIC_SIGNUP=true`) may sign in but every paid endpoint answers `402 {"code":"CREDITS_REQUIRED"}` until Phase 3 adds credits. Owner and trusted are free.
- Owner-only routes (`/api/auth/me` stays open to all signed-in roles; `/api/bot/history*`, `/api/bot/usage*`) require role `owner`.
- Voice cap: `VOICE_LIMIT_PER_USER` default **5** (cloned + designed together); role `owner` is exempt.
- History and bot audio retention: **30 days**, enforced by Firestore TTL + Storage lifecycle (works when Cloud Run is scaled to zero).
- JSON body limit **1 MB** by default; **35 MB** only on `/api/tts/transcribe` and `/api/voices/replicate`.
- Existing behavior for the owner must keep working end-to-end (studio, voice lab, history, bot, MCP) after rollout.
- `BOT_API_KEY` keeps acting as the (first) owner during the transition (spec §5.11).
- Node ≥ 24.12, npm, tests `src/**/*.test.ts`; every task: `npm test` + `npm run lint` green before commit.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Owner opens the app right after rollout** with a token issued before the `vcRole` claim existed → the app must refresh the token itself and Firestore reads must work without signing out. → Task 1 test (`/api/auth/me` returns `claimsUpdated: true` when the claim changes) + Task 6 live check.
2. **Voices cloned before this phase** (not in the registry) → owner can still use and see them; nobody else can. → Task 2 tests `unregistered custom voice is usable by owner only`.
3. **Dual-speaker request where only the secondary voice belongs to someone else** → 403, no Gemini call. → Task 2 test on `collectVoiceRefs` + route wiring.
4. **A random Google account signs in while `PUBLIC_SIGNUP=false`** → 403 at the server and no claim, so rules deny every Firestore/Storage read/write. → Task 1 test + Task 5 rules.
5. **Deleting a history item created by the server** → the browser can still delete its own Firestore doc and Storage object (rules allow owner-of-uid delete). → Task 5 rules + Task 6 live check.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/server/authGuard.ts` (modify) | `resolveRole()`, `parsePublicSignup()` |
| `src/server/roleClaims.ts` (new) | sync `vcRole` custom claim via Admin Auth |
| `src/server/voiceOwnership.ts` (new) | pure access rules: `collectVoiceRefs`, `checkVoiceAccess`, `voiceLimitFor` |
| `src/server/voiceRegistry.ts` (new) | Firestore `voices/{voiceRef}` CRUD (server-only) |
| `src/server/historyStore.ts` (new) | save server-written recordings (Storage MP3 + Firestore doc with `expiresAt`) |
| `src/server/httpHardening.ts` (new) | `bodyLimitFor(path)`, `securityHeaders` middleware |
| `server.ts` (modify) | gate uses roles; voice checks; speak saves history; voices list/delete; body limits; headers; trust proxy |
| `src/components/StudioView.tsx`, `src/App.tsx`, `src/utils/cloudSync.ts`, `src/utils/firebase.ts`, `src/components/VoiceLabView.tsx` (modify) | stop client uploads; use server `cloud` result; refresh token on claim change; delete voice |
| `firestore.rules` (rewrite), `storage.rules` (new) | uid + `vcRole` based, no emails, server-only collections |
| `scripts/deploy-rules.mjs`, `scripts/setup-retention.sh`, `scripts/migrate-voice-owners.mjs` (new) | ops |
| docs: manual (auth-security, voice-lab, history-sync, configuration), rules, backlog, changelog, `.env.example` | |

---

### Task 1: Roles, `vcRole` claim, sign-up gate

**Files:**
- Modify: `src/server/authGuard.ts`, `src/server/authGuard.test.ts`, `server.ts` (auth gate ~`:612-712`, `/api/auth/me`, owner-only checks in `/api/bot/history*` and `/api/bot/usage/reset`, `startServer()` call at the end), `src/App.tsx:~200` (after `/api/auth/me`)
- Create: `src/server/roleClaims.ts`, `src/server/roleClaims.test.ts`

**Interfaces:**
- Produces:
  - `type StudioRole = 'owner' | 'trusted' | 'user'`
  - `resolveRole(identity: VerifiedTokenIdentity, owners: Set<string>, trusted: Set<string>, publicSignup: boolean): StudioRole | null`
  - `parsePublicSignup(raw?: string): boolean` (true only for `"true"`/`"1"`)
  - `parseEmailList(raw?: string): Set<string>` (replaces the two-arg `parseAllowedEmails`; same parsing)
  - `syncRoleClaim(auth: { getUser(uid): Promise<{customClaims?: Record<string, unknown>}>; setCustomUserClaims(uid, claims): Promise<void> }, uid: string, role: StudioRole): Promise<boolean>` → true when it changed the claim
  - `res.locals.authUser = { uid: string; email: string; actor: 'user' | 'bot'; role: StudioRole }`
  - `/api/auth/me` → `{ uid, email, role, claimsUpdated: boolean }`

- [ ] **Step 1: Failing tests** in `authGuard.test.ts`:
  - `resolveRole gives owner for OWNER_EMAILS` (case-insensitive, `email_verified: true`)
  - `resolveRole gives trusted for ALLOWED_EMAILS`
  - `resolveRole returns null for strangers when public signup is off`
  - `resolveRole gives user for strangers when public signup is on`
  - `resolveRole returns null for unverified email even if listed`
  - `parsePublicSignup` → `true` for `"true"`, `"1"`; `false` for `undefined`, `""`, `"false"`, `"yes"`
  In `roleClaims.test.ts` with a fake auth object:
  - `syncRoleClaim sets vcRole and keeps other claims` → `setCustomUserClaims(uid, { other: 1, vcRole: 'owner' })`, returns `true`
  - `syncRoleClaim does nothing when vcRole already matches` → no set call, returns `false`
- [ ] **Step 2:** `npx tsx --test src/server/authGuard.test.ts src/server/roleClaims.test.ts` → FAIL (missing exports).
- [ ] **Step 3: Implement.** Replace `parseAllowedEmails` usages with `parseEmailList(OWNER_EMAILS)` / `parseEmailList(ALLOWED_EMAILS)` + `resolveRole`. Gate:
  - `null` → 403 `EMAIL_NOT_ALLOWED` (unchanged body).
  - role `user` on a paid endpoint → `402 {"code":"CREDITS_REQUIRED","error":"Credits are required for this feature."}`.
  - owner-only routes (`isOwnerOnlyRoute` minus `/auth/me`) with role ≠ `owner` → `403 {"code":"OWNER_ONLY"}`.
  - bot key path sets `role: 'owner'`.
  `/api/auth/me` calls `syncRoleClaim(getAdminAuth(), uid, role)` (errors → `claimsUpdated: false`, logged). Client (`App.tsx`): when the JSON has `claimsUpdated: true`, `await user.getIdToken(true)` before `loadCloudStudioState`.
  Startup: log one warning when both email lists are empty (BL-053); end of file `startServer().catch((err) => { console.error('[startup]', err); process.exit(1); })` (BL-051).
- [ ] **Step 4:** both test files PASS; `npm test`, `npm run lint` green.
- [ ] **Step 5: Commit** `feat(auth): owner/trusted/user roles, vcRole claim and PUBLIC_SIGNUP gate`

---

### Task 2: Voice ownership

**Files:**
- Create: `src/server/voiceOwnership.ts`, `src/server/voiceOwnership.test.ts`, `src/server/voiceRegistry.ts`
- Modify: `server.ts` (`/api/tts/speak`, `/api/tts/direct` n/a, `/api/voices`, `/api/voices/replicate`, `/api/voices/design`, new `DELETE /api/voices/:voiceRef`, bot service `synthesize` path), `src/server/botService.ts` deps untouched (check happens in `synthesizeForBot` caller), `src/components/VoiceLabView.tsx` (delete button calls the new endpoint)

**Interfaces:**
- Consumes: `StudioRole`, `res.locals.authUser` (Task 1); `isCustomVoiceId` from `src/server/ttsPayload.ts`
- Produces:
  - `interface VoiceRecord { voiceRef: string; ownerUid: string; kind: 'replicated' | 'designed'; displayName: string; createdAtMs: number; consentStoragePath?: string; deletedAtMs?: number }`
  - `collectVoiceRefs(payload: { voiceRef?: string; secondaryVoiceRef?: string; mode?: string }): string[]` (secondary only when `mode === 'dual'`)
  - `checkVoiceAccess(refs: string[], actor: { uid: string; role: StudioRole }, lookup: (ref: string) => Promise<VoiceRecord | null>): Promise<{ ok: true } | { ok: false; voiceRef: string }>`
  - `voiceLimitFor(role: StudioRole, env: NodeJS.ProcessEnv): number` (`Infinity` for owner, else `VOICE_LIMIT_PER_USER` or 5)
  - `voiceRegistry`: `getVoice(ref): Promise<VoiceRecord|null>`, `registerVoice(rec: VoiceRecord): Promise<void>`, `listVoicesOwnedBy(uid): Promise<VoiceRecord[]>` (excludes deleted), `markVoiceDeleted(ref): Promise<void>` — collection `voices`, doc id = voiceRef
  - `resolveBotOwnerUid(): Promise<string>` in `server.ts` (Admin `getUserByEmail(first OWNER_EMAILS)`, cached)

- [ ] **Step 1: Failing tests** (`voiceOwnership.test.ts`, lookup is a fake Map):
  - `prebuilt voices are usable by anyone` (`['Kore']`, role user → ok)
  - `registered custom voice is usable by its owner only` (`voice_a` owned by `u1`: `u1` ok; `u2` → `{ok:false, voiceRef:'voice_a'}`)
  - `unregistered custom voice is usable by owner only` (role owner ok; role trusted → denied)
  - `deleted voice is denied even to its owner`
  - `collectVoiceRefs includes secondary only in dual mode` → `['voice_a','voice_b']` for dual, `['voice_a']` for single
  - `dual request is denied when only the secondary voice is foreign`
  - `voiceLimitFor` → owner `Infinity`; trusted `5`; with `VOICE_LIMIT_PER_USER='2'` → `2`
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** pure module + registry (Admin Firestore, same database as `botArchiveStore` via `loadFirebaseServerConfig`; when `isCloudArchiveEnabled()` is false use an in-memory Map so local dev works). Wire:
  - before any synthesis in `/api/tts/speak` and `synthesizeForBot` (actor = `{ uid: await resolveBotOwnerUid(), role: 'owner' }`): `checkVoiceAccess` → `403 {"code":"VOICE_NOT_ALLOWED","voiceRef":…}` / thrown error for MCP.
  - `/api/voices`: owner → Gemini project voices that are unregistered or owned by them; others → only `listVoicesOwnedBy(uid)` intersected with Gemini's list.
  - replicate/design: before the Gemini call, if `listVoicesOwnedBy(uid).length >= voiceLimitFor(role)` → `409 {"code":"VOICE_LIMIT"}`; after success `registerVoice`. Replicate also stores the consent audio at Storage `consent/{uid}/{voiceRef}.wav` and sets `consentStoragePath`.
  - `DELETE /api/voices/:voiceRef`: owner of the voice (or role owner for unregistered) → Gemini `DELETE v1beta/voices/{ref}`, then `markVoiceDeleted`; consent file is kept (spec §5.12).
- [ ] **Step 4:** tests PASS; `npm test`, `npm run lint`.
- [ ] **Step 5: Commit** `feat(voices): per-account voice ownership, voice cap and delete`

---

### Task 3: History written by the server

**Files:**
- Create: `src/server/historyStore.ts`, `src/server/historyStore.test.ts`
- Modify: `server.ts` (`/api/tts/speak`), `src/shared/types.ts` (`SpeakRequestPayload`, `SpeakResponsePayload`), `src/components/StudioView.tsx:~827-886`, `src/App.tsx:726-765`, `src/utils/cloudSync.ts` (remove `uploadAndSaveCloudRecording`)

**Interfaces:**
- Produces:
  - `SpeakRequestPayload.saveToHistory?: { id: string; title: string; voiceName: string; secondaryVoiceName?: string; autoDirected: boolean }` and `type SaveToHistory = NonNullable<SpeakRequestPayload['saveToHistory']>` (both in `src/shared/types.ts`)
  - `SpeakResponsePayload.cloud?: { recordId: string; storagePath: string; audioUrl: string; fileSizeBytes: number; audioFormat: 'mp3'; expiresAtMs: number }`
  - `buildRecordingDoc(args: { uid: string; meta: SaveToHistory; payload: SpeakRequestPayload; durationSec: number; fileSizeBytes: number; storagePath: string; audioUrl: string; usage?: UsageCostSummary; nowMs: number }): Record<string, unknown>` — same fields `cloudSync.ts` writes today **plus** `expiresAt` (Date, now + 30 days) and `expiresAtMs`
  - `saveUserRecording(args: { uid: string; meta: SaveToHistory; payload: SpeakRequestPayload; wav: Buffer; durationSec: number; usage?: UsageCostSummary }): Promise<SpeakResponsePayload['cloud'] | null>` — MP3 via `encodeWavBytesToMp3`, Storage `users/{uid}/audio/{id}.mp3` with metadata `firebaseStorageDownloadTokens: <uuid>`, `audioUrl = https://firebasestorage.googleapis.com/v0/b/<bucket>/o/<encoded path>?alt=media&token=<uuid>`; returns `null` when cloud storage is unavailable

- [ ] **Step 1: Failing tests** (`historyStore.test.ts`, pure `buildRecordingDoc`):
  - `record doc expires 30 days after creation` (`expiresAtMs === nowMs + 30*86400000`, `expiresAt` is a Date of the same instant)
  - `record doc sanitizes id and clamps title to 160 and scriptText to 15000`
  - `record doc stores secondary voice only in dual mode`
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.** `/api/tts/speak`: after synthesis, when `saveToHistory` is present and actor is a user (not bot), call `saveUserRecording` and add `cloud` to the response (failure → no `cloud`, logged, response still 200). Client: StudioView sends `saveToHistory` only from the "สร้างและบันทึกเสียง" call (not previews) and copies `cloud` into the `HistoryRecord` (`storagePath`, `audioUrl`, `audioFormat`, `syncedToCloud: true`, `id = cloud.recordId`); `App.handleAudioGenerated` no longer uploads. `deleteCloudRecording` stays (rules allow own delete).
- [ ] **Step 4:** tests PASS; `npm test`, `npm run lint`; `npm run dev`, generate one clip as owner → history shows "เก็บไว้บน Cloud"; Storage object exists at `users/<uid>/audio/<id>.mp3`.
- [ ] **Step 5: Commit** `feat(history): server writes recordings with 30-day expiry; client stops uploading`

---

### Task 4: HTTP hardening

**Files:**
- Create: `src/server/httpHardening.ts`, `src/server/httpHardening.test.ts`
- Modify: `server.ts:~318-326` (replace global `express.json({ limit: '35mb' })` and header middleware)

**Interfaces:**
- Produces: `bodyLimitFor(path: string): '1mb' | '35mb'`; `securityHeaders: RequestHandler`

- [ ] **Step 1: Failing tests:**
  - `bodyLimitFor gives 35mb only to transcribe and replicate` (`/api/tts/transcribe`, `/api/voices/replicate` → `35mb`; `/api/tts/speak`, `/api/bot/speak`, `/mcp` → `1mb`)
  - `securityHeaders sets HSTS, frame denial, nosniff, referrer policy and report-only CSP` — fake res records headers: `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Content-Security-Policy-Report-Only` contains `frame-ancestors 'none'`, `https://*.googleapis.com`, `https://*.firebaseapp.com`, `blob:`
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.** `app.set('trust proxy', 1)`; JSON parser chosen per request from `bodyLimitFor(req.path)`. CSP stays **report-only** this phase (enforcing it is backlog — avoids breaking Firebase sign-in popup).
- [ ] **Step 4:** tests PASS; existing `processGuards` 413 test still passes; `npm test`, `npm run lint`.
- [ ] **Step 5: Commit** `feat(security): per-route body limits, security headers, trust proxy`

---

### Task 5: Rules in the repo + ops scripts

**Files:**
- Rewrite: `firestore.rules`
- Create: `storage.rules`, `scripts/deploy-rules.mjs`, `scripts/setup-retention.sh`, `scripts/migrate-voice-owners.mjs`

**Interfaces:**
- Rules helpers: `isMember() = request.auth != null && request.auth.token.email_verified == true && request.auth.token.vcRole in ['owner','trusted','user']`; `isSelf(userId) = isMember() && request.auth.uid == userId`.

- [ ] **Step 1: `firestore.rules`** — keep every existing validator function and per-collection shape check; replace each `isVerifiedOwner()` with `isSelf(userId)`; `recordings`: `create` **false** (server-only), `update` only `title`/`updatedAt` keys, `delete`/`get`/`list` own; collections `voices/**`, `botArchive/**` stay denied by the default-deny block. No email literal anywhere: `grep -n "@" firestore.rules storage.rules` → only `rules_version` lines/none.
- [ ] **Step 2: `storage.rules`** — `users/{userId}/audio/{file}`: `read, delete: if isSelf(userId)`; no `create/update` for clients; everything else denied (`bot-audio/`, `consent/` are server-only).
- [ ] **Step 3: `scripts/deploy-rules.mjs`** — reads both files, `POST projects/{p}/rulesets` then `PATCH` releases `cloud.firestore/<firestoreDatabaseId>` and `firebase.storage/<storageBucket>` (names from `firebase-applet-config.json`), token from `gcloud auth print-access-token`; prints the **previous** ruleset ids before switching. Options: `--dry-run` (validate via `projects/{p}:test`, syntax only, no release change); `--ruleset-firestore <id> --ruleset-storage <id>` (point releases back to existing rulesets = rollback). Verify: `node scripts/deploy-rules.mjs --dry-run` → "ok" for both files.
- [ ] **Step 4: `scripts/setup-retention.sh`** (idempotent): Firestore TTL policies on field `expiresAt` for collection groups `recordings` and `records` (`gcloud firestore fields ttls update expiresAt --collection-group=<group> --database=<db> --enable-ttl`); Storage lifecycle on the bucket: delete objects with prefix `users/` or `bot-audio/` older than 30 days (`gcloud storage buckets update gs://<bucket> --lifecycle-file=…`). Bot records get an `expiresAt` Date field written by `recordBotSpeechArchive` (add it there, test in `botArchiveStore.test.ts`: `record has expiresAt Date 30 days ahead`).
- [ ] **Step 5: `scripts/migrate-voice-owners.mjs`** — lists Gemini project voices, finds the owner uid by `OWNER_EMAILS` (first entry) via Admin Auth, `registerVoice` for every voice not in the registry; `--dry-run` prints count only.
- [ ] **Step 6: Commit** `feat(rules): uid/role based Firestore and Storage rules in repo, deploy and retention scripts`

---

### Task 6: Rollout and docs

Ordered so the owner is never locked out. Needs the owner present for production steps.

- [ ] **Step 1:** Docs: manual `auth-security.md` (roles, claims, `PUBLIC_SIGNUP`), `voice-lab.md` (ownership, cap, delete), `history-sync.md` (server-written, 30-day TTL), `configuration.md` + `.env.example` (`PUBLIC_SIGNUP`, `VOICE_LIMIT_PER_USER`), `rules.md` (rules are deployed by script only; never edit in console), backlog (close BL-010…017, 043, 051, 053; add "enforce CSP"), changelog entry. Commit `docs: phase 2 manual, rules, backlog, changelog`.
- [ ] **Step 2:** PR → CI green → (owner approves) merge → deploy workflow green.
- [ ] **Step 3:** Owner opens the live app once (claim gets set, token refreshed). Then `node scripts/migrate-voice-owners.mjs --dry-run` → expected count of legacy voices; run for real.
- [ ] **Step 4:** `node scripts/deploy-rules.mjs` (live). `bash scripts/setup-retention.sh`.
- [ ] **Step 5: Live checks** (built-in browser, signed in as owner): studio generate → history "เก็บไว้บน Cloud"; delete that item → gone after reload; voice lab lists the owner's cloned voice and it synthesizes; bot history page loads; MCP `generate_speech` with the cloned voice works; Cloud Run logs show no 403/500. Rollback if anything fails: redeploy previous revision (`docs/runbook.md` §3) and point rules back with `node scripts/deploy-rules.mjs --ruleset-firestore <prev> --ruleset-storage <prev>` (ids printed in Step 4).
