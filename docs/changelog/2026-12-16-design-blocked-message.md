# 2026-12-16 — บอกเหตุผลเมื่อ Google ไม่รับคำบรรยายเสียง (ออกแบบเสียง)

[← สารบัญ Changelog](../../CHANGELOG.md) · Branch: `fix/design-blocked-message`

## อาการ
ออกแบบเสียงบนเว็บจริงได้ "Request was rejected by the upstream service" (400)
Log: `[upstream-http] context=voices/design status=400: Voice prompt was blocked by safety policies.` — body ถูกต้องแล้ว (แก้ใน PR #25) แต่ Google ไม่รับเนื้อหาคำบรรยาย

## สิ่งที่เปลี่ยน
- `src/server/upstreamErrors.ts`: `voices/design` + "blocked by safety" → code `VOICE_PROMPT_BLOCKED`
- `src/shared/cloneScripts.ts` `cloneErrorText`: ข้อความไทย/อังกฤษแนะนำให้บรรยายแค่ลักษณะเสียง ไม่อ้างชื่อคนจริง/ดารา/ตัวละคร (คืนเครดิตแล้ว)
- แท็บออกแบบเสียงใช้ข้อความนี้แทนข้อความ error ทั่วไป
