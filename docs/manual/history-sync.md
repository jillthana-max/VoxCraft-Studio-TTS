# ระบบประวัติและซิงก์คลาวด์

[← สารบัญคู่มือ](README.md) · โค้ด: `src/components/HistoryView.tsx`, `src/utils/storage.ts`, `src/utils/cloudSync.ts`, `src/utils/audioClient.ts`, `src/utils/mp3Encoder.ts`, `src/shared/cloudHelpers.ts`, `firestore.rules`

## ทำอะไรได้
- ทุกเสียงที่สร้างในเว็บถูกบันทึกลงประวัติอัตโนมัติ
- เล่นซ้ำ, ลบทีละรายการ/ทั้งหมด, ดาวน์โหลด **WAV**, **MP3** (แปลงในเบราว์เซอร์) หรือ **ZIP** ทั้งชุด
- เปิดจากอีกเครื่องที่ล็อกอินบัญชีเดียวกันก็เห็นประวัติเดียวกัน

## เก็บที่ไหน (2 ชั้น)
1. **ในเครื่อง:** IndexedDB (ประวัติ + preview cache), localStorage (preferences, favorites, custom voices, ตัวนับค่าใช้จ่าย) — `storage.ts`
2. **คลาวด์:** Firestore `users/{uid}/…` (`meta/preferences`, `meta/costLedger`, `favorites`, `customVoices`, `recordings`) + Firebase Storage สำหรับไฟล์เสียง — `cloudSync.ts`
   - ตอนล็อกอิน `loadCloudStudioState(uid)` ดึงทั้งหมดมารวมกับของในเครื่อง
   - สิทธิ์ควบคุมด้วย `firestore.rules` (default deny, ตรวจรูปแบบข้อมูล, เจ้าของเท่านั้น)

## ข้อควรระวัง
- client เป็นคนเขียน Firestore/Storage เอง → ข้อมูลพวกนี้ **เชื่อถือไม่ได้สำหรับเรื่องเงิน** (ตัวนับค่าใช้จ่ายแก้เองได้)
- `firestore.rules` ยังฝังอีเมลเจ้าของ — ถ้าเปลี่ยน `OWNER_EMAILS` ต้องแก้ rules ด้วย (backlog เฟส 2)
- ประวัติฝั่งเว็บยังไม่มีการลบอัตโนมัติ 30 วัน (มีเฉพาะคลังของ bot)
