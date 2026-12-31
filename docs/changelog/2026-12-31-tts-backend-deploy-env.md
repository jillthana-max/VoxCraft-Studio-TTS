# 2026-12-31 — deploy ไม่ล้างค่า TTS_BACKEND

[← สารบัญ Changelog](../../CHANGELOG.md) · Branch: `ci/tts-backend-env`

## ทำไม
`deploy.yml` ใช้ `--set-env-vars` ซึ่งตั้งตัวแปรใหม่ทั้งชุด ค่า `TTS_BACKEND` ที่ตั้งด้วย `gcloud run services update` จึงหายทุกครั้งที่ deploy และระบบกลับไป AI Studio เงียบ ๆ (เกิดขึ้นจริงตอน deploy PR #35)

## สิ่งที่เปลี่ยน
- Deploy อ่าน GitHub variable `TTS_BACKEND`; ถ้ามีค่า จะตั้ง `TTS_BACKEND` และ `TTS_VERTEX_PROJECT` (= โปรเจกต์ที่ deploy) ให้ Cloud Run
- ไม่ตั้ง variable = ทางเดิม (AI Studio)
- ย้อนกลับ: ลบ GitHub variable `TTS_BACKEND` แล้ว deploy ใหม่ หรือสั่งลบ env บน Cloud Run ทันที

## ทดสอบ
- ตรวจ log หลัง deploy ว่ามี `[tts] backend=vertex` และ env บน Cloud Run ยังอยู่
