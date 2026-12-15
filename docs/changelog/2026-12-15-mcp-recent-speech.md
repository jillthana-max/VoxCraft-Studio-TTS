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
4. **Tests & Docs**:
   - เพิ่ม unit/scope-isolation tests ใน `src/server/botMcp.test.ts` (รวม schema guard ห้าม `oneOf`/`anyOf`/`allOf`/`$ref`)
   - อัปเดต `docs/manual/bot-mcp.md` และ `docs/api-reference.md`

## ผลกระทบ
- ไม่มีการเปลี่ยนแปลงระบบคิดเงิน, auth, API key หรือ `firestore.rules`
- ทั้งสองเครื่องมืออยู่ใต้ด่านตรวจ API key และ rate limit ของ `/mcp` เดิม และไม่สามารถเรียกด้วย Firebase token ได้
