# 2026-12-14 — เฟส 1: เซิร์ฟเวอร์เสถียร, ออกจาก AI Studio, deploy อัตโนมัติ

**Branch:** `feat/public-launch` · **Commits:** `2470534` … `0ee9a79` · **สถานะ:** CI ผ่าน, ยังไม่ merge เข้า `main`, ยังไม่ deploy จริง
**แผน:** [phase1-foundation-deploy.md](../superpowers/plans/2026-12-14-phase1-foundation-deploy.md)

## สรุปสั้น
เซิร์ฟเวอร์ไม่ crash อีกเมื่อไม่มีสิทธิ์ Google Cloud, โปรเจกต์ไม่พึ่ง AI Studio แล้ว, build/รันแบบ production ได้,
มี Docker image และ GitHub Actions ที่ test ทุก PR และ deploy ขึ้น Cloud Run เมื่อ push เข้า `main`

## สิ่งที่เปลี่ยน (เรียงตาม commit)

| Commit | ประเภท | ทำอะไร |
|---|---|---|
| `2470534` | feat | เพิ่ม `src/server/gcpCredentials.ts` (ตรวจว่ามี Google credentials ไหม) และ `src/server/firebaseConfig.ts` (อ่าน config จาก env ก่อน แล้วค่อยไฟล์), เพิ่ม `npm test` |
| `6408217` | fix | **แก้ crash:** ไม่มี credentials → ประวัติ bot ใช้หน่วยความจำแทน Firestore; เพิ่ม `processGuards.ts` (promise ที่หลุดถูก log ไม่ทำให้ process ตาย) และ error handler กลางที่ไม่เปิดเผยรายละเอียด error |
| `0138fdc` | chore | ลบสิ่งที่ผูกกับ AI Studio: `User-Agent: aistudio-build` → `voxcraft-studio/1.0`, `DISABLE_HMR`, `metadata.json`, `bun.lock`, `dev-dist/`; ใช้ npm + `package-lock.json`; esbuild → ^0.28 (แก้ peer conflict, `npm install` ไม่ต้องใช้ flag); `engines.node >= 24.12` |
| `6ff6bbf` | build | `npm run build` สร้าง `dist/` + `server.js`, `npm start` รัน production; **อีเมลเจ้าของย้ายจากโค้ดไป `OWNER_EMAILS`** (ว่าง = ไม่มีใครล็อกอินได้) |
| `8263f09` | build | `Dockerfile` (Node 24, 2 stage, รันด้วย user `node`) + `.dockerignore` (กัน `.env` และไฟล์กุญแจ) |
| `96b8680` | ci | `.github/workflows/ci.yml` (lint → build → test ทุก PR/branch) และ `deploy.yml` (test → `gcloud run deploy --source` → smoke test `/api/health`) |
| `1360924` | docs | `scripts/gcp-bootstrap.sh` (ตั้งค่า Google Cloud ครั้งเดียว), `docs/deploy.md`, `README.md` ใหม่ |
| `0b26a97` | chore | `.gitattributes` ให้ไฟล์ `.sh` เป็น LF เสมอ |
| `2f72f76` | fix | error handler คืนรหัส 400/413 ตามจริง (ไม่กลายเป็น 500) — จาก code review |
| `0ee9a79` | fix | **ลดสิทธิ์ deploy:** อนุญาตเฉพาะ workflow บน `main` ของ repo นี้ (ตรวจ repository_id + ref), ตัด `storage.admin` ทั้ง project, ใช้ builder service account เฉพาะ — จาก code review |

## แก้หลัง merge (deploy ครั้งแรก)
- deploy แรกล้ม: `gcloud run deploy --source` สร้าง bucket ชื่อสุ่มเอง ต้องใช้สิทธิ์สร้าง bucket ทั้ง project
- แก้: GitHub build Docker image เอง → push ไป Artifact Registry (`cloud-run-source-deploy`) → `gcloud run deploy --image` — ไม่ต้องใช้ Cloud Build และสิทธิ์ Storage
- ผล: bucket `run-sources-*`/`*_cloudbuild` และ `voxcraft-builder` ที่สคริปต์สร้างไว้ไม่ได้ใช้แล้ว (backlog BL-058)

## ผลกระทบที่ต้องรู้
- **ต้องตั้ง `OWNER_EMAILS`** ทั้งใน `.env` และ Secret Manager (`owner-emails`) ไม่งั้นไม่มีใครล็อกอินได้
- `npm install` / `npm ci` ไม่ต้องใช้ `--legacy-peer-deps` แล้ว
- Node ที่ต้องใช้: ≥ 24.12 (CI และ Docker ใช้ 24 แล้ว; เครื่อง dev ยังเป็น 22 — ดู backlog)
- deploy ได้จาก `main` เท่านั้น
- Tests: 71 ตัว ผ่านทั้งหมด (ในเครื่องและ CI)

## ยังค้าง
- รัน `scripts/gcp-bootstrap.sh` (เจ้าของ) → merge เข้า `main` → deploy ครั้งแรก → เพิ่มโดเมน run.app ใน Firebase → ทดสอบล็อกอินบนเว็บจริง
- เรื่องเล็กจาก code review ที่เลื่อนไว้: ดู [backlog.md](../backlog.md)
