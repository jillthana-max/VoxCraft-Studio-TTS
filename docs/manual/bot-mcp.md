# Bot API, OpenBot MCP, API Key ส่วนตัว และ Service Key

[← สารบัญคู่มือ](README.md) · โค้ด: `server.ts` (`/api/bot/*`, `/api/keys`, `/mcp`), `src/server/apiKeyStore.ts`, `src/server/apiKeyAuth.ts`, `src/server/apiKeyRoutes.ts`, `src/server/botMcp.ts`, `src/server/botService.ts`, `src/server/botArchiveStore.ts`, `src/components/ApiKeysView.tsx`, `src/components/BotHistoryView.tsx`

## วิธีเชื่อมต่อและยืนยันตัวตน (3 แบบ)

1. **API Key ส่วนตัว (`vxk_...`) — สำหรับผู้ใช้ทุกคน (OpenBot / สคริปต์ส่วนตัว)**
   - สร้าง แก้ไขเสียงธรรมชาติที่อนุญาต (`naturalVoiceTags`) และยกเลิกได้ในแท็บ **API Key** ในเว็บแอป (สร้างได้หลายคีย์, แสดงคีย์เต็มครั้งเดียว, เซิร์ฟเวอร์เก็บเฉพาะ SHA-256 hash, ตั้งวงเงินเครดิตต่อวันต่อคีย์ และตั้งค่าเริ่มต้นของแท็กเสียงธรรมชาติ `breath`/`sigh`/`laugh`/`gasp` ต่อคีย์ได้ เช่น ให้คีย์ OpenBot ใช้เฉพาะลมหายใจ+ถอนหายใจโดยไม่หัวเราะ)
   - ทำงานในนามเจ้าของคีย์: หักเครดิตจากกระเป๋าเจ้าของแบบหักก่อนเรียก/คืนเมื่อพัง (owner/trusted ใช้ฟรี), ใช้ได้เฉพาะเสียงของเจ้าของ, เห็นและลบได้เฉพาะประวัติบอทของเจ้าของ
   - **ด่านเงื่อนไข/นโยบาย (SEC-008):** เจ้าของคีย์ต้องยอมรับเงื่อนไขการใช้งานและนโยบายความเป็นส่วนตัวเวอร์ชันปัจจุบันในเว็บแอปก่อน (ทั้ง `/api/bot/*` และ `/mcp`) มิฉะนั้นจะได้ 403 `LEGAL_ACCEPTANCE_REQUIRED` (ใช้แคช 60 วินาทีเพื่อลดการอ่าน Firestore และอัปเดตทันทีเมื่อกดยอมรับ; **Service Key ของ LINE AutoCut ได้รับยกเว้น**)
2. **Service Key (`vxs_...`) — สำหรับ LINE AutoCut (owner สร้างในหน้า แอดมิน → Service Key)**
   - ต้องส่ง header **`X-On-Behalf-Of: line:<userId>`** ทุกคำขอ (ไม่มีหรือรูปแบบผิด → 400 `ON_BEHALF_OF_REQUIRED`)
   - นับเป็นการใช้งานของ owner ไม่หักเครดิต แต่มี **เพดานต้นทุนต่อวันต่อคีย์** (ค่าเริ่มต้น ฿500/วัน แก้ได้ในแอดมิน) และตั้งค่าเริ่มต้น `naturalVoiceTags` ต่อคีย์ได้เหมือนคีย์ส่วนตัว ถึงเพดาน → 429 `SERVICE_KEY_DAILY_CAP_REACHED`, แจ้งเตือนที่ 80% (log + ป้ายเตือนในแอดมิน)
   - เสียงและประวัติของผู้ใช้ปลายทางแยกตาม `obo_line_<userId>` (สิทธิ์เสียงระดับ `user`, ไม่เห็นเสียงของคนอื่นหรือเสียง legacy ของเจ้าของ); ทั้ง Personal Key และ Service Key ใช้ได้เฉพาะ `/mcp`, `POST /api/bot/speak` และ `/api/bot/history` ของตัวเองเท่านั้น (เส้นทางเว็บแอปอื่นๆ เช่น `/api/tts/*`, `/api/voices/*` คืน 403 `KEY_NOT_ALLOWED_HERE`)
3. **`BOT_API_KEY` เดิม — เลิกใช้แล้ว (BL-032, 2026-12-15)** ส่งมาจะได้ 401 `INVALID_API_KEY`; ใช้ API Key ส่วนตัวแทน

## วิธีตั้งค่า OpenBot (สำหรับผู้ใช้)
1. เปิดแท็บ **API Key** ใน VoxCraft Studio → สร้างคีย์ใหม่แล้วคัดลอกเก็บไว้ (`vxk_...`)
2. ตั้งค่าใน OpenBot (Streamable HTTP MCP):
   - **URL:** `<APP_URL>/mcp` (ดูและคัดลอกได้จากหน้า API Key)
   - **Header:** `Authorization: Bearer <YOUR_API_KEY>` (หรือ `X-Api-Key: <YOUR_API_KEY>`)

## REST
- `POST /api/bot/speak` — รับ JSON (ข้อความ, เสียง, ภาษา, อารมณ์ ฯลฯ) → คืนเสียงเป็น JSON (base64) หรือไฟล์ MP3/WAV ตรงๆ (`responseType: "audio"`) และบันทึกลงคลัง bot — รายละเอียด field: [../api-reference.md](../api-reference.md)
- `GET /api/bot/history`, `GET /api/bot/history/:id/audio`, `DELETE /api/bot/history/:id` — owner (Google Sign-In) เห็นของตัวเอง+legacy พร้อมสรุปรวมของระบบและสั่ง `?cleanup=1` ได้; API Key ส่วนตัว/Service Key เห็นและจัดการได้เฉพาะประวัติของตัวเอง โดย `GET /api/bot/history` คืนเฉพาะ `records` และ `usage` ที่คำนวณจากรายการของตัวเองเท่านั้น (ไม่ส่ง global ledger, `storageBackend`, `lastPurgedCount` และเพิกเฉย `?cleanup=1`)
- `DELETE /api/bot/history`, `POST /api/bot/usage/reset` — **เจ้าของเท่านั้น** (Google Sign-In)
- `GET / POST / PATCH / DELETE /api/keys` — จัดการ API Key ส่วนตัว (เฉพาะ Google Sign-In; API key ใช้ไม่ได้; `PATCH /api/keys/:id` แก้ไข `naturalVoiceTags` ของคีย์ตัวเองเท่านั้นและไม่คืน secret)

## MCP (`/mcp`, JSON-RPC แบบ Streamable HTTP)
อยู่นอก `/api` จึงตรวจเฉพาะ API Key (Personal `vxk_` หรือ Service `vxs_` + `X-On-Behalf-Of`) — ล็อกอิน Google ใช้กับ `/mcp` ไม่ได้
- ทั้ง `POST /mcp` และ `DELETE /mcp` ผ่านด่าน pre-auth IP rate limit + failed-auth cooldown และ post-auth `botGeneralLimiter`
- **ข้อจำกัด JSON-RPC batch (`src/server/botMcp.ts`):** รับได้สูงสุด **10 รายการต่อ 1 POST** และมี `tools/call` ได้สูงสุด **5 รายการต่อ 1 POST** (หากเกินคืน HTTP 400 พร้อม JSON-RPC error `-32600`); ทุกรายการใน batch ถูกนับหักจาก `botGeneralLimiter` ตามจำนวนรายการ (และ `generate_speech` / `auto_direct_script` แต่ละรายการถูกนับหักจาก `botPaidLimiter`)
tools ที่มี:

| Tool | ทำอะไร |
|---|---|
| `generate_speech` | สร้างเสียงจากข้อความ (ตรวจเจ้าของเสียง + หักเครดิต/เพดาน; **เปิด `naturalVoice: true` เป็นค่าเริ่มต้น** — ใส่แท็กเสียง `<breath>` `<laugh>` `<sigh>` `<gasp>` และ `[พัก X วิ]` ≤ 1 วิให้อัตโนมัติโดยไม่เปลี่ยนคำ ข้ามเองหากมีแท็กอยู่แล้ว ส่ง `naturalVoice: false` เมื่ออยากอ่านแบบดิบ; กำหนด `naturalVoiceTags` เพื่อจำกัดชนิดแท็กเสียงที่อนุญาตได้ เช่น `["breath","sigh"]` เพื่อไม่ให้หัวเราะ หรือ `[]` เพื่อใช้เฉพาะแท็กพัก หากไม่ส่งจะใช้ค่าเริ่มต้นของ API Key และหากคีย์เก่าไม่มีค่าตั้งไว้จะใช้ทั้ง 4 ชนิด; รองรับ `text` หรือ `segments` โดยตรง) — คืนบล็อกเสียงพร้อมสรุป JSON ที่มี `archiveId`, `downloadPath` (`/api/bot/history/<id>/audio?download=1`) และ `naturalVoice: { applied, skippedReason?, tags, tagsSource }` (`tagsSource`: `'argument' \| 'key_default' \| 'all'`) |
| `auto_direct_script` | ดูตัวอย่างหรือเตรียมสคริปต์เสียงธรรมชาติก่อนพูด (ใส่แท็กเสียงและ `[พัก X วิ]` ≤ 1 วิ ลงในข้อความหรือ `segments` เดิม **ไม่แบ่งท่อนเพิ่ม ไม่เปลี่ยนคำ**, รองรับ `naturalVoiceTags` ตามลำดับ `argument > ค่าเริ่มต้นของคีย์ > ทั้ง 4 ชนิด`) — เนื่องจาก `generate_speech` เปิด `naturalVoice` อัตโนมัติอยู่แล้ว จึงเรียกใช้เฉพาะเมื่อต้องการให้ผู้ใช้ดูหรือแก้ไขสคริปต์ก่อนสร้างเสียง |
| `list_voices` | รายชื่อเสียงที่ใช้ได้ (prebuilt พื้นฐาน + เสียงของเจ้าของคีย์/ผู้ใช้ปลายทางเท่านั้น; **ไม่รวมคลัง 2,000+ เสียง** — เสียงจากคลังใช้ได้กับ `generate_speech` โดยใส่ **id** ของเสียงในพารามิเตอร์ `voice` เช่น `th-th-storyteller-1`, `achernar` ไม่ใช่ชื่อที่แสดง) |
| `list_recent_speech` | ดูรายการเสียงที่บอทสร้างล่าสุดของผู้เรียก (ใหม่สุดก่อน, `limit` 1–20 ค่าเริ่มต้น 10) คืน `archiveId`, `createdAt`, `durationSec`, `format`, `voiceUsed`, `textPreview` (60 ตัวอักษรแรก), `sizeBytes` — เห็นเฉพาะของเจ้าของคีย์หรือผู้ใช้ปลายทางตาม `X-On-Behalf-Of` เท่านั้น |
| `get_speech` | ดึงไฟล์เสียงเดิมตาม `archiveId` กลับมาเป็นบล็อกเสียง MCP (ฟรี ไม่เรียก Gemini ไม่เสียเครดิต) — ใช้ขอบเขตสิทธิ์เดียวกับ `GET /api/bot/history/:id/audio` หากไม่พบ/หมดอายุ/เป็นของคนอื่น คืน error "not found or expired" |

**แนวทางที่แนะนำสำหรับบอท (ป้องกันสร้างเสียงซ้ำเสียเงินฟรี):** หากเรียก `generate_speech` แล้วไม่ได้รับไฟล์เสียง ให้เรียก `get_speech` ด้วย `archiveId` ที่ได้ (หรือเรียก `list_recent_speech` เพื่อหา `archiveId` แล้วตามด้วย `get_speech`) **ห้ามเรียก `generate_speech` ซ้ำ เว้นแต่ผู้ใช้ขอเทคใหม่**

## การคิดเครดิตและต้นทุน
- ผ่าน `withCharge` ชุดเดียวกับหน้าเว็บ (`quoteDirect` 7 เครดิต / 100 ตัวอักษร สำหรับ `auto_direct_script` และขั้น `naturalVoice` อัตโนมัติใน `generate_speech`/`POST /api/bot/speak`, และ `quoteSpeak` นับแท็กพัก 1 วิ = 10 ตัวอักษร สูงสุด 3 วิต่อแท็ก + ความยาว `style` บนข้อความสุดท้าย)
- **ตรวจยอดเครดิตล่วงหน้าและคืนเงินครบชุด (SEC-010):** เมื่อ `naturalVoice` ทำงานสำหรับผู้ใช้ที่จ่ายเครดิต เซิร์ฟเวอร์จะตรวจยอดคงเหลือให้พอทั้ง `quoteDirect + quoteSpeak` ก่อนเรียก director (หากไม่พอคืน 402 `INSUFFICIENT_CREDITS` ทันทีโดยไม่หักเครดิต); หากข้อความมีแท็กอยู่แล้วหรือตั้ง `naturalVoice: false` จะข้ามขั้น director; หาก director พังจะคืนเครดิตส่วน director แล้วสังเคราะห์ด้วยข้อความเดิม; และหากขั้นสังเคราะห์เสียงล้มเหลวหลังจาก director หักเครดิตไปแล้ว ระบบจะคืนเครดิต (และวงเงินรายวันของคีย์) ของขั้น director ให้ด้วย; ทั้งคำขอ `generate_speech`/`POST /api/bot/speak` (รวมขั้น director) นับเป็น 1 hit ของ rate limit และเพดานคำขอรายวันต่อคีย์
- API Key ส่วนตัวของเจ้าของ (owner/trusted) ฟรี (0 เครดิต) และยังถูกคุมด้วยเพดานรายวัน/รายเดือนของ bot (`BOT_LIMIT_*`); ผู้ใช้แบบจ่ายเครดิต (Personal API Key) ถูกหักเครดิตตรงตามเว็บ และคำขอที่ได้จาก cache (`reused: true`) ไม่เสียเครดิตหรือโควตารายวันซ้ำ

## กันสร้างซ้ำและเพดาน (`src/server/botService.ts`, `src/server/botGuard.ts`)
ทุกคำขอจาก bot/คีย์ (REST และ MCP) ผ่านขั้นตอนเดียวกัน:
1. ตรวจสิทธิ์เจ้าของเสียง (`checkVoiceAccess`) ก่อนดูแคชเสมอ
2. ทำ "ลายนิ้วมือ" ของคำขอ (SHA-256 ผูกกับเจ้าของคีย์/ผู้ใช้ปลายทาง) → เคยสร้างไว้และไฟล์ยังอยู่ ส่งไฟล์เดิม (`reused: true`) ไม่เรียก Gemini ไม่หักเครดิต ไม่กินโควตารายวัน
3. แยกเพดานตามประเภทผู้เรียก (SEC-002 — ผู้ใช้คนหนึ่งเต็มเพดานจะไม่กระทบคนอื่น):
   - **Owner / free role:** ใช้เพดานรายวัน/รายเดือนรวมของบอท (`BOT_LIMIT_*` บน `botArchive/summary`)
   - **Personal API Key (ผู้ใช้จ่ายเครดิต):** คุมด้วยยอดเครดิตในกระเป๋า + `dailyCreditLimit` ของคีย์ + rate limiter + **เพดานคำขอต่อวันต่อคีย์และต่อบัญชี** (`API_KEY_LIMIT_DAILY_SPEAK` ค่าเริ่มต้น 500 ครั้ง/วัน, รีเซ็ตเที่ยงคืนเวลาไทย, เต็มแล้วคืน 429 `API_KEY_DAILY_REQUEST_LIMIT`)
   - **Service Key (LINE AutoCut):** คุมด้วย `dailyCostCapThb` ของคีย์ตัวเองเท่านั้น
4. คำขอเหมือนกันที่กำลังสร้างอยู่ → รอใช้ผลเดียวกัน
5. หักเครดิต/ตรวจเพดาน → สร้าง → บันทึกไฟล์ + บันทึกต้นทุน (คืนเครดิต/โควตารายวันอัตโนมัติถ้า Gemini พัง; บวกเข้า global ledger `botArchive/summary` เฉพาะการใช้งานของ owner/free role)
`forceNew: true` ข้ามขั้น 2 และ 4 · ค่าเพดาน: ดู [api-reference.md](../api-reference.md#เพดานการใช้งาน)

## คลังประวัติ bot
- เก็บ 30 วันแล้วลบ (ตัวจับเวลาทุก 6 ชม. + ตอนอ่าน/เขียน) แยกตาม `ownerUid` ของแต่ละคีย์/ผู้ใช้ปลายทาง
- มี Google credentials → Firestore `botArchive/summary/records` + Storage `bot-audio/` (มุมมองเฉพาะเจ้าของของ Personal Key / Service Key / MCP `list_recent_speech` query ด้วย `where('ownerUid', '==', ...).orderBy('createdAtMs', 'desc')` ใช้ composite index ใน `firestore.indexes.json` และ fallback เป็น latest-200 scan พร้อม log คำเตือนหากยังไม่ได้ deploy index)
- ฐานข้อมูลเป็น Firestore **Enterprise edition: ไม่มี index อัตโนมัติ** — query ที่ไม่มี index จะอ่านทั้ง collection และกินโควตา ถ้าเพิ่ม `where`/`orderBy` ใหม่ ต้องเพิ่มใน `firestore.indexes.json` และสร้าง index จริงด้วย ([runbook](../runbook.md#51-โควตา-firestore-หมด-database_daily_quota))
- ไม่มี credentials → เก็บในหน่วยความจำ (สูงสุด 50 รายการ / 80MB) หายเมื่อ restart; log บอก `using in-memory archive`
- สรุปค่าใช้จ่ายของ bot เก็บแยกใน `botArchive/summary`

## ข้อควรระวัง
