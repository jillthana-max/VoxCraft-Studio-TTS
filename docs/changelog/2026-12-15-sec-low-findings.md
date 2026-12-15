# 2026-12-15 — แก้ประเด็นความปลอดภัยระดับ Low/Info (SEC-011–016) และ Scaling ประวัติบอท

[← สารบัญ Changelog](../../CHANGELOG.md) · Branch: `fix/sec-low-findings` · อ้างอิง: [audit-2026-12-15.md](../security/audit-2026-12-15.md)

## สรุป

ปิดประเด็นความปลอดภัยระดับ Low และ Info ทั้ง 6 รายการจากรายงาน Security Audit พร้อมแก้ปัญหาการสเกลของการดึงประวัติเสียงบอท (`getBotArchiveSnapshot` และ MCP `list_recent_speech`) ให้ค้นหาตาม `ownerUid` โดยตรงพร้อม fallback ปลอดภัย

## สิ่งที่เปลี่ยน

- **SEC-011 (บังคับเก็บหลักฐานเสียงยินยอม + Type guards):**
  - เพิ่ม `src/server/voiceValidation.ts` (`saveConsentAudioStrict`, `ConsentAudioStorageError`, `validateVoiceReplicatePayload`, `validateVoiceDesignPayload`)
  - ใน `POST /api/voices/replicate`: หากเก็บไฟล์ `consent/{uid}/{voiceRef}.audio` ไม่สำเร็จหรือไม่มี Storage bucket จะลบเสียงที่เพิ่งสร้างที่ Gemini (`deleteGeminiVoice`) และโยน `ConsentAudioStorageError` (503 `CONSENT_STORAGE_FAILED`) เพื่อให้ `withCharge` คืนเครดิตอัตโนมัติ (หากลงทะเบียนเสียงล้มเหลวหลังเก็บไฟล์ยินยอมแล้ว จะลบไฟล์ยินยอมออกด้วย)
  - ตรวจ `typeof === 'string'` ของอินพุตใน `/api/voices/replicate` และ `/api/voices/design` ปฏิเสธด้วย 400 แทน 500
- **SEC-012 (CSP):**
  - ตรวจสอบผล build (`dist/index.html`) แล้วไม่พบ inline `<script>` จึงถอด `'unsafe-inline'` ออกจาก `script-src` ใน `src/server/httpHardening.ts`
  - คง header เป็น `Content-Security-Policy-Report-Only` ไว้ก่อน เพื่อไม่ให้กระทบ Firebase sign-in popup และเพิ่มขั้นตอนตรวจสอบก่อน enforce ไว้ใน `docs/backlog.md` (`BL-062`)
- **SEC-013 (GitHub Actions & IAM Backlog):**
  - Pin GitHub Actions ทั้ง 4 ตัวใน `.github/workflows/ci.yml` และ `.github/workflows/deploy.yml` เป็น full commit SHA ที่ตรวจสอบจาก `gh api`
  - ไม่เปลี่ยน IAM หรือ `scripts/gcp-bootstrap.sh` โดยพลการ แต่ระบุคำสั่ง `gcloud` สำหรับ `BL-056` และ `BL-058` ใน `docs/backlog.md` เพื่อรอเจ้าของอนุมัติ
- **SEC-014 (Race Conditions & Orphan Cleanup):**
  - ย้ายการนับเพดาน active API key (20 คีย์) ของ `createPersonalKey` และ `createServiceKey` ใน `src/server/apiKeyStore.ts` เข้า `db.runTransaction` ด้วย counter collection `apiKeyCounters` (ลด counter ตอน `revokeKey` และลบตอน `deletePersonalKeysForUser`)
  - ใน `src/server/slipStore.ts` (`submitSlip`): ลบรูปสลิปที่อัปโหลดไปแล้ว (`repo.deleteImage`) เมื่อ `repo.create()` ล้มเหลว เพื่อไม่ให้ทิ้งไฟล์ค้างใน Storage
  - บันทึกเหตุผลชัดเจนใน `checkServiceKeyCap` ว่าทำไม small concurrent overshoot ของ soft daily cap สำหรับ Service Key (`vxs_`) จึงยอมรับได้
- **SEC-015 (Production Dependencies):**
  - ย้าย `@firebase/eslint-plugin-security-rules`, `@tailwindcss/vite`, `@vitejs/plugin-react`, `eslint`, และ `vite` จาก `dependencies` ไป `devDependencies` ใน `package.json` พร้อมอัปเดต `package-lock.json` (`Dockerfile` รัน `npm ci` → `npm run build && npm prune --omit=dev` อยู่แล้วจึงตัดออกจาก production container ได้ทันที)
- **SEC-016 (Upstream Error Hygiene):**
  - เพิ่ม `src/server/upstreamErrors.ts` (`mapUpstreamError`, `mapUpstreamHttpStatus`, `redactErrorSecrets`) เพื่อคืนข้อความ generic + stable error code โดยคง HTTP status code เดิม และ log ข้อความ raw ที่เซ็นเซอร์ secret แล้วฝั่งเซิร์ฟเวอร์เท่านั้น
  - คงรูปแบบการเก็บไฟล์เสียงประวัติ (`firebaseStorageDownloadTokens`) ตามเดิมและบันทึกแนวทางปรับปรุงใน `docs/backlog.md` (`BL-075`)
- **Recent-Speech Scaling (`botArchive/summary/records`):**
  - เพิ่ม `queryBotArchiveRecords` ใน `src/server/botArchiveStore.ts`: สำหรับมุมมองที่จำกัดเฉพาะเจ้าของ (`!includeLegacy` เช่น Personal Key, Service Key, และ MCP `list_recent_speech`) ให้ query ด้วย `.where('ownerUid', '==', ownerUid).orderBy('createdAtMs', 'desc').limit(...)` แทนการอ่าน 200 รายการล่าสุดทั้งระบบแล้วค่อยกรอง
  - เพิ่มไฟล์ `firestore.indexes.json` สำหรับ composite index (`records`: `ownerUid ASC`, `createdAtMs DESC`)
  - หากยังไม่ได้สร้าง index ใน Firestore (`FAILED_PRECONDITION` / code `9`) จะ log คำเตือนและ fallback กลับไปใช้ global scan ล่าสุด 200 รายการอัตโนมัติเพื่อไม่ให้ระบบสะดุด

## ผลกระทบและสิ่งที่เจ้าของต้องทำหลัง Merge

- **สร้าง Firestore Composite Index** สำหรับ `botArchive/summary/records` (`ownerUid ASC`, `createdAtMs DESC`) ด้วย `gcloud firestore indexes composite create` (ระบุในรายละเอียด PR) — ระหว่างที่ยังไม่ได้สร้าง ระบบจะ fallback ทำงานได้ปกติพร้อม log คำเตือน
- **BL-056 / BL-058 (IAM):** รันคำสั่ง `gcloud` ตามที่ระบุใน `docs/backlog.md` เมื่อพร้อมอนุมัติ
- **BL-062 (CSP Enforce):** ตรวจ console บนเว็บจริงหลัง deploy ว่าไม่มี `[Report Only]` violation ก่อนเปลี่ยนเป็น enforce
