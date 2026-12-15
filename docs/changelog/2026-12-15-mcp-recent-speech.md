# 2026-12-15 — เพิ่มเครื่องมือ MCP ดึงเสียงย้อนหลัง (`list_recent_speech`, `get_speech`)

## ปัญหา
บางครั้งบอทไม่ได้รับไฟล์เสียงจากผลลัพธ์ของ `generate_speech` แล้วเผลอเรียก `generate_speech` ซ้ำ ทำให้เสียค่าใช้จ่ายเพิ่มและได้เทคเสียงใหม่ เนื่องจาก MCP ยังไม่มีเครื่องมือดูรายการเสียงล่าสุดหรือดึงเสียงเดิมกลับมา

## สิ่งที่เปลี่ยน
1. **`generate_speech`** (`src/server/botMcp.ts`, `server.ts`):
   - เพิ่ม `archiveId`, `downloadPath` (`/api/bot/history/<id>/audio?download=1`) และ `hint` หนึ่งบรรทัดใน JSON summary text block (ไม่ใส่ `archiveId`/`downloadPath` หากเก็บคลังไม่สำเร็จ) โดยคงบล็อกเสียง (`content[0]`) ไว้ตามเดิม
   - อัปเดตคำอธิบายเครื่องมือให้แนะนำเรียก `get_speech` / `list_recent_speech` แทนการสร้างใหม่
2. **`list_recent_speech`** (`src/server/botMcp.ts`, `server.ts`):
   - คืนรายการเสียงล่าสุดของผู้เรียก เรียงใหม่สุดก่อน (`limit` 1–20 ค่าเริ่มต้น 10): `archiveId`, `createdAt` (ISO), `durationSec`, `format`, `voiceUsed`, `textPreview` (60 ตัวอักษรแรก), `sizeBytes`
   - ใช้ขอบเขตสิทธิ์เดียวกับ `GET /api/bot/history` สำหรับผู้เรียกด้วย API Key (Personal Key เห็นเฉพาะเจ้าของ, Service Key เห็นเฉพาะผู้ใช้ปลายทาง `X-On-Behalf-Of`)
3. **`get_speech`** (`src/server/botMcp.ts`, `server.ts`):
   - รับ `archiveId` (ตรวจด้วย `isSafeBotRecordId`), ดึงไฟล์เสียงจาก `getBotAudioBuffer(id, scope)` และคืนเป็นบล็อกเสียง MCP รูปแบบเดียวกับ `generate_speech` พร้อมสรุป JSON (ฟรี ไม่เรียก Gemini)
   - กรณีไม่พบ/หมดอายุ/เป็นของคนอื่น คืน error `Audio not found or expired.` โดยไม่เปิดเผยว่าเป็นของผู้อื่น
4. **ตัวเลือก `naturalVoice` อัตโนมัติ (default `true`) และ `naturalVoiceTags`** (`src/shared/pauseTags.ts`, `src/server/naturalVoice.ts`, `src/server/botGuard.ts`, `src/server/botMcp.ts`, `src/server/botService.ts`, `server.ts`):
   - `generate_speech` และ `POST /api/bot/speak` รันขั้นกำกับเสียงธรรมชาติ (ใส่ `<breath>`/`<laugh>`/`<sigh>`/`<gasp>` และ `[พัก X วิ]` ≤ 1 วิ ไม่เปลี่ยนคำ) ให้อัตโนมัติก่อนสังเคราะห์เสียง (รองรับ `segments` แยกท่อน) และคืน `naturalVoice: { applied, skippedReason?, tags }` ในผลลัพธ์
   - เพิ่มพารามิเตอร์ `naturalVoiceTags` (enum `["breath","sigh","laugh","gasp"]`, ค่าเริ่มต้นทั้ง 4 ตัว, `[]` = ใช้เฉพาะแท็กพัก) ใน `generate_speech`, `auto_direct_script` และ `POST /api/bot/speak` — สั่งใน prompt พร้อมบังคับตัดแท็กที่ไม่อนุญาตใน `acceptNaturalized` และในทางลัด `already_tagged` (คงแท็กพักไว้), แยก director cache fingerprint ตามชุดแท็ก, และปฏิเสธชื่อแท็กที่ไม่รู้จักด้วย error 400
   - ข้ามขั้น director อัตโนมัติ (`skippedReason: 'already_tagged'`) เมื่อสคริปต์มีแท็กเสียงหรือแท็กพักอยู่แล้ว หรือเมื่อส่ง `naturalVoice: false` (`skippedReason: 'disabled'`)
   - ใช้ direct cache (`direct2`) และคิดเครดิตผ่าน `withCharge` เดิม (owner/service key ฟรี แต่บันทึกต้นทุนใน stats 1 ครั้ง); หาก director พังจะคืนเครดิตส่วน director อัตโนมัติและ fallback สังเคราะห์ด้วยข้อความเดิม (`skippedReason: 'failed'`) โดยไม่ให้คำขอล้ม
5. **Tests & Docs**:
   - เพิ่ม unit/scope-isolation/billing/fallback/tag-filtering tests ใน `src/server/naturalVoice.test.ts`, `src/server/botMcp.test.ts` และ `src/server/botService.test.ts` (รวม schema guard ห้าม `oneOf`/`anyOf`/`allOf`/`$ref`)
   - อัปเดต `docs/manual/bot-mcp.md`, `docs/manual/credits.md` และ `docs/api-reference.md`

## ผลกระทบ
- ไม่มีการเปลี่ยนแปลงระบบคิดเงิน, auth, API key หรือ `firestore.rules`
- ทั้งสองเครื่องมืออยู่ใต้ด่านตรวจ API key และ rate limit ของ `/mcp` เดิม และไม่สามารถเรียกด้วย Firebase token ได้
