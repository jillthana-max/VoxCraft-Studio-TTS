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
- role ถูกเขียนเป็น custom claim `vcRole` ตอนเรียก `/api/auth/me` (`src/server/roleClaims.ts`); ถ้า claim เปลี่ยน แอปรีเฟรช token เอง (`claimsUpdated: true`) — กฎ Firestore/Storage ตรวจ claim นี้; **หากอีเมลถูกถอดสิทธิ์ (`role === null`) หรือถูกลดระดับ (role downgrade) ในขณะที่ ID token ยังถือ `vcRole` เดิมอยู่ เซิร์ฟเวอร์จะล้าง/อัปเดต `vcRole` และเรียก `revokeRefreshTokens` ทันที** (มี cooldown กันลูป ไม่รันซ้ำทุกคำขอ — SEC-009)
- ต้องให้ service account `voxcraft-runtime` มี `roles/firebaseauth.admin`

## ด่านตรวจ `/api` (ทุก route ยกเว้น `/api/health`)
1. **API Key (`src/server/apiKeyAuth.ts`):** ตรวจ header `X-Bot-Api-Key` / `X-Api-Key` / `Authorization: Bearer`
   - `BOT_API_KEY` เดิม — เลิกใช้แล้ว (BL-032) ส่งมาจะได้ 401
   - **Personal API Key (`vxk_...`):** เก็บเฉพาะ SHA-256 hash ใน Firestore server-only (`apiKeys`, `apiKeyHashes`) → ทำงานในนามเจ้าของคีย์ (role ปัจจุบันจาก `resolveRole()`), ใช้ได้เฉพาะเสียง/ประวัติของเจ้าของ, หักเครดิตตาม role และวงเงินต่อวัน — **อนุญาตเฉพาะ allow-list:** `/mcp`, `POST /api/bot/speak`, `GET /api/bot/history[/:id/audio]`, `DELETE /api/bot/history/:id` (route `/api/*` อื่นทั้งหมด รวม `/api/tts/*`, `/api/voices/*`, `/api/admin/*`, `/api/credits/*`, `/api/keys/*`, `/api/legal/*`, `/api/account`, `/api/auth/me` คืน 403 `KEY_NOT_ALLOWED_HERE`)
   - **Service Key (`vxs_...`):** ต้องส่ง `X-On-Behalf-Of: line:<userId>` (ไม่มี/ผิดรูป → 400 `ON_BEHALF_OF_REQUIRED`); เสียงและประวัติแยกตาม `obo_line_<userId>` ด้วยสิทธิ์เสียงระดับ `user` (ไม่เห็นเสียง legacy ของ owner) และใช้ allow-list เดียวกับ Personal Key
   - คีย์ผิดหรือถูกยกเลิก → 401 `INVALID_API_KEY`
2. **คน:** Firebase ID token ที่ `email_verified = true` → `resolveRole()`; ไม่ได้ role → 403; ทั้ง `OWNER_EMAILS` และ `ALLOWED_EMAILS` ว่าง → ไม่มีใครเข้าได้ (มีคำเตือนตอน start)
3. **การยอมรับเงื่อนไขและนโยบาย (BL-040, SEC-008):** ผู้ใช้ที่เป็นคน **และ Personal API Key (`vxk_`) บน `/api/bot/*` และ `/mcp`** ต้องยอมรับเงื่อนไขการใช้งานและนโยบายความเป็นส่วนตัวเวอร์ชันปัจจุบัน (`src/shared/legal/versions.ts`) ก่อนใช้งาน route อื่นๆ (ยกเว้น `/api/health`, `/api/auth/me`, `/api/legal/*`, และ `DELETE /api/account`; **Service Key ของ LINE AutoCut ได้รับยกเว้น**) มิฉะนั้นจะได้ 403 `LEGAL_ACCEPTANCE_REQUIRED` พร้อมแจ้งให้ล็อกอินผ่านเว็บแอปเพื่อกดยอมรับ; การยอมรับเก็บฝั่งเซิร์ฟเวอร์ใน `legalAcceptances/{uid}` พร้อมเวอร์ชันและเวลา (มี in-memory TTL cache 60 วินาทีแบบจำกัดขนาดเพื่อลดการอ่าน Firestore และล้างแคชทันทีเมื่อผู้ใช้กดยอมรับหรือลบบัญชี) หากเวอร์ชันเปลี่ยน ระบบจะให้ยอมรับใหม่โดยอัตโนมัติ

ผลลัพธ์: ไม่มี token/คีย์ผิด → 401 `AUTH_REQUIRED` / `INVALID_API_KEY`; ไม่มี `X-On-Behalf-Of` → 400 `ON_BEHALF_OF_REQUIRED`; ไม่มีสิทธิ์ → 403 `EMAIL_NOT_ALLOWED` / `OWNER_ONLY` / `KEY_NOT_ALLOWED_HERE` / `LEGAL_ACCEPTANCE_REQUIRED` / `VOICE_CLONE_CONSENT_REQUIRED`; เครดิตไม่พอ → 402 `INSUFFICIENT_CREDITS`; เกินวงเงินต่อวัน/เพดานต้นทุน → 429 `KEY_DAILY_CREDIT_LIMIT` / `SERVICE_KEY_DAILY_CAP_REACHED`

## การลบบัญชีและข้อมูลทั้งหมด (`DELETE /api/account`, BL-044)
- เฉพาะผู้ใช้ที่ล็อกอินด้วย Firebase Auth และลบได้เฉพาะบัญชีของตนเอง (`authUser.uid`) เท่านั้น ต้องส่ง `{ confirm: true }` และในหน้าตั้งค่าต้องติ๊กยืนยัน + พิมพ์คำว่า `ลบบัญชี`
- ลบ: ประวัติและไฟล์เสียงที่สร้าง (`users/{uid}/recordings`, Storage `users/{uid}/audio/*`), **คลังประวัติบอททั้งหมดของบัญชี (`botArchive/summary/records` ที่ `ownerUid == uid`, ไฟล์ `bot-audio/*`, และ `botArchive/summary/directCache` ของผู้ใช้ — SEC-007)**, โปรไฟล์/การตั้งค่า/รายการโปรด, เสียงที่โคลน/ออกแบบที่ Gemini + preview cache (คงไฟล์เสียงยินยอมและเอกสารใน `voices` ไว้ 1 ปีก่อนลบอัตโนมัติ), รูปสลิปทั้งหมด + เอกสารสลิปที่ยังไม่ approved แบบวนเป็น batch จนครบทุกใบแม้เกิน 200 ใบ (สลิปที่ approved แล้วจะตัดอีเมล/path รูปออก คง `slipRefs` กันซ้ำ), API key ส่วนตัว (ไม่กระทบ service key ของเจ้าของ), ปิดกระเป๋าเครดิต (ตัดเครดิตคงเหลือเป็น 0 ด้วยรายการ `account_deleted` โดยไม่ลบ ledger เดิม — แจ้งเตือนก่อนยืนยัน), ทำเครื่องหมายลบ + เก็บหลักฐานการยอมรับเงื่อนไข 1 ปี, แล้วลบผู้ใช้ใน Firebase Auth เป็นขั้นตอนสุดท้าย

## กฎ Firestore / Storage (`firestore.rules`, `storage.rules`)
- ไม่มีอีเมลในกฎ — ตรวจ `request.auth.uid == userId` + claim `vcRole` + email verified
- `users/{uid}/recordings` client **สร้างไม่ได้** (เซิร์ฟเวอร์เขียน), แก้ได้แค่ `title`, ลบได้
- Storage `users/{uid}/audio/*` client อ่าน/ลบได้ของตัวเอง เขียนไม่ได้; `bot-audio/`, `consent/`, `slips/`, `voice-previews/`, `voices`, `botArchive`, `wallets`, `usage`, `stats`, `slips`, `slipRefs`, `config`, `apiKeys`, `apiKeyHashes`, `legalAcceptances` เฉพาะเซิร์ฟเวอร์ (ไม่มีกฎเปิด → default deny)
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
`GEMINI_API_KEY`, `OWNER_EMAILS` อยู่ใน `.env` (ในเครื่อง, ไม่อยู่ใน git) และ Secret Manager (production) — ดู [configuration.md](configuration.md)
