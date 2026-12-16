# 2026-12-16 — บอกเหตุผลชัดเมื่อ Google ไม่ผ่านเสียงยืนยัน/เสียงตัวอย่าง

[← สารบัญ Changelog](../../CHANGELOG.md) · Branch: `fix/clone-consent-errors`

## อาการ
หลังแก้ PR #25 แล้ว ลองโคลนบนเว็บจริงยังได้ "Request was rejected by the upstream service" (400)
Log: `[upstream-http] context=voices/replicate status=400: Consent flow failed. ...` — คือ Google ฟังเสียงยืนยันแล้ว **จับคำได้ไม่ตรงกับประโยคยืนยัน** (ไม่ใช่บั๊ก format แล้ว)

## สิ่งที่เปลี่ยน
- `src/server/upstreamErrors.ts`: แมปเหตุผลที่ Google ปฏิเสธตอนโคลน → code เฉพาะ `VOICE_CONSENT_MISMATCH`, `VOICE_SPEAKER_MISMATCH`, `VOICE_AUDIO_REJECTED` (เฉพาะ `voices/replicate`)
- `server.ts`: log `error.details` ของ Gemini เพิ่ม (log เท่านั้น ไม่ส่งให้ client) เพื่อดูเหตุผลละเอียดขึ้น
- `src/shared/cloneScripts.ts` `cloneErrorText`: ข้อความไทย/อังกฤษบอกว่าต้องอัดใหม่อย่างไร + แจ้งว่าคืนเครดิตแล้ว
- หน้าโคลน: เมื่อเลือกประโยคยืนยันภาษาอังกฤษ แสดง **คำอ่านภาษาไทย** ใต้ประโยค (`consentPronunciationFor`) สำหรับคนที่อ่านอังกฤษไม่ออก — ใช้ช่วยอ่านเท่านั้น ผู้ใช้ยังต้องพูดเป็นภาษาอังกฤษ
- หน้าโคลน: คำแนะนำใต้ประโยคยืนยัน — อ่านครบตรงทุกคำ ไม่เติม "ครับ/ค่ะ" ไม่พูดอย่างอื่นก่อน/หลัง คนเดียวกับเสียงตัวอย่าง

อ้างอิง: https://discuss.ai.google.dev/t/voice-replication-createvoice-returns-http-500-with-nested-invalid-argument-for-consent-verification/195116
