# แก้ช่องโหว่ความปลอดภัยการคิดเงิน ความเป็นส่วนตัว และสิทธิ์ (SEC-005, SEC-007, SEC-008, SEC-009)

- **วันที่:** 2026-12-15
- **Branch:** `fix/sec-billing-privacy`
- **อ้างอิง:** [รายงานตรวจความปลอดภัย 2026-12-15](../security/audit-2026-12-15.md) (`SEC-005`, `SEC-007`, `SEC-008`, `SEC-009`)

## สรุปการเปลี่ยนแปลง

1. **SEC-005 — วัดความยาวเสียง non-WAV ฝั่งเซิร์ฟเวอร์ก่อนคิดเงินถอดเสียง (`POST /api/tts/transcribe`)**
   - เพิ่มโมดูล `src/server/audioDuration.ts` สำหรับตรวจ magic bytes และอ่านความยาวจริงจาก container (WAV ผ่าน `inspectWavForBilling`, MP3 เดินเฟรมจริงข้าม ID3v2, OGG Opus/Vorbis จาก granule position, MP4/M4A จาก `mvhd`/`mdhd`, WebM EBML จาก `Info.Duration` และเดิน `Cluster` + `SimpleBlock`/`Block` timecode + 20 ms สำหรับ streaming WebM จาก MediaRecorder) แทนการเดาจาก `bytes / 4000`
   - กรณีอ่านความยาวจาก container ไม่ได้ จะ fallback ไปนับ audio tokens ผ่าน Gemini `countTokens` (32 tokens/วินาที)
   - หากทุกวิธีวัดล้มเหลว จะประมาณความยาวขึ้นบนแบบปลอดภัย (`audioBytes / 1000` ≈ 8 kbps) พร้อม log คำเตือน 1 บรรทัด แทนการปฏิเสธ 400 ทันทีเพื่อไม่ให้ฟีเจอร์ไมโครโฟนพัง (ปฏิเสธ `AUDIO_TOO_LONG` เฉพาะเมื่อเกินเพดานทั้ง `bytes / 1000` และ `bytes / 4000`; หากเกินเฉพาะ `bytes / 1000` จะคิดเงินที่เพดาน 600 วินาทีแล้วทำงานต่อ)
   - คิดเงินจาก `max(measured-or-estimated, declared)` และบังคับเพดาน 600 วินาที (`maxTranscribeSec`) บนค่าที่วัดได้

2. **SEC-007 — ลบข้อมูลคลังบอทและสลิปเกิน 200 ใบให้ครบเมื่อลบบัญชี (`DELETE /api/account`)**
   - เพิ่ม `deleteUserBotArchive(uid)` ใน `src/server/botArchiveStore.ts` เพื่อลบ `botArchive/summary/records` ที่ `ownerUid == uid` (วนลูปเป็น batch จนหมด), ไฟล์ `bot-audio/*` ใน Storage, และ `botArchive/summary/directCache` ของผู้ใช้ (เพิ่มการเก็บ `ownerUid` ใน `saveBotDirect` + `botService.ts`)
   - เชื่อม `deleteUserBotArchive` เข้า `deleteUserAccount` (`src/server/accountDeletion.ts`) และ `DELETE /api/account` ใน `server.ts`
   - ปรับ `purgeUserSlips` ใน `src/server/slipStore.ts` ให้แบ่งหน้าวนลบ/anonymize เป็น batch (`listByUidBatch`) จนครบทุกใบแม้ผู้ใช้มีสลิปเกิน 200 ใบ

3. **SEC-008 — บังคับด่านยอมรับเงื่อนไข/นโยบายสำหรับ Personal API Key**
   - เพิ่ม `checkApiKeyLegalAcceptance` และ `createCachedLegalStore` (bounded TTL cache 60 วินาที, ล้าง/อัปเดตทันทีเมื่อกดยอมรับหรือลบบัญชี) ใน `src/server/legalStore.ts`
   - บังคับตรวจบน Personal API Key (`vxk_`) ทั้งใน `/api` gate (`/api/bot/*`) และ `/mcp` (คืน HTTP `403 LEGAL_ACCEPTANCE_REQUIRED` พร้อมแจ้งให้ล็อกอินเว็บแอปเพื่อยอมรับ) โดยยกเว้น Service Key (`vxs_`) ของ LINE AutoCut

4. **SEC-009 — ล้าง `vcRole` custom claim และเพิกถอน refresh tokens เมื่อถูกถอดสิทธิ์หรือลดระดับ**
   - เพิ่ม `createRoleClaimRevoker` และ `isRoleDowngrade` ใน `src/server/roleClaims.ts` และอัปเดต `syncRoleClaim` ให้เรียก `revokeRefreshTokens` เมื่อลดระดับ role
   - เมื่อ `resolveRole()` คืน `null` แต่ ID token ยังมี `vcRole` เซิร์ฟเวอร์จะล้าง `vcRole` (คง custom claims อื่นไว้) และเรียก `revokeRefreshTokens` พร้อม cooldown ในหน่วยความจำเพื่อกันลูปและไม่ยิง Auth API ทุกคำขอ

## ผลกระทบ
- ไม่มี dependency ใหม่ ไม่ต้องเปลี่ยน environment variables หรือ `firestore.rules`
- ผู้ใช้ที่อัดเสียงจากไมโครโฟน (streaming WebM ไม่มี `Info.Duration`) จะวัดความยาวได้ในเครื่องจากการเดิน `Cluster`/`Block` โดยไม่ต้องพึ่ง `countTokens` และหากทุกวิธีวัดล้มเหลวจะประมาณขึ้นบนแบบปลอดภัยแทนการคืน 400 เพื่อไม่ให้ฟีเจอร์ไมค์พัง
- ผู้ใช้ Personal API Key ที่ยังไม่ได้ยอมรับเงื่อนไขเวอร์ชันล่าสุดจะได้ `403 LEGAL_ACCEPTANCE_REQUIRED` จนกว่าจะล็อกอินผ่านเว็บแอปและกดยอมรับ
