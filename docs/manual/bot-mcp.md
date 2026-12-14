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
| `generate_speech` | สร้างเสียงจากข้อความ |
| `auto_direct_script` | ให้ AI แบ่งท่อนและใส่อารมณ์ให้บท |
| `list_voices` | รายชื่อเสียงที่ใช้ได้ |

ตั้งค่าใน OpenBot: URL = `<APP_URL>/mcp`, header `X-Bot-Api-Key: <BOT_API_KEY>`

## คลังประวัติ bot
- เก็บ 30 วันแล้วลบ (ตัวจับเวลาทุก 6 ชม. + ตอนอ่าน/เขียน)
- มี Google credentials → Firestore `botArchive/summary/records` + Storage `bot-audio/`
- ไม่มี credentials (เช่นรันในเครื่องโดยไม่ได้ `gcloud auth application-default login`) → เก็บในหน่วยความจำ (สูงสุด 50 รายการ / 80MB) หายเมื่อ restart; log บอก `using in-memory archive`
- สรุปค่าใช้จ่ายของ bot เก็บแยกใน `botArchive/summary`

## ข้อควรระวัง
- `BOT_API_KEY` มีตัวเดียวทั้งระบบ ใครได้ไปจะใช้ได้ทุกเสียงและทุกฟีเจอร์ที่คิดเงิน — เก็บเป็นความลับ, เปลี่ยนได้ใน Secret Manager
- เฟสถัดไปจะเปลี่ยนเป็น API key ต่อผู้ใช้ + service key (backlog)
