# Bot API และ OpenBot MCP

[← สารบัญคู่มือ](README.md) · โค้ด: `server.ts` (`/api/bot/*`, `/mcp`), `src/server/botMcp.ts`, `src/server/botArchiveStore.ts`, `src/server/botArchiveUtils.ts`, `src/components/BotHistoryView.tsx`

## สำหรับใคร
bot ภายนอก (เช่น OpenBot หรือในอนาคต LINE AutoCut) เรียกสร้างเสียงโดยไม่ต้องล็อกอิน Google ใช้ `BOT_API_KEY` แทน

## REST
- `POST /api/bot/speak` — รับ JSON (ข้อความ, เสียง, ภาษา, อารมณ์ ฯลฯ) → คืนเสียงเป็น JSON (base64) หรือไฟล์ MP3/WAV ตรงๆ (`responseType: "audio"`) และบันทึกลงคลัง bot — รายละเอียด field: [../api-reference.md](../api-reference.md)
- `GET /api/bot/history`, `GET /api/bot/history/:id/audio`, `DELETE /api/bot/history[/:id]`, `POST /api/bot/usage/reset` — **เจ้าของเท่านั้น** (หน้า Bot ในเว็บ)

## MCP (`/mcp`, JSON-RPC แบบ Streamable HTTP)
อยู่นอก `/api` จึงตรวจเฉพาะ `BOT_API_KEY` — ล็อกอิน Google ใช้กับ `/mcp` ไม่ได้
tools ที่มี:

| Tool | ทำอะไร |
|---|---|
| `generate_speech` | สร้างเสียงจากข้อความ (รองรับแท็กเสียงธรรมชาติ `<breath>` `<laugh>` `<sigh>` `<gasp>` และ `[พัก X วิ]` สูงสุด 3 วิ; รับ `text` หรือ `segments` ที่ได้จาก `auto_direct_script` ได้ตรงๆ รวมถึงกันพลาดกรณีส่ง JSON string มาใน `text`) |
| `auto_direct_script` | เพิ่มเสียงธรรมชาติให้บทแบบเดียวกับปุ่ม "เพิ่มเสียงธรรมชาติ" บนเว็บ — ใส่แท็กเสียงและ `[พัก X วิ]` (≤ 1 วิ) ลงในข้อความหรือ `segments` เดิม **ไม่แบ่งท่อนเพิ่ม ไม่เปลี่ยนคำ** เพื่อให้โทนเสียงต่อเนื่อง คืน `{ text, segments, unchanged, usage, reused }` ส่งต่อไป `generate_speech` ได้ทันที |
| `list_voices` | รายชื่อเสียงที่ใช้ได้ |

ตั้งค่าใน OpenBot: URL = `<APP_URL>/mcp`, header `X-Bot-Api-Key: <BOT_API_KEY>`

## การคิดเครดิตและต้นทุน
- ผ่าน `withCharge` ชุดเดียวกับหน้าเว็บ (`quoteDirect` 7 เครดิต / 100 ตัวอักษร สำหรับ `auto_direct_script`, และ `quoteSpeak` นับแท็กพัก 1 วิ = 10 ตัวอักษร สูงสุด 3 วิต่อแท็ก + ความยาว `style` สำหรับ `generate_speech`)
- `BOT_API_KEY` (เจ้าของ) ฟรี (0 เครดิต) และยังใช้เพดานรายวัน/รายเดือนของ bot ตามเดิม; ผู้ใช้แบบจ่ายเครดิต (API key ส่วนตัว) จะถูกหักเครดิตตรงตามเว็บ และคำขอที่ได้จาก cache (`reused: true`) ไม่เสียเครดิตซ้ำ

## กันสร้างซ้ำและเพดาน (`src/server/botService.ts`, `src/server/botGuard.ts`)
ทุกคำขอจาก bot (REST และ MCP) ผ่านขั้นตอนเดียวกัน:
1. ทำ "ลายนิ้วมือ" ของคำขอ (SHA-256 ของทุกค่าที่มีผลต่อผลลัพธ์)
2. เคยสร้างไว้และไฟล์ยังอยู่ → ส่งไฟล์เดิม (`reused: true`) ไม่เรียก Gemini ไม่คิดเงิน — ลายนิ้วมือเก็บใน field `requestHash` ของ record; ผลกำกับบทเก็บใน `botArchive/summary/directCache/{hash}` (30 วัน)
3. ตรวจเพดานรายวัน/รายเดือน (ตัวนับ `day*` ใน `botArchive/summary`, ตัดรอบเวลาไทย) → เกิน = ปฏิเสธ
4. คำขอเหมือนกันที่กำลังสร้างอยู่ → รอใช้ผลเดียวกัน
5. สร้าง → บันทึกไฟล์ + คิดเงิน
`forceNew: true` ข้ามขั้น 2 และ 4 · ค่าเพดาน: ดู [api-reference.md](../api-reference.md#เพดานการใช้งาน)

## คลังประวัติ bot
- เก็บ 30 วันแล้วลบ (ตัวจับเวลาทุก 6 ชม. + ตอนอ่าน/เขียน)
- มี Google credentials → Firestore `botArchive/summary/records` + Storage `bot-audio/`
- ไม่มี credentials (เช่นรันในเครื่องโดยไม่ได้ `gcloud auth application-default login`) → เก็บในหน่วยความจำ (สูงสุด 50 รายการ / 80MB) หายเมื่อ restart; log บอก `using in-memory archive`
- สรุปค่าใช้จ่ายของ bot เก็บแยกใน `botArchive/summary`

## ข้อควรระวัง
- `BOT_API_KEY` มีตัวเดียวทั้งระบบ ใครได้ไปจะใช้ได้ทุกเสียงและทุกฟีเจอร์ที่คิดเงิน — เก็บเป็นความลับ, เปลี่ยนได้ใน Secret Manager
- เฟสถัดไปจะเปลี่ยนเป็น API key ต่อผู้ใช้ + service key (backlog)
