# อุดช่องโหว่ป้องกัน flood, OOM และ MCP batch amplification (SEC-003, SEC-004, SEC-006)

[← สารบัญ Changelog](../../CHANGELOG.md) · วันที่: 2026-12-15 · Branch: `fix/sec-flood-guards` · อ้างอิง: [audit-2026-12-15.md](../security/audit-2026-12-15.md)

## สรุป
ปิดช่องโหว่ความปลอดภัยระดับ High/Medium ที่บล็อกการเปิด `PUBLIC_SIGNUP` จำนวน 3 รายการ (`SEC-003`, `SEC-004`, `SEC-006`) เพื่อป้องกันการยิงคำขอ brute-force/Firestore read amplification ก่อนยืนยันตัวตน, ป้องกัน unauthenticated OOM จาก body ขนาดใหญ่ 12–35 MB, และป้องกันการข้าม rate limit ผ่าน MCP JSON-RPC batch

## สิ่งที่เปลี่ยน
1. **SEC-003 — Pre-auth per-IP rate limit, failed-auth cooldown, negative key cache และ `DELETE /mcp` rate limit**
   - เพิ่ม `src/server/floodGuards.ts` (`parseFloodGuardConfig`, `createPreAuthGuard`) ใช้ `createSlidingWindowLimiter` (เพิ่ม `peek()` และ `cost` ใน `src/server/authGuard.ts`) โดยอิง `req.ip` (`trust proxy = 1`)
   - ติดตั้งหน้า `/api/*` (ยกเว้น `/api/health`), `POST /mcp`, และ `DELETE /mcp`:
     - Pre-auth IP limiter ค่าเริ่มต้น **300 ครั้ง/นาที/IP** (`PREAUTH_LIMIT_PER_MIN`)
     - Failed-auth limiter ค่าเริ่มต้น **10 ครั้ง/นาที/IP** (`AUTH_FAIL_LIMIT_PER_MIN`) — เมื่อครบเกณฑ์ คำขอถัดไปจาก IP นั้นจะโดน 429 `AUTH_RATE_LIMITED` + `Retry-After` ทันทีก่อนเรียก Firestore หรือ Firebase Auth
   - เพิ่ม negative lookup cache แบบจำกัดขนาด (TTL 10 วินาที, สูงสุด 2,000 รายการ) ใน `createFirestoreApiKeyStore` (`src/server/apiKeyStore.ts`) เพื่อกันการยิงคีย์ปลอม `vxk_`/`vxs_` แล้วเกิด Firestore read amplification
   - เพิ่ม post-auth `botGeneralLimiter` ให้ `DELETE /mcp`
   - เพิ่มตัวแปร `PREAUTH_LIMIT_PER_MIN` และ `AUTH_FAIL_LIMIT_PER_MIN` ใน `.env.example` และ `docs/manual/configuration.md`
2. **SEC-004 — ย้ายตัว parse body ขนาด 12 MB / 35 MB ไปรันหลัง auth gate**
   - เพิ่ม `isLargeBodyPath` ใน `src/server/httpHardening.ts` และ `createPreAuthJsonParser` / `createPostAuthLargeBodyParser` ใน `src/server/floodGuards.ts`
   - Route อัปโหลดขนาดใหญ่ (`/api/tts/transcribe` 35 MB, `/api/voices/replicate` 35 MB, `/api/credits/slips` 12 MB) จะไม่ถูก `express.json` อ่าน/parse จนกว่าจะผ่าน `/api` auth gate, rate limit และ legal gate แล้ว; ผู้ไม่ยืนยันตัวตนไม่สามารถทำให้เซิร์ฟเวอร์ buffer เกิน 1 MB ได้
   - คงพฤติกรรมเดิมสำหรับผู้ใช้ที่ยืนยันตัวตนแล้ว (oversize → 413, JSON ผิดรูป → 400)
3. **SEC-006 — จำกัดขนาด MCP JSON-RPC batch และนับ rate limit ต่อรายการ**
   - อัปเดต `handleMcpJsonRpc` ใน `src/server/botMcp.ts` และ `POST /mcp` ใน `server.ts`:
     - จำกัด batch สูงสุด **10 รายการ** (`MAX_MCP_BATCH_SIZE = 10`) และ `tools/call` สูงสุด **5 รายการต่อ POST** (`MAX_MCP_TOOL_CALLS_PER_POST = 5`) — เกินคืน HTTP 400 พร้อม JSON-RPC error `-32600`
     - นับ `botGeneralLimiter` ตามจำนวนรายการใน batch (และ `botPaidLimiter` ตามจำนวน paid tool calls เช่นเดิม)
4. **ชุดทดสอบและเอกสาร**
   - เพิ่ม `src/server/floodGuards.test.ts` (รวม HTTP integration test สำหรับ unauthenticated 2 MB body → 401 และ authenticated upload → 200 / 400 / 413)
   - เพิ่ม test negative lookup cache ใน `src/server/apiKeyStore.test.ts` และ test MCP batch limit / per-item rate limit ใน `src/server/botMcp.test.ts`
   - อัปเดต `docs/manual/auth-security.md`, `docs/manual/configuration.md`, `docs/manual/bot-mcp.md`, `docs/security/audit-2026-12-15.md`, `docs/backlog.md`

## ผลกระทบและการตั้งค่าเพิ่มเติม
- ไม่เปลี่ยนสูตรคิดเงินหรือ logic ยืนยันตัวตน และไม่ผ่อนปรน rate limit เดิม
- ตัวแปร `PREAUTH_LIMIT_PER_MIN` และ `AUTH_FAIL_LIMIT_PER_MIN` เป็น optional มีค่าเริ่มต้นที่ปลอดภัยอยู่แล้ว (300 / 10 ต่อนาทีต่อ IP) ไม่ต้องเพิ่ม secret ใหม่บน Cloud Run
