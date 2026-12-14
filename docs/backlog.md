# Issue Backlog — งานค้างทั้งหมด

[← สารบัญหลัก](README.md) · อัปเดตล่าสุด: 2026-12-14

ลำดับความสำคัญ: **P0** ต้องทำก่อนขั้นถัดไป · **P1** ต้องทำก่อนเปิดให้คนนอกใช้ · **P2** ควรทำ · **P3** ทำเมื่อว่าง
อ้างอิง "spec §" = [design spec](superpowers/specs/2026-12-14-voxcraft-public-launch-design.md)

## 🔥 กำลังทำ

| ID | งาน | P | ใคร | หมายเหตุ |
|---|---|---|---|---|
| BL-005 | อัปเกรด Node ในเครื่องเป็น 24.12+ | P2 | เจ้าของ | `winget install OpenJS.NodeJS` |
| BL-059 | เปลี่ยน URL ใน OpenBot เป็น `https://voxcraft-studio-frkhygtj2q-as.a.run.app/mcp` | P1 | เจ้าของ | บอทใช้ไม่ได้จนกว่าจะเปลี่ยน (ตัวเก่าปิดแล้ว) |
| BL-060 | ลบเซิร์ฟเวอร์เก่าของ AI Studio `voxcraft-studio-jill-tts` (asia-east1) ถาวร | P2 | AI (เจ้าของอนุมัติ) | ปิดไม่ให้คนนอกเข้าแล้ว 2026-12-14; ลบหลัง BL-059 + ผ่านไปสักพัก |
| BL-061 | `generate_speech` รับผลจาก `auto_direct_script` (segments) ได้ตรงๆ — บอทเคยส่ง JSON มาเป็นข้อความ | P2 | AI | |

## 📋 เฟส 2 — หลายผู้ใช้ + ความปลอดภัย (spec §5.1, 5.6, 5.9)

| ID | งาน | P |
|---|---|---|
| BL-010 | บทบาท owner/user, ใครก็สมัครด้วย Google ได้ (เลิก allowlist) | P1 |
| BL-011 | เอาอีเมลออกจาก `firestore.rules` → ใช้ custom claims | P1 |
| BL-012 | ความเป็นเจ้าของเสียง: บันทึก `ownerId` ทุกเสียง, ตรวจก่อนสังเคราะห์, ย้ายเสียงเดิมเป็นของเจ้าของ | P1 |
| BL-013 | เซิร์ฟเวอร์เป็นคนเขียนประวัติเสียง, ห้าม client อัปโหลด Storage เอง, ลบอัตโนมัติ 30 วัน | P1 |
| BL-014 | จำกัดขนาด body ต่อ route (ตอนนี้ 35MB ทุก route) | P1 |
| BL-015 | security headers: CSP, HSTS, frame-ancestors | P1 |
| BL-016 | rate limit ที่เกี่ยวกับเงินย้ายไป Firestore; `trust proxy` บน Cloud Run (ตอนนี้ bot ทุกตัวแชร์โควตาเดียว) | P1 |
| BL-017 | จำกัดจำนวนเสียงต่อผู้ใช้ (ค่าเริ่มต้น 5) | P1 |

## 💰 เฟส 3 — เครดิต, สลิป, แอดมิน (spec §5.2–5.5, 5.8)

| ID | งาน | P |
|---|---|---|
| BL-020 | ledger เครดิตฝั่งเซิร์ฟเวอร์ (1 บาท = 100 เครดิต, append-only, transaction) | P1 |
| BL-021 | ตารางราคา (ต้นทุน × 4) + หักก่อนเรียก Gemini + คืนเมื่อล้มเหลว + ขั้นต่ำ/ความยาวสูงสุด | P1 |
| BL-022 | ตัวอย่างเสียงสำเร็จรูป cache ที่เซิร์ฟเวอร์ แชร์ทุกคน | P1 |
| BL-023 | หน้าเติมเครดิต: แพ็ก, อัปโหลดสลิป, อ่าน QR กันสลิปซ้ำ | P1 |
| BL-024 | หน้าแอดมิน: คิวสลิป, อนุมัติ/ปฏิเสธ, ราคา, แพ็ก, ปรับเครดิต, รายได้ vs ต้นทุน | P1 |
| BL-025 | ตรวจสลิปอัตโนมัติ (SlipOK/EasySlip) | P3 |

## 🔑 เฟส 4 — API key ส่วนตัว + LINE AutoCut (spec §5.7, 5.12)

| ID | งาน | P |
|---|---|---|
| BL-030 | ผู้ใช้สร้าง/ยกเลิก API key ส่วนตัว (hash, แสดงครั้งเดียว, วงเงินต่อวัน) | P1 |
| BL-031 | service key สำหรับ LINE AutoCut + `X-On-Behalf-Of` + เพดาน ฿500/วัน + แจ้งเตือน 80% | P2 |
| BL-032 | ย้าย OpenBot ของเจ้าของไปใช้ key ส่วนตัว แล้วลบ `BOT_API_KEY` | P2 |

## ⚖️ เฟส 5 — กฎหมายและตรวจความปลอดภัย (spec §5.9 #11, 5.12)

| ID | งาน | P |
|---|---|---|
| BL-040 | หน้าเงื่อนไขการใช้งาน + นโยบายความเป็นส่วนตัว (ไทย) ให้เจ้าของ/ทนายตรวจ, บันทึกเวอร์ชันที่ยอมรับ | P1 |
| BL-041 | เก็บหลักฐานยินยอม 1 ปีหลังลบเสียงแล้วลบอัตโนมัติ | P1 |
| BL-042 | security audit เต็มรูปแบบ (OWASP Top 10) หลังเปลี่ยนระบบสิทธิ์ | P1 |
| BL-043 | ลบไฟล์ 30 วันต้องทำงานแม้ Cloud Run ไม่มี instance (Firestore TTL + Storage lifecycle หรือ Cloud Scheduler) | P1 |
| BL-044 | ปุ่ม "ลบบัญชีและข้อมูลทั้งหมด" + ขั้นตอนรับคำขอเจ้าของข้อมูล (เข้าถึง/ลบ/ถอนยินยอม) — ดู [privacy-data.md](privacy-data.md) | P1 |
| BL-045 | ให้ทนายตรวจประเด็น ⚖️ ใน [privacy-data.md](privacy-data.md) (เสียง = biometric?, ส่งข้อมูลต่างประเทศ, เก็บสลิปนานเท่าไร) และกำหนดช่องทางติดต่อเรื่องข้อมูล | P1 |
| BL-046 | ตั้ง budget alert ใน Cloud Billing / Gemini เพื่อจับค่าใช้จ่ายพุ่ง (runbook ข้อ 5) | P1 |

## 🔧 เรื่องเล็กจาก code review เฟส 1 (เลื่อนไว้)

| ID | เรื่อง | P |
|---|---|---|
| BL-050 | `GOOGLE_APPLICATION_CREDENTIALS` ชี้ไฟล์ที่ไม่มี แต่มี gcloud ADC → ระบบเปิด Firestore แล้วล้มกลับหน่วยความจำแบบเงียบ | P3 |
| BL-051 | `startServer()` ไม่ได้ await — start ล้มแล้ว log บอกว่ายังทำงาน | P2 |
| BL-052 | log "credentials not found" ขึ้นทั้งที่สาเหตุคือไม่มี project ID | P3 |
| BL-053 | ไม่มีคำเตือนตอน start ถ้า `OWNER_EMAILS`/`ALLOWED_EMAILS` ว่าง | P2 |
| BL-054 | `npm test` glob ไม่มีเครื่องหมายคำพูด — test ที่ลึกกว่านี้อาจไม่รันบน Linux | P2 |
| BL-055 | GitHub Actions: checkout/setup-node v4 → v5, ล็อก google-github-actions เป็น commit SHA | P2 |
| BL-056 | bootstrap: จำกัดสิทธิ์ runtime SA เฉพาะ bucket/secret ที่ใช้; ไม่เปลี่ยน project ตั้งต้นของ gcloud; กันค่า secret ว่าง; ตรวจ `BOT_API_KEY` ≥ 16 ตัว | P2 |
| BL-058 | ลบของที่ไม่ใช้แล้วหลังเปลี่ยนไป build image บน GitHub: `voxcraft-builder` SA, bucket `run-sources-*`/`*_cloudbuild` และส่วนนั้นใน `gcp-bootstrap.sh`; ตัด role `cloudbuild.builds.editor` ของ deployer | P3 |
| BL-057 | `npm audit` 4 moderate ในเครื่องมือ build PWA (แก้ได้เมื่อ vite-plugin-pwa ออกเวอร์ชันใหม่) | P3 |

## ✅ ปิดแล้ว

| ID | งาน | ปิดใน |
|---|---|---|
| BL-001–004 | ตั้งค่า Google Cloud, deploy ครั้งแรก, เพิ่มโดเมนใน Firebase, ทดสอบบนเว็บจริง | PR #1, #2 (2026-12-14) |
| — | bot ส่งคำขอซ้ำแล้วถูกคิดเงินซ้ำ + ไม่มีเพดานรายวัน/เดือน | branch `feat/bot-dedup-limits` |
| — | เซิร์ฟเวอร์ crash เมื่อไม่มี Google credentials | `6408217` |
| — | `npm install` ต้องใช้ `--legacy-peer-deps` | `0138fdc` |
| — | อีเมลเจ้าของฝังในโค้ดเซิร์ฟเวอร์ | `6ff6bbf` |
| — | error handler เปลี่ยน 400/413 เป็น 500 | `2f72f76` |
| — | สิทธิ์ deploy กว้างเกิน (ทุก branch, storage.admin) | `0ee9a79` |
