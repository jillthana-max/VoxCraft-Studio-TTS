# 2026-12-15 — Bot MCP / OpenBot ใช้การกำกับเสียงธรรมชาติแบบใหม่

[← Changelog](../../CHANGELOG.md) · branch `jillthana-max/bot-natural-voice-ag` · ปิด BL-074, BL-061

ที่มา:
- `auto_direct_script` ของ MCP แบบเดิมแบ่งบทเป็นหลายท่อนและเปลี่ยนสไตล์ต่อท่อน ทำให้โทนเสียงกระโดด (ต่างจากปุ่ม "เพิ่มเสียงธรรมชาติ" บนเว็บ)
- เดิม `generate_speech` รับเฉพาะ `text` แบบ string ถ้าบอทส่งผล `segments` หรือแปะ JSON ของ `auto_direct_script` ลงใน `text` จะถูกอ่านเป็นข้อความ JSON (BL-061)

## เปลี่ยนอะไร

### `auto_direct_script` ใช้ natural-voice directing แบบเดียวกับหน้าเว็บ (BL-074)
- คงชื่อ tool `auto_direct_script` เพื่อความเข้ากันได้กับ OpenBot เดิม แต่เปลี่ยนพฤติกรรมให้เรียก `runNaturalize` ชุดเดียวกับ `POST /api/tts/naturalize`
- รับได้ทั้ง `text` (สคริปต์เดียว ไม่แบ่งท่อน) หรือ `segments` (array ของข้อความ ≤ 30 ท่อน คืนจำนวนท่อนเท่าเดิม); ไม่ error หาก client เก่าส่ง `mode` หรือ `ultraHuman` มา
- ใส่เฉพาะแท็กเสียงธรรมชาติ (`<breath>`, `<laugh>`, `<sigh>`, `<gasp>`) และช่วงพัก `[พัก X วิ]` (≤ 1 วิ) ลงในข้อความเดิมโดยไม่แก้คำ (`acceptNaturalized`)
- คืน `{ text, segments, unchanged, usage, reused }` พร้อมอธิบายวิธีใช้ต่อใน tool description สำหรับ OpenBot
- แยก cache key ของ `buildDirectFingerprint` เป็น prefix `direct2_` เพื่อไม่ให้ชนกับผลเก่าใน `directCache`

### `generate_speech` รับผลจาก directing tool ได้โดยตรง (BL-061)
- `generate_speech` และ `POST /api/bot/speak` รับ `segments` (`string[]` หรือ object `{ text, pauseAfterMs? }[]`) ได้โดยตรง และรวมเป็น 1 คอลเพื่อให้โทนเสียงต่อเนื่อง
- กันพลาด: ถ้า client แปะ JSON string ผลลัพธ์ของ `auto_direct_script` (ทั้งแบบใหม่และแบบเก่า) ลงใน `text` จะแกะข้อความออกมาให้โดยอัตโนมัติ โดยไม่กระทบสคริปต์ที่ขึ้นต้นด้วย `[พัก X วิ]`

### การคิดเครดิตให้ตรงกับหน้าเว็บ
- `botService.direct` และ `botService.speak` ผ่าน `withCharge` + `quoteFor` ชุดเดียวกับเว็บแอป (`quoteDirect` 7 เครดิต/100 ตัวอักษร, `quoteSpeak` นับแท็กพัก 1 วิ = 10 ตัวอักษร สูงสุด 3 วิต่อแท็ก + ความยาว `style`)
- `BOT_API_KEY` (owner/bot) ฟรี (0 เครดิต) และบันทึก usage; คำขอที่ reuse จาก cache ไม่หักเครดิต
- ไม่แตะชั้นตรวจสอบกุญแจ `/mcp` (ทำงานขนานกับงาน API key ส่วนตัว)

## ผลกระทบ
- client ที่เคยอ่าน `directorNotes` หรือ `segments[].emotion` จาก `auto_direct_script` จะได้รูปแบบใหม่ `{ text, segments: string[], unchanged, usage, reused }` ซึ่งส่งต่อให้ `generate_speech` ได้ทันที
- ไม่มี env var หรือ secret ใหม่

## ไฟล์หลัก
- แก้: `src/server/naturalVoice.ts`, `src/server/botMcp.ts`, `src/server/botGuard.ts`, `src/server/botService.ts`, `server.ts`
- เทสต์: `src/server/naturalVoice.test.ts`, `src/server/botMcp.test.ts`, `src/server/botGuard.test.ts`, `src/server/botService.test.ts`
- เอกสาร: `docs/manual/bot-mcp.md`, `docs/api-reference.md`, `docs/backlog.md`, `CHANGELOG.md`
