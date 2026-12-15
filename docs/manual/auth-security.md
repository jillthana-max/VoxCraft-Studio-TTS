# ระบบล็อกอินและความปลอดภัย

[← สารบัญคู่มือ](README.md) · โค้ด: `src/components/AuthGate.tsx`, `src/utils/firebase.ts`, `server.ts` (ด่านตรวจ `/api`), `src/server/authGuard.ts`, `src/server/processGuards.ts`, `firestore.rules`

## ล็อกอิน
- Google Sign-In ผ่าน Firebase Auth แบบ popup (`signInWithPopup`)
- โดเมนที่ใช้ต้องอยู่ใน Firebase → Authentication → Settings → **Authorized domains** (`localhost` เพิ่มแล้ว; โดเมน run.app ต้องเพิ่มหลัง deploy)
- client แนบ Firebase ID token ทุกคำขอผ่าน `authFetch`

## ระดับผู้ใช้ (role) — `src/server/authGuard.ts` `resolveRole()`

| role | ใคร | ใช้ฟีเจอร์ที่เสียเงิน | หน้าเจ้าของ (bot history/usage) |
|---|---|---|---|
| `owner` | อีเมลใน `OWNER_EMAILS` | ฟรี | ✔ |
| `trusted` | อีเมลใน `ALLOWED_EMAILS` | ฟรี | ✘ (403 `OWNER_ONLY`) |
| `user` | อีเมลใน `USER_EMAILS` (ผู้ทดสอบ) หรือ Google account ที่ยืนยันอีเมลแล้วเมื่อ `PUBLIC_SIGNUP=true` | จ่ายเครดิต — ไม่พอได้ 402 `INSUFFICIENT_CREDITS` ([credits.md](credits.md)) | ✘ |

- `PUBLIC_SIGNUP` ค่าเริ่มต้น **ปิด** → คนนอก (ที่ไม่อยู่ใน `USER_EMAILS`) ได้ 403 `EMAIL_NOT_ALLOWED`
- ลำดับ: owner > trusted > `USER_EMAILS` > `PUBLIC_SIGNUP`
- หน้าแอดมิน `/api/admin/*` เฉพาะ owner (403 `OWNER_ONLY`); แท็บ "แอดมิน" และ "ประวัติบอท" แสดงเฉพาะ owner, แท็บ "เติมเครดิต" เฉพาะ role `user`
- role ถูกเขียนเป็น custom claim `vcRole` ตอนเรียก `/api/auth/me` (`src/server/roleClaims.ts`); ถ้า claim เปลี่ยน แอปรีเฟรช token เอง (`claimsUpdated: true`) — กฎ Firestore/Storage ตรวจ claim นี้
- ต้องให้ service account `voxcraft-runtime` มี `roles/firebaseauth.admin`

## ด่านตรวจ `/api` (ทุก route ยกเว้น `/api/health`)
1. **API Key (`src/server/apiKeyAuth.ts`):** ตรวจ header `X-Bot-Api-Key` / `X-Api-Key` / `Authorization: Bearer`
   - `BOT_API_KEY` เดิม (ช่วงเปลี่ยนผ่าน) → ทำงานในนาม owner — ห้ามเข้า `/auth/me`, `/bot/history*`, `/bot/usage*`, `/admin/*`, `/credits/*`, `/keys/*` (403 `OWNER_AUTH_REQUIRED`)
   - **Personal API Key (`vxk_...`):** เก็บเฉพาะ SHA-256 hash ใน Firestore server-only (`apiKeys`, `apiKeyHashes`) → ทำงานในนามเจ้าของคีย์ (role ปัจจุบันจาก `resolveRole()`), ใช้ได้เฉพาะเสียง/ประวัติของเจ้าของ, หักเครดิตตาม role และวงเงินต่อวัน — **อนุญาตเฉพาะ allow-list:** `/mcp`, `POST /api/bot/speak`, `GET /api/bot/history[/:id/audio]`, `DELETE /api/bot/history/:id` (route `/api/*` อื่นทั้งหมด รวม `/api/tts/*`, `/api/voices/*`, `/api/admin/*`, `/api/credits/*`, `/api/keys/*`, `/api/auth/me` คืน 403 `KEY_NOT_ALLOWED_HERE`)
   - **Service Key (`vxs_...`):** ต้องส่ง `X-On-Behalf-Of: line:<userId>` (ไม่มี/ผิดรูป → 400 `ON_BEHALF_OF_REQUIRED`); เสียงและประวัติแยกตาม `obo_line_<userId>` ด้วยสิทธิ์เสียงระดับ `user` (ไม่เห็นเสียง legacy ของ owner) และใช้ allow-list เดียวกับ Personal Key
   - คีย์ผิดหรือถูกยกเลิก → 401 `INVALID_API_KEY`
2. **คน:** Firebase ID token ที่ `email_verified = true` → `resolveRole()`; ไม่ได้ role → 403; ทั้ง `OWNER_EMAILS` และ `ALLOWED_EMAILS` ว่าง → ไม่มีใครเข้าได้ (มีคำเตือนตอน start)

ผลลัพธ์: ไม่มี token/คีย์ผิด → 401 `AUTH_REQUIRED` / `INVALID_API_KEY`; ไม่มี `X-On-Behalf-Of` → 400 `ON_BEHALF_OF_REQUIRED`; ไม่มีสิทธิ์ → 403 `EMAIL_NOT_ALLOWED` / `OWNER_ONLY` / `KEY_NOT_ALLOWED_HERE`; เครดิตไม่พอ → 402 `INSUFFICIENT_CREDITS`; เกินวงเงินต่อวัน/เพดานต้นทุน → 429 `KEY_DAILY_CREDIT_LIMIT` / `SERVICE_KEY_DAILY_CAP_REACHED`

## กฎ Firestore / Storage (`firestore.rules`, `storage.rules`)
- ไม่มีอีเมลในกฎ — ตรวจ `request.auth.uid == userId` + claim `vcRole` + email verified
- `users/{uid}/recordings` client **สร้างไม่ได้** (เซิร์ฟเวอร์เขียน), แก้ได้แค่ `title`, ลบได้
- Storage `users/{uid}/audio/*` client อ่าน/ลบได้ของตัวเอง เขียนไม่ได้; `bot-audio/`, `consent/`, `slips/`, `voice-previews/`, `voices`, `botArchive`, `wallets`, `usage`, `stats`, `slips`, `slipRefs`, `config`, `apiKeys`, `apiKeyHashes` เฉพาะเซิร์ฟเวอร์ (ไม่มีกฎเปิด → default deny)
- deploy ด้วย `node scripts/deploy-rules.mjs` (`--dry-run` ตรวจ syntax, `--ruleset-firestore/--ruleset-storage <id>` ย้อนกลับ) — **ห้ามแก้ใน Firebase console**

## Rate limit (ต่อผู้ใช้/ต่อ bot, หน้าต่าง 60 วินาที, เก็บในหน่วยความจำ)

| กลุ่ม | ทั่วไป | endpoint ที่คิดเงิน |
|---|---|---|
| คน | 60 ครั้ง | 20 ครั้ง |
| bot | 60 ครั้ง | 20 ครั้ง |

เกิน → 429 + header `Retry-After` · ตัวนับหายเมื่อ restart และไม่แชร์ข้ามเครื่องบน Cloud Run

## ความทนทานของเซิร์ฟเวอร์
- promise ที่ไม่มีใครดัก → log แล้วทำงานต่อ; exception ที่หลุด → log แล้ว exit (Cloud Run เปิดใหม่)
- error ใน route → 500 `Internal server error` ไม่เปิดเผยรายละเอียด; JSON ผิดรูป → 400; body ใหญ่เกิน → 413
- header ความปลอดภัย (`src/server/httpHardening.ts`): HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, CSP แบบ **report-only** (ยังไม่บังคับ — backlog), ปิด `X-Powered-By`
- ขนาด body: 1MB ทุก route ยกเว้น `/api/tts/transcribe` และ `/api/voices/replicate` = 35MB
- `trust proxy` เปิด → `req.ip` เป็น IP จริงของผู้ใช้บน Cloud Run (rate limit แยกคนได้ถูก)

## ความลับ
`GEMINI_API_KEY`, `BOT_API_KEY`, `OWNER_EMAILS` อยู่ใน `.env` (ในเครื่อง, ไม่อยู่ใน git) และ Secret Manager (production) — ดู [configuration.md](configuration.md)
