# อุดช่องโหว่การคิดเงิน, เพดานแบบ atomic และต้นทุนบอทในหน้าแอดมิน

[← สารบัญ Changelog](../../CHANGELOG.md) · วันที่: 2026-12-15 · branch `fix/money-guards`

## สรุป
แก้ไขความถูกต้องด้านการคิดเงินและเพดานการใช้งาน 3 รายการ (BL-068, BL-069, BL-066) และอัปเดตสถานะ backlog

## สิ่งที่เปลี่ยน
1. **BL-068 — ตรวจ WAV header และไบต์จริงหลัง `data` chunk ก่อนคิดเงินถอดเสียง**
   - เพิ่ม `inspectWavForBilling()` ใน `src/server/wavUtils.ts` ตรวจ RIFF/WAVE, PCM format (1), จำนวน channel (1–2), sample rate (8–48 kHz), bit depth (8/16/24/32), ความสอดคล้องของ `byteRate`/`blockAlign` และคำนวณความยาวจากจำนวนไบต์จริงทั้งหมดหลัง `data` chunk เพื่อป้องกันการปลอมขนาด `data` ให้เล็กกว่าจริงหรือเพิ่มจำนวน channel เพื่อลดค่าบริการ
   - ปรับ `POST /api/tts/transcribe` ใน `server.ts` ให้ปฏิเสธไฟล์ WAV ผิดรูปด้วย `400 INVALID_WAV` และคิดความยาวไม่ต่ำกว่าไบต์จริง
2. **BL-069 — ทำเพดานสลิปรอตรวจ (≤3 ใบ) และเสียงส่วนตัว (≤5 เสียง) ให้เป็น atomic**
   - `src/server/slipStore.ts`: ย้ายการเช็กเพดาน + สร้างสลิปเข้าสู่ Firestore transaction พร้อมตัวนับต่อผู้ใช้ `slipCounters/{uid}` (และลดตัวนับเมื่ออนุมัติ/ปฏิเสธ) รวมถึง serialize ใน memory repo ให้พฤติกรรมเหมือนกัน
   - `src/server/voiceRegistry.ts`, `src/server/voiceOwnership.ts`, `server.ts`: เพิ่ม `registerVoiceWithLimit()` และ `VoiceLimitError` ใช้ตัวนับต่อผู้ใช้ `voiceCounters/{uid}` ใน Firestore transaction (และลดตัวนับใน `markVoiceDeleted`) หากยิงสร้างเสียงพร้อมกันเกินเพดานจะ rollback ลบเสียงที่ Gemini, คืนเครดิต และตอบ `409 VOICE_LIMIT` ทันที
   - เพิ่ม concurrent tests ยิงคำขอสร้างพร้อมกันทั้งสลิปและเสียงเพื่อยืนยันว่าเพดานไม่ทะลุ
3. **BL-066 — บันทึกต้นทุนบอท (`/api/bot/speak` + `/mcp`) ลง `stats` สำหรับหน้าสรุปแอดมิน**
   - เพิ่ม `botCostThb`, `botCalls` ใน `DayStats` (`src/server/creditStore.ts`) และ `summarize()` (`src/server/adminRoutes.ts`)
   - เชื่อม `recordUsage` ใน `src/server/botService.ts` และ `server.ts` ให้บันทึกเฉพาะการเรียก Gemini จริง (ไม่บันทึกซ้ำเมื่อ reuse cache) โดยไม่หักเครดิตและไม่กระทบ `effectiveMultiplier`
   - อัปเดตหน้าแอดมิน → แท็บ "สรุป" (`src/components/AdminView.tsx`) แสดงต้นทุนบอท/เจ้าของ (ไม่คิดเครดิต) แยกชัดในการ์ดและตารางรายวัน
4. **อัปเดต `docs/backlog.md` และคู่มือ**
   - ปิด BL-066, BL-068, BL-069, BL-046, BL-067; ลบ BL-025 ที่ซ้ำกับ BL-064; ระบุว่า BL-061 รวมอยู่ใน BL-074 แล้ว
   - อัปเดต `docs/manual/credits.md` และ `docs/manual/cost-tracking.md`

## ผลกระทบ
- ไม่มี env var ใหม่, ไม่ต้องแก้ `firestore.rules` (collection ใหม่ `slipCounters` และ `voiceCounters` อยู่ใต้ global default-deny และเข้าถึงจากเซิร์ฟเวอร์เท่านั้น)
- บัญชีที่มีสลิปรอตรวจหรือเสียงอยู่แล้วก่อน deploy จะ seed ค่าตัวนับอัตโนมัติใน transaction แรก
