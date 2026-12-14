# 2026-12-14 — นำเข้าโปรเจกต์จาก Google AI Studio

**Commit:** `b29fbf5` (`main`) · **ผู้ทำ:** เจ้าของ (push จาก AI Studio)

## สรุป
โค้ดตั้งต้นของ VoxCraft Studio ที่สร้างใน Google AI Studio แล้ว push ขึ้น GitHub (78 ไฟล์ ~21,800 บรรทัด)
แอปออกแบบให้ **เจ้าของใช้คนเดียว**

## สิ่งที่มีมาในชุดนี้
- สตูดิโอสร้างเสียง (Gemini TTS หลายโมเดล, หลายภาษา, อารมณ์, เสียงคู่สนทนา 2 คน, ผู้กำกับบทอัตโนมัติ)
- Voice Lab: แคตตาล็อกเสียงสำเร็จรูป, โคลนเสียง (พร้อมเสียงยินยอม), ออกแบบเสียงจากคำบรรยาย
- ถอดเสียงจากไมโครโฟน
- ประวัติเสียง (ในเครื่อง + Firestore/Storage) ดาวน์โหลด WAV/MP3/ZIP
- Bot REST API + OpenBot MCP (`/mcp`) ใช้ `BOT_API_KEY`
- ล็อกอิน Google (Firebase Auth) + allowlist อีเมล, rate limit, ตัวนับค่าใช้จ่าย
- PWA, ภาษาไทย/อังกฤษ
- รายละเอียดแต่ละระบบ: [manual/README.md](../manual/README.md)

## ปัญหาที่พบตอนนำมารันในเครื่อง (แก้ในเฟส 1)
- `npm install` ติด peer conflict (`esbuild ^0.25` vs vite 8) ต้องใช้ `--legacy-peer-deps`
- เซิร์ฟเวอร์ crash เมื่อเปิดประวัติ bot เพราะไม่มี Google Application Default Credentials
- Node 22 ในเครื่องต่ำกว่าที่ `@firebase/ai` ต้องการ (≥ 24.12)
- ล็อกอิน Google บน `localhost` ไม่ได้จนกว่าจะเพิ่ม `localhost` ใน Firebase Authorized domains (ทำแล้วใน Console)
- อีเมลเจ้าของฝังอยู่ในโค้ด (`authGuard.ts`) และ `firestore.rules`
