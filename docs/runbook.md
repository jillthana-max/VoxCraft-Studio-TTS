# Runbook — รับมือเหตุฉุกเฉิน

[← สารบัญหลัก](README.md)

ทุกเหตุการณ์: **1) หยุดความเสียหาย → 2) กู้ให้ใช้ได้ → 3) หาสาเหตุ → 4) บันทึกใน backlog/changelog**

ตัวแปรที่ใช้ในคำสั่ง (Git Bash/PowerShell):
```bash
PROJECT=gen-lang-client-0941658607
REGION=asia-southeast1
SERVICE=voxcraft-studio
```

## สารบัญเหตุการณ์
1. [API key / ความลับหลุด](#1-api-key--ความลับหลุด)
2. [เว็บล่ม / เปิดไม่ได้](#2-เว็บล่ม--เปิดไม่ได้)
3. [Deploy แล้วพัง → rollback](#3-deploy-แล้วพัง--rollback)
4. [Deploy ไม่ผ่าน (GitHub Actions แดง)](#4-deploy-ไม่ผ่าน-github-actions-แดง)
5. [Gemini โควตาหมด / 429 / ค่าใช้จ่ายพุ่ง](#5-gemini-โควตาหมด--429--ค่าใช้จ่ายพุ่ง)
6. [ล็อกอินไม่ได้](#6-ล็อกอินไม่ได้)
7. [ประวัติ bot หาย / ไม่บันทึก](#7-ประวัติ-bot-หาย--ไม่บันทึก)
8. [มีคนแจ้งว่าเสียงตัวเองถูกโคลนโดยไม่ยินยอม](#8-มีคนแจ้งว่าเสียงตัวเองถูกโคลนโดยไม่ยินยอม)

---

## 1. API key / ความลับหลุด
**อาการ:** key อยู่ในแชต/รูป/commit/log, ค่า Gemini ขึ้นผิดปกติ

**`GEMINI_API_KEY`**
1. Google AI Studio → API keys → **ลบ key เดิม** แล้วสร้างใหม่ (หยุดความเสียหายทันที — เว็บจะสร้างเสียงไม่ได้จนกว่าจะใส่ key ใหม่)
2. ใส่ key ใหม่:
   ```bash
   read -rs K; printf '%s' "$K" | gcloud secrets versions add gemini-api-key --data-file=- --project $PROJECT; unset K
   gh workflow run deploy.yml --ref main
   ```
3. แก้ `.env` ในเครื่อง

**API key ส่วนตัว/Service key** (`vxk_`/`vxs_`) — กดยกเลิก (revoke) key ที่หลุดในหน้า API Key หรือหน้าแอดมิน แล้วสร้างใหม่ให้ผู้ใช้ bot (`BOT_API_KEY` เดิมเลิกใช้แล้ว)

**หลุดเข้า git:** เปลี่ยน key ก่อนเสมอ (ลบ commit ไม่พอ เพราะมีคนดึงไปแล้วได้) แล้วค่อยลบออกจากประวัติถ้าจำเป็น

## 2. เว็บล่ม / เปิดไม่ได้
1. เช็กสถานะ: `curl -fsS "$(gcloud run services describe $SERVICE --region $REGION --project $PROJECT --format 'value(status.url)')/api/health"`
2. ดู log ล่าสุด:
   ```bash
   gcloud run services logs read $SERVICE --region $REGION --project $PROJECT --limit 100
   ```
3. เพิ่ง deploy? → [rollback](#3-deploy-แล้วพัง--rollback) ก่อน แล้วค่อยหาสาเหตุ
4. ไม่ได้ deploy อะไร → ดู Cloud Run console (instance crash?, หน่วยความจำเต็ม?) และ [status ของ Google Cloud](https://status.cloud.google.com)

## 3. Deploy แล้วพัง → rollback
```bash
gcloud run revisions list --service $SERVICE --region $REGION --project $PROJECT
gcloud run services update-traffic $SERVICE --region $REGION --project $PROJECT --to-revisions <REVISION_ที่ดี>=100
```
จากนั้นแก้โค้ดบน branch → PR → merge (deploy ใหม่จะย้าย traffic ไป revision ล่าสุดเอง)

## 4. Deploy ไม่ผ่าน (GitHub Actions แดง)
```bash
gh run list --workflow deploy.yml --limit 5
gh run view <RUN_ID> --log-failed
```
| ล้มที่ขั้น | สาเหตุที่พบบ่อย | ทำอย่างไร |
|---|---|---|
| test / lint / build | โค้ดพัง | แก้บน branch ใหม่ |
| auth (google-github-actions) | รันจาก branch ที่ไม่ใช่ `main`, variable หาย | deploy ได้จาก `main` เท่านั้น; รัน `scripts/gcp-bootstrap.sh` ใหม่เพื่อเติม variables |
| `gcloud run deploy` — permission denied | สิทธิ์ service account ขาด | รัน `scripts/gcp-bootstrap.sh` ใหม่ (ปลอดภัย รันซ้ำได้) แล้วดูข้อความ error ว่าขาด role ไหน |
| smoke test | เซิร์ฟเวอร์ start ไม่ขึ้น | ดู log (ข้อ 2) — มักเป็น secret หาย หรือ `OWNER_EMAILS` ว่าง |

## 5. Gemini โควตาหมด / 429 / ค่าใช้จ่ายพุ่ง
1. ดูค่าใช้จ่ายใน Google AI Studio / Cloud Billing
2. ถ้าพุ่งผิดปกติ → สงสัย key หลุด → ทำ [ข้อ 1](#1-api-key--ความลับหลุด)
3. ถ้าเป็นการใช้งานจริง → ตั้ง budget alert ใน Cloud Billing, ลด `--max-instances`, หรือขอเพิ่มโควตา
4. ปิดเว็บชั่วคราวได้โดยไม่ลบอะไร:
   ```bash
   gcloud run services update $SERVICE --region $REGION --project $PROJECT --max-instances 0
   ```
   (เปิดกลับ: `--max-instances 3`)

### 5.1 โควตา Firestore หมด (`DATABASE_DAILY_QUOTA`)
- โควตาฟรี 50,000 read units ต่อวัน รีเซ็ตเที่ยงคืนเวลา Pacific (15:00 น. ไทย; 14:00 น. ช่วงเวลาออมแสงสหรัฐ)
- ดูว่า index ครบตาม `firestore.indexes.json` ไหม (`$DB` = ชื่อฐานข้อมูล):
  ```bash
  gcloud firestore indexes composite list --project $PROJECT --database $DB
  ```
- สร้างตัวที่ขาด (ทำซ้ำต่อ 1 index):
  ```bash
  for F in requestHash,order=ascending expiresAtMs,order=ascending createdAtMs,order=descending; do
    gcloud firestore indexes composite create --project $PROJECT --database $DB \
      --collection-group=records --query-scope=collection --field-config=field-path=$F
  done
  ```

## 6. ล็อกอินไม่ได้
| อาการ | สาเหตุ | แก้ |
|---|---|---|
| popup ปิดเอง / "unauthorized domain" ใน console | โดเมนไม่อยู่ใน Firebase Authorized domains | Firebase → Authentication → Settings → Authorized domains → เพิ่มโดเมน (ไม่ใส่พอร์ต) |
| ล็อกอินได้แต่ขึ้น "ไม่มีสิทธิ์" (403) | อีเมลไม่อยู่ใน `OWNER_EMAILS`/`ALLOWED_EMAILS`, หรือค่าว่าง | แก้ `.env` / secret `owner-emails` แล้ว restart / redeploy |
| ชื่อผู้ใช้/รหัสผ่านขึ้น "ยังไม่ได้เปิดใช้" | provider Email/Password ใน Firebase ปิดอยู่ | Firebase → Authentication → Sign-in method → เปิด Email/Password |
| ลืมรหัส / รหัสผ่านหลุด | — | เจ้าของล็อกอินด้วย Google → แอดมิน → บัญชีเข้าใช้ → เปลี่ยนรหัส (ตัดเซสชันเดิม) หรือลบบัญชี |
| ล็อกอินได้แต่ข้อมูลไม่ขึ้น | `firestore.rules` ยังฝังอีเมลเดิม | ดู backlog BL-011 |

## 7. ประวัติ bot หาย / ไม่บันทึก
- log มี `using in-memory archive` → เซิร์ฟเวอร์ไม่มี Google credentials, ประวัติอยู่ในหน่วยความจำและหายเมื่อ restart
  - ในเครื่อง: `gcloud auth application-default login` แล้ว restart
  - บน Cloud Run: ไม่ควรเกิด — เช็กว่า service ใช้ `voxcraft-runtime` service account และมี role `datastore.user`, `storage.objectAdmin`

## 8. มีคนแจ้งว่าเสียงตัวเองถูกโคลนโดยไม่ยินยอม
1. ตอบรับทันที บันทึกเวลาและรายละเอียดที่แจ้ง
2. ระบุเสียงที่ถูกร้องเรียน (`voiceRef`) → ลบที่ Gemini Voices API และในระบบ
3. **เก็บไฟล์เสียงยินยอมไว้เป็นหลักฐาน** อย่าลบ (เก็บ 1 ปีตาม spec §5.12)
4. ระงับบัญชีผู้ที่โคลน (เมื่อมีระบบผู้ใช้ภายนอกแล้ว)
5. ปรึกษาทนายถ้าเรื่องบานปลาย — ดู [privacy-data.md](privacy-data.md)
