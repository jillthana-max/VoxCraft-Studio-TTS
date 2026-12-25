# โครงสร้างโปรเจกต์

[← สารบัญคู่มือ](README.md)

```
VoxCraft-Studio-TTS/
├── server.ts                  เซิร์ฟเวอร์ Express: ทุก API route, ด่านตรวจสิทธิ์, Vite (dev) / dist (prod)
├── index.html                 หน้า HTML หลักของ client
├── vite.config.ts             Vite + React + Tailwind + PWA
├── tsconfig.json              TypeScript (ใช้ตรวจด้วย npm run lint)
├── package.json / package-lock.json   npm เป็นตัวจัดการ package (Node ≥ 24.12)
├── firebase-applet-config.json         ค่า Firebase ฝั่ง client (สาธารณะได้) + projectId/databaseId/bucket
├── firebase-blueprint.json            โครงสร้างข้อมูล Firestore ที่ AI Studio ใช้อ้างอิง
├── firestore.rules            กฎสิทธิ์ Firestore (ฝั่ง client)
├── Dockerfile / .dockerignore         image สำหรับ Cloud Run
├── .github/workflows/         ci.yml (test), deploy.yml (deploy Cloud Run)
├── scripts/gcp-bootstrap.sh   ตั้งค่า Google Cloud ครั้งเดียว
├── .env.example               ตัวอย่างตัวแปรแวดล้อม (.env จริงไม่อยู่ใน git)
├── public/                    ไอคอน, favicon, รูป PWA
├── docs/                      เอกสารทั้งหมด (เริ่มที่ docs/README.md)
└── src/
    ├── main.tsx, App.tsx      จุดเริ่ม client, สลับแท็บ studio/voices/history/bot, สถานะล็อกอิน
    ├── index.css              สไตล์ (Tailwind)
    ├── components/
    │   ├── AuthGate.tsx           หน้าล็อกอิน / ไม่มีสิทธิ์
    │   ├── TopBar.tsx             แถบบน, ภาษา, ออกจากระบบ
    │   ├── StudioView.tsx         หน้าสร้างเสียง
    │   ├── StudioPlayerBar.tsx    ตัวเล่นเสียงด้านล่าง (มือถือ = ส่วนที่ 3)
    │   ├── BottomSheet.tsx, StepTitle.tsx  แผ่น "ปรับเสียง" และหัวข้อมีเลขของหน้ามือถือ
    │   ├── VoiceLabView.tsx       โคลน/ออกแบบ/จัดการเสียง
    │   ├── VoicePickerModal.tsx   เลือกเสียงพร้อมตัวกรอง
    │   ├── HistoryView.tsx        ประวัติเสียงของเว็บ
    │   ├── BotHistoryView.tsx     ประวัติและค่าใช้จ่ายของ bot
    │   ├── PWAInstallButton.tsx   ปุ่มติดตั้งแอป
    │   └── ErrorBoundary.tsx      กันหน้าขาวเมื่อ component พัง
    ├── hooks/usePWAInstall.ts, useMediaQuery.ts
    ├── utils/                 (ฝั่ง client)
    │   ├── firebase.ts            Firebase init, ล็อกอิน, authFetch (แนบ ID token)
    │   ├── cloudSync.ts           อ่าน/เขียน Firestore + Storage ของผู้ใช้
    │   ├── storage.ts             IndexedDB/localStorage: ประวัติ, preferences, preview cache
    │   ├── audioClient.ts         แปลง/ดาวน์โหลดเสียง, ZIP, waveform
    │   ├── saveFile.ts            บันทึกไฟล์: หน้าต่างแชร์บน iPhone, ดาวน์โหลดปกติบนเครื่องอื่น
    │   ├── mp3Encoder.ts          WAV → MP3 ในเบราว์เซอร์
    │   └── i18n.ts                ข้อความไทย/อังกฤษ
    ├── shared/                (ใช้ทั้ง client และ server)
    │   ├── types.ts               type กลาง
    │   ├── catalog.ts             โมเดล, ภาษา, อารมณ์, เสียงสำเร็จรูป, ประโยคตัวอย่าง
    │   ├── loginAccount.ts        ชื่อผู้ใช้ ↔ อีเมลภายใน, กติการหัสผ่าน
    │   ├── voiceFilter.ts         กรองเสียงตามเพศ/ระดับเสียง/บริบท
    │   ├── costUtils.ts           คำนวณค่าใช้จ่าย
    │   └── cloudHelpers.ts        แปลงข้อมูลไป/กลับ Firestore
    └── server/                (ฝั่ง server เท่านั้น)
        ├── authGuard.ts           allowlist อีเมล, rate limiter
        ├── loginAccounts.ts       บัญชีชื่อผู้ใช้+รหัสผ่าน (store, role, route แอดมิน)
        ├── botMcp.ts              โปรโตคอล MCP (tools: generate_speech, auto_direct_script, list_voices)
        ├── botArchiveStore.ts     คลังประวัติ bot (Firestore/Storage หรือหน่วยความจำ)
        ├── botArchiveUtils.ts     ตัวช่วยคลัง bot (อายุ 30 วัน, ชื่อไฟล์)
        ├── ttsPayload.ts          สร้าง prompt/payload สำหรับ Gemini TTS
        ├── wavUtils.ts            ต่อ/แปลง WAV
        ├── retryUtils.ts          retry เมื่อโดน rate limit จาก Gemini
        ├── gcpCredentials.ts      ตรวจว่ามี Google credentials ไหม
        ├── firebaseConfig.ts      อ่าน Firebase config จาก env/ไฟล์
        ├── processGuards.ts       กัน process ตาย + error handler กลาง
        └── userAgent.ts           User-Agent สำหรับเรียก Google
```

ไฟล์ทดสอบอยู่ข้างไฟล์ที่ทดสอบ ชื่อ `*.test.ts`

ไฟล์ที่ถูกสร้างตอน build (ไม่อยู่ใน git): `dist/`, `dev-dist/`, `server.js`, `node_modules/`
