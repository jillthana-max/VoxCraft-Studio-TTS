# 2026-12-31 — ตัวสลับ TTS ไป Vertex AI

[← สารบัญ Changelog](../../CHANGELOG.md) · Branch: `feat/tts-vertex-backend`

## ทำไม
- ชน 429 `generate_requests_per_model_per_day` (เพดาน 100 ครั้งต่อวันต่อโปรเจกต์ ของทาง AI Studio) จึงต้องมีทางสำรองผ่าน Google Cloud
- เป้าหมายคือไม่ติดเพดานรายวัน ไม่ใช่ลดราคา

## สิ่งที่เปลี่ยน
- เพิ่ม `src/server/ttsBackend.ts` และ `getTtsClient()` ใน `server.ts`
- `TTS_BACKEND=vertex` → เสียงสำเร็จรูปและเสียงแคตตาล็อกสร้างผ่าน Vertex AI ด้วย service account ของ Cloud Run (ไม่ใช้ API key)
- เสียงโคลน/ออกแบบ (`voice_…`, `voicekey_…`) ยังใช้ทาง AI Studio ทุกครั้ง เพราะผูกกับโปรเจกต์/คีย์เดิม
- ไม่ตั้งค่า, ตั้งผิด, หรือไม่มีโปรเจกต์ = ทางเดิม (ไม่สลับเงียบ ๆ)
- ถอดเสียง (STT), naturalize, และ Voices API ไม่เปลี่ยน
- **ยังไม่ได้ปรับราคา** (`costUtils.ts` / `pricing.ts`) — แยกทำก่อน 1 ม.ค. 2027

## ต้องทำก่อนเปิดใช้
- เปิด Vertex AI API ในโปรเจกต์ และให้ `roles/aiplatform.user` กับ service account ของ Cloud Run
- ตั้ง env `TTS_BACKEND=vertex` (ย้อนกลับ: ลบหรือตั้งเป็น `aistudio`)
- ทดสอบด้วยประโยคสั้น 1 ประโยค (เสียง Achird) ก่อน

## ทดสอบ
- เทสต์ใหม่ `src/server/ttsBackend.test.ts`; `npm test` และ `npm run lint` ผ่าน
- ยังไม่ได้เรียก Vertex จริง
