# 2027-01-02 — ลดการอ่าน Firestore และบอกเมื่อโควตาหมด

[← สารบัญ Changelog](../../CHANGELOG.md) · Branch: `fix/firestore-read-quota`

## ทำไม
- 2 ม.ค. 2027 ราว 20:56 น. โควตาฟรี Firestore (50,000 read units ต่อวัน) หมด `generate_speech` ตอบ 500 ทุกครั้ง
- ฐานข้อมูลเป็น **Enterprise edition** ซึ่งไม่สร้าง index ให้เอง แผนการค้น (explain) ของ `requestHash` (กันสร้างซ้ำ) และ `expiresAtMs` (ลบของหมดอายุ) เป็น `TableScan` คืออ่าน `botArchive/summary/records` ทั้งหมดทุกครั้ง
- ช่วงพีค 15:19–16:19 น. ใช้ราว 43,000 units; เฉลี่ยราว 325 units ต่อการค้น 1 ครั้ง และเพิ่มตามจำนวนประวัติ

## สิ่งที่เปลี่ยน
- `firestore.indexes.json` เพิ่ม index ของ `records`: `requestHash`, `expiresAtMs`, `createdAtMs DESC`
- โควตารายวันหมด → 503 `DATABASE_DAILY_QUOTA` + `Retry-After` และข้อความบอกเวลารีเซ็ต; `/mcp` ตอบเป็น JSON-RPC error
- แก้คำขอ `/api` ที่ใช้ API key ค้างไม่มีคำตอบเมื่ออ่านฐานข้อมูลไม่ได้
- แก้ผู้ใช้เว็บได้ 401 "Session expired" ทั้งที่สาเหตุคือโควตาหมด
- `deploy.yml` ตั้ง `BOT_LIMIT_DAILY_DIRECT=500` ให้ deploy ไม่ล้างค่าที่ตั้งบน Cloud Run ไว้แล้ว

## ต้องทำตอนขึ้นระบบ (index ไม่ได้สร้างตอน deploy)
คำสั่งอยู่ใน [runbook ข้อ 5.1](../runbook.md#51-โควตา-firestore-หมด-database_daily_quota) ไม่ต้องรอ deploy โค้ด

## ย้อนกลับ
- โค้ด: rollback revision ตาม runbook
- index: ลบได้โดยข้อมูลไม่หาย แต่การค้นจะกลับไปอ่านทั้งหมด
