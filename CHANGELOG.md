# Changelog — สารบัญ

บันทึกการเปลี่ยนแปลงของ VoxCraft Studio ใหม่สุดอยู่บนสุด
แต่ละรายการสรุปสั้นๆ และลิงก์ไปไฟล์รายละเอียดใน [docs/changelog/](docs/changelog/)

| วันที่ | รายการ | สถานะ | รายละเอียด |
|---|---|---|---|
| 2026-12-15 | **เลิกใช้ `BOT_API_KEY` (BL-032)** — OpenBot ย้ายไปใช้ API key ส่วนตัวแล้ว; ลบทางเข้า legacy ในโค้ด, secret mapping ใน deploy.yml, bootstrap, เอกสาร; key เก่าได้ 401 | branch `chore/remove-bot-api-key` | [2026-12-15-remove-bot-api-key.md](docs/changelog/2026-12-15-remove-bot-api-key.md) |
| 2026-12-15 | **แก้ OpenBot สร้างเสียงไม่ได้** — schema ของเครื่องมือ MCP ใช้ `oneOf` ทำให้บางโมเดล (เช่น Meta ผ่าน OpenRouter) ตอบ 400 "Recursive JSON schemas are not currently supported"; เปลี่ยน `segments` เป็นอาร์เรย์ของ string ธรรมดา (เซิร์ฟเวอร์ยังรับ object แบบเดิมได้) | branch `fix/mcp-schema-no-oneof` | [2026-12-15-mcp-schema-no-oneof.md](docs/changelog/2026-12-15-mcp-schema-no-oneof.md) |
| 2026-12-15 | **เฟส 4: Personal API Key + LINE AutoCut Service Key** — ผู้ใช้สร้าง/ยกเลิก API Key ส่วนตัว (hash, แสดงครั้งเดียว, วงเงินรายวัน, ใช้กับ `/mcp` + `/api/bot/*`), Service Key ในหน้าแอดมิน (`X-On-Behalf-Of: line:<userId>`, เพดาน ฿500/วัน, เตือน 80%, แยกเสียง/ประวัติต่อผู้ใช้) | branch `jillthana-max/api-keys-ag` | [2026-12-15-api-keys.md](docs/changelog/2026-12-15-api-keys.md) |
| 2026-12-15 | **เฟส 5: เงื่อนไข, นโยบายความเป็นส่วนตัว, ลบบัญชี, เก็บหลักฐานยินยอม 1 ปี** — หน้าเงื่อนไข/นโยบายฉบับร่าง (`2026-12-15-draft`) + บังคับยอมรับตอนเข้าแอปและก่อนโคลนเสียง, ปุ่มลบบัญชีและข้อมูลทั้งหมดในหน้าตั้งค่า, ลบหลักฐานเสียงยินยอมอัตโนมัติหลัง 1 ปี (BL-040, BL-041, BL-044) | branch `jillthana-max/legal-privacy-ag` | [2026-12-15-legal-privacy.md](docs/changelog/2026-12-15-legal-privacy.md) |
| 2026-12-15 | **อุดช่องโหว่การคิดเงิน, เพดานแบบ atomic และต้นทุนบอทในหน้าแอดมิน** — ตรวจ WAV header + ไบต์จริงหลัง `data` (ปฏิเสธไฟล์ผิดรูปด้วย 400), ทำ atomic cap สลิปรอตรวจ 3 ใบและเสียง 5 เสียง, บันทึกต้นทุน `/api/bot/speak` + `/mcp` ลง `stats` แสดงในหน้าสรุปแอดมิน (BL-066, BL-068, BL-069) | branch `fix/money-guards` | [2026-12-15-money-guards.md](docs/changelog/2026-12-15-money-guards.md) |
| 2026-12-15 | **Bot MCP เสียงธรรมชาติ (BL-074, BL-061)** — `auto_direct_script` ใส่แท็กและ `[พัก X วิ]` ลงในท่อนเดิมไม่แบ่งท่อน/ไม่แก้คำเหมือนหน้าเว็บ, `generate_speech` รับ `segments` และ JSON string ได้ตรงๆ, คิดเครดิตตรงกับเว็บ | branch `jillthana-max/bot-natural-voice-ag` | [2026-12-15-bot-natural-voice.md](docs/changelog/2026-12-15-bot-natural-voice.md) |
| 2026-12-15 | **SRT ตรงกับเสียง** — เซิร์ฟเวอร์วัดช่วงเงียบจริง แล้วตัดบรรทัดซับตรงช่วงเงียบ (เดิมคิดจากจำนวนตัวอักษร เพี้ยน ≈ 1.5 วิ) | branch `fix/srt-align` | [2026-12-15-natural-voice.md](docs/changelog/2026-12-15-natural-voice.md#แก้หลังลองจริง-srt-ไม่ตรง-branch-fixsrt-align) |
| 2026-12-15 | **เสียงธรรมชาติ + ซับไตเติล** — ปุ่ม "เพิ่มเสียงธรรมชาติ" ใส่แท็กลงในท่อนเดิมไม่แบ่งท่อน, แท็ก `[พัก X วิ]` (≤3 วิ คิดเงิน), ตัดเงียบหัวท้ายคลิป, ไฟล์ SRT, ความยาวโดยประมาณ, ตัวเล่นตอนทดลองฟัง, ย้ายปุ่มใต้กรอบสคริปต์, สลิปเปิดเป็นหน้าต่างซ้อน, ซ่อนกล่องต้นทุนจากผู้ใช้, แก้ 403 ประวัติบอท | branch `feat/natural-voice` | [2026-12-15-natural-voice.md](docs/changelog/2026-12-15-natural-voice.md) |
| 2026-12-15 | **เฟส 3 ปรับหน้าใช้งาน** — เครดิตไม่พอเด้งเป็นหน้าต่างพร้อมปุ่มเติมเครดิต, ปุ่มเลือกรูปสลิปชัดขึ้น, ระบุหน่วย "เครดิต" + บาทในหน้าแอดมิน | branch `fix/credits-ux` | [2026-12-15-phase3-credits.md](docs/changelog/2026-12-15-phase3-credits.md#ปรับหลังลองจริง) |
| 2026-12-15 | **เฟส 3: เครดิต, สลิป, แอดมิน** — ราคา ×4 หักก่อนเรียก Gemini คืนเมื่อพัง, เติมด้วยสลิปกันสลิปซ้ำ (อ่าน QR), หน้าแอดมิน, ตัวอย่างเสียงฟรี, `USER_EMAILS` (ยังไม่เปิดสมัครทั่วไป) | branch `feat/phase3-credits` | [2026-12-15-phase3-credits.md](docs/changelog/2026-12-15-phase3-credits.md) |
| 2026-12-15 | **เฟส 2: ระบบหลายผู้ใช้ + ความปลอดภัย** — role + claim, เจ้าของเสียง, เซิร์ฟเวอร์เขียนประวัติ + ลบ 30 วัน, กฎไม่มีอีเมล, HTTP hardening (ยังไม่เปิดให้คนนอกสมัคร) | branch `feat/phase2-multiuser` | [2026-12-15-phase2-multiuser-security.md](docs/changelog/2026-12-15-phase2-multiuser-security.md) |
| 2026-12-15 | **Bot: กันสร้างซ้ำ + เพดานรายวัน/รายเดือน** — คำขอเดิมได้ไฟล์เดิมไม่เสียเงิน, `forceNew` ขอเทคใหม่, เพดาน ฿100/วัน ฿1,500/เดือน | branch `feat/bot-dedup-limits` | [2026-12-15-bot-dedup-limits.md](docs/changelog/2026-12-15-bot-dedup-limits.md) |
| 2026-12-14 | **ชุดเอกสารโปรเจกต์** — สารบัญหลัก, changelog, คู่มือระบบ, ข้อห้าม, backlog, runbook, API reference, บันทึก PDPA, CLAUDE.md | branch `feat/public-launch` | [2026-12-14-project-docs.md](docs/changelog/2026-12-14-project-docs.md) |
| 2026-12-14 | **เฟส 1 — เซิร์ฟเวอร์เสถียร, ออกจาก AI Studio, deploy อัตโนมัติ** — แก้เซิร์ฟเวอร์ crash, ย้ายอีเมลเจ้าของไป env, build สำหรับ production, Docker, GitHub Actions → Cloud Run | branch `feat/public-launch` (ยังไม่ merge, ยังไม่ deploy) | [2026-12-14-phase1-foundation.md](docs/changelog/2026-12-14-phase1-foundation.md) |
| 2026-12-14 | **เอกสารออกแบบและแผน** — design spec การเปิดให้คนภายนอกใช้ + แผนเฟส 1 | branch `feat/public-launch` | [2026-12-14-design-and-plan.md](docs/changelog/2026-12-14-design-and-plan.md) |
| 2026-12-14 | **นำเข้าโปรเจกต์จาก Google AI Studio** — โค้ดตั้งต้นทั้งหมด | `main` | [2026-12-14-initial-import.md](docs/changelog/2026-12-14-initial-import.md) |

## วิธีเพิ่มรายการ

1. สร้างไฟล์ `docs/changelog/YYYY-MM-DD-<หัวข้อ>.md` ตามรูปแบบไฟล์ที่มีอยู่ (สรุป → สิ่งที่เปลี่ยน → ผลกระทบ → commits)
2. เพิ่มแถวบนสุดของตารางนี้
