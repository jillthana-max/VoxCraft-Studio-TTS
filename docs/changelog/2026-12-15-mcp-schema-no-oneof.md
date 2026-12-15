# 2026-12-15 — แก้ schema เครื่องมือ MCP ที่ทำให้ OpenBot สร้างเสียงไม่ได้

## อาการ
OpenBot (โมเดลผู้ให้บริการ Meta ผ่านตัวกลาง) ตอบ `400 Recursive JSON schemas are not currently supported`
ก่อนเรียกเครื่องมือ — ปัญหาอยู่ที่ schema ที่เซิร์ฟเวอร์ส่งใน `tools/list` ไม่ใช่ตัวรหัส API key

## สาเหตุ
PR #9 เพิ่มพารามิเตอร์ `segments` ของ `generate_speech` โดยใช้ `items: { oneOf: [...] }`
ผู้ให้บริการบางรายไม่รองรับ `oneOf` และรายงานว่าเป็น "recursive schema"

## แก้
- `segments` เป็น `items: { type: 'string' }` อย่างเดียว
- เซิร์ฟเวอร์ยังรับ object `{ text, pauseAfterMs }` แบบเดิมได้ (ผ่านฟังก์ชันตรวจ input) เพียงแต่ไม่ประกาศใน schema
- เพิ่ม test กันไม่ให้ `oneOf` / `anyOf` / `allOf` / `$ref` กลับเข้ามาใน schema ของเครื่องมือ MCP

ไฟล์: `src/server/botMcp.ts`, `src/server/botMcp.test.ts`
