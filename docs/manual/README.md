# คู่มือระบบ VoxCraft Studio — สารบัญ

> สถานะเอกสาร: ตรงกับโค้ดบน branch `feat/phase3-credits` ณ 2026-12-15 (หลังเฟส 3)
> มีระบบผู้ใช้ภายนอก (role `user`) + เครดิต + สลิป + แอดมินแล้ว แต่ **ยังไม่เปิดสมัครทั่วไป** (`PUBLIC_SIGNUP` ปิด จนกว่ามีหน้าเงื่อนไข/PDPA เฟส 5)

## ภาพรวม
- [overview.md](overview.md) — ระบบคืออะไร, ส่วนประกอบหลัก, แผนภาพการเชื่อมต่อ, เส้นทางข้อมูล
- [project-structure.md](project-structure.md) — โครงสร้างโฟลเดอร์/ไฟล์ และแต่ละไฟล์รับผิดชอบอะไร

## ระบบย่อย (เปิดเฉพาะเรื่องที่ต้องการ)

| ระบบ | ไฟล์ | สรุปหนึ่งบรรทัด |
|---|---|---|
| สร้างเสียง (Studio) | [studio-tts.md](studio-tts.md) | ข้อความ → เสียง ด้วย Gemini TTS, อารมณ์, 2 คน, ผู้กำกับบทอัตโนมัติ, ถอดเสียง |
| เสียง (Voice Lab) | [voice-lab.md](voice-lab.md) | แคตตาล็อกเสียงสำเร็จรูป, โคลนเสียง, ออกแบบเสียง, รายการโปรด |
| ประวัติและซิงก์คลาวด์ | [history-sync.md](history-sync.md) | เก็บเสียงในเครื่อง + Firestore/Storage, ดาวน์โหลด WAV/MP3/ZIP |
| ล็อกอินและความปลอดภัย | [auth-security.md](auth-security.md) | Google Sign-In, ชื่อผู้ใช้+รหัสผ่าน, allowlist, ด่านตรวจ `/api`, rate limit, error handling |
| Bot API และ OpenBot MCP | [bot-mcp.md](bot-mcp.md) | `/api/bot/*`, `/mcp`, คลังประวัติ bot, API key |
| เครดิต, สลิป, แอดมิน | [credits.md](credits.md) | ราคา ×4, หักก่อนเรียก + คืนเมื่อพัง, เติมด้วยสลิป กันสลิปซ้ำ, หน้าแอดมิน |
| ค่าใช้จ่าย | [cost-tracking.md](cost-tracking.md) | คำนวณต้นทุน Gemini เป็น USD/THB |
| ตั้งค่าและตัวแปรแวดล้อม | [configuration.md](configuration.md) | `.env`, Firebase config, Secret Manager |
| PWA และภาษา | [pwa-i18n.md](pwa-i18n.md) | ติดตั้งเป็นแอป, ไทย/อังกฤษ |
| ทดสอบ, build, deploy | [build-test-deploy.md](build-test-deploy.md) | `npm test`, build, Docker, GitHub Actions, Cloud Run |

## API อ้างอิงเร็ว

| Method | Path | ระบบ | สิทธิ์ |
|---|---|---|---|
| GET | `/api/health` | — | สาธารณะ |
| GET | `/api/auth/me` | auth | เจ้าของ |
| POST | `/api/tts/speak` | studio | เจ้าของ / bot (คิดเงิน) |
| POST | `/api/tts/naturalize` | studio | ผู้ใช้ที่ล็อกอิน (คิดเงิน) |
| POST | `/api/tts/transcribe` | studio | เจ้าของ / bot (คิดเงิน) |
| GET | `/api/voices` | voice lab | เจ้าของ / bot |
| GET | `/api/voices/catalog` | voice lab | เจ้าของ / bot |
| POST | `/api/voices/replicate` | voice lab | เจ้าของ / bot (คิดเงิน) |
| POST | `/api/voices/design` | voice lab | เจ้าของ / bot (คิดเงิน) |
| POST | `/api/bot/speak` | bot | bot / เจ้าของ (คิดเงิน) |
| GET/DELETE | `/api/bot/history[/:id[/audio]]` | bot | เจ้าของเท่านั้น |
| POST | `/api/bot/usage/reset` | bot | เจ้าของเท่านั้น |
| POST/DELETE | `/mcp` | bot | API key (`vxk_`/`vxs_`) |
| GET | `/api/voices/preview` | voice lab | คนที่ล็อกอิน (ฟรี, cache) |
| GET/POST | `/api/credits[/slips]` | เครดิต | คนที่ล็อกอิน (bot ไม่ได้) |
| * | `/api/admin/*` | แอดมิน | เจ้าของเท่านั้น |
| GET/POST/PUT/DELETE | `/api/admin/login-accounts[/:username[/password]]` | auth | เจ้าของที่ล็อกอินด้วย Google เท่านั้น |

ฟีเจอร์ที่ "คิดเงิน" = role `user` จ่ายเครดิต; owner / trusted / bot ฟรี — ดู [credits.md](credits.md)

"คิดเงิน" = เรียก Gemini ที่มีค่าใช้จ่าย และมี rate limit ที่เข้มกว่า
รายละเอียด request/response ของ bot: [../api-reference.md](../api-reference.md)
