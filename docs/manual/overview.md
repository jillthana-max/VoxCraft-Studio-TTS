# ภาพรวมระบบ

[← สารบัญคู่มือ](README.md)

## VoxCraft Studio คืออะไร
สตูดิโอสร้างเสียงพากย์จากข้อความด้วย Gemini TTS ใช้งานผ่านเว็บ (ติดตั้งเป็นแอปได้) และผ่าน bot (REST / MCP)
ตอนนี้ใช้ได้เฉพาะเจ้าของและอีเมลที่อนุญาต

## ส่วนประกอบ

```
 เบราว์เซอร์ (React + Vite, PWA)
   │  ล็อกอิน Google ─────────────► Firebase Auth
   │  อ่าน/เขียนข้อมูลส่วนตัว ─────► Firestore (users/{uid}/…) + Firebase Storage
   │  เรียก API พร้อม ID token
   ▼
 เซิร์ฟเวอร์ Express (server.ts) ── บน Cloud Run (production) / npm run dev (ในเครื่อง)
   │  ตรวจ token/BOT_API_KEY, rate limit
   ├──► Gemini API (TTS, ข้อความ, ถอดเสียง, Voices API)  ← GEMINI_API_KEY
   └──► firebase-admin: ตรวจ token, คลังประวัติ bot ใน Firestore/Storage
          (ไม่มี Google credentials → ใช้หน่วยความจำแทน)

 Bot ภายนอก (OpenBot ฯลฯ) ── X-Bot-Api-Key ──► /api/bot/*, /mcp
```

## เส้นทางข้อมูลหลัก

1. **สร้างเสียงในเว็บ:** ผู้ใช้พิมพ์ข้อความ → client ส่ง `/api/tts/speak` พร้อม Firebase ID token → เซิร์ฟเวอร์ตรวจสิทธิ์ → เรียก Gemini TTS → ได้ WAV กลับ → client เก็บลงประวัติในเครื่อง (IndexedDB) และอัปโหลดขึ้น Storage + บันทึก Firestore ผ่าน `cloudSync.ts`
2. **Bot สร้างเสียง:** bot ส่ง `/api/bot/speak` หรือเรียก tool `generate_speech` ผ่าน `/mcp` พร้อม `BOT_API_KEY` → เซิร์ฟเวอร์สร้างเสียง → บันทึกคลังประวัติ bot (Firestore/Storage หรือหน่วยความจำ) เก็บ 30 วัน
3. **โคลนเสียง:** ผู้ใช้อัดเสียงตัวอย่าง + เสียงยินยอม → `/api/voices/replicate` → Gemini Voices API คืน `voiceRef` → client เก็บเป็น custom voice (ในเครื่อง + Firestore)

## ข้อมูลอยู่ที่ไหน

| ข้อมูล | ที่เก็บ | ใครเขียน |
|---|---|---|
| ประวัติเสียงในเว็บ | IndexedDB ในเบราว์เซอร์ + Firestore `users/{uid}/recordings` + Storage | client |
| preferences, favorites, custom voices, ตัวนับค่าใช้จ่าย | localStorage + Firestore `users/{uid}/…` | client |
| ตัวอย่างเสียง (preview cache) | IndexedDB ในเบราว์เซอร์ | client |
| คลังประวัติ bot | Firestore `botArchive/summary/records` + Storage `bot-audio/` (หรือหน่วยความจำ) | server |
| เสียงที่โคลน/ออกแบบ | Gemini Voices API (ใต้ `GEMINI_API_KEY`) | server |
| ความลับ | `.env` (ในเครื่อง), Secret Manager (production) | เจ้าของ |

## บริการภายนอกที่ใช้
- **Google Gemini API** — TTS (`gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-2.5-flash/pro-preview-tts`), ข้อความ (`gemini-4-hydrogen`), ถอดเสียง (`gemini-3.5-transcribe`), Voices API v1beta
- **Firebase** project `gen-lang-client-0941658607` — Auth, Firestore (database แยกชื่อ), Storage
- **Google Cloud Run / Artifact Registry / Secret Manager** — production (image build บน GitHub Actions)
- **GitHub Actions** — CI และ deploy
