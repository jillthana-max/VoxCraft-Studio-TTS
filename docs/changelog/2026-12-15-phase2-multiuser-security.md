# 2026-12-15 — เฟส 2: ระบบหลายผู้ใช้ + ความปลอดภัย

**Branch:** `feat/phase2-multiuser` · **แผน:** [phase2-multiuser-security.md](../superpowers/plans/2026-12-15-phase2-multiuser-security.md)

## สรุป
วางรากฐานให้หลายคนใช้ได้อย่างปลอดภัย แต่ **ยังไม่เปิดให้คนนอกสมัคร** (`PUBLIC_SIGNUP` ปิดไว้จนกว่าระบบเครดิตเฟส 3 จะพร้อม)

## สิ่งที่เปลี่ยน
- **ระดับผู้ใช้:** owner / trusted / user ตัดสินที่เซิร์ฟเวอร์ แล้วเขียนเป็น custom claim `vcRole` — แอปรีเฟรช token เองเมื่อ claim เปลี่ยน
- **role user** ใช้ของเสียเงินไม่ได้ (402 `CREDITS_REQUIRED`) จนกว่าจะมีเครดิต; หน้าเจ้าของเฉพาะ owner (403 `OWNER_ONLY`)
- **เจ้าของเสียง:** ทะเบียน `voices/{voiceRef}`, ตรวจทุกครั้งก่อนสังเคราะห์ (เว็บ, REST, MCP, ผู้พูด B), เพดาน 5 เสียง/บัญชี (owner ไม่จำกัด), ลบเสียงได้ (ลบที่ Gemini), เก็บสำเนาเสียงยินยอม, เสียงเก่าเป็นของ owner อัตโนมัติ
- **ประวัติ:** เซิร์ฟเวอร์เป็นคนเก็บ MP3 + record; เบราว์เซอร์อัปโหลดไม่ได้แล้ว; ลบอัตโนมัติ 30 วัน (Firestore TTL + Storage lifecycle)
- **HTTP:** body 1MB (35MB เฉพาะอัปโหลดเสียง), HSTS/X-Frame-Options/CSP report-only, `trust proxy`
- **กฎ Firestore/Storage** อยู่ใน repo แล้ว ไม่มีอีเมล ตรวจ uid + `vcRole`; deploy ด้วย `scripts/deploy-rules.mjs`
- คำเตือนตอน start เมื่อไม่มีอีเมลเจ้าของ; start ล้มแล้ว process ออก (Cloud Run เปิดใหม่)
- ไฟล์ใหม่: `roleClaims.ts`, `voiceOwnership.ts`, `voiceRegistry.ts`, `historyStore.ts`, `httpHardening.ts`, `storage.rules`, `scripts/deploy-rules.mjs`, `scripts/setup-retention.sh`

## ผลกระทบ
- service account `voxcraft-runtime` ต้องมี `roles/firebaseauth.admin`
- ลำดับการปล่อย: deploy โค้ด → เจ้าของเปิดแอป 1 ครั้ง (ได้ claim) → deploy กฎ → ตั้ง retention
- ลบเสียงในเว็บ = ลบที่ Gemini จริง (เดิมลบแค่ในเว็บ)
