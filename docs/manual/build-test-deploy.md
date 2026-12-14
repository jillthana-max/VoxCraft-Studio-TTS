# ทดสอบ, build และ deploy

[← สารบัญคู่มือ](README.md) · รายละเอียดขั้นตอน deploy: [../deploy.md](../deploy.md)

## คำสั่ง

| คำสั่ง | ทำอะไร |
|---|---|
| `npm ci` | ติดตั้ง package ตาม lockfile (ไม่ต้องใช้ flag พิเศษ) |
| `npm run dev` | รันในเครื่อง (tsx + Vite hot reload) |
| `npm test` | unit test ทั้งหมด (`node:test` ผ่าน tsx), ไฟล์ `src/**/*.test.ts` |
| `npm run lint` | ตรวจ type (`tsc --noEmit`) |
| `npm run build` | client → `dist/`, server → `server.js` (esbuild bundle) |
| `npm start` | รัน production build (`node server.js`) |
| `npm run clean` | ลบ `dist/` และ `server.js` |

`productionStart.test.ts` รันจริงเฉพาะเมื่อ build แล้ว (ไม่งั้น skip)

## Pipeline

```
push branch / เปิด PR ──► ci.yml: npm ci → lint → build → test
push เข้า main      ──► deploy.yml: (test เหมือนกัน) → docker build + push ไป Artifact Registry
                                    → gcloud run deploy --image → curl /api/health
```

- Docker image: `node:24-slim`, 2 stage, รันด้วย user `node`, พอร์ต 8080
- GitHub ยืนยันตัวกับ Google ด้วย Workload Identity Federation — **เฉพาะ workflow บน `main` ของ repo นี้**
- Cloud Run: service `voxcraft-studio`, region `asia-southeast1`, 1 vCPU / 1GiB, 0–3 instances, timeout 300s
- Rollback: ดู [deploy.md#rollback](../deploy.md#rollback)
