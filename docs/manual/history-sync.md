# ระบบประวัติและซิงก์คลาวด์

[← สารบัญคู่มือ](README.md) · โค้ด: `src/components/HistoryView.tsx`, `src/utils/storage.ts`, `src/utils/cloudSync.ts`, `src/utils/audioClient.ts`, `src/utils/mp3Encoder.ts`, `src/shared/cloudHelpers.ts`, `firestore.rules`

## ทำอะไรได้
- ทุกเสียงที่สร้างในเว็บถูกบันทึกลงประวัติอัตโนมัติ
- เล่นซ้ำ, ลบทีละรายการ/ทั้งหมด, ดาวน์โหลด **WAV**, **MP3** (แปลงในเบราว์เซอร์) หรือ **ZIP** ทั้งชุด
- เปิดจากอีกเครื่องที่ล็อกอินบัญชีเดียวกันก็เห็นประวัติเดียวกัน

## การบันทึกไฟล์ลงเครื่อง (`src/utils/saveFile.ts`)
- **iPhone/iPad:** เปิดหน้าต่างแชร์ของระบบ (`navigator.share` ส่งเฉพาะไฟล์) → "บันทึกไปยังไฟล์" เปลี่ยนชื่อได้ หรือส่งเข้า LINE/แอปอื่น
  - iOS เปิดหน้าต่างแชร์ได้เฉพาะช่วงสั้นๆ หลังแตะ ถ้าเตรียมไฟล์นานเกินไปจะขึ้นแผ่น "ไฟล์พร้อมแล้ว" ให้แตะอีกครั้ง (`SaveFilePrompt.tsx`)
  - เบราว์เซอร์ที่แชร์ไฟล์ไม่ได้ (เช่นที่ฝังในบางแอป) ใช้การดาวน์โหลดปกติ
- **เครื่องอื่น:** ดาวน์โหลดปกติ
- แอปรูปภาพของ iPhone ไม่รับไฟล์เสียง (รับแค่รูปและวิดีโอ)
- ไฟล์ที่มีเฉพาะบนคลาวด์ต้องดึงมาก่อน จึงต้องตั้ง **CORS** ที่ bucket ให้ที่อยู่เว็บ (ดู [deploy.md](../deploy.md)) และดึงด้วย `cache: 'no-store'` เพราะสำเนาที่เครื่องเล่นจำไว้ไม่มี header CORS

## เก็บที่ไหน (2 ชั้น)
1. **ในเครื่อง:** IndexedDB (ประวัติ + preview cache), localStorage (preferences, favorites, custom voices, ตัวนับค่าใช้จ่าย) — `storage.ts`
2. **คลาวด์:** Firestore `users/{uid}/…` (`meta/preferences`, `meta/costLedger`, `favorites`, `customVoices`, `recordings`) + Firebase Storage สำหรับไฟล์เสียง — `cloudSync.ts`
   - ตอนล็อกอิน `loadCloudStudioState(uid)` ดึงทั้งหมดมารวมกับของในเครื่อง
   - สิทธิ์ควบคุมด้วย `firestore.rules` (default deny, ตรวจรูปแบบข้อมูล, เจ้าของเท่านั้น)

## ประวัติบนคลาวด์ — เซิร์ฟเวอร์เป็นคนเขียน (`src/server/historyStore.ts`)
- ปุ่ม "สร้างและบันทึกเสียง" ส่ง `saveToHistory` ไปกับ `/api/tts/speak` → เซิร์ฟเวอร์แปลงเป็น MP3, เก็บที่ Storage `users/{uid}/audio/{id}.mp3`, เขียน `users/{uid}/recordings/{id}` แล้วตอบ `cloud` กลับมา
- เบราว์เซอร์ **อัปโหลดเองไม่ได้แล้ว** (กฎห้าม) — ทำได้แค่อ่าน, แก้ชื่อ, ลบของตัวเอง
- ลบอัตโนมัติ 30 วัน: record มี `expiresAt` (Firestore TTL) + Storage lifecycle ลบไฟล์ใน `users/` และ `bot-audio/` อายุเกิน 30 วัน (`scripts/setup-retention.sh`) — ทำงานแม้ Cloud Run ไม่มี instance
- รันในเครื่องโดยไม่มี Google credentials: ไม่มีสำเนาบนคลาวด์ (เก็บแค่ในเบราว์เซอร์)

## ข้อควรระวัง
- preferences, favorites, ตัวนับค่าใช้จ่าย ยังเป็นข้อมูลที่ client เขียนเอง → **ห้ามใช้เป็นยอดเงิน**
- record เก่าก่อนเฟส 2 ไม่มี `expiresAt` → TTL ไม่ลบ (ไฟล์เสียงถูก lifecycle ลบ แต่ record ยังค้าง)
