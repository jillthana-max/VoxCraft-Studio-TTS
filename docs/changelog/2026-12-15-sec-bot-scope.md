# แก้ช่องโหว่ความปลอดภัยขอบเขตบอท (SEC-001, SEC-002, SEC-010)

[← สารบัญ Changelog](../../CHANGELOG.md) · Branch: `fix/sec-bot-scope` · อ้างอิง: [audit-2026-12-15.md](../security/audit-2026-12-15.md)

## สรุป
แก้ไขช่องโหว่ความปลอดภัย 3 รายการจากรายงาน audit ประจำวันที่ 2026-12-15 เพื่อปิดปัญหาข้อมูลการใช้งานรวมรั่วไหลข้ามผู้เช่า, ป้องกัน cross-tenant DoS บนเพดานบอท, และป้องกันการหักเครดิต director ฟรีเมื่อเครดิตไม่พอหรือขั้นสังเคราะห์เสียงล้มเหลว

## สิ่งที่เปลี่ยน

### 1. SEC-001: แยกข้อมูล `GET /api/bot/history` และจำกัด `?cleanup=1` เฉพาะ owner
- เพิ่ม `summarizeBotRecordsUsage()` ใน `src/server/botArchiveUtils.ts` เพื่อคำนวณสรุป `usage` จากรายการ `records` ของ caller นั้นๆ เอง
- เพิ่มตัวเลือก `scopedView` ใน `getBotArchiveSnapshot()` (`src/server/botArchiveStore.ts`): เมื่อเป็น `true` (ผู้เรียกคือ Personal API Key หรือ Service Key) จะไม่อ่าน `botArchive/summary`, ไม่คืน `storageBackend` และ `lastPurgedCount`, และไม่ยอมให้สั่ง `forceCleanup`
- ใน `server.ts`: `GET /api/bot/history` ยอมรับ `?cleanup=1` และคืนข้อมูลรวมเฉพาะ owner ที่ล็อกอินผ่าน Google (`actor === 'user' && role === 'owner'`) เท่านั้น (หน้าเว็บประวัติบอทของ owner ทำงานเหมือนเดิมทุกประการ)

### 2. SEC-002: แยกเพดานบอทตามประเภทผู้เรียก + เพดานคำขอรายวันต่อคีย์/ต่อบัญชี
- `shouldApplyGlobalBotLimits()` ใน `src/server/botService.ts`: ใช้เพดาน `BOT_LIMIT_*` (และนับลง `botArchive/summary`) เฉพาะการใช้งานบอทของ owner / free role เท่านั้น — Personal API Key ของผู้ใช้จ่ายเครดิต และ Service Key จะไม่ไปบวกยอดลง global ledger และไม่โดนบล็อกจาก global cap
- เพิ่ม `parsePersonalKeyDailyLimit()` (`API_KEY_LIMIT_DAILY_SPEAK` ค่าเริ่มต้น `500`) ใน `src/server/botGuard.ts`
- เพิ่ม `consumePersonalKeyDailyRequest()` และ `KeyDailyRequestLimitError` (429 `API_KEY_DAILY_REQUEST_LIMIT`) ใน `src/server/apiKeyStore.ts` (ทั้ง Firestore transaction บน `apiKeys/{id}` + `apiKeyDailyUsage/{uid}` และ memory store) รีเซ็ตเที่ยงคืนเวลาไทย; cache hit ไม่กินโควตา

### 3. SEC-010: ตรวจเครดิตรวมล่วงหน้าและคืนเครดิต director เมื่อสังเคราะห์เสียงล้มเหลว
- `withCharge()` ใน `src/server/billing.ts` คืน `chargeId` และ `rollback` (idempotent) สำหรับคืนทั้งเครดิตในกระเป๋าและวงเงินรายวันของคีย์
- ใน `botService.speak()` เมื่อ `naturalVoice` ทำงานสำหรับผู้ใช้จ่ายเครดิต:
  - ตรวจยอดคงเหลือล่วงหน้าให้พอ `quoteDirect + quoteSpeak` ก่อนรัน director (ไม่พอ → 402 `INSUFFICIENT_CREDITS` ทันที โดยไม่หักเครดิตและไม่กินโควตา)
  - หากขั้นสังเคราะห์เสียงล้มเหลวหลังจาก director หักเครดิตไปแล้ว ระบบจะเรียก `rollback` คืนเครดิตและวงเงินรายวันของขั้น director ให้ด้วย
  - นับ 1 คำขอ `speak()` (รวม director + synthesize) เป็น 1 hit ของ rate limit และเพดานคำขอรายวันต่อคีย์

## ผลกระทบและการตั้งค่า
- ตัวแปรแวดล้อมใหม่ (optional): `API_KEY_LIMIT_DAILY_SPEAK` (ค่าเริ่มต้น `500`) — อัปเดตใน `.env.example` และ `docs/manual/configuration.md`
- ไม่ต้องแก้ `firestore.rules` (collection `apiKeyDailyUsage` ถูก default-deny อยู่แล้ว)
- ไม่มี breaking change สำหรับหน้าเว็บของ owner (`BotHistoryView.tsx`)
