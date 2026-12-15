# Issue Backlog — งานค้างทั้งหมด

[← สารบัญหลัก](README.md) · อัปเดตล่าสุด: 2026-12-15

ลำดับความสำคัญ: **P0** ต้องทำก่อนขั้นถัดไป · **P1** ต้องทำก่อนเปิดให้คนนอกใช้ · **P2** ควรทำ · **P3** ทำเมื่อว่าง
อ้างอิง "spec §" = [design spec](superpowers/specs/2026-12-14-voxcraft-public-launch-design.md)

## 🔥 กำลังทำ

| ID | งาน | P | ใคร | หมายเหตุ |
|---|---|---|---|---|
| BL-005 | อัปเกรด Node ในเครื่องเป็น 24.12+ | P2 | เจ้าของ | `winget install OpenJS.NodeJS` |
| BL-060 | ลบเซิร์ฟเวอร์เก่าของ AI Studio `voxcraft-studio-jill-tts` (asia-east1) ถาวร | P2 | AI (เจ้าของอนุมัติ) | ปิดไม่ให้คนนอกเข้าแล้ว 2026-12-14; ลบหลัง BL-059 + ผ่านไปสักพัก |

## 📋 เฟส 2 — ค้างหลังทำเสร็จ

| ID | งาน | P |
|---|---|---|
| BL-062 | บังคับใช้ CSP (ตอนนี้ report-only) หลังเก็บ log ไม่พบการละเมิดสักระยะ | P2 |
| BL-063 | record ประวัติเก่าก่อนเฟส 2 ไม่มี `expiresAt` — เติมฟิลด์ หรือลบที่ไฟล์หายแล้ว | P3 |

## 💰 เฟส 3 — เครดิต, สลิป, แอดมิน (spec §5.2–5.5, 5.8)

| ID | งาน | P |
|---|---|---|
| BL-064 | ตรวจสลิปอัตโนมัติ (SlipOK/EasySlip) เสียบที่ `SlipVerifier` | P2 |
| BL-065 | ตัวอย่างเสียงของเสียงที่โคลน สร้างตอนโคลนเลย (รวมในค่าโคลน) — ตอนนี้สร้างครั้งแรกที่กดฟังแล้ว cache | P3 |
| BL-070 | สร้างหลายท่อนแล้วท่อนหลังพัง → คืนเครดิตทั้งหมด (เจ้าของจ่ายค่า Gemini ท่อนก่อนหน้า) — พิจารณาคิดตามท่อนที่สำเร็จ | P3 |
| BL-071 | ทดสอบว่าโมเดล flash-lite / 2.5 เข้าใจ `[pause Xs]` ไหม — ตอนนี้แปลงเป็น `...` แต่ยังคิดเงินช่วงพักเท่าเดิม | P3 |
| BL-072 | ตัวเลือกเพิ่มเติมของเสียงธรรมชาติ: กำหนดความยาวเป้าหมาย, ปรับปริมาณการพักทั้งสคริปต์ | P3 |
| BL-073 | ลดราคาเริ่มต้น? กำไรจริงวันแรก ×8.7 (สูงกว่าเป้า ×4) — ดูข้อมูลเพิ่มก่อนตัดสินใจ | P3 |

## 🔑 เฟส 4 — API key ส่วนตัว + LINE AutoCut (spec §5.7, 5.12)

| ID | งาน | P |
|---|---|---|

## ⚖️ เฟส 5 — กฎหมายและตรวจความปลอดภัย (spec §5.9 #11, 5.12)

| ID | งาน | P |
|---|---|---|
| BL-042 | security audit เต็มรูปแบบ (OWASP Top 10) หลังเปลี่ยนระบบสิทธิ์ | P1 |
| BL-045 | ให้ทนายตรวจประเด็น ⚖️ ใน [privacy-data.md](privacy-data.md) (เสียง = biometric?, ส่งข้อมูลต่างประเทศ, เก็บสลิปนานเท่าไร) และตั้งค่า `LEGAL_CONTACT_EMAIL` จริงก่อนเปิดสาธารณะ | P1 |

## 🔧 เรื่องเล็กจาก code review เฟส 1 (เลื่อนไว้)

| ID | เรื่อง | P |
|---|---|---|
| BL-050 | `GOOGLE_APPLICATION_CREDENTIALS` ชี้ไฟล์ที่ไม่มี แต่มี gcloud ADC → ระบบเปิด Firestore แล้วล้มกลับหน่วยความจำแบบเงียบ | P3 |
| BL-052 | log "credentials not found" ขึ้นทั้งที่สาเหตุคือไม่มี project ID | P3 |
| BL-054 | `npm test` glob ไม่มีเครื่องหมายคำพูด — test ที่ลึกกว่านี้อาจไม่รันบน Linux | P2 |
| BL-055 | GitHub Actions: checkout/setup-node v4 → v5, ล็อก google-github-actions เป็น commit SHA | P2 |
| BL-056 | bootstrap: จำกัดสิทธิ์ runtime SA เฉพาะ bucket/secret ที่ใช้; ไม่เปลี่ยน project ตั้งต้นของ gcloud; ~~กันค่า secret ว่าง~~ (ทำแล้วในเฟส 3); ตรวจ `BOT_API_KEY` ≥ 16 ตัว | P2 |
| BL-058 | ลบของที่ไม่ใช้แล้วหลังเปลี่ยนไป build image บน GitHub: `voxcraft-builder` SA, bucket `run-sources-*`/`*_cloudbuild` และส่วนนั้นใน `gcp-bootstrap.sh`; ตัด role `cloudbuild.builds.editor` ของ deployer | P3 |
| BL-057 | `npm audit` 4 moderate ในเครื่องมือ build PWA (แก้ได้เมื่อ vite-plugin-pwa ออกเวอร์ชันใหม่) | P3 |

## ✅ ปิดแล้ว

| ID | งาน | ปิดใน |
|---|---|---|
| — | ดึงอีเมลติดต่อทางกฎหมายจาก `LEGAL_CONTACT_EMAIL` ผ่าน `GET /api/health` แทน placeholder ตอน render (ไม่เปลี่ยนเวอร์ชันเอกสาร) + ส่งต่อจาก GitHub variable ใน `deploy.yml` | branch `feat/legal-contact-env` |
| SEC-005, 007, 008, 009 | ความปลอดภัยการคิดเงิน/ความเป็นส่วนตัว/สิทธิ์: วัดความยาวเสียง non-WAV ฝั่งเซิร์ฟเวอร์ (รวม WebM Cluster/Block) + `countTokens`/ประมาณขึ้นบนแบบปลอดภัย, ลบคลังบอทและสลิปแบบ batch ตอนลบบัญชี, บังคับด่านยอมรับเงื่อนไขสำหรับ Personal API Key (cache 60 วิ), ล้าง `vcRole` + `revokeRefreshTokens` เมื่อถอดสิทธิ์/ลดระดับ | branch `fix/sec-billing-privacy` |
| SEC-001, SEC-002, SEC-010 | แก้ช่องโหว่ขอบเขตบอทจาก security audit (`BL-042`): `GET /api/bot/history` แยกสรุปยอด/ซ่อน global metadata และจำกัด `?cleanup=1` เฉพาะ owner, แยกเพดาน `BOT_LIMIT_*` เฉพาะ owner/free role + เพิ่ม `API_KEY_LIMIT_DAILY_SPEAK` (500/วันต่อคีย์และต่อบัญชี), และตรวจเครดิตรวมก่อนรัน `naturalVoice` director พร้อมคืนเงิน director เมื่อสังเคราะห์เสียงพัง | branch `fix/sec-bot-scope` |
| SEC-003, SEC-004, SEC-006 | อุดช่องโหว่ flood/OOM/batch จาก security audit: เพิ่ม pre-auth per-IP limiter + failed-auth cooldown + negative API key cache + `DELETE /mcp` rate limit, ย้าย body parser 12/35 MB ไปหลัง auth gate, และจำกัด MCP JSON-RPC batch ≤ 10 รายการ (≤ 5 `tools/call`) พร้อมหัก rate limit ต่อรายการ | branch `fix/sec-flood-guards` |
| — | ตั้งค่าแท็กเสียงธรรมชาติเริ่มต้นต่อ API Key (`naturalVoiceTags` บน Personal Key + Service Key, `PATCH /api/keys/:id`, UI 4 checkboxes, ลำดับ `argument > key_default > all` + `naturalVoice.tagsSource`) | branch `feat/key-default-tags` |
| — | MCP ดึงเสียงย้อนหลัง + `naturalVoice` อัตโนมัติ (default `true`): เพิ่ม `archiveId`/`downloadPath` และ `naturalVoice` ใน `generate_speech`/`POST /api/bot/speak` + เพิ่ม `list_recent_speech` และ `get_speech` (แยกสิทธิ์ตามคีย์/ผู้ใช้, ฟรีไม่เรียก Gemini) | branch `feat/mcp-recent-speech` |
| BL-032 | ย้าย OpenBot ไปใช้ key ส่วนตัว + เลิกใช้ `BOT_API_KEY` (ลบโค้ด, `--set-secrets`, bootstrap; ลบ secret `bot-api-key` หลัง deploy) | branch `chore/remove-bot-api-key` |
| BL-030, BL-031 | เฟส 4: Personal API Key (hash, แสดงครั้งเดียว, วงเงินรายวัน, ใช้กับ `/mcp` + `/api/bot/*`) + Service Key สำหรับ LINE AutoCut (`X-On-Behalf-Of`, เพดาน ฿500/วัน, เตือน 80%, แยกเสียง/ประวัติ) | branch `jillthana-max/api-keys-ag` |
| BL-040, BL-041, BL-044 | เฟส 5: หน้าเงื่อนไข/นโยบายความเป็นส่วนตัวฉบับร่าง + บังคับยอมรับตอนเข้าแอปและก่อนโคลนเสียง, ปุ่มลบบัญชีและข้อมูลทั้งหมด + ขั้นตอนรับคำขอ PDPA, เก็บหลักฐานยินยอม 1 ปีแล้วลบอัตโนมัติ | branch `jillthana-max/legal-privacy-ag` |
| BL-066, 068, 069 | ความถูกต้องด้านเงินและเพดาน: ตรวจ WAV header + ไบต์จริงหลัง `data` (400 เมื่อผิดรูป), ทำ atomic cap สลิปรอตรวจ 3 ใบและเสียง 5 เสียง, บันทึกต้นทุน bot (`/api/bot/speak` + `/mcp`) ลง `stats` และแสดงในหน้าสรุปแอดมิน | branch `fix/money-guards` |
| BL-046 | ตั้ง budget alert ใน Cloud Billing / Gemini | เจ้าของตั้งไว้ใน Cloud Billing แล้ว (2026-12-15) |
| BL-067 | ลองหน้าเติมเครดิต/แอดมินบนเว็บจริงด้วยบัญชีที่สอง (rollout เฟส 3) | เจ้าของทดสอบบนเว็บจริงแล้ว (2026-12-15) |
| BL-074, BL-061 | บอท MCP / OpenBot ใช้การกำกับเสียงธรรมชาติแบบใหม่ (`auto_direct_script` ไม่แบ่งท่อน ไม่แก้คำ) + `generate_speech` รับ `segments`/JSON ตรงๆ + คิดเครดิตตรงกับเว็บ | branch `jillthana-max/bot-natural-voice-ag` |
| BL-001–004 | ตั้งค่า Google Cloud, deploy ครั้งแรก, เพิ่มโดเมนใน Firebase, ทดสอบบนเว็บจริง | PR #1, #2 (2026-12-14) |
| BL-020–024 | เฟส 3: เครดิต ×4 + หักก่อนเรียก/คืนเมื่อพัง, ตัวอย่างเสียงฟรีแบบ cache, เติมด้วยสลิป + กันสลิปซ้ำ, หน้าแอดมิน, `USER_EMAILS` | branch `feat/phase3-credits` |
| BL-059 | เปลี่ยน URL ของ OpenBot ไปเซิร์ฟเวอร์ใหม่ | เจ้าของทำแล้ว 2026-12-14 |
| — | ปรับหลังลองจริงเฟส 3: ปุ่มเพิ่มเสียงธรรมชาติแบบไม่แบ่งท่อน, แท็กพัก, SRT, ตัดเงียบ, ความยาวโดยประมาณ, สลิปหน้าต่างซ้อน, ซ่อนกล่องต้นทุน, 403 ประวัติบอท | branch `feat/natural-voice` |
| BL-010–017, 043, 051, 053 | เฟส 2: role owner/trusted/user + claim, กฎไม่มีอีเมล, เจ้าของเสียง + เพดาน, เซิร์ฟเวอร์เขียนประวัติ + TTL 30 วัน, body limit, security headers, trust proxy, คำเตือนตอน start | branch `feat/phase2-multiuser` |
| — | bot ส่งคำขอซ้ำแล้วถูกคิดเงินซ้ำ + ไม่มีเพดานรายวัน/เดือน | branch `feat/bot-dedup-limits` |
| — | เซิร์ฟเวอร์ crash เมื่อไม่มี Google credentials | `6408217` |
| — | `npm install` ต้องใช้ `--legacy-peer-deps` | `0138fdc` |
| — | อีเมลเจ้าของฝังในโค้ดเซิร์ฟเวอร์ | `6ff6bbf` |
| — | error handler เปลี่ยน 400/413 เป็น 500 | `2f72f76` |
| — | สิทธิ์ deploy กว้างเกิน (ทุก branch, storage.admin) | `0ee9a79` |
