# ระบบสร้างเสียง (Studio)

[← สารบัญคู่มือ](README.md) · โค้ด: `src/components/StudioView.tsx`, `server.ts` (`/api/tts/*`), `src/server/ttsPayload.ts`, `src/server/wavUtils.ts`, `src/shared/catalog.ts`

## ทำอะไรได้
- พิมพ์ข้อความ → สร้างเสียงพูด เลือกโมเดล ภาษา เสียง อารมณ์ และแท็กเสียง (`<breath>`, `<laugh>`, `<gasp>`, `<sigh>`)
- แบ่งเป็นหลายท่อน (segments) แต่ละท่อนตั้งอารมณ์ต่างกันได้
- **เสียงคู่สนทนา 2 คน (dual):** ผู้พูด A/B คนละเสียง; ถ้าโมเดลไม่รองรับ 2 คน (เช่น flash-lite) ระบบสร้างทีละท่อนแล้วต่อ WAV เอง
- **ผู้กำกับบทอัตโนมัติ (direct):** ส่งบทให้โมเดลข้อความ (`gemini-4-hydrogen`) แบ่งท่อนและใส่อารมณ์ให้ โดยไม่แปลหรือแก้เนื้อหา; โหมด Ultra-Human ใส่แท็กหายใจ/หัวเราะอย่างพอดี
- **ถอดเสียง:** อัดจากไมโครโฟน → `gemini-3.5-transcribe` → ข้อความ
- ฟังตัวอย่างเสียงสำเร็จรูปด้วยประโยคตัวอย่างตามภาษา/เพศ (cache ในเบราว์เซอร์)

## API

| Endpoint | Input หลัก | Output |
|---|---|---|
| `POST /api/tts/speak` | ข้อความ/ท่อน, โมเดล, เสียง, ภาษา, อารมณ์, โหมด single/dual | WAV (base64) + จำนวน token |
| `POST /api/tts/direct` | `text`, `language`, `mode` (`segments`/`dual`), `ultraHuman` | รายการท่อนพร้อมอารมณ์/ผู้พูด (ยังไม่ใช่เสียง) |
| `POST /api/tts/transcribe` | ไฟล์เสียง base64 | ข้อความ |

## โมเดล TTS ที่รองรับ
`gemini-3.8-flash-tts` (หลัก), `gemini-3.8-flash-lite-tts` (ถูก, ไม่รองรับ 2 คน), `gemini-2.5-flash-preview-tts`, `gemini-2.5-pro-preview-tts` — ราคาต่อโมเดลอยู่ใน `src/shared/costUtils.ts`

## ภาษา
auto, ไทย, อังกฤษ, ญี่ปุ่น, เกาหลี, จีน, สเปน, ฝรั่งเศส, เยอรมัน, เวียดนาม, อินโดนีเซีย (`SUPPORTED_LANGUAGES`)

## การเชื่อมต่อ
client → `authFetch` (แนบ Firebase ID token) → ด่านตรวจ `/api` → Gemini API (`GEMINI_API_KEY`) ;
Gemini โดน rate limit → `retryUtils.ts` retry อัตโนมัติ; ผลลัพธ์ไปที่ระบบ [ประวัติ](history-sync.md) และ [ค่าใช้จ่าย](cost-tracking.md)
