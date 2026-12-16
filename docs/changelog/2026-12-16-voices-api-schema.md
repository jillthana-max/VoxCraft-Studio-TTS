# 2026-12-16 — แก้โคลนเสียง/ออกแบบเสียงไม่สำเร็จ (Gemini ตอบ 400)

[← สารบัญ Changelog](../../CHANGELOG.md) · Branch: `fix/voices-api-payload-schema`

## อาการ
ทดลองโคลนเสียงบนเว็บจริงแล้วได้ "Request was rejected by the upstream service" (HTTP 400)
Log Cloud Run: `[upstream-http] context=voices/replicate status=400: Unknown parameter 'source_audio' at 'voice'.`

## สาเหตุ
เซิร์ฟเวอร์ส่ง body ไป `POST /v1beta/voices` ผิด schema:
- โคลน: ส่ง `voice.source_audio.inline.{mime_type,data}` แต่ API ต้องการ `voice.replicated.source_audio.{mime_type,data}` (และ `consent_audio` เช่นกัน)
- ออกแบบ: ส่ง `voice.prompt` / `voice.sample_text` แต่ API ต้องการ `voice.prompted.input` และไม่มีฟิลด์ `sample_text`
- เมื่อ `store=false` API คืน `key` (`voicekey_…`) ไม่ใช่ `id` — โค้ดเดิมไม่อ่าน `key`

อ้างอิง: https://aistudio.google.com/api-reference/voices.md

## สิ่งที่เปลี่ยน
- เพิ่ม `src/server/voicesApi.ts` (`buildReplicateVoiceBody`, `buildDesignVoiceBody`, `extractVoiceRef`) + เทสต์ `voicesApi.test.ts`
- `server.ts` ใช้ตัวสร้าง body ใหม่ทั้ง `/api/voices/replicate` และ `/api/voices/design`
- ถ้า response ไม่มี `id`/`key` → ตอบ 502 (และ `withCharge` คืนเครดิต) แทนการลงทะเบียนเสียงชื่อว่าง
- `sampleText` จาก client ยังรับได้แต่ไม่ส่งต่อให้ Gemini
