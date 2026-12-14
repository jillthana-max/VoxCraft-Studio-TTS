# Phase 3 — Credits, Slip Top-up & Admin — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Outside users (role `user`) pay for every Gemini call with credits held in a server-only wallet. They top up by bank transfer: they upload a slip, the server rejects a slip whose QR was already used, and the owner approves it by hand. The owner gets an admin page for slips, prices, packs, payment info, credit adjustments and revenue against cost. Public sign-up stays off; beta testers come in through `USER_EMAILS`.

**Architecture:**
- **Pricing.** `src/shared/pricing.ts` holds pure functions shared by the server and the client. The live price table is stored in Firestore `config/pricing`, and the admin can edit it.
- **Credits.** Wallets and an append-only ledger live in Firestore collections that only the server touches, and every balance change runs in a transaction. Paid routes go through `withCharge()`: it charges before the Gemini call and refunds if the call fails. Owner, trusted and bot-key calls are free, but their cost is still recorded.
- **Slips.** The server decodes the slip QR itself. A create-only `slipRefs/{sha256}` doc blocks reuse of the same slip.
- **Summaries.** Revenue and cost totals are kept in daily `stats/{YYYY-MM-DD}` counter docs, so the admin summary needs no composite indexes.

**Tech Stack:** Node 24, Express 4, firebase-admin (Firestore transactions, Storage, Auth `getUserByEmail`), `jsqr` + `jpeg-js` + `pngjs` for QR decoding, React client, `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-12-14-voxcraft-public-launch-design.md`. This plan covers:
- spec §5.2, §5.3, §5.4, §5.5 and §5.8, except the service-key and API-key parts, which are phase 4;
- spec §5.11: slip amount mismatch and per-request limits;
- backlog BL-020 to BL-024.

## Global Constraints

- **Units:** 1 THB = 100 credits. Credits are always integers. The UI says "เครดิต" and never shows baht while you are using the studio.
- **Default prices:** Google cost × 4, rounded up to whole credits. Assumptions:
  - USD→THB 34.5
  - speech at 10 chars/sec, 32 output audio tokens/sec
  - input text at chars/3 tokens
- **Default price table** (`DEFAULT_PRICING`; the admin can edit every value):
  - TTS per 100 chars: `gemini-3.8-flash-tts` 40, `gemini-3.8-flash-lite-tts` 27, `gemini-2.5-flash-preview-tts` 45, `gemini-2.5-pro-preview-tts` 89
  - Script director (`/tts/direct`): 7 per 100 chars
  - Transcribe: 20 per minute
  - Voice clone: 1000 per voice; voice design: 500 per voice
  - Minimum charge: 10
  - Max text: 5000 chars per request; max transcribe length: 600 sec
  - Multiplier: 4
- **Default packs:** ฿100→10,000 · ฿300→31,500 · ฿500→55,000 · ฿1,000→115,000. Pack ids: `p100`, `p300`, `p500`, `p1000`.
- **Ledger:** entry types are exactly `topup`, `charge`, `refund_failed_call`, `admin_adjust`.
  - `admin_adjust` needs a reason of at least 3 characters.
  - Entries are never updated or deleted.
  - A balance can never go below 0.
- **Who pays:** role `user` pays. `owner`, `trusted` and the transitional `BOT_API_KEY` (acts as owner) are free. Usage cost is recorded for every caller.
- **Not enough credits:** answer `402 {"code":"INSUFFICIENT_CREDITS","required":N,"balance":M}`. The code `CREDITS_REQUIRED` goes away.
- **Admin routes:** `/api/admin/*` is owner only (403 `OWNER_ONLY`).
- **Bot key:** a bot key gets 403 `OWNER_AUTH_REQUIRED` on `/api/admin/*` and `/api/credits/*`.
- **Server-only data:** all new collections and Storage prefixes are server-only: `wallets`, `wallets/*/ledger`, `usage`, `stats`, `slips`, `slipRefs`, `config`, Storage `slips/`, `voice-previews/`. The existing default-deny rules already cover them; no rule may open them.
- **Slip uploads:**
  - Accept `image/jpeg` and `image/png` only, at most 8 MB raw.
  - Body limit is 12 MB on `/api/credits/slips` only.
  - Decode at most 25 megapixels.
  - A user may have at most 3 `pending` slips.
- **No in-memory fallback in production:** when Firestore credentials are missing and `NODE_ENV=production`, the credit store throws at startup instead of using memory. Losing wallets on restart would be a money bug.
- **`USER_EMAILS`** (new env, Secret Manager `user-emails`): these emails get role `user` even while `PUBLIC_SIGNUP` is off. Role order: owner > trusted > USER_EMAILS > PUBLIC_SIGNUP.
- **Sign-up:** `PUBLIC_SIGNUP` stays off (Phase 5 terms/PDPA first).
- **Privacy:** no real emails or bank details in code, tests or docs. The owner types payment info into the admin page.
- **Workflow:**
  - Every task runs `npm test` and `npm run lint` green before commit.
  - Manual and changelog are updated in Task 10.
  - Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Gemini fails after the charge**, or the refund path runs twice (a retry, or a throw inside the error handler). The user gets back exactly the charged amount, once. → Task 3 test `refund is idempotent per charge`.
2. **Two paid requests at once on a small balance** (two tabs). Only as many succeed as the balance covers, and the balance never goes negative. → Task 2 test `concurrent charges never overdraw`.
3. **The same slip uploaded twice**, by the same user or a second account, including QR text with extra whitespace. The second upload is rejected with 409 `SLIP_DUPLICATE`, and no new pending slip is created. → Task 5 test.
4. **Admin double-clicks approve, or approves a slip already rejected.** Credits are added once; the second call answers 409 `SLIP_NOT_PENDING`. → Task 5 test.
5. **A user under-declares a long transcription** (`durationSec: 1` with 5 MB of audio), or sends an unknown model or text over 5,000 chars. Billing uses the larger of the declared length and the byte-based length; the others are rejected with 400 before any charge. → Task 1 and Task 3 tests.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/shared/pricing.ts` (new) | `PricingTable`, `DEFAULT_PRICING`, `DEFAULT_PACKS`, quote functions, table validation |
| `src/server/creditStore.ts` (new) | wallet + ledger + usage + stats; memory and Firestore implementations behind one interface |
| `src/server/billing.ts` (new) | `withCharge()`: free-role check, charge, refund on failure, usage record |
| `src/server/configStore.ts` (new) | `config/pricing`, `config/packs`, `config/paymentInfo` with 60-second cache |
| `src/server/previewCache.ts` (new) | free cached voice previews in Storage `voice-previews/` |
| `src/server/slipQr.ts` (new) | image decode + QR read + `slipRefKey()` |
| `src/server/slipStore.ts` (new) | submit / list / approve / reject slips, `SlipVerifier` |
| `src/server/adminRoutes.ts`, `src/server/creditRoutes.ts` (new) | Express routers mounted under `/api/admin` and `/api/credits` |
| `src/server/apiAccess.ts`, `authGuard.ts`, `httpHardening.ts` (modify) | admin/credits classification, `USER_EMAILS`, slip body limit |
| `server.ts` (modify) | wire `withCharge` into speak/direct/transcribe/replicate/design, preview route, mount routers |
| `src/utils/creditsApi.ts` (new) | client fetch helpers, `parseCreditError()` |
| `src/components/CreditsView.tsx`, `src/components/AdminView.tsx` (new); `TopBar.tsx`, `App.tsx`, `StudioView.tsx`, `VoiceLabView.tsx` (modify) | UI |
| docs, `.env.example`, `scripts/gcp-bootstrap.sh`, `.github/workflows/deploy.yml` | Task 10 |

---

### Task 1: Pricing engine

**Files:** Create `src/shared/pricing.ts`, `src/shared/pricing.test.ts`

**Interfaces — Produces:**
- `CREDITS_PER_THB = 100`
- `type PaidFeature = 'speak' | 'direct' | 'transcribe' | 'clone' | 'design'`
- `interface PricingTable { multiplier: number; minCharge: number; maxChars: number; maxTranscribeSec: number; ttsPer100Chars: Record<string, number>; directPer100Chars: number; transcribePerMinute: number; clone: number; design: number }`
- `DEFAULT_PRICING: PricingTable`, with the values from Global Constraints
- `interface CreditPack { id: string; thb: number; credits: number }`; `DEFAULT_PACKS: CreditPack[]`
- `class PricingError extends Error { code: 'UNKNOWN_MODEL' | 'TEXT_TOO_LONG' | 'EMPTY_TEXT' | 'AUDIO_TOO_LONG' }`
- `quoteSpeak(t: PricingTable, model: string, chars: number): number` = `max(minCharge, ceil(chars × rate / 100))`; throws `PricingError`
- `quoteDirect(t, chars): number`
- `quoteTranscribe(t, declaredSec: number, audioBytes: number): { credits: number; billedSec: number }`, where `billedSec = max(declaredSec, audioBytes / 4000)` (32 kbps floor) and longer than `maxTranscribeSec` throws `AUDIO_TOO_LONG`
- `quoteVoiceCreation(t, kind: 'clone' | 'design'): number`
- `ttsCostPer100CharsUsd(model: string): number` (from `MODEL_PRICING_PER_1M`, 10 chars/sec, 32 tok/sec, chars/3 input)
- `validatePricingTable(input: unknown): { ok: true; table: PricingTable } | { ok: false; error: string }`: all numbers finite; prices are integers ≥ 1; `minCharge` ≥ 1; `maxChars` 1–20000; `maxTranscribeSec` 1–1800
- `validatePacks(input: unknown)`: same result shape; 1–8 packs; ids match `^[a-z0-9_-]{1,32}$` and are unique; thb and credits are positive integers

- [ ] **Step 1: Failing tests**
  - `default TTS prices equal ceil(cost × 34.5 × 4 × 100)`: for each of the 4 TTS models, `DEFAULT_PRICING.ttsPer100Chars[m] === Math.ceil(ttsCostPer100CharsUsd(m) * 34.5 * 4 * 100)`; also pin `40, 27, 45, 89`
  - `quoteSpeak applies minimum charge`: flash with 5 chars → 10
  - `quoteSpeak rounds up`: flash with 101 chars → 41
  - `quoteSpeak rejects unknown model`, `quoteSpeak rejects 5001 chars`, `quoteSpeak rejects 0 chars` (each checks `PricingError.code`)
  - `quoteTranscribe bills by bytes when the declared duration is too short`: declared 1 sec with 5,000,000 bytes → billedSec 1250, which throws `AUDIO_TOO_LONG`; declared 60 sec with 100,000 bytes → 20 credits
  - `validatePricingTable rejects fractional or negative prices`
  - `validatePacks rejects duplicate ids`
- [ ] **Step 2:** `npm test` → FAIL (module missing)
- [ ] **Step 3:** Implement
- [ ] **Step 4:** `npm test` → PASS; `npm run lint` clean
- [ ] **Step 5:** Commit `feat(credits): pricing engine with default ×4 price table`

### Task 2: Credit store (wallet, ledger, usage, stats)

**Files:** Create `src/server/creditStore.ts`, `src/server/creditStore.test.ts`

**Interfaces — Produces:**
- `type LedgerType = 'topup' | 'charge' | 'refund_failed_call' | 'admin_adjust'`
- `interface LedgerEntry { id: string; type: LedgerType; amount: number /* signed */; balanceAfter: number; at: Date; feature?: PaidFeature; model?: string; units?: number; refundOf?: string; slipId?: string; packId?: string; transferredThb?: number; reason?: string; adminUid?: string }`
- `class InsufficientCreditsError extends Error { required: number; balance: number }`
- `interface CreditStore`:
  - `getBalance(uid): Promise<number>`
  - `charge(uid, amount, meta: { feature: PaidFeature; model?: string; units?: number }): Promise<{ entryId: string; balanceAfter: number }>`; throws `InsufficientCreditsError`
  - `refund(uid, chargeEntryId): Promise<{ refunded: boolean; balanceAfter: number }>`: idempotent; the refund entry id is `refund_<chargeEntryId>`, and a second call returns `refunded: false`
  - `topup(uid, credits, meta: { slipId; packId; transferredThb; adminUid }, guard?: (tx) => Promise<void>)`: `guard` runs inside the same transaction (Task 5 uses it to flip slip status)
  - `adjust(uid, amount, reason, adminUid)`: amount is a non-zero integer, reason ≥ 3 chars, and the result must not go below 0
  - `listLedger(uid, limit = 50): Promise<LedgerEntry[]>`, newest first
  - `recordUsage(u: { uid; role; feature; model; credits; costThb; at? }): Promise<void>`: writes `usage/{id}` and increments `stats/{bangkokDay}` (`chargedCredits`, `costThb`, `calls`, plus `byFeature.<feature>.*`)
  - `getStats(fromDay: string, toDay: string): Promise<DayStats[]>`
- `applyLedgerAmount(balance: number, amount: number): number`: a pure function that throws `InsufficientCreditsError` when the result would be below 0, and is used by both implementations
- `createMemoryCreditStore(): CreditStore` (serializes operations through a promise chain, like a transaction)
- `createFirestoreCreditStore(db): CreditStore`: `wallets/{uid}` `{balance, updatedAt}`, `wallets/{uid}/ledger/{entryId}`; every balance change uses `db.runTransaction`; stats are updated with `FieldValue.increment` inside the same transaction
- `createCreditStore(opts: { hasCredentials: boolean; production: boolean; db?: Firestore }): CreditStore`: throws `Error('Credit store requires Firestore credentials in production')` when production is true and credentials are missing
- Day keys reuse `getBangkokDayKey` from `botArchiveUtils.ts`; topups also increment `stats.topupThb` and `stats.topupCredits`

- [ ] **Step 1: Failing tests** (memory store)
  - `charge deducts and writes a ledger entry`
  - `charge throws InsufficientCreditsError with required and balance`
  - `concurrent charges never overdraw`: balance 100, `Promise.allSettled` of three charges of 40 → exactly 2 fulfilled, balance 20
  - `refund is idempotent per charge`: refund twice → balance restored once, second `refunded: false`, ledger has one `refund_failed_call`
  - `adjust requires a reason and cannot go below zero`
  - `topup runs guard inside the operation and aborts the topup if guard throws`
  - `recordUsage increments the Bangkok-day stats`
  - `createCreditStore refuses memory fallback in production`
- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** Implement both stores (the Firestore one mirrors the memory one; it is checked live in Task 10)
- [ ] **Step 4:** `npm test` → PASS; lint clean
- [ ] **Step 5:** Commit `feat(credits): server-only wallet ledger with transactional charge and idempotent refund`

### Task 3: Charge-before-call wiring + roles + access

**Files:**
- Create `src/server/billing.ts`, `src/server/billing.test.ts`
- Modify:
  - `src/server/apiAccess.ts` (+test)
  - `src/server/authGuard.ts` (+test)
  - `server.ts` gate (`~:689-815`), `/api/tts/speak` (`~:1090`), `/api/tts/direct` (`~:1217`), `/api/tts/transcribe` (`~:1337`), `/api/voices/replicate` (`~:1719`), `/api/voices/design` (`~:1815`)
- Create `src/server/configStore.ts` (+test): pricing and packs config only

**Interfaces:**
- Consumes: Task 1 quotes, Task 2 `CreditStore`.
- Produces:
  - `resolveRole(identity, owners, trusted, betaUsers: Set<string>, publicSignup)`: new 4th parameter
  - `classifyApiPath` gains `admin: boolean` (`/admin` prefix) and `account: boolean` (`/credits` prefix)
  - `authorizeApiRequest`:
    - bot actor on `admin` or `account` → 403 `OWNER_AUTH_REQUIRED`
    - non-owner on `admin` → 403 `OWNER_ONLY`
    - the `CREDITS_REQUIRED` branch is removed
  - `isFreeRole(actor: { role: StudioRole; actor: 'user' | 'bot' }): boolean`: owner, trusted and bot
  - `withCharge<T extends { usage?: { estimatedCostThb: number } }>(deps: { store: CreditStore }, actor, quote: { credits: number; feature: PaidFeature; model: string; units: number }, run: () => Promise<T>): Promise<{ result: T; charged: number; balance: number | null }>`
    - Free role: run, record usage with credits 0, balance null.
    - Otherwise: charge, then run. On a throw: refund, then rethrow. On success: record usage with the real cost from `result.usage`.
  - `sendInsufficientCredits(res, err)` → 402 body as in Global Constraints
  - `getPricing(): Promise<PricingTable>` and `getPacks(): Promise<CreditPack[]>` (Firestore `config/*`, 60 s cache, falls back to defaults when the doc is missing); `savePricing(table, adminUid)`, `savePacks(packs, adminUid)`
  - Paid responses gain `credits: { charged: number; balance: number | null }`
  - Transcribe request gains `durationSec: number` (the client sends the recording length)

- [ ] **Step 1: Failing tests**
  - authGuard: `USER_EMAILS gets role user while public signup is off`, and `owner wins over USER_EMAILS when listed in both`
  - apiAccess:
    - `user may call paid endpoints` (now ok)
    - `user gets OWNER_ONLY on /admin/slips`, including mixed case `/Admin/Slips`
    - `bot key gets OWNER_AUTH_REQUIRED on /credits and /admin`
  - configStore: `getPricing falls back to DEFAULT_PRICING when the doc is missing`, `savePricing rejects an invalid table`
  - billing (memory store, fake `run`):
    - `free roles are not charged but usage is recorded`
    - `user is charged before run` (the balance seen inside `run` is already reduced)
    - `failed run refunds the charge and rethrows`
    - `insufficient balance never calls run`
- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** Implement. In each paid route, after validation and the voice access check, compute the quote:
  - speak: total chars across all segments for the request model
  - direct: `rawText.length`
  - transcribe: `quoteTranscribe` with `Buffer.byteLength(audioBase64, 'base64')`
  - replicate and design: `quoteVoiceCreation`

  Then wrap the existing Gemini work in `withCharge`.
  - A `PricingError` answers 400 `{code}`; `InsufficientCreditsError` → `sendInsufficientCredits`.
  - In replicate and design, the charge happens after `hasVoiceSlot`. A rollback in `finalizeVoiceCreation` counts as a failure, so it refunds.
  - Build the store once at startup with `createCreditStore` (credential detection from `gcpCredentials.ts`).
  - Wire `USER_EMAILS` into the gate's `resolveRole` call.
- [ ] **Step 4:** `npm test` → PASS; lint clean; `npm run build` succeeds
- [ ] **Step 5:** Commit `feat(credits): charge before Gemini calls and refund on failure`

### Task 4: Free cached voice previews (BL-022)

**Files:** Create `src/server/previewCache.ts` (+test); modify `server.ts` (new route), `src/App.tsx` `handlePreviewVoice` (`~:834`)

**Interfaces — Produces:**
- `previewObjectPath(voiceRef, lang, gender, ownerUid?): string`
  - prebuilt voices: `voice-previews/prebuilt/<voiceRef>_<lang>_<gender>_v2.wav`
  - custom voices: `voice-previews/custom/<ownerUid>/<voiceRef>_<lang>_v2.wav`
  - every segment is checked against `^[a-zA-Z0-9_-]{1,128}$`
- `getOrCreatePreview(deps: { read(path): Promise<Buffer | null>; write(path, wav): Promise<void>; synth(voiceRef, text): Promise<{ wav: Buffer; usage }> }, key): Promise<{ wav: Buffer; cached: boolean }>`, with an in-flight map so concurrent misses on one key synthesize once
- `GET /api/voices/preview?voiceRef=&language=` → `audio/wav`:
  - A prebuilt voice must be in `PREBUILT_GEMINI_VOICES`, and its gender comes from that catalog, never from the client.
  - A custom voice must pass `checkVoiceAccess` for the caller.
  - Synthesis uses `gemini-3.8-flash-lite-tts` with `getVoicePreviewSample`, free to every role.
  - Cost is recorded with `recordUsage` as feature `speak`, credits 0.
  - `DELETE /api/voices/:voiceRef` also deletes that voice's custom preview objects.

- [ ] **Step 1: Failing tests**
  - `concurrent misses synthesize once` (two calls on one key → `synth` called 1 time, both get the same wav)
  - `cache hit does not synthesize`
  - `previewObjectPath rejects path traversal` (`../x` → throws)
- [ ] **Step 2:** FAIL → **Step 3:** implement; the client calls the new route and drops the paid `/api/tts/speak` preview call. Keep the IndexedDB cache as a second layer.
- [ ] **Step 4:** PASS; lint; build
- [ ] **Step 5:** Commit `feat(previews): free server-cached voice previews`

### Task 5: Slip upload, duplicate QR guard, approve/reject (BL-023)

**Files:**
- Create `src/server/slipQr.ts` (+test), `src/server/slipStore.ts` (+test), `src/server/creditRoutes.ts`
- Modify `src/server/httpHardening.ts` (+test)
- `npm i jsqr jpeg-js pngjs` and `npm i -D @types/pngjs qrcode`
- Test fixtures: `src/server/__fixtures__/qr-sample.png` and `qr-sample.jpg`
  - Generated once by a committed script `scripts/make-qr-fixture.mjs` using the `qrcode` dev dependency.
  - Content is a fake EMV-style string such as `0041000600000101030040220TESTREF000000001`.

**Interfaces — Produces:**
- `bodyLimitFor(path): '1mb' | '12mb' | '35mb'` (`/api/credits/slips` → `12mb`)
- `decodeImage(buf: Buffer, mime: string): { width; height; data: Uint8ClampedArray }`: jpeg via `jpeg-js` (`maxResolutionInMP: 25`, `maxMemoryUsageInMB: 512`), png via `PNG.sync.read`; rejects other types and anything over 25 MP
- `readSlipQr(buf, mime): string | null`: `jsQR`; when nothing is found, retry once at half size; returns trimmed text or null
- `slipRefKey(qrText: string): string`: sha256 hex of the text with all whitespace removed
- `interface SlipVerifier { name: string; check(slip: SlipDoc): Promise<{ decision: 'pending' }> }`; `manualVerifier`
- `SlipDoc { id; uid; email; packId; packThb; packCredits; status: 'pending' | 'approved' | 'rejected'; qrReadable: boolean; qrKey: string | null; createdAt; decidedAt?; decidedBy?; transferredThb?; creditsGranted?; rejectReason? }`
- `submitSlip({ uid, email, packId, image: Buffer, mime }): Promise<SlipDoc>`:
  - unknown pack → `SlipError('UNKNOWN_PACK')`
  - 3 or more pending → `SlipError('TOO_MANY_PENDING')`
  - otherwise `slipRefs/{qrKey}` is created with create semantics; if it already exists → `SlipError('SLIP_DUPLICATE')` (409)
  - the image is stored at `slips/{uid}/{slipId}.{jpg|png}`
- `approveSlip({ slipId, adminUid, transferredThb, credits })`: `creditStore.topup` with a guard that requires `status === 'pending'`, else `SlipError('SLIP_NOT_PENDING')` (409); sets approved fields
- `rejectSlip({ slipId, adminUid, reason })`: reason ≥ 3 chars; pending only; the `slipRefs` doc is kept, so a rejected slip cannot be resubmitted
- `listSlips({ uid?, status?, limit })`
- Routes in `creditRoutes.ts`:
  - `GET /api/credits` → `{ balance, ledger, packs, pricing, paymentInfo }`
  - `POST /api/credits/slips` with `{ packId, imageBase64, mimeType }`
  - `GET /api/credits/slips` → the caller's own slips

- [ ] **Step 1: Failing tests**
  - slipQr:
    - `reads QR from png fixture` and `reads QR from jpg fixture` (equal to the fixture text)
    - `returns null for an image without QR` (a solid png generated in the test)
    - `rejects gif mime`
    - `slipRefKey ignores whitespace`
  - slipStore (memory credit store + in-memory slip repo):
    - `duplicate QR is rejected even from another user`
    - `unreadable QR is accepted and flagged`
    - `fourth pending slip is rejected`
    - `approve adds credits once; second approve is SLIP_NOT_PENDING`
    - `approve after reject is SLIP_NOT_PENDING`
    - `approve records transferredThb, packId and creditsGranted in the topup ledger entry`
  - httpHardening: `slip upload path gets 12mb`
- [ ] **Step 2:** FAIL → **Step 3:** implement (the Firestore slip repo uses `create()` for `slipRefs` and the same transaction as the topup)
- [ ] **Step 4:** PASS; lint; build
- [ ] **Step 5:** Commit `feat(credits): slip top-up with duplicate QR guard and manual approval`

### Task 6: Admin API (BL-024 server side)

**Files:** Create `src/server/adminRoutes.ts` (+test using a fake `deps` object); extend `src/server/configStore.ts` with payment info; modify `server.ts` (mount)

**Interfaces — Produces** (all under `/api/admin`, owner only through the gate):
- `GET /slips?status=pending|approved|rejected`
- `GET /slips/:id/image` (streams from Storage with no cache headers)
- `POST /slips/:id/approve {transferredThb, credits}`
- `POST /slips/:id/reject {reason}`
- `GET|PUT /pricing` (body validated by `validatePricingTable`)
- `GET|PUT /packs` (`validatePacks`)
- `GET|PUT /payment-info`, body `{ bankName, accountName, accountNumber, promptPayId, note }`:
  - all strings, each ≤ 120 chars
  - stored in `config/paymentInfo`
  - returned to signed-in users by `GET /api/credits`
- `GET /users?email=` → `{ uid, email, role, balance }` (via `admin.auth().getUserByEmail`)
- `GET /users/:uid/ledger`
- `POST /users/:uid/adjust {amount, reason}`
- `GET /summary?from=YYYY-MM-DD&to=YYYY-MM-DD` (at most 92 days) → `{ days: DayStats[], totals: { topupThb, topupCredits, chargedCredits, costThb, effectiveMultiplier } }`, where `effectiveMultiplier = (chargedCredits / 100) / costThb` and is null when `costThb` is 0
- `summarize(days: DayStats[])`: a pure function, exported for tests
- `getPaymentInfo()`, `savePaymentInfo(info, adminUid)` in `configStore.ts`

- [ ] **Step 1: Failing tests**
  - `summarize computes the effective multiplier and handles zero cost`
  - `adjust route rejects a fractional amount with 400`
  - `summary rejects ranges over 92 days`
  - `payment info rejects fields over 120 chars`
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS; lint
- [ ] **Step 5:** Commit `feat(admin): admin API for slips, prices, packs, payment info, credits and summary`

### Task 7: Client — credits page, price labels, 402 handling

**Files:**
- Create `src/utils/creditsApi.ts` (+test `src/utils/creditsApi.test.ts`), `src/components/CreditsView.tsx`
- Modify `TopBar.tsx`, `App.tsx`, `StudioView.tsx`, `VoiceLabView.tsx`

**Interfaces — Produces:**
- `parseCreditError(status: number, body: unknown): { kind: 'insufficient'; required: number; balance: number } | null`
- `formatCredits(n: number): string` → `"1,234 เครดิต"`
- `fetchCredits()`, `submitSlip(packId, file)`; the file is read as base64 in the browser and must be ≤ 8 MB before sending

**UI:**
- The TopBar shows the balance chip for role `user` only. Clicking it opens the เครดิต tab.
- CreditsView:
  - pack cards
  - payment info from the owner
  - slip upload with a preview and status list: รอตรวจ / อนุมัติแล้ว / ปฏิเสธ + เหตุผล
  - the last 50 ledger rows
- StudioView:
  - Before the generate button, show `≈ N เครดิต` from `quoteSpeak` with the pricing from `GET /api/credits`; hide it for free roles.
  - Add a button "ทดลองฟังประโยคแรก" that sends only the first sentence of the first segment (split on `[.!?。\n]` or the Thai space before the next clause, and cap it at 200 chars).
- VoiceLabView shows the clone and design prices on their buttons.
- Any paid call answering 402 shows the toast "เครดิตไม่พอ ต้องใช้ X มี Y" with a button "เติมเครดิต".
- Transcribe sends `durationSec` from the recorder.

- [ ] **Step 1: Failing tests**
  - `parseCreditError reads the 402 body`
  - `parseCreditError ignores other errors`
  - `formatCredits adds separators`
  - `firstSentence cuts at the first sentence end and caps at 200` (export `firstSentence` from `creditsApi.ts`)
- [ ] **Step 2:** FAIL → **Step 3:** implement → **Step 4:** PASS; lint; build
- [ ] **Step 5:** Commit `feat(credits): credits page, price labels and insufficient-credit handling`

### Task 8: Client — admin page

**Files:** Create `src/components/AdminView.tsx`; modify `App.tsx` and `TopBar.tsx` (the admin tab is visible for role `owner` only)

**UI** (one view with sub-tabs, in the app's existing style):
- **สลิป:**
  - Pending queue: image (`/api/admin/slips/:id/image` via `authFetch` → blob URL), user email, pack, a "อ่าน QR ไม่ได้" badge.
  - Inputs for transferredThb (default = pack price) and credits (default = pack credits). A warning shows when transferredThb ≠ pack price.
  - Approve and reject buttons; reject asks for a reason.
- **ราคา:** editable table for `PricingTable`, plus the ×multiplier and Google cost per 100 chars next to each TTS model (`ttsCostPer100CharsUsd × 34.5`).
- **แพ็ก & บัญชีรับเงิน:** pack list editor and payment info form.
- **ผู้ใช้:** search by email → balance, ledger, adjust form with required reason.
- **สรุป:** month picker → daily rows plus totals and the effective multiplier compared with the 4× target.

- [ ] **Step 1:** No new pure logic. If any helper is added, it gets a test first.
- [ ] **Step 2:** `npm run lint`, `npm run build` clean
- [ ] **Step 3:** Run locally (`npm run dev`, owner account): open each sub-tab with the memory store and check that approving a slip changes the balance
- [ ] **Step 4:** Commit `feat(admin): admin page`

### Task 9: Rules check + `USER_EMAILS` deploy wiring

**Files:** `firestore.rules`, `storage.rules` (verify, no loosening), `.env.example`, `scripts/gcp-bootstrap.sh`, `.github/workflows/deploy.yml`

- [ ] **Step 1:** Confirm no rule matches `wallets|usage|stats|slips|slipRefs|config|voice-previews`: `grep -nE "wallets|usage|stats|slips|slipRefs|config|voice-previews" firestore.rules storage.rules` → no output (the default deny covers them)
- [ ] **Step 2:**
  - Add `USER_EMAILS=` to `.env.example`.
  - In the bootstrap script, create secret `user-emails` the same way as `owner-emails`, and allow an empty value: write a single space and parse it as empty.
  - In `deploy.yml`, add `USER_EMAILS=user-emails:latest` to `--set-secrets`.
- [ ] **Step 3:** `node scripts/deploy-rules.mjs --dry-run` → succeeds, no changes needed
- [ ] **Step 4:** Commit `build: USER_EMAILS secret wiring`

### Task 10: Docs, final review, rollout

- [ ] **Step 1: Docs**
  - New `docs/manual/credits.md`: units, prices, charge/refund, slips, admin, stats.
  - Update `docs/manual/README.md`, `configuration.md` (`USER_EMAILS`), `auth-security.md` (roles, 402 code), `voice-lab.md` (price, preview cache), `docs/api-reference.md` (402 `INSUFFICIENT_CREDITS`; the bot key is still free).
  - Update `docs/rules.md`: add "never change balances outside `CreditStore`".
  - In `docs/backlog.md`, close BL-020 to BL-024 and add follow-ups: automatic slip verification, clone preview generated at clone time.
  - Add a `CHANGELOG.md` row and `docs/changelog/2026-12-15-phase3-credits.md`.
- [ ] **Step 2:** Final whole-branch review (opus subagent, Review Focus above), then a fix pass with RED→GREEN tests
- [ ] **Step 3:** Open the PR and wait for CI green. **Merge only with the owner's explicit OK.**
- [ ] **Step 4: Rollout** (owner and Claude together, after merge and deploy)
  1. The owner sets secret `user-emails` (their second Google account) and the deploy picks it up.
  2. The owner opens Admin → บัญชีรับเงิน and types the payment info, then checks the prices and packs.
  3. Owner account generates a clip: still free, and a usage row shows in สรุป.
  4. Second account:
     - Generate with 0 credits → 402 toast.
     - Upload a slip image → pending. Uploading the same image again → duplicate rejected.
  5. The owner approves with a test amount (for example ฿100 → 10,000) → the second account's balance updates. Generate → the balance drops by the shown price, and สรุป shows the effective multiplier.
  6. Prebuilt voice preview plays for the second account, and the balance is unchanged.
  7. Check the logs: no 5xx.
