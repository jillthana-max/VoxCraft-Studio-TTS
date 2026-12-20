# ระบบเสียง (Voice Lab)

[← สารบัญคู่มือ](README.md) · โค้ด: `src/components/VoiceLabView.tsx`, `src/components/VoicePickerModal.tsx`, `server.ts` (`/api/voices*`), `src/shared/voiceFilter.ts`, `src/shared/catalog.ts`

## ทำอะไรได้
- **แคตตาล็อกเสียงสำเร็จรูป** ของ Gemini — กรองตามเพศ, ระดับเสียง (ต่ำ/กลาง/สูง), บริบทการใช้, สำเนียง; แบ่งหน้า (`page_size`)
- **รายการโปรด** — ปักหมุดเสียงที่ใช้บ่อย (localStorage + Firestore `favorites`)
- **โคลนเสียง (replicate)** — อัดเสียงตัวอย่าง (มี **บทให้อ่าน** ไทย/อังกฤษ สลับบทได้ + คำแนะนำการอัด) + อัด **เสียงยินยอม** (อ่านประโยคยินยอมตามภาษาที่เลือก ค่าเริ่มต้นภาษาไทย; ประโยคภาษาอังกฤษมีคำอ่านภาษาไทยกำกับ — `src/shared/cloneScripts.ts`; ห้ามแก้ถ้อยคำ เพราะ Google ตรวจว่าอ่านตรงประโยค) → ได้ `voiceRef` ใช้สร้างเสียงได้เหมือนเสียงสำเร็จรูป
- **ออกแบบเสียง (design)** — บรรยายลักษณะเสียงเป็นข้อความ → Gemini สร้างเสียงใหม่
- **รายการเสียงของ project** — `/api/voices` ดึงเสียงที่โคลน/ออกแบบไว้จาก Gemini Voices API
- **คัดลอก ID เสียง** — ทุกเสียง (พื้นฐาน, คลัง 2,000+, โคลน/ออกแบบ) แสดง id และมีปุ่มคัดลอกทั้งในการ์ด Voice Lab และหน้าต่างเลือกเสียงของ Studio; ใช้ id นี้ในพารามิเตอร์ `voice` ของ MCP/API
- **ฟังตัวอย่างเสียงฟรี** — `GET /api/voices/preview` สร้างครั้งเดียวด้วย flash-lite แล้วเก็บใน Storage `voice-previews/` ใช้ร่วมกันทุกคน (เสียงที่โคลนเก็บแยกต่อเจ้าของ, ลบเสียง → ลบตัวอย่างด้วย); เพศของเสียงสำเร็จรูปมาจากแคตตาล็อก ไม่เชื่อค่าจาก client; เสียงจากคลัง 2,000+ (id เช่น `th-th-storyteller-1`) ต้องมีอยู่ในรายการของ Google (`src/server/catalogVoices.ts`, แคช 6 ชม., client ส่ง `voiceLanguage` เป็นตัวบอกว่าเช็กภาษาไหน) เพศมาจาก Google
- **ราคา** — role `user` จ่าย 1,000 เครดิตต่อการโคลน / 500 ต่อการออกแบบ (แก้ได้ในแอดมิน); สร้างไม่สำเร็จ → คืนเครดิต — ดู [credits.md](credits.md)

## API

| Endpoint | หมายเหตุ |
|---|---|
| `GET /api/voices` | เสียง custom ทั้งหมดใต้ `GEMINI_API_KEY` |
| `GET /api/voices/catalog?page_size=…` | เสียงสำเร็จรูป + ตัวกรอง |
| `POST /api/voices/replicate` | ต้องมี `displayName`, `sourceAudioBase64`, `consentAudioBase64` — ขาดอย่างใดอย่างหนึ่ง = 400. Google ตรวจเสียงไม่ผ่าน = 400 พร้อม `code`: `VOICE_CONSENT_MISMATCH` (อ่านประโยคยืนยันไม่ตรง), `VOICE_SPEAKER_MISMATCH` (คนละเสียง), `VOICE_AUDIO_REJECTED` (ไม่ใช่เสียงคนอัดจริง) — คืนเครดิตอัตโนมัติ |
| `POST /api/voices/design` | คำบรรยายเสียง → เสียงใหม่. Google ไม่รับคำบรรยาย (นโยบายความปลอดภัย) = 400 `VOICE_PROMPT_BLOCKED` — คืนเครดิตอัตโนมัติ |

ทั้งหมดเรียก `https://generativelanguage.googleapis.com/v1beta/voices` ด้วยโมเดล `gemini-3.8-flash-tts`

Body ที่ส่งไป Gemini สร้างใน `src/server/voicesApi.ts`: โคลน = `voice.replicated.{source_audio,consent_audio}` (แต่ละตัวเป็น `{mime_type, data}`), ออกแบบ = `voice.prompted.input`; ฟิลด์ที่ API ไม่รู้จักจะถูกตอบ 400 — `sampleText` จาก client จึงไม่ถูกส่งต่อ. Response: `id` (`voice_…`, `store=true`) หรือ `key` (`voicekey_…`, `store=false`, หมดอายุ 7 วัน)

## ความเป็นเจ้าของเสียง (`src/server/voiceOwnership.ts`, `src/server/voiceRegistry.ts`)
- ทุกเสียงที่โคลน/ออกแบบถูกบันทึกใน Firestore `voices/{voiceRef}` (เซิร์ฟเวอร์เท่านั้น): `ownerUid`, ชนิด, ชื่อ, ที่เก็บเสียงยินยอม
- ก่อนสังเคราะห์ทุกครั้ง (เว็บ, REST bot, MCP) ตรวจว่าเสียง custom ทุกตัวในคำขอ (รวมผู้พูด B ในโหมด 2 คน) เป็นของผู้เรียก → ไม่ใช่ = 403 `VOICE_NOT_ALLOWED` ไม่เรียก Gemini
- เสียงเก่าที่ยังไม่อยู่ในทะเบียน: ใช้ได้เฉพาะ owner และถูกบันทึกเป็นของ **owner หลัก** (อีเมลแรกใน `OWNER_EMAILS`) อัตโนมัติเมื่อเปิดรายการเสียง — บันทึกแบบห้ามทับ ถ้ามีเจ้าของอยู่แล้วจะไม่เปลี่ยน
- API key ของ owner ทำงานในนาม owner หลักคนเดียวกันนี้
- โคลน/ออกแบบเสร็จแต่บันทึกเจ้าของไม่สำเร็จ (ลองซ้ำแล้ว) → ระบบลบเสียงที่ Gemini ทิ้ง และตอบ error ให้ลองใหม่
- `/api/voices` แสดงเฉพาะเสียงของตัวเอง
- เพดาน `VOICE_LIMIT_PER_USER` (ค่าเริ่มต้น 5) ต่อบัญชี — owner ไม่จำกัด — เกิน = 409 `VOICE_LIMIT`
- โคลนเสียง: ผู้ใช้ต้องติ๊กยอมรับเงื่อนไขการโคลนเสียง (PDPA, `VOICE_CLONE_CONSENT_VERSION`) ทุกครั้งที่เวอร์ชันเปลี่ยน (เซิร์ฟเวอร์ตรวจและบันทึกเวอร์ชัน + เวลาใน `legalAcceptances/{uid}`; หากยังไม่ยอมรับจะได้ 403 `VOICE_CLONE_CONSENT_REQUIRED` ก่อนหักเครดิต) และเซิร์ฟเวอร์เก็บสำเนาเสียงยินยอมที่ Storage `consent/{uid}/{voiceRef}.audio`
- ลบเสียงในเว็บ = `DELETE /api/voices/:voiceRef` → ลบที่ Gemini + ลบตัวอย่างเสียง + ทำเครื่องหมายลบ (`deletedAtMs`, `purgeAfterMs = +365 วัน`) ในทะเบียน `voices/{voiceRef}` โดย **เก็บไฟล์เสียงยินยอมและเอกสารเสียงไว้ 1 ปี** แล้วลบอัตโนมัติ
- **การลบหลักฐานเมื่อครบ 1 ปี (`src/server/consentRetention.ts`):** ระบบรันตัวทำความสะอาดอัตโนมัติตอนเซิร์ฟเวอร์เริ่มทำงานและทุก 12 ชั่วโมง (`startRetentionCleanupScheduler`) และเปิด endpoint เฉพาะเจ้าของ `POST /api/admin/retention/cleanup` (รองรับให้เจ้าของกดเรียกหรือตั้ง Cloud Scheduler บน Cloud Run ที่ scale to 0) เพื่อลบทั้งไฟล์ `consent/` ใน Storage และเอกสาร `voices/{voiceRef}` ที่ครบกำหนด 1 ปีแล้ว (หากลบไฟล์ใน Storage ไม่สำเร็จ จะยังไม่ลบเอกสารเพื่อลองใหม่ในรอบถัดไป)
