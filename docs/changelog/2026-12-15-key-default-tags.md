# 2026-12-15 — ตั้งค่าแท็กเสียงธรรมชาติเริ่มต้นต่อ API Key

[← สารบัญ Changelog](../../CHANGELOG.md) · branch `feat/key-default-tags`

## สรุป
ให้ผู้ใช้และเจ้าของสามารถบันทึก **เสียงธรรมชาติที่อนุญาต** (`breath`, `sigh`, `laugh`, `gasp`) ไว้เป็นค่าเริ่มต้นบนแต่ละ Personal API Key และ Service Key ได้โดยตรง เพื่อให้บอท (เช่น OpenBot) ไม่ต้องส่ง `naturalVoiceTags` ซ้ำทุกคำขอ (เช่น ตั้งคีย์ OpenBot เป็น `ลมหายใจ + ถอนหายใจ` เพื่อไม่ให้หัวเราะ)

## สิ่งที่เปลี่ยน
- **ข้อมูลและ Store (`src/server/apiKeyStore.ts`):**
  - เพิ่มฟิลด์ `naturalVoiceTags?: NaturalVoiceTag[]` ใน `ApiKeyRecord` (ทั้ง memory และ Firestore; คีย์เก่าที่ไม่มีฟิลด์นี้ทำงานเหมือนอนุญาตทั้ง 4 ชนิด) และ `PublicApiKey`
  - ตรวจสอบค่าด้วย `validateNaturalVoiceTags` จาก `src/server/naturalVoice.ts`
  - เพิ่ม `updatePersonalKeyTags` (เฉพาะเจ้าของคีย์และยังไม่ถูกยกเลิก) และ `updateServiceKey` (รองรับแก้ทั้ง `dailyCostCapThb` และ `naturalVoiceTags`)
- **เส้นทาง API (`src/server/apiKeyRoutes.ts`, `src/server/adminRoutes.ts`):**
  - `POST /api/keys` และ `POST /api/admin/service-keys` รับ `naturalVoiceTags` (ไม่บังคับ ค่าเริ่มต้นทั้ง 4 ชนิด)
  - เพิ่ม `PATCH /api/keys/:id` สำหรับแก้ `naturalVoiceTags` (เฉพาะเจ้าของคีย์ คีย์คนอื่นได้ `404`, แท็กผิด/ไม่ส่งฟิลด์ได้ `400`, ไม่คืน `secret`)
  - `PATCH /api/admin/service-keys/:id` รองรับแก้ `naturalVoiceTags` ร่วมกับ `dailyCostCapThb`
- **การตีความตอนรับคำขอ (`src/server/naturalVoice.ts`, `src/server/apiKeyAuth.ts`, `src/server/botMcp.ts`, `src/server/botService.ts`, `server.ts`):**
  - `validateBotSpeakPayload` และ `validateBotDirectPayload` คง `naturalVoiceTags` เป็น `undefined` เมื่อไม่ได้ส่งมา เพื่อแยกออกจากการระบุทั้ง 4 ชนิด
  - `authenticateApiKeyRequest` ส่ง `identity.apiKey.naturalVoiceTags` ออกมาด้วย และ `buildBotSpeakContext` / `buildBotDirectContext` ส่งต่อเข้า `BotRequestContext`
  - `resolveNaturalVoiceTags` รวมลำดับความสำคัญไว้จุดเดียว: **argument ในคำขอ > ค่าเริ่มต้นของคีย์ > ทั้ง 4 ชนิด** (ค่าของคีย์เป็นค่าเริ่มต้น ไม่ใช่ hard cap)
  - เพิ่ม `naturalVoice.tagsSource: 'argument' | 'key_default' | 'all'` ในสรุป JSON ของ `generate_speech` และ `POST /api/bot/speak`
- **หน้าเว็บ (`src/components/ApiKeysView.tsx`, `src/components/AdminView.tsx`):**
  - เพิ่ม checkbox 4 ตัว "เสียงธรรมชาติที่อนุญาต" (ลมหายใจ, ถอนหายใจ, หัวเราะ, ตกใจ — ติ๊กครบเป็นค่าเริ่มต้น) ตอนสร้าง Personal Key และ Service Key
  - แสดงค่าปัจจุบันในแต่ละแถวคีย์ และแก้ไขภายหลังได้
- **เอกสารและทดสอบ:**
  - อัปเดต `docs/manual/bot-mcp.md`, `docs/manual/auth-security.md`, `docs/api-reference.md`, `docs/backlog.md`, `CHANGELOG.md`
  - เพิ่ม unit tests ครอบคลุม store, routes (owner-only/404/400), auth identity (personal + service), resolution (default/override/legacy), และ cache fingerprint

## ผลกระทบ
- ไม่กระทบคีย์เดิมที่มีอยู่แล้ว (คีย์ที่ไม่มี `naturalVoiceTags` ทำงานเหมือนอนุญาตทั้ง 4 ชนิดและรายงาน `tagsSource: "all"`)
- ไม่แก้ `firestore.rules` (`apiKeys` ยังคง default-deny ฝั่ง client) และไม่แก้ระบบคิดเงิน
- ไม่ต้องตั้ง env var หรือ secret ใหม่
