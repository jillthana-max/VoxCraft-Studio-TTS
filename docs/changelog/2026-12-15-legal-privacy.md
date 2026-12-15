# 2026-12-15 — เฟส 5: เงื่อนไขการใช้งาน, นโยบายความเป็นส่วนตัว, ลบบัญชี และเก็บหลักฐานยินยอม 1 ปี

[← สารบัญ Changelog](../../CHANGELOG.md) · Branch: `jillthana-max/legal-privacy-ag` · Backlog: BL-040, BL-041, BL-044

## สรุป
เพิ่มองค์ประกอบด้านกฎหมายและความเป็นส่วนตัวตาม spec §5.12 ก่อนเปิดรับผู้ใช้ทั่วไป (ยังไม่เปิด `PUBLIC_SIGNUP`):
- ร่างหน้า **เงื่อนไขการใช้งาน** และ **นโยบายความเป็นส่วนตัว** ภาษาไทยฉบับร่าง (`2026-12-15-draft`) แยกไฟล์ข้อความเพื่อให้เจ้าของและทนายแก้ไขได้ง่าย พร้อมระบบบังคับยอมรับตอนเข้าใช้งานและก่อนโคลนเสียง
- ปุ่ม **"ลบบัญชีและข้อมูลทั้งหมด"** ในหน้าตั้งค่า พร้อมขั้นตอนยืนยันแบบเข้มงวดและเอกสารขั้นตอนรับคำขอเจ้าของข้อมูล (PDPA)
- ระบบเก็บรักษาไฟล์เสียงยินยอมและเอกสารเสียงไว้ **1 ปี** หลังลบเสียงหรือลบบัญชี แล้วลบอัตโนมัติ

## สิ่งที่เปลี่ยน

### BL-040 — เงื่อนไขการใช้งาน, นโยบายความเป็นส่วนตัว และการบังคับยอมรับ
- `src/shared/legal/versions.ts`, `src/shared/legal/terms.ts`, `src/shared/legal/privacy.ts` — แยกข้อความฉบับร่าง (`2026-12-15-draft`) และค่าคงที่เวอร์ชันไว้ในไฟล์เฉพาะ
- `src/server/legalStore.ts` — คอลเลกชัน server-only `legalAcceptances/{uid}` (พร้อม in-memory fallback) เก็บเวอร์ชันและเวลาที่ยอมรับ
- `server.ts`, `src/server/apiAccess.ts`:
  - `GET /api/auth/me` คืนสถานะ `legal` ของผู้ใช้
  - `GET /api/legal/status` และ `POST /api/legal/accept` บันทึกการยอมรับระดับแอป (`app`) และระดับโคลนเสียง (`voice_clone`)
  - ด่านตรวจ `/api` บังคับยอมรับเวอร์ชันปัจจุบันก่อนใช้งาน route อื่นๆ (403 `LEGAL_ACCEPTANCE_REQUIRED`) ยกเว้น `/api/health`, `/api/auth/me`, `/api/legal/*`, และ `DELETE /api/account`
  - `POST /api/voices/replicate` บังคับยอมรับเงื่อนไขโคลนเสียงเวอร์ชันปัจจุบันก่อนหักเครดิต (403 `VOICE_CLONE_CONSENT_REQUIRED`)
- `src/components/LegalDocumentModal.tsx`, `src/components/LegalAcceptanceModal.tsx`, `src/components/VoiceLabView.tsx`, `src/components/AuthGate.tsx`, `src/App.tsx` — หน้าต่างอ่านเอกสารฉบับร่าง, หน้าบังคับยอมรับตอนเข้าแอป/เมื่อเวอร์ชันเปลี่ยน, ช่องติ๊กยอมรับก่อนโคลนเสียง, และลิงก์ใน Footer ของทั้งหน้าล็อกอินและหน้าแอปหลัก

### BL-044 — ลบบัญชีและข้อมูลทั้งหมด + ขั้นตอนรับคำขอเจ้าของข้อมูล
- `src/server/accountDeletion.ts`, `src/server/creditStore.ts` (`closeWallet`), `src/server/slipStore.ts` (`purgeUserSlips`), `server.ts` (`DELETE /api/account`):
  - ลบได้เฉพาะบัญชีของผู้เรียก (`authUser.uid`) เท่านั้น ต้องส่ง `{ confirm: true }`
  - ลบประวัติและไฟล์เสียงที่สร้าง (`users/{uid}/recordings`, Storage `users/{uid}/audio/*`), โปรไฟล์/การตั้งค่า, เสียงที่โคลน/ออกแบบที่ Gemini + preview cache (คงหลักฐานยินยอมไว้ 1 ปี), รูปสลิปทั้งหมด + เอกสารสลิป `pending`/`rejected` (สลิป `approved` ตัดอีเมล/path รูป คง `slipRefs`), API key ส่วนตัว (มีจุดเชื่อมต่อ + TODO สำหรับ BL-030), ปิดกระเป๋าเครดิตด้วยรายการ `account_deleted` โดยไม่ลบ ledger เดิม, ทำเครื่องหมายลบบันทึกการยอมรับ 1 ปี, แล้วลบผู้ใช้ใน Firebase Auth เป็นขั้นตอนสุดท้าย
- `src/components/SettingsModal.tsx`, `src/components/TopBar.tsx` — หน้าตั้งค่าบัญชีพร้อมปุ่ม **"ลบบัญชีและข้อมูลทั้งหมด"**, คำเตือนเรื่องเครดิตคงเหลือหายทั้งหมด, ช่องติ๊กยืนยัน, และช่องพิมพ์คำว่า `ลบบัญชี`
- `docs/privacy-data.md` — เพิ่มขั้นตอนรับคำขอเจ้าของข้อมูล (เข้าถึง / ลบ / ถอนความยินยอม) พร้อมช่องทางติดต่อแบบ placeholder ให้เจ้าของกรอก

### BL-041 — เก็บหลักฐานยินยอม 1 ปีแล้วลบอัตโนมัติ
- `src/server/consentRetention.ts`, `src/server/voiceOwnership.ts`, `src/server/voiceRegistry.ts`:
  - `markVoiceDeleted` ตั้ง `deletedAtMs` และ `purgeAfterMs = +365 วัน`
  - `runRetentionCleanup` ลบไฟล์ `consent/` ใน Storage ก่อนแล้วจึงลบเอกสาร `voices/{voiceRef}` และ `legalAcceptances/{uid}` ที่ครบกำหนด 1 ปี (ถ้าลบไฟล์ Storage พลาดจะเก็บเอกสารไว้ลองใหม่รอบถัดไป)
  - รันอัตโนมัติตอนเซิร์ฟเวอร์เริ่มทำงาน + ทุก 12 ชั่วโมง (`startRetentionCleanupScheduler`) และเพิ่ม `POST /api/admin/retention/cleanup` (owner-only) สำหรับเรียกด้วยมือหรือต่อ Cloud Scheduler บน Cloud Run

## ผลกระทบ / สิ่งที่เจ้าของต้องทำก่อนเปิดใช้งานจริง
- ยัง **ไม่เปิด** `PUBLIC_SIGNUP`
- เจ้าของควรให้ทนายตรวจข้อความใน `src/shared/legal/terms.ts`, `src/shared/legal/privacy.ts` และกรอกช่องทางติดต่อผู้ควบคุมข้อมูลแทนข้อความ placeholder (BL-045)
- หลัง merge `feat/api-keys` (BL-030) ให้เชื่อมการลบ personal API keys ตรง `TODO(BL-030)` ใน `server.ts`
