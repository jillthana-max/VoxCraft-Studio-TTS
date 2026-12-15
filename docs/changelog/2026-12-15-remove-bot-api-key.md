# 2026-12-15 — เลิกใช้ `BOT_API_KEY` (BL-032)

เจ้าของย้าย OpenBot ไปใช้ API key ส่วนตัว (`vxk_...`) และทดสอบสร้างเสียงผ่านแล้ว

## เปลี่ยน
- `apiKeyAuth.ts`: ลบทางตรวจ `BOT_API_KEY`; key ที่ไม่ใช่ `vxk_`/`vxs_` ใน header `X-Bot-Api-Key`/`X-Api-Key` ได้ 401
- `server.ts`: ไม่ส่ง `legacyBotApiKey` ให้ตัวตรวจ
- `.github/workflows/deploy.yml`: ตัด `BOT_API_KEY=bot-api-key:latest` ออกจาก `--set-secrets`
- `scripts/gcp-bootstrap.sh`, `.env.example`, `docs/manual/*`, `docs/rules.md`, `docs/runbook.md`: ตัดการอ้างถึง

## ต้องทำหลัง deploy (เจ้าของ/AI)
ลบ secret `bot-api-key` ใน Secret Manager (ทำหลังรอบ deploy นี้สำเร็จ เพราะ revision เก่ายัง mount อยู่)

## หมายเหตุ
ชนิด actor `bot` ในโค้ด (ใช้เป็นค่าเริ่มต้นของ payer) ยังอยู่ — ไม่มีทางเข้าถึงแล้ว เก็บกวาดภายหลังได้
