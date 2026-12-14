# ระบบเสียง (Voice Lab)

[← สารบัญคู่มือ](README.md) · โค้ด: `src/components/VoiceLabView.tsx`, `src/components/VoicePickerModal.tsx`, `server.ts` (`/api/voices*`), `src/shared/voiceFilter.ts`, `src/shared/catalog.ts`

## ทำอะไรได้
- **แคตตาล็อกเสียงสำเร็จรูป** ของ Gemini — กรองตามเพศ, ระดับเสียง (ต่ำ/กลาง/สูง), บริบทการใช้, สำเนียง; แบ่งหน้า (`page_size`)
- **รายการโปรด** — ปักหมุดเสียงที่ใช้บ่อย (localStorage + Firestore `favorites`)
- **โคลนเสียง (replicate)** — อัดเสียงตัวอย่าง + อัด **เสียงยินยอม** (อ่านประโยคยินยอม `CONSENT_STATEMENT_*`) → ได้ `voiceRef` ใช้สร้างเสียงได้เหมือนเสียงสำเร็จรูป
- **ออกแบบเสียง (design)** — บรรยายลักษณะเสียงเป็นข้อความ → Gemini สร้างเสียงใหม่
- **รายการเสียงของ project** — `/api/voices` ดึงเสียงที่โคลน/ออกแบบไว้จาก Gemini Voices API

## API

| Endpoint | หมายเหตุ |
|---|---|
| `GET /api/voices` | เสียง custom ทั้งหมดใต้ `GEMINI_API_KEY` |
| `GET /api/voices/catalog?page_size=…` | เสียงสำเร็จรูป + ตัวกรอง |
| `POST /api/voices/replicate` | ต้องมี `displayName`, `sourceAudioBase64`, `consentAudioBase64` — ขาดอย่างใดอย่างหนึ่ง = 400 |
| `POST /api/voices/design` | คำบรรยายเสียง → เสียงใหม่ |

ทั้งหมดเรียก `https://generativelanguage.googleapis.com/v1beta/voices` ด้วยโมเดล `gemini-3.8-flash-tts`

## ข้อควรระวัง
- เสียงที่โคลนทั้งหมดอยู่ใต้ API key เดียว **ยังไม่มีบันทึกว่าเสียงไหนเป็นของใคร** — ปลอดภัยเพราะตอนนี้มีผู้ใช้คนเดียว แต่ต้องแก้ก่อนเปิดให้คนนอก (backlog: ความเป็นเจ้าของเสียง)
- custom voices เก็บฝั่ง client (localStorage + Firestore `customVoices`) — ถ้าลบในเว็บ ไม่ได้ลบที่ Gemini
