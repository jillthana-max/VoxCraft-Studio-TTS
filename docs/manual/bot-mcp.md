# Bot API, OpenBot MCP, API Key ส่วนตัว และ Service Key

[← สารบัญคู่มือ](README.md) · โค้ด: `server.ts` (`/api/bot/*`, `/api/keys`, `/mcp`), `src/server/apiKeyStore.ts`, `src/server/apiKeyAuth.ts`, `src/server/apiKeyRoutes.ts`, `src/server/botMcp.ts`, `src/server/botService.ts`, `src/server/botArchiveStore.ts`, `src/components/ApiKeysView.tsx`, `src/components/BotHistoryView.tsx`

## วิธีเชื่อมต่อและยืนยันตัวตน (3 แบบ)

1. **API Key ส่วนตัว (`vxk_...`) — สำหรับผู้ใช้ทุกคน (OpenBot / สคริปต์ส่วนตัว)**
   - สร้างและยกเลิกได้ในแท็บ **API Key** ในเว็บแอป (สร้างได้หลายคีย์, แสดงคีย์เต็มครั้งเดียว, เซิร์ฟเวอร์เก็บเฉพาะ SHA-256 hash, ตั้งวงเงินเครดิตต่อวันต่อคีย์ได้)
   - ทำงานในนามเจ้าของคีย์: หักเครดิตจากกระเป๋าเจ้าของแบบหักก่อนเรียก/คืนเมื่อพัง (owner/trusted ใช้ฟรี), ใช้ได้เฉพาะเสียงของเจ้าของ, เห็นและลบได้เฉพาะประวัติบอทของเจ้าของ
2. **Service Key (`vxs_...`) — สำหรับ LINE AutoCut (owner สร้างในหน้า แอดมิน → Service Key)**
   - ต้องส่ง header **`X-On-Behalf-Of: line:<userId>`** ทุกคำขอ (ไม่มีหรือรูปแบบผิด → 400 `ON_BEHALF_OF_REQUIRED`)
   - นับเป็นการใช้งานของ owner ไม่หักเครดิต แต่มี **เพดานต้นทุนต่อวันต่อคีย์** (ค่าเริ่มต้น ฿500/วัน แก้ได้ในแอดมิน) ถึงเพดาน → 429 `SERVICE_KEY_DAILY_CAP_REACHED`, แจ้งเตือนที่ 80% (log + ป้ายเตือนในแอดมิน)
   - เสียงและประวัติของผู้ใช้ปลายทางแยกตาม `obo_line_<userId>` (สิทธิ์เสียงระดับ `user`, ไม่เห็นเสียงของคนอื่นหรือเสียง legacy ของเจ้าของ); ทั้ง Personal Key และ Service Key ใช้ได้เฉพาะ `/mcp`, `POST /api/bot/speak` และ `/api/bot/history` ของตัวเองเท่านั้น (เส้นทางเว็บแอปอื่นๆ เช่น `/api/tts/*`, `/api/voices/*` คืน 403 `KEY_NOT_ALLOWED_HERE`)
3. **`BOT_API_KEY` เดิม (ช่วงเปลี่ยนผ่าน)**
   - ยังคงใช้งานได้ในนาม owner จนกว่าเจ้าของจะย้าย OpenBot ไปใช้ API Key ส่วนตัวแล้วลบออก (BL-032)

## วิธีตั้งค่า OpenBot (สำหรับผู้ใช้)
1. เปิดแท็บ **API Key** ใน VoxCraft Studio → สร้างคีย์ใหม่แล้วคัดลอกเก็บไว้ (`vxk_...`)
2. ตั้งค่าใน OpenBot (Streamable HTTP MCP):
   - **URL:** `<APP_URL>/mcp` (ดูและคัดลอกได้จากหน้า API Key)
   - **Header:** `Authorization: Bearer <YOUR_API_KEY>` (หรือ `X-Api-Key: <YOUR_API_KEY>`)

## REST
- `POST /api/bot/speak` — รับ JSON (ข้อความ, เสียง, ภาษา, อารมณ์ ฯลฯ) → คืนเสียงเป็น JSON (base64) หรือไฟล์ MP3/WAV ตรงๆ (`responseType: "audio"`) และบันทึกลงคลัง bot — รายละเอียด field: [../api-reference.md](../api-reference.md)
- `GET /api/bot/history`, `GET /api/bot/history/:id/audio`, `DELETE /api/bot/history/:id` — owner (Google Sign-In) เห็นของตัวเอง+legacy; API Key ส่วนตัว/Service Key เห็นและจัดการได้เฉพาะประวัติของตัวเอง (`BOT_API_KEY` เดิมยังถูกปฏิเสธ 403)
- `DELETE /api/bot/history`, `POST /api/bot/usage/reset` — **เจ้าของเท่านั้น** (Google Sign-In)
- `GET / POST / DELETE /api/keys` — จัดการ API Key ส่วนตัว (เฉพาะ Google Sign-In; API key ใช้ไม่ได้)

## MCP (`/mcp`, JSON-RPC แบบ Streamable HTTP)
อยู่นอก `/api` จึงตรวจเฉพาะ API Key (Personal `vxk_`, Service `vxs_` + `X-On-Behalf-Of`, หรือ `BOT_API_KEY` เดิม) — ล็อกอิน Google ใช้กับ `/mcp` ไม่ได้
tools ที่มี:

| Tool | ทำอะไร |
|---|---|
| `generate_speech` | สร้างเสียงจากข้อความ (ตรวจเจ้าของเสียง + หักเครดิต/เพดาน; รองรับแท็กเสียงธรรมชาติ `<breath>` `<laugh>` `<sigh>` `<gasp>` และ `[พัก X วิ]` สูงสุด 3 วิ; รับ `text` หรือ `segments` ที่ได้จาก `auto_direct_script` ได้ตรงๆ รวมถึงกันพลาดกรณีส่ง JSON string มาใน `text`) |
| `auto_direct_script` | เพิ่มเสียงธรรมชาติให้บทแบบเดียวกับปุ่ม "เพิ่มเสียงธรรมชาติ" บนเว็บ — ใส่แท็กเสียงและ `[พัก X วิ]` (≤ 1 วิ) ลงในข้อความหรือ `segments` เดิม **ไม่แบ่งท่อนเพิ่ม ไม่เปลี่ยนคำ** เพื่อให้โทนเสียงต่อเนื่อง คืน `{ text, segments, unchanged, usage, reused }` ส่งต่อไป `generate_speech` ได้ทันที |
| `list_voices` | รายชื่อเสียงที่ใช้ได้ (prebuilt + เสียงของเจ้าของคีย์/ผู้ใช้ปลายทางเท่านั้น) |

## การคิดเครดิตและต้นทุน
- ผ่าน `withCharge` ชุดเดียวกับหน้าเว็บ (`quoteDirect` 7 เครดิต / 100 ตัวอักษร สำหรับ `auto_direct_script`, และ `quoteSpeak` นับแท็กพัก 1 วิ = 10 ตัวอักษร สูงสุด 3 วิต่อแท็ก + ความยาว `style` สำหรับ `generate_speech`)
- `BOT_API_KEY` (เจ้าของ) ฟรี (0 เครดิต) และยังใช้เพดานรายวัน/รายเดือนของ bot ตามเดิม; ผู้ใช้แบบจ่ายเครดิต (API key ส่วนตัว) จะถูกหักเครดิตตรงตามเว็บ และคำขอที่ได้จาก cache (`reused: true`) ไม่เสียเครดิตซ้ำ

## กันสร้างซ้ำและเพดาน (`src/server/botService.ts`, `src/server/botGuard.ts`)
ทุกคำขอจาก bot/คีย์ (REST และ MCP) ผ่านขั้นตอนเดียวกัน:
1. ตรวจสิทธิ์เจ้าของเสียง (`checkVoiceAccess`) ก่อนดูแคชเสมอ
2. ทำ "ลายนิ้วมือ" ของคำขอ (SHA-256 ผูกกับเจ้าของคีย์/ผู้ใช้ปลายทาง) → เคยสร้างไว้และไฟล์ยังอยู่ ส่งไฟล์เดิม (`reused: true`) ไม่เรียก Gemini ไม่หักเครดิต
3. ตรวจเพดานรายวัน/รายเดือนของ bot + วงเงินเครดิตต่อวันของคีย์ส่วนตัว / เพดานต้นทุนรายวันของ service key
4. คำขอเหมือนกันที่กำลังสร้างอยู่ → รอใช้ผลเดียวกัน
5. หักเครดิต/ตรวจเพดาน → สร้าง → บันทึกไฟล์ + บันทึกต้นทุน (คืนเครดิต/โควตารายวันอัตโนมัติถ้า Gemini พัง)
`forceNew: true` ข้ามขั้น 2 และ 4 · ค่าเพดาน: ดู [api-reference.md](../api-reference.md#เพดานการใช้งาน)

## คลังประวัติ bot
- เก็บ 30 วันแล้วลบ (ตัวจับเวลาทุก 6 ชม. + ตอนอ่าน/เขียน) แยกตาม `ownerUid` ของแต่ละคีย์/ผู้ใช้ปลายทาง
- มี Google credentials → Firestore `botArchive/summary/records` + Storage `bot-audio/`
- ไม่มี credentials → เก็บในหน่วยความจำ (สูงสุด 50 รายการ / 80MB) หายเมื่อ restart; log บอก `using in-memory archive`
- สรุปค่าใช้จ่ายของ bot เก็บแยกใน `botArchive/summary`

## ข้อควรระวัง
- ควรย้าย OpenBot มาใช้ API Key ส่วนตัวแทน `BOT_API_KEY` เพื่อให้ตั้งวงเงินรายวันและยกเลิกทีละเครื่องได้ (BL-032)
