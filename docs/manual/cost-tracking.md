# ระบบติดตามค่าใช้จ่าย

[← สารบัญคู่มือ](README.md) · โค้ด: `src/shared/costUtils.ts`, `src/utils/storage.ts`, `src/utils/cloudSync.ts`, `src/server/botArchiveUtils.ts`

## ทำงานอย่างไร
- ทุกครั้งที่เรียก Gemini เซิร์ฟเวอร์คืนจำนวน token (input/output) มาด้วย
- `estimateUsageCost()` คูณกับราคาต่อ 1M token ของโมเดล (`MODEL_PRICING_PER_1M`) → USD แล้วแปลงเป็น THB (ค่าเริ่มต้น 34.5 บาท/ดอลลาร์)
- ฟังตัวอย่างเสียงที่ cache ไว้แล้ว = 0 บาท (นับเป็น `cachedPreviewHits`)
- สรุปรายเดือน (`CostLedger` ตาม `monthKey`) แสดงในเว็บ
- ฝั่งเว็บ: เก็บใน localStorage + Firestore `users/{uid}/meta/costLedger` · ฝั่ง bot: เก็บใน `botArchive/summary` (เซิร์ฟเวอร์เขียน) และบันทึกลง `stats/{YYYY-MM-DD}` (`botCostThb`, `botCalls`, `costThb` — ไม่หักเครดิต) เพื่อให้หน้าสรุปแอดมินเห็นต้นทุนบอท/เจ้าของรวมอยู่ในที่เดียว (เฉพาะการเรียก Gemini จริง ไม่นับ cache hit)

## ข้อจำกัด
- เป็น **ตัวประมาณ** เพื่อดูเอง ไม่ใช่ใบเรียกเก็บเงินจริงของ Google
- ฝั่งเว็บ client เขียนเอง → **ห้ามใช้เป็นฐานของระบบเครดิต** (ระบบเครดิตในอนาคตต้องให้เซิร์ฟเวอร์คุมยอด — ดู design spec §5.2)
