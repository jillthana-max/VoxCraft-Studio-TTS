# ข้อห้ามและข้อควรระวัง

[← สารบัญหลัก](README.md)

ใช้กับทุกคนที่แก้โปรเจกต์นี้ — คนและ AI ผู้ช่วย ข้อไหนจำเป็นต้องฝ่าฝืน ให้ถามเจ้าของก่อนและบันทึกเหตุผลไว้

## 🚫 ห้ามทำ

### เงินและเครดิต
- **ห้ามเปลี่ยนยอดเครดิตนอก `CreditStore`** (`src/server/creditStore.ts`) — ทุกการเปลี่ยนต้องเป็นรายการ ledger ใน transaction เดียวกับยอด; ห้ามแก้/ลบรายการ ledger
- **ห้ามเพิ่ม route ที่เรียก Gemini โดยไม่ผ่าน `withCharge`** (หรือเป็นของฟรีที่ cache ไว้แบบ `/api/voices/preview`)
- **ห้ามตั้ง `ALLOW_MEMORY_CREDIT_STORE` บน Cloud Run** — เครดิตจะหายตอนรีสตาร์ต

### ความลับและข้อมูลส่วนตัว
1. **ห้าม commit ความลับ** — `.env`, API key, `BOT_API_KEY`, ไฟล์ service account (`service-account*.json`), token ใดๆ
2. **ห้ามฝังอีเมลจริง** หรือข้อมูลส่วนตัวในโค้ด, test, เอกสาร — ใช้ env (`OWNER_EMAILS`) และอีเมลตัวอย่าง `@example.com` ใน test
3. **ห้ามใส่ความลับใน GitHub variables** — variables เป็นข้อมูลไม่ลับ; ความลับอยู่ใน Secret Manager เท่านั้น
4. **ห้ามสร้างไฟล์กุญแจ service account ไปใส่ GitHub** — deploy ใช้ Workload Identity Federation อยู่แล้ว
5. **ห้าม log** ความลับ, ID token, เนื้อหา `.env`

### เงินและค่าใช้จ่าย
6. **ห้ามเพิ่มทางที่เรียก Gemini ได้โดยไม่ผ่านด่านตรวจ `/api`** (route ใหม่ต้องอยู่ใต้ `/api` หรือมีการตรวจสิทธิ์เทียบเท่า)
7. **ห้ามใช้ข้อมูลที่ client เขียนได้เป็นยอดเงิน/เครดิต** (เช่น `costLedger` ใน Firestore ของผู้ใช้) — ยอดเงินต้องให้เซิร์ฟเวอร์คุมเท่านั้น
8. **ห้ามปิดหรือผ่อน rate limit** ของ endpoint ที่คิดเงิน โดยไม่มีตัวป้องกันอื่นมาแทน

### สิทธิ์และความปลอดภัย
9. **ห้ามเปิด `firestore.rules` / Storage rules แบบกว้าง** (เช่น `allow read, write: if true`) แม้แค่ชั่วคราว
10. **ห้ามให้ API key (ส่วนตัว/Service) เข้า route นอก `/mcp`, `POST /api/bot/speak`, `/api/bot/history*`** — โดยเฉพาะ `/auth/me`, `/admin/*`, `/credits/*`, `/keys/*`, `/bot/usage*` (`BOT_API_KEY` เดิมเลิกใช้แล้ว)
11. **ห้ามเพิ่มสิทธิ์ IAM แบบทั้ง project** ให้ service account ถ้าจำกัดเฉพาะทรัพยากรได้ (เช่น bucket เดียว)
12. **ห้ามแก้ Workload Identity ให้ branch อื่นนอกจาก `main` deploy ได้** โดยไม่ได้ตกลงกับเจ้าของ
13. **ห้ามข้ามขั้นเสียงยินยอม** ตอนโคลนเสียง ไม่ว่าจะผ่านเว็บ, bot หรือ LINE

### git และการ deploy
14. **ห้าม push ตรงเข้า `main`** — ทำบน branch แล้วเปิด PR (push เข้า `main` = deploy production ทันที)
15. **ห้าม force-push** branch ที่คนอื่นใช้ และห้ามใช้ `--no-verify`
16. **ห้ามลบ/แก้ Secret, service account, หรือ Cloud Run service ด้วยมือ** โดยไม่อัปเดต `scripts/gcp-bootstrap.sh` และ `docs/deploy.md`
17. **ห้ามกลับไปใช้ `--legacy-peer-deps`** — ถ้าติด peer conflict ให้แก้เวอร์ชันให้ตรงกัน
18. **ห้ามแก้หรือ deploy ผ่าน Google AI Studio อีก** — จะเปิดเซิร์ฟเวอร์เก่า `voxcraft-studio-jill-tts` ขึ้นมาใหม่และอาจ push ทับ GitHub; แก้โค้ดผ่าน repo นี้เท่านั้น
19. **ห้ามเพิ่มทางเรียก Gemini ให้ bot ที่ไม่ผ่าน `botService`** — กันซ้ำและเพดานรายวัน/เดือนอยู่ที่นั่น
20. **ห้ามแก้ Firestore/Storage rules ใน Firebase console** — แก้ `firestore.rules` / `storage.rules` ใน repo แล้ว deploy ด้วย `node scripts/deploy-rules.mjs` (console จะถูกเขียนทับ และไม่มีประวัติ)
21. **ห้ามเปิด `PUBLIC_SIGNUP=true` ก่อนระบบเครดิต (เฟส 3) พร้อม** — role user ใช้ของเสียเงินไม่ได้อยู่แล้ว แต่เปิดเร็วไปจะมีบัญชีขยะ
22. **ห้ามสังเคราะห์เสียง custom โดยไม่ผ่าน `checkVoiceAccess`** — ทุกทาง (เว็บ, REST, MCP) ต้องตรวจเจ้าของเสียง

## ✅ ทำได้ / ควรทำ

1. ทำงานบน branch ใหม่ทุกครั้ง แล้วเปิด PR ให้ CI ผ่านก่อน merge
2. เขียน test ก่อนแก้โค้ด (ดู test ล้มก่อน แล้วค่อยให้ผ่าน) และรัน `npm test` + `npm run lint` ก่อน commit
3. เปลี่ยนพฤติกรรมระบบไหน → แก้คู่มือใน `docs/manual/` + เพิ่ม changelog ใน commit/PR เดียวกัน
4. ตั้งค่าใหม่ผ่าน env ไม่ใช่ค่าคงที่ในโค้ด แล้วเพิ่มใน `.env.example` + [configuration.md](manual/configuration.md)
5. ความลับใหม่ → สร้างใน Secret Manager + เพิ่มใน `gcp-bootstrap.sh` และ `--set-secrets` ใน `deploy.yml`
6. rollback ได้ทันทีด้วย `gcloud run services update-traffic` (ดู [deploy.md](deploy.md#rollback))
7. รันในเครื่องโดยไม่มี Google credentials ได้ — ระบบจะใช้หน่วยความจำแทน (ประวัติ bot หายเมื่อ restart)

## ⚠️ ข้อควรระวัง (จุดที่พลาดง่าย)

| เรื่อง | ระวังอะไร |
|---|---|
| `OWNER_EMAILS` ว่าง | ไม่มีใครล็อกอินได้เลย (ตั้งใจให้เป็นแบบนี้) |
| เพิ่ม/ย้ายอีเมลใน `OWNER_EMAILS`/`ALLOWED_EMAILS` | ผู้ใช้คนนั้นต้องเปิดแอปใหม่ 1 ครั้ง (ระบบอัปเดต claim `vcRole` และรีเฟรช token เอง) |
| deploy rules ก่อนผู้ใช้มี claim `vcRole` | ผู้ใช้ที่ยังไม่เคยเปิดแอปหลังเฟส 2 จะอ่าน Firestore ไม่ได้จนกว่าจะเปิดแอป 1 ครั้ง |
| โดเมนใหม่ (run.app, โดเมนตัวเอง) | ต้องเพิ่มใน Firebase Authorized domains ไม่งั้นล็อกอินไม่ได้ |
| เปลี่ยนโดเมน | ผู้ใช้ OpenBot ต้องแก้ URL ใน bot เอง |
| Node ในเครื่อง | ต้อง ≥ 24.12 (`engines`); Node 22 รันได้แต่มีคำเตือน |
| เสียงที่โคลน | อยู่ใต้ Gemini key เดียว ยังไม่ผูกเจ้าของ — ห้ามเปิดให้คนนอกจนกว่าจะทำระบบเจ้าของเสียง |
| ค่าใช้จ่ายในเว็บ | เป็นตัวประมาณ ไม่ใช่บิลจริงของ Google |
| `BOT_API_KEY` หลุด | เปลี่ยนใน Secret Manager แล้ว redeploy ทันที, แจ้งผู้ใช้ bot |
| ไฟล์ `.sh` | ต้องเป็น LF (`.gitattributes` ดูแลให้แล้ว) ไม่งั้นรันใน Git Bash ไม่ได้ |
| Rate limit | อยู่ในหน่วยความจำ — หายเมื่อ restart และแยกกันต่อ instance |
