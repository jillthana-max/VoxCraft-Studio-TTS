# Bot API Reference (REST + MCP)

[← สารบัญหลัก](README.md)

สำหรับคนที่เชื่อม bot (OpenBot, LINE AutoCut ฯลฯ) เข้ากับ VoxCraft Studio
ใช้ได้กับ build ปัจจุบัน (เฟส 1) — key เป็น `BOT_API_KEY` ตัวเดียวทั้งระบบ (เฟส 4 จะเปลี่ยนเป็น key ต่อผู้ใช้)

## พื้นฐาน

| | |
|---|---|
| Base URL | ค่า `APP_URL` เช่น `https://voxcraft-studio-xxxxx.asia-southeast1.run.app` (ในเครื่อง: `http://localhost:6060`) |
| ยืนยันตัวตน | header `X-Bot-Api-Key: <BOT_API_KEY>` (หรือ `X-Api-Key`, หรือ `Authorization: Bearer <BOT_API_KEY>`) |
| Rate limit | 60 คำขอ/นาที, สร้างเสียง 20 ครั้ง/นาที — เกินได้ `429` พร้อม `Retry-After` (วินาที) |
| ขนาด body สูงสุด | 35 MB |
| เครดิต | `BOT_API_KEY` ทำงานในนามเจ้าของ จึง **ไม่หักเครดิต** (ใช้เพดาน bot แทน); key ส่วนตัวที่หักเครดิตมาในเฟส 4 |

## REST: `POST /api/bot/speak`

สร้างเสียงจากข้อความ แล้วบันทึกลงคลังประวัติ bot (เก็บ 30 วัน)

### Request (JSON)

| Field | Type | Default | หมายเหตุ |
|---|---|---|---|
| `text` | string | — *(จำเป็น เว้นแต่ส่ง `segments`)* | ไม่เกิน 15,000 ตัวอักษร — รองรับ `<breath>` `<laugh>` `<sigh>` `<gasp>` และ `[พัก X วิ]` (≤ 3 วิ, คิด 1 วิ = 10 ตัวอักษร) รวมถึงกันพลาดกรณีแปะ JSON จาก `auto_direct_script` |
| `segments` | `string[]` \| `{ text, pauseAfterMs? }[]` | — | รับผล `segments` จาก `auto_direct_script` ได้ตรงๆ (รวมเป็น 1 คอลเพื่อให้โทนเสียงต่อเนื่อง) |
| `voice` (หรือ `voiceRef`) | string | `"Kore"` | ชื่อเสียงสำเร็จรูป หรือ voice ID ที่โคลนไว้ |
| `language` | string | `"th"` | `th`, `en`, `ja`, `ko`, `zh`, `es`, `fr`, `de`, `vi`, `id`, `auto` |
| `emotion` | string | `"natural"` | `natural`, `warm`, `cheerful`, `excited`, `calm`, `whisper`, `storyteller`, `news`, `dramatic`, `empathetic`, `authoritative`, `playful` (ค่าอื่น → `natural`) |
| `style` | string | `""` | คำสั่งเพิ่มเติม ≤ 400 ตัว เช่น `"slow warm radio host"` |
| `speed` | number | `1.0` | 0.7–1.4 (นอกช่วงถูกปรับเข้าขอบ) |
| `model` | string | `"gemini-3.8-flash-tts"` | `gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-2.5-flash-preview-tts`, `gemini-2.5-pro-preview-tts` |
| `ultraHuman` | boolean | `true` | ใส่จังหวะหายใจ/ความเป็นธรรมชาติ |
| `naturalVoice` | boolean | `true` | กำกับเสียงธรรมชาติอัตโนมัติก่อนสร้างเสียง (`<breath>`/`<laugh>`/`<sigh>`/`<gasp>` และ `[พัก X วิ]` ≤ 1 วิ ไม่เปลี่ยนคำ) — ข้ามอัตโนมัติถ้ามีแท็กอยู่แล้ว; ส่ง `false` เมื่อต้องการอ่านแบบดิบ |
| `naturalVoiceTags` | `("breath" \| "sigh" \| "laugh" \| "gasp")[]` | ค่าเริ่มต้นของ API Key (หรือทั้ง 4 ชนิด) | จำกัดชนิดแท็กเสียงที่อนุญาต เช่น `["breath","sigh"]` (ห้ามหัวเราะ) หรือ `[]` (ใช้เฉพาะแท็กพัก ไม่มีแท็กเสียง); ลำดับความสำคัญ: ค่าที่ส่งมาในคำขอ > ค่าเริ่มต้นของ API Key > ทั้ง 4 ชนิด; ตัดแท็กที่ไม่อนุญาตออกทั้งผลจากโมเดลและสคริปต์ที่ติดแท็กมาแล้ว (ค่าไม่รู้จัก → 400) |
| `format` | `"mp3"` \| `"wav"` | `"mp3"` | ค่าอื่น → 400 |
| `responseType` | `"json"` \| `"audio"` | `"json"` | `audio` = ได้ไฟล์เสียงตรงๆ |
| `forceNew` | boolean | `false` | ขอ "เทคใหม่" แม้เคยสร้างคำขอเดียวกันไว้แล้ว (คิดเงินปกติ) |

### กันสร้างซ้ำ (reuse)
ถ้าคำขอเหมือนครั้งก่อน **ทุก field ที่มีผลต่อเสียง** (`text`, `voice`, `language`, `emotion`, `style`, `speed`, `model`, `ultraHuman`, `format`) และไฟล์เดิมยังไม่หมดอายุ (30 วัน)
→ ได้ไฟล์เดิมกลับไป **ไม่เรียก Gemini, ไม่คิดเงิน, ไม่นับเพดาน** · response มี `"reused": true` (header `X-Reused: true`) และ `archiveId` ของไฟล์เดิม, `usage.estimatedCost*` = 0
- คำขอเหมือนกันที่เข้ามา **พร้อมกัน** ใช้ผลจากการสร้างครั้งเดียวกัน
- `responseType` ไม่มีผล (ขอแบบ json แล้วขอแบบ audio ก็ได้ไฟล์เดิม)
- ส่ง `forceNew: true` เมื่อผู้ใช้ตั้งใจขอเทคใหม่เท่านั้น

### เพดานการใช้งาน
| เพดาน | ค่าเริ่มต้น | ตั้งด้วย env | เกินแล้วได้ code |
|---|---|---|---|
| สร้างเสียงต่อวัน | 300 ครั้ง (production 500) | `BOT_LIMIT_DAILY_SPEAK` | `BOT_DAILY_SPEAK_LIMIT` |
| กำกับบทต่อวัน | 300 ครั้ง (production 500) | `BOT_LIMIT_DAILY_DIRECT` | `BOT_DAILY_DIRECT_LIMIT` |
| ค่าใช้จ่ายต่อวัน | ฿100 (production ฿500) | `BOT_LIMIT_DAILY_THB` | `BOT_DAILY_COST_LIMIT` |
| ค่าใช้จ่ายต่อเดือน | ฿1,500 | `BOT_LIMIT_MONTHLY_THB` | `BOT_MONTHLY_COST_LIMIT` |

โควตาอ่าน/เขียน Firestore ฟรีของวันหมด → 503 `DATABASE_DAILY_QUOTA` พร้อม `Retry-After` (รีเซ็ตเที่ยงคืนเวลา Pacific = 15:00 น. ไทย หรือ 14:00 น. ช่วงเวลาออมแสงสหรัฐ)

"วัน" ตัดรอบเที่ยงคืนเวลาไทย · นับรวมทั้ง REST และ MCP · ตรวจก่อนเรียก Gemini (คำขอที่ทำพร้อมกันมากๆ อาจเกินเพดานได้เล็กน้อย)

### ตัวอย่าง
```bash
curl -X POST "$APP_URL/api/bot/speak" \
  -H "Content-Type: application/json" \
  -H "X-Bot-Api-Key: $BOT_API_KEY" \
  -d '{"text":"สวัสดีครับ ยินดีต้อนรับ","voice":"Puck","emotion":"warm","format":"mp3"}'
```

### Response — `responseType: "json"` (200)
```json
{
  "archiveId": "a1b2c3…",
  "reused": false,
  "naturalVoice": { "applied": true, "tags": ["breath", "sigh", "laugh", "gasp"], "tagsSource": "key_default" },
  "audioBase64": "SUQzBAAAAA…",
  "mimeType": "audio/mpeg",
  "format": "mp3",
  "durationSec": 2.84,
  "fileSizeBytes": 45312,
  "modelUsed": "gemini-3.8-flash-tts",
  "voiceUsed": "Puck",
  "usage": {
    "model": "gemini-3.8-flash-tts", "action": "generate",
    "inputTokens": 120, "outputTokens": 71,
    "estimatedCostUsd": 0.00072, "estimatedCostThb": 0.025,
    "timestamp": 1797200000000
  }
}
```

### Response — `responseType: "audio"` (200)
body เป็นไฟล์เสียง (`Content-Type: audio/mpeg` หรือ `audio/wav`) พร้อม header
`X-Audio-Duration-Sec`, `X-Estimated-Cost-Usd`, `X-Archive-Id`
```bash
curl -X POST "$APP_URL/api/bot/speak" -H "Content-Type: application/json" -H "X-Bot-Api-Key: $BOT_API_KEY" \
  -d '{"text":"Hello","responseType":"audio"}' --output speech.mp3
```

### Errors
| Status | เมื่อไร | Body |
|---|---|---|
| 400 | ไม่มี `text`, ยาวเกิน, `format` ผิด, JSON ผิดรูป | `{"error":"…"}` |
| 401 | ไม่มี key / key ผิด | `{"code":"AUTH_REQUIRED","error":"…"}` |
| 413 | body ใหญ่เกิน | `{"error":"Request body is too large."}` |
| 429 | เกิน rate limit ต่อนาที | `{"code":"RATE_LIMITED","error":"…"}` + `Retry-After` |
| 429 | เกินเพดานรายวัน/รายเดือน | `{"code":"BOT_DAILY_SPEAK_LIMIT" \| "BOT_DAILY_COST_LIMIT" \| "BOT_MONTHLY_COST_LIMIT","error":"…"}` |
| 503 | เซิร์ฟเวอร์ยังไม่ตั้ง `GEMINI_API_KEY` | `{"error":"…"}` |
| 4xx/5xx อื่น | error จาก Gemini (ส่งต่อสถานะ) | `{"error":"…"}` |

## MCP: `POST /mcp`

JSON-RPC 2.0 แบบ Streamable HTTP (MCP protocol `2025-03-26`) · ต้องใช้ `BOT_API_KEY` (ล็อกอิน Google ใช้ไม่ได้ที่ path นี้)
`GET /mcp` → 405 · `DELETE /mcp` → 204 (ปิด session)

### ตั้งค่าใน OpenBot
- Transport: **Streamable HTTP**
- URL: `<APP_URL>/mcp`
- Header: `X-Bot-Api-Key: <BOT_API_KEY>`

### Methods ที่รองรับ
`initialize`, `ping`, `tools/list`, `tools/call`, `prompts/list` (ว่าง), `resources/list` (ว่าง), `notifications/*` (ไม่ตอบ) · รองรับ batch (ส่ง array)

### Tools

**`generate_speech`** — arguments เหมือน REST (`text` หรือ `segments` จำเป็นอย่างน้อยหนึ่งอย่าง; `voice`, `language`, `emotion`, `style`, `speed`, `model`, `ultraHuman`, `naturalVoice`, `naturalVoiceTags`, `format`, `forceNew`)
เปิด `naturalVoice: true` เป็นค่าเริ่มต้น (กำกับเสียงธรรมชาติอัตโนมัติก่อนสังเคราะห์ ไม่เปลี่ยนคำ ข้ามเองถ้ามีแท็กอยู่แล้ว; ตั้ง `naturalVoice: false` เฉพาะเมื่อผู้ใช้ขอให้อ่านแบบดิบ; ใช้ `naturalVoiceTags` จำกัดชนิดแท็กเสียง เช่น `["breath","sigh"]` หรือ `[]` สำหรับแท็กพักอย่างเดียว; ไม่ต้องเรียก `auto_direct_script` ก่อนเว้นแต่อยากให้ผู้ใช้ดูข้อความที่กำกับแล้ว) รองรับแท็กเสียงธรรมชาติ (`<breath>`, `<laugh>`, `<sigh>`, `<gasp>`) และแท็กพัก (`[พัก X วิ]` สูงสุด 3 วิ, คิด 1 วิ = 10 ตัวอักษร), รับ `segments` ได้โดยตรง (กำกับแยกทีละท่อน)
ผลลัพธ์: `content[0]` = `{ "type": "audio", "data": "<base64>", "mimeType": "audio/mpeg" }`, `content[1]` = ข้อความ JSON สรุป (`archiveId`, `downloadPath`, `hint`, `naturalVoice: { applied, skippedReason?, tags, tagsSource }`, `durationSec`, `voiceUsed`, `estimatedCostUsd`, `estimatedCostThb`, `reused` …; หากเก็บคลังไม่สำเร็จจะไม่ใส่ `archiveId`/`downloadPath`) — กันซ้ำและเพดานเหมือน REST

**`auto_direct_script`** — ดูตัวอย่างหรือเตรียมสคริปต์เสียงธรรมชาติก่อนพูด (ใส่แท็กเสียง `<breath>`, `<laugh>`, `<sigh>`, `<gasp>` และ `[พัก X วิ]` ≤ 1 วิ ลงในข้อความเดิม **ไม่แบ่งท่อน ไม่เปลี่ยนคำ**, รองรับ `naturalVoiceTags` โดยใช้ค่าเริ่มต้นของ API Key หากไม่ส่งมา) — เนื่องจาก `generate_speech` เปิด `naturalVoice` อัตโนมัติอยู่แล้ว ใช้เมื่อต้องการให้ผู้ใช้ดู/แก้ไขสคริปต์ก่อนสร้างเสียงเท่านั้น
arguments: `text` (สคริปต์เดียว) หรือ `segments` (array ของข้อความ ≤ 30 ท่อน), `language` (`th`), `forceNew` (`false`) — บทเดิมได้ผลเดิมจาก cache ไม่คิดเงิน; มีเพดานรายวันของตัวเอง
ผลลัพธ์: ข้อความ JSON `{ text, segments, unchanged, usage, reused }` (ส่ง `text` หรือ `segments` ต่อไป `generate_speech` ได้ทันที)

**`list_voices`** — `gender` (`all` | `female` | `male`), `search`, `includeCustom` (`true`)
ผลลัพธ์: ข้อความ JSON `{ count, voices: [{ voiceRef, name, kind, gender, pitch, trait, description }] }`

**`list_recent_speech`** — `limit` (ไม่บังคับ, 1–20 ค่าเริ่มต้น `10`)
คืนรายการเสียงที่ผู้เรียกสร้างไว้ล่าสุด เรียงใหม่สุดก่อน เห็นเฉพาะของเจ้าของคีย์ (หรือผู้ใช้ปลายทาง `X-On-Behalf-Of` สำหรับ Service Key)
ผลลัพธ์: ข้อความ JSON `{ count, recordings: [{ archiveId, createdAt, durationSec, format, voiceUsed, textPreview, sizeBytes }] }` (`textPreview` ตัดไม่เกิน 60 ตัวอักษร)

**`get_speech`** — `archiveId` (จำเป็น)
ดึงไฟล์เสียงที่เก็บไว้กลับมาอีกครั้งเป็น `content[0]` (`{ "type": "audio", "data": "<base64>", "mimeType": ... }`) + `content[1]` สรุป JSON (`archiveId`, `downloadPath`, `format`, `mimeType`, `fileSizeBytes`, `reused: true`) — ฟรี ไม่เรียก Gemini ไม่เสียเครดิต; หากไม่พบ/หมดอายุ/ไม่ใช่ของตัวเองคืน `isError: true` พร้อมข้อความ `Audio not found or expired.`

> **คำแนะนำสำหรับบอท:** หากไม่ได้รับไฟล์เสียงจาก `generate_speech` ให้เรียก `get_speech` ด้วย `archiveId` (หรือเรียก `list_recent_speech` แล้วตามด้วย `get_speech`) แทนการเรียก `generate_speech` ซ้ำ เว้นแต่ผู้ใช้ขอเทคใหม่

### ตัวอย่าง
```bash
curl -X POST "$APP_URL/mcp" -H "Content-Type: application/json" -H "X-Bot-Api-Key: $BOT_API_KEY" -d '{
  "jsonrpc":"2.0","id":1,"method":"tools/call",
  "params":{"name":"generate_speech","arguments":{"text":"ทดสอบเสียง","voice":"Kore"}}}'
```

### Errors
- key ผิด → HTTP 401 + `{"jsonrpc":"2.0","id":null,"error":{"code":-32001,…}}`
- request ผิดรูป → `-32600`; tool ไม่รู้จัก → `-32602`
- tool ทำงานล้มเหลว / argument ผิด / เกินเพดาน → HTTP 200 แต่ `result.isError: true` พร้อมข้อความใน `content`

## REST: จัดการ API Key ส่วนตัว (เฉพาะ Google Sign-In)

เส้นทาง `/api/keys` ใช้ได้เฉพาะผู้ใช้ที่ล็อกอินด้วย Firebase ID token (API key เรียกไม่ได้ → 403 `KEY_NOT_ALLOWED_HERE`) และทุกคำขอส่ง header `Cache-Control: no-store`

| Method & Path | Body (JSON) | Response | หมายเหตุ |
|---|---|---|---|
| `GET /api/keys` | — | `{ keys: PublicApiKey[], mcpUrl }` | รายการคีย์ของตัวเอง (ไม่คืน `secret`/`keyHash`); แต่ละรายการมี `naturalVoiceTags` |
| `POST /api/keys` | `{ name, dailyCreditLimit?, naturalVoiceTags? }` | `201 { key: PublicApiKey, secret }` | แสดง `secret` ครั้งเดียว; `naturalVoiceTags` ค่าเริ่มต้นทั้ง 4 ชนิด, แท็กไม่รู้จัก → `400` |
| `PATCH /api/keys/:id` | `{ naturalVoiceTags }` | `200 { key: PublicApiKey }` | แก้ไขแท็กเสียงธรรมชาติเริ่มต้นของคีย์ตัวเองเท่านั้น (คีย์คนอื่น → `404`, คีย์ที่ยกเลิกแล้ว/แท็กผิด/ไม่ส่งฟิลด์ → `400`, **ไม่คืน `secret`**) |
| `DELETE /api/keys/:id` | — | `200 { revoked: true, id }` | ยกเลิกคีย์ของตัวเอง (คีย์คนอื่น → `404`) |

สำหรับ **Service Key (เฉพาะ Owner):** `POST /api/admin/service-keys` และ `PATCH /api/admin/service-keys/:id` รองรับฟิลด์ `naturalVoiceTags` แบบเดียวกัน (ร่วมกับ `dailyCostCapThb`)
