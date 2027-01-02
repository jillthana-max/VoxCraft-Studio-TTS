# การตั้งค่าและตัวแปรแวดล้อม

[← สารบัญคู่มือ](README.md) · โค้ด: `.env.example`, `src/server/firebaseConfig.ts`, `firebase-applet-config.json`

## ตัวแปรแวดล้อม

| ตัวแปร | จำเป็น | ในเครื่อง (`.env`) | Production (Cloud Run) | ความหมาย |
|---|---|---|---|---|
| `GEMINI_API_KEY` | ✔ | `.env` | Secret `gemini-api-key` | key ของ Gemini API |
| `TTS_BACKEND` | | `.env` | env ของ Cloud Run | `vertex` = สร้างเสียงสำเร็จรูปผ่าน Vertex AI ด้วย service account (ไม่ใช้ key); อย่างอื่น/ว่าง = AI Studio เดิม; เสียงโคลน/ออกแบบใช้ AI Studio เสมอ |
| `TTS_VERTEX_PROJECT` / `TTS_VERTEX_LOCATION` | | `.env` | GitHub variable `TTS_BACKEND` (deploy ตั้ง `TTS_VERTEX_PROJECT` = โปรเจกต์ที่ deploy ให้เอง; ห้ามตั้งด้วย `gcloud run services update` อย่างเดียว เพราะ deploy ครั้งต่อไปจะล้าง) | โปรเจกต์ (ค่าเริ่มต้น `GOOGLE_CLOUD_PROJECT`) และ location (ค่าเริ่มต้น `global`) ของ Vertex; service account ต้องมี `roles/aiplatform.user` |
| `OWNER_EMAILS` | ✔ | `.env` | Secret `owner-emails` | อีเมลเจ้าของ คั่นด้วย `,` — ว่าง = ไม่มีใครเข้าได้ |
| `ALLOWED_EMAILS` | | `.env` | — | อีเมล role `trusted` (ใช้ฟรี ไม่เข้าหน้าเจ้าของ) |
| `USER_EMAILS` | | `.env` | Secret `user-emails` (ว่าง = ช่องว่าง 1 ตัว) | อีเมลผู้ทดสอบ role `user` (จ่ายเครดิต) ใช้ได้แม้ `PUBLIC_SIGNUP` ปิด — **ต้องสร้าง secret ก่อน deploy เฟส 3** |
| `ALLOW_MEMORY_CREDIT_STORE` | | — | **ห้ามตั้ง** | `true` = ให้ production start ได้โดยไม่มี Firestore (เครดิตอยู่ในหน่วยความจำ) — ใช้ใน test เท่านั้น |
| `PUBLIC_SIGNUP` | | `.env` | env ของ Cloud Run | `true` = ใครก็สมัครได้เป็น role `user` (ค่าเริ่มต้นปิด — เปิดหลังมีหน้าเงื่อนไข/PDPA เฟส 5) |
| `VOICE_LIMIT_PER_USER` | | `.env` | env ของ Cloud Run | จำนวนเสียงโคลน/ออกแบบต่อบัญชี (ค่าเริ่มต้น 5; owner ไม่จำกัด) |
| `BOT_LIMIT_DAILY_SPEAK` / `BOT_LIMIT_DAILY_DIRECT` | | `.env` | env ของ Cloud Run | เพดานจำนวนครั้งต่อวันของการใช้งาน bot ของ owner/free role (ค่าเริ่มต้น 300 / 300; production ตั้งไว้ 500 / 500 ใน `deploy.yml`) |
| `BOT_LIMIT_DAILY_THB` / `BOT_LIMIT_MONTHLY_THB` | | `.env` | env ของ Cloud Run | เพดานค่าใช้จ่าย bot ต่อวัน/เดือนของ owner/free role (ค่าเริ่มต้น ฿100 / ฿1,500; production ตั้งรายวันไว้ ฿500 ใน `deploy.yml`) |
| `API_KEY_LIMIT_DAILY_SPEAK` | | `.env` | env ของ Cloud Run | เพดานจำนวนคำขอสร้างเสียง/กำกับสคริปต์ต่อวันต่อคีย์ (และต่อบัญชี) สำหรับ Personal API Key ที่จ่ายเครดิต (ค่าเริ่มต้น 500; รีเซ็ตเที่ยงคืนเวลาไทย) |
| `PREAUTH_LIMIT_PER_MIN` | | `.env` | env ของ Cloud Run | เพดานคำขอ pre-auth ต่อ IP ต่อนาทีสำหรับ `/api/*` (ยกเว้น `/api/health`) และ `/mcp` (ค่าเริ่มต้น 300; สูงพอสำหรับผู้ใช้หลัง NAT เดียวกัน) |
| `AUTH_FAIL_LIMIT_PER_MIN` | | `.env` | env ของ Cloud Run | เพดานจำนวนครั้งที่ยืนยันตัวตนล้มเหลวต่อ IP ต่อนาที ก่อนติดคูลดาวน์ 429 + `Retry-After` (ค่าเริ่มต้น 10) |
| `PORT` | | `.env` (ตอนนี้ 6060) | Cloud Run ตั้งให้ (8080) | พอร์ตเซิร์ฟเวอร์ |
| `APP_URL` | | `.env` | GitHub variable `APP_URL` | URL ของแอป |
| `LEGAL_CONTACT_EMAIL` | | `.env` | GitHub variable `LEGAL_CONTACT_EMAIL` (ไม่บังคับ) | อีเมลติดต่อสาธารณะสำหรับหน้าเงื่อนไขการใช้งานและนโยบายความเป็นส่วนตัว (เปิดเผยผ่าน `GET /api/health`; ไม่ใช่ความลับ; ว่างหรือผิดรูปแบบ = แสดงข้อความกลางแทน) |
| `FIREBASE_PROJECT_ID` / `FIREBASE_DATABASE_ID` / `FIREBASE_STORAGE_BUCKET` | | ไม่ต้อง | ไม่ต้อง | override ค่าใน `firebase-applet-config.json` |
| `GOOGLE_APPLICATION_CREDENTIALS` | | ไม่แนะนำ | ไม่ต้อง | ไฟล์ service account; ใช้ `gcloud auth application-default login` แทนดีกว่า |
| `NODE_ENV` | | — | `production` (ใน Docker) | production = เสิร์ฟ `dist/` แทน Vite |

## Firebase config
`firebase-applet-config.json` ใช้ 2 ที่:
- client import ตรง (`src/utils/firebase.ts`) — ค่าในไฟล์นี้ **เปิดเผยได้** (Firebase web config ไม่ใช่ความลับ)
- server อ่าน `projectId`, `firestoreDatabaseId`, `storageBucket` จากไฟล์นี้ใน working directory (ถ้าไม่มี env override)

## GitHub repository variables (ตั้งโดย `scripts/gcp-bootstrap.sh`)
`GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WIF_PROVIDER`, `GCP_DEPLOY_SA`, `GCP_RUNTIME_SA`, `GCP_BUILD_SA`, `APP_URL`, และ `LEGAL_CONTACT_EMAIL` (ไม่บังคับ — เจ้าของตั้งเองได้ใน Settings → Secrets and variables → Actions → Variables) — ไม่ใช่ความลับ (เป็นชื่อ/ตัวระบุ/ข้อมูลสาธารณะ)
