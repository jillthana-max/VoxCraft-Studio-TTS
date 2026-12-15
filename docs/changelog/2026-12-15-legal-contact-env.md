# 2026-12-15 — ดึงอีเมลติดต่อทางกฎหมายจากตัวแปรแวดล้อม `LEGAL_CONTACT_EMAIL`

[← สารบัญ Changelog](../../CHANGELOG.md) · Branch: `feat/legal-contact-env`

## สรุป
ย้ายช่องทางติดต่อผู้ให้บริการ/ผู้ควบคุมข้อมูลในหน้าเงื่อนไขการใช้งานและนโยบายความเป็นส่วนตัวมารับค่าจากตัวแปรแวดล้อม `LEGAL_CONTACT_EMAIL` แทนการฝังอีเมลจริงใน repo (สอดคล้องกับ `docs/rules.md` ข้อ 2) โดยแทนที่ข้อความ placeholder ตอน render เท่านั้น เพื่อไม่ให้เวอร์ชันเอกสารเปลี่ยนและไม่บังคับผู้ใช้เดิมยอมรับเงื่อนไขซ้ำ

## สิ่งที่เปลี่ยน
- **`src/shared/legal/contact.ts`** — เพิ่ม helper:
  - `parseLegalContactEmail`: ตัดช่องว่างหัวท้าย ตรวจรูปแบบอีเมลเดี่ยวความยาวไม่เกิน 254 ตัวอักษร (ไม่อนุญาตช่องว่าง, `<` `>`, ขึ้นบรรทัดใหม่, หลายอีเมล) ถ้าว่างหรือผิดรูปแบบคืน `null`
  - `buildHealthPayload`: สร้าง payload สาธารณะของ `GET /api/health` โดยคงฟิลด์เดิมครบ (`ok`, `authRequired`, `mcpPath`) และเพิ่ม `legalContactEmail`
  - `resolveLegalParagraphParts`: แทนที่ข้อความ placeholder `[กรอกอีเมลหรือช่องทางติดต่อ...]` ตอน render ด้วยอีเมลที่ผ่านการตรวจสอบ หรือข้อความกลาง (`ติดต่อผู้ให้บริการผ่านช่องทางที่ระบุในหน้าเข้าสู่ระบบ`) เมื่อไม่มีค่า โดยไม่ให้ผู้ใช้เห็นวงเล็บ placeholder หรือคำว่า `undefined`
- **`server.ts`** — อัปเดต `GET /api/health` (public, ไม่ต้องล็อกอิน) ให้คืน `buildHealthPayload(process.env)`
- **`src/hooks/useLegalContactEmail.ts`** — เพิ่ม hook ที่ดึง `/api/health` ครั้งเดียวต่อ session แล้ว cache ไว้ ใช้ได้ทั้งก่อนล็อกอิน (`AuthGate`), ตอนยอมรับเงื่อนไข (`LegalAcceptanceModal`), และจากหน้าตั้งค่า (`SettingsModal`)
- **`src/components/LegalDocumentModal.tsx`** — แทนที่ข้อความ placeholder ตอน render โดยแสดงอีเมลเป็นลิงก์ `mailto:` ผ่าน React JSX ปกติ (ไม่ใช้ `dangerouslySetInnerHTML`)
- **ไม่แก้ไข** `src/shared/legal/terms.ts`, `src/shared/legal/privacy.ts`, และ `src/shared/legal/versions.ts` เพื่อคงเวอร์ชันเดิม (`2026-12-15-draft`)
- **`.github/workflows/deploy.yml`** — ส่งต่อ GitHub variable `vars.LEGAL_CONTACT_EMAIL` เข้า `--set-env-vars` เฉพาะเมื่อมีค่า (ถ้าว่างจะไม่ส่ง ทำให้ deploy ไม่พังและค่าเป็น unset)
- **`.env.example`, `docs/manual/configuration.md`, `docs/privacy-data.md`, `docs/backlog.md`** — เพิ่มคำอธิบาย `LEGAL_CONTACT_EMAIL` และขั้นตอนตั้ง/เปลี่ยนช่องทางติดต่อ
- **`src/shared/legalContact.test.ts`, `src/server/productionStart.test.ts`** — เพิ่ม unit test และ integration test ตรวจสอบการ parse/validate, `GET /api/health`, การแทนที่ placeholder, และยืนยันว่าเวอร์ชันกฎหมายไม่เปลี่ยน

## ผลกระทบ / สิ่งที่เจ้าของต้องทำ
- ไม่ต้องเพิ่ม secret ใหม่ (`LEGAL_CONTACT_EMAIL` เป็นข้อมูลสาธารณะ)
- เมื่อพร้อมกำหนดอีเมลติดต่อจริง ให้ตั้ง GitHub repository variable `LEGAL_CONTACT_EMAIL` แล้ว redeploy (หรือใช้ `gcloud run services update voxcraft-studio --region asia-southeast1 --update-env-vars LEGAL_CONTACT_EMAIL=...`)
