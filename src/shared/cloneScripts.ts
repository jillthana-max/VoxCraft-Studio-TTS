/**
 * Voice-cloning helper text (Voice Lab → Clone).
 * - Consent phrases are the exact statements Google accepts per locale
 *   (https://aistudio.google.com/docs/voice-replication, "Supported consent phrases by language").
 *   Do not edit their wording: the consent audio must recite the statement exactly.
 * - Reading scripts give users something to say for the 10–30 s reference clip. Each takes about
 *   20–25 s at a natural pace and mixes statements, a question, an exclamation and numbers so the
 *   clone hears the speaker's normal range of tone and rhythm. Neutral "เรา" avoids gendered particles.
 */

export type CloneScriptLang = 'th' | 'en';

export const DEFAULT_CLONE_SCRIPT_LANG: CloneScriptLang = 'th';

export const CONSENT_STATEMENTS: Record<CloneScriptLang, string> = {
  th: 'ฉันเป็นเจ้าของเสียงนี้ และฉันยินยอมให้ Google ใช้เสียงนี้เพื่อสร้างแบบจำลองเสียงสังเคราะห์',
  en: 'I am the owner of this voice and I consent to Google using this voice to create a synthetic voice model.',
};

export function consentStatementFor(lang: CloneScriptLang): string {
  return CONSENT_STATEMENTS[lang];
}

/**
 * Thai-script pronunciation guide for users who cannot read the English statement.
 * Display-only: the user still says the English sentence; Google checks the English words.
 */
const CONSENT_PRONUNCIATIONS_TH: Partial<Record<CloneScriptLang, string>> = {
  en: 'ไอ แอม ดิ โอนเนอร์ ออฟ ดิส วอยซ์ แอนด์ ไอ คอนเซ้นท์ ทู กูเกิล ยูสซิ่ง ดิส วอยซ์ ทู ครีเอท อะ ซินเธ็ททิค วอยซ์ โมเดล',
};

export function consentPronunciationFor(lang: CloneScriptLang): string | null {
  return CONSENT_PRONUNCIATIONS_TH[lang] ?? null;
}

export const CLONE_READING_SCRIPTS: Record<CloneScriptLang, readonly string[]> = {
  th: [
    'เช้านี้อากาศดีมาก เราเลยตื่นแต่เช้า ชงกาแฟร้อนหนึ่งแก้ว แล้วนั่งอ่านหนังสือริมหน้าต่าง ' +
      'คุณเคยสังเกตไหมว่าเสียงฝนตกเบา ๆ ทำให้ใจสงบได้อย่างน่าประหลาด ' +
      'เมื่อวานเราเดินทางไปเชียงใหม่ ใช้เวลาประมาณสิบสองชั่วโมง เหนื่อยนิดหน่อย แต่คุ้มค่าจริง ๆ!',
    'สวัสดีทุกคน วันนี้เราจะมาเล่าเรื่องร้านอาหารเล็ก ๆ ร้านหนึ่งในซอยใกล้บ้าน ' +
      'ร้านนี้เปิดมากว่ายี่สิบห้าปีแล้ว ต้มยำกุ้งรสจัดจ้าน ส่วนข้าวผัดก็หอมกลิ่นกระทะสุด ๆ ' +
      'ถ้าใครผ่านไปแถวนั้น ลองแวะชิมดูนะ รับรองว่าจะต้องกลับไปอีกแน่นอน!',
    'ทุกครั้งที่ได้ยินเสียงคลื่นกระทบฝั่ง เราจะนึกถึงวันหยุดยาวเมื่อสามปีก่อน ' +
      'ตอนนั้นเราไปเที่ยวทะเลกับเพื่อนสนิทห้าคน เล่นน้ำจนตัวดำ หัวเราะกันทั้งวัน ' +
      'ปีนี้จะได้ไปด้วยกันอีกไหมนะ? หวังว่าทุกคนจะว่างตรงกันสักครั้ง',
  ],
  en: [
    'This morning the weather was lovely, so I woke up early, made a cup of coffee, and read by the window. ' +
      'Have you ever noticed how the sound of gentle rain can calm your mind? ' +
      'Yesterday I travelled for almost twelve hours. I was tired, but honestly, it was worth every minute!',
    'Hi everyone, today I want to tell you about a tiny restaurant down the street from my home. ' +
      'It has been open for over twenty-five years, and the noodles are absolutely incredible. ' +
      'If you are ever in the neighbourhood, stop by and try them. Trust me, you will come back again!',
  ],
};

export function nextCloneScriptIndex(lang: CloneScriptLang, current: number): number {
  return (current + 1) % CLONE_READING_SCRIPTS[lang].length;
}

/** Localized guidance for voice-replication verification failures (server codes from upstreamErrors.ts). */
export function cloneErrorText(code: string | undefined, locale: 'th' | 'en'): string | null {
  const th = locale === 'th';
  switch (code) {
    case 'VOICE_CONSENT_MISMATCH':
      return th
        ? 'Google ตรวจเสียงยืนยันแล้วไม่ตรงกับประโยคยืนยัน — อัดเสียงยืนยันใหม่ อ่านให้ครบตรงทุกคำ ไม่เติม "ครับ/ค่ะ" หรือคำอื่น พูดชัด ๆ ในห้องเงียบ (คืนเครดิตให้แล้ว)'
        : 'Google could not match your consent recording to the statement. Re-record it reading the statement exactly, word for word, clearly and in a quiet room (your credits were refunded).';
    case 'VOICE_SPEAKER_MISMATCH':
      return th
        ? 'Google มองว่าเสียงตัวอย่างกับเสียงยืนยันไม่ใช่คนเดียวกัน — อัดทั้งสองช่องใหม่ด้วยคนเดียวกัน ไมค์และห้องเดียวกัน (คืนเครดิตให้แล้ว)'
        : 'Google thinks the sample and the consent recording are different speakers. Re-record both with the same person, mic and room (your credits were refunded).';
    case 'VOICE_AUDIO_REJECTED':
      return th
        ? 'Google ไม่รับไฟล์เสียงนี้เพราะดูไม่ใช่เสียงคนที่อัดจริง — ใช้เสียงที่อัดจากไมค์โดยตรง ไม่ผ่านการตัดต่อหรือสร้างด้วย AI (คืนเครดิตให้แล้ว)'
        : 'Google rejected the audio as not an original human recording. Use a direct, unedited mic recording (your credits were refunded).';
    case 'VOICE_PROMPT_BLOCKED':
      return th
        ? 'Google ไม่รับคำบรรยายเสียงนี้ (ติดนโยบายความปลอดภัย) — เขียนใหม่โดยบรรยายแค่ลักษณะเสียง เช่น เพศ อายุ โทน อารมณ์ จังหวะการพูด ไม่อ้างชื่อคนจริง ดารา หรือตัวละคร และไม่มีเนื้อหารุนแรงหรือล่อแหลม (คืนเครดิตให้แล้ว)'
        : 'Google blocked this voice description (safety policy). Describe only the voice — gender, age, tone, mood, pace — without naming real people, celebrities or characters, and without violent or explicit content (your credits were refunded).';
    default:
      return null;
  }
}
