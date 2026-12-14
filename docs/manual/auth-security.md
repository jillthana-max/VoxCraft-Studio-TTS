# ระบบล็อกอินและความปลอดภัย

[← สารบัญคู่มือ](README.md) · โค้ด: `src/components/AuthGate.tsx`, `src/utils/firebase.ts`, `server.ts` (ด่านตรวจ `/api`), `src/server/authGuard.ts`, `src/server/processGuards.ts`, `firestore.rules`

## ล็อกอิน
- Google Sign-In ผ่าน Firebase Auth แบบ popup (`signInWithPopup`)
- โดเมนที่ใช้ต้องอยู่ใน Firebase → Authentication → Settings → **Authorized domains** (`localhost` เพิ่มแล้ว; โดเมน run.app ต้องเพิ่มหลัง deploy)
- client แนบ Firebase ID token ทุกคำขอผ่าน `authFetch`

## ด่านตรวจ `/api` (ทุก route ยกเว้น `/api/health`)
ผ่านได้ 2 ทาง:
1. **Bot:** header `X-Bot-Api-Key` / `X-Api-Key` / `Authorization: Bearer` ตรงกับ `BOT_API_KEY` (≥ 16 ตัว, เทียบแบบ constant-time) — **ห้ามเข้า** route ของเจ้าของ (`/auth/me`, `/bot/history*`, `/bot/usage*`)
2. **คน:** Firebase ID token ที่ `email_verified = true` และอีเมลอยู่ใน allowlist = `OWNER_EMAILS` + `ALLOWED_EMAILS`
   - ทั้งสองค่าว่าง → **ไม่มีใครเข้าได้** (fail closed)

ผลลัพธ์: ไม่มี token → 401 `AUTH_REQUIRED`; อีเมลไม่อยู่ในรายชื่อ → 403 `EMAIL_NOT_ALLOWED`

## Rate limit (ต่อผู้ใช้/ต่อ bot, หน้าต่าง 60 วินาที, เก็บในหน่วยความจำ)

| กลุ่ม | ทั่วไป | endpoint ที่คิดเงิน |
|---|---|---|
| คน | 60 ครั้ง | 20 ครั้ง |
| bot | 60 ครั้ง | 20 ครั้ง |

เกิน → 429 + header `Retry-After` · ตัวนับหายเมื่อ restart และไม่แชร์ข้ามเครื่องบน Cloud Run

## ความทนทานของเซิร์ฟเวอร์
- promise ที่ไม่มีใครดัก → log แล้วทำงานต่อ; exception ที่หลุด → log แล้ว exit (Cloud Run เปิดใหม่)
- error ใน route → 500 `Internal server error` ไม่เปิดเผยรายละเอียด; JSON ผิดรูป → 400; body ใหญ่เกิน → 413
- header ความปลอดภัยที่มีตอนนี้: `X-Content-Type-Options: nosniff`, `Referrer-Policy`, ปิด `X-Powered-By` (ยังไม่มี CSP/HSTS — backlog)

## ความลับ
`GEMINI_API_KEY`, `BOT_API_KEY`, `OWNER_EMAILS` อยู่ใน `.env` (ในเครื่อง, ไม่อยู่ใน git) และ Secret Manager (production) — ดู [configuration.md](configuration.md)
