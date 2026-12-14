# PWA และหลายภาษา

[← สารบัญคู่มือ](README.md) · โค้ด: `vite.config.ts` (VitePWA), `src/hooks/usePWAInstall.ts`, `src/components/PWAInstallButton.tsx`, `src/utils/i18n.ts`, `public/`

## PWA
- ติดตั้งเป็นแอปบนมือถือ/เดสก์ท็อปได้ (ปุ่มติดตั้งในแถบบน)
- Service worker อัปเดตอัตโนมัติ (`registerType: 'autoUpdate'`), cache ไฟล์หน้าเว็บและฟอนต์ Google
- ไม่ cache `/api/*` และ `/mcp` (กันข้อมูลเก่า/ข้อมูลส่วนตัวค้าง)
- ตอน `npm run dev` อาจเห็น error ลงทะเบียน service worker (`dev-sw.js`) — ไม่กระทบการใช้งาน

## ภาษา
- ข้อความในหน้าเว็บมีไทยและอังกฤษ (`t(locale, key)` ใน `i18n.ts`) สลับได้จากแถบบน, จำค่าไว้ใน preferences
- เพิ่มข้อความใหม่ต้องเพิ่มทั้งสองภาษา
