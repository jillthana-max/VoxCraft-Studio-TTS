# เอกสาร VoxCraft Studio — สารบัญหลัก

อ่านไฟล์นี้ก่อนเสมอ แล้วเปิดเฉพาะไฟล์ที่ต้องการ ไม่ต้องอ่านทั้งหมด

| ต้องการรู้เรื่อง | เปิดไฟล์ |
|---|---|
| มีอะไรเปลี่ยนแปลงไปบ้าง | [CHANGELOG.md](../CHANGELOG.md) → ไฟล์รายละเอียดใน [changelog/](changelog/) |
| ระบบมีฟังก์ชันอะไร ทำงานยังไง เชื่อมต่ออะไร | [manual/README.md](manual/README.md) (สารบัญคู่มือ) |
| โครงสร้างโฟลเดอร์และไฟล์ | [manual/project-structure.md](manual/project-structure.md) |
| **ห้ามทำอะไร / ทำอะไรได้ / ข้อควรระวัง** | [rules.md](rules.md) |
| งานค้าง ปัญหาที่รู้แล้ว แผนเฟสถัดไป | [backlog.md](backlog.md) |
| **เกิดเหตุฉุกเฉิน** (key หลุด, เว็บล่ม, deploy พัง, rollback) | [runbook.md](runbook.md) |
| เชื่อม bot (REST/MCP): request/response/error | [api-reference.md](api-reference.md) |
| เก็บข้อมูลส่วนบุคคลอะไร ที่ไหน นานเท่าไร (PDPA) | [privacy-data.md](privacy-data.md) |
| รายงานตรวจสอบความปลอดภัย (Security Audit) | [security/audit-2026-12-15.md](security/audit-2026-12-15.md) |
| กติกาสำหรับ AI ผู้ช่วย (อ่านอัตโนมัติทุก session) | [../CLAUDE.md](../CLAUDE.md) |
| วิธี deploy, ตั้งค่า Google Cloud, rollback | [deploy.md](deploy.md) |
| เริ่มรันในเครื่อง | [../README.md](../README.md) |
| เอกสารออกแบบที่อนุมัติแล้ว (ทำไมถึงทำแบบนี้) | [superpowers/specs/](superpowers/specs/) |
| แผนลงมือทำแต่ละเฟส | [superpowers/plans/](superpowers/plans/) |

## กติกาการดูแลเอกสาร

- ทุกครั้งที่ merge งานเข้า `main` → เพิ่มบรรทัดใน `CHANGELOG.md` + ไฟล์รายละเอียดใน `docs/changelog/`
- เปลี่ยนพฤติกรรมของระบบไหน → แก้ไฟล์คู่มือของระบบนั้นใน commit เดียวกัน
- เจองานค้างหรือบั๊กใหม่ → เพิ่มใน `backlog.md`; ปิดแล้ว → ย้ายไปหัวข้อ "ปิดแล้ว" พร้อมลิงก์ commit
- เอกสารที่ไม่ตรงกับโค้ดอันตรายกว่าไม่มีเอกสาร — ถ้าเห็นไม่ตรง ให้แก้ทันที
