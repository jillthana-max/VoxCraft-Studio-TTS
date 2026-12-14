import type { GeminiTtsModelId, VoiceEntry } from './types.ts';

export interface TtsModelInfo {
  id: GeminiTtsModelId;
  label: string;
  tierEn: string;
  tierTh: string;
  summaryEn: string;
  summaryTh: string;
  supportsVocalBursts: boolean;
  supportsCustomVoiceId: boolean;
  supportsDualSpeaker: boolean;
  supportsSpeechMetadata: boolean;
}

export const GEMINI_TTS_MODELS: TtsModelInfo[] = [
  {
    id: 'gemini-3.8-flash-tts',
    label: 'Gemini 3.8 Flash TTS',
    tierEn: 'Flagship Expressive',
    tierTh: 'รุ่นเรือธงสมจริงสูงสุด',
    summaryEn:
      'Best for ultra-human narration, <breath>/<laugh>/<gasp> vocal bursts, dual-speaker backchanneling, and custom Voice IDs.',
    summaryTh:
      'เหมาะที่สุดสำหรับโหมดเหมือนคนจริง แท็กเสียงหายใจ/หัวเราะ/สะดุ้ง บทสนทนา 2 คน และการใช้งาน Voice ID โคลนเสียง',
    supportsVocalBursts: true,
    supportsCustomVoiceId: true,
    supportsDualSpeaker: true,
    supportsSpeechMetadata: true,
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    label: 'Gemini 3.8 Flash-Lite TTS',
    tierEn: 'Fast & High-Throughput',
    tierTh: 'ความเร็วสูง ตอบสนองไว',
    summaryEn:
      'Low-latency, cost-efficient model for crisp articles, voiceovers, localization, and rapid previews.',
    summaryTh:
      'สร้างเสียงรวดเร็ว ประหยัดโควต้า เหมาะกับการอ่านบทความ บรรยายข่าว และทดลองฟังเสียง',
    supportsVocalBursts: false,
    supportsCustomVoiceId: true,
    supportsDualSpeaker: false,
    supportsSpeechMetadata: true,
  },
  {
    id: 'gemini-2.5-flash-preview-tts',
    label: 'Gemini 2.5 Flash Preview TTS',
    tierEn: 'Classic 2.5 Flash',
    tierTh: 'รุ่น 2.5 Flash คลาสสิก',
    summaryEn:
      'Proven Gemini 2.5 speech generation with natural multi-language prosody via prompt-style direction.',
    summaryTh:
      'โมเดลรุ่น 2.5 ยอดนิยม ถ่ายทอดน้ำเสียงหลายภาษาได้ดีผ่านคำสั่งกำกับสไตล์',
    supportsVocalBursts: false,
    supportsCustomVoiceId: false,
    supportsDualSpeaker: true,
    supportsSpeechMetadata: false,
  },
  {
    id: 'gemini-2.5-pro-preview-tts',
    label: 'Gemini 2.5 Pro Preview TTS',
    tierEn: 'Classic 2.5 Pro',
    tierTh: 'รุ่น 2.5 Pro คุณภาพสูง',
    summaryEn:
      'High-fidelity 2.5 Pro speech synthesis suited for storytelling, audiobooks, and nuanced dramatic reads.',
    summaryTh:
      'รุ่น 2.5 Pro ให้รายละเอียดน้ำเสียงลึก เหมาะกับหนังสือเสียงและงานเล่าเรื่อง',
    supportsVocalBursts: false,
    supportsCustomVoiceId: false,
    supportsDualSpeaker: true,
    supportsSpeechMetadata: false,
  },
];

export interface LanguageOption {
  code: string;
  labelTh: string;
  labelEn: string;
  previewSample: string;
  previewSampleMale?: string;
  previewSampleFemale?: string;
  previewSampleNeutral?: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  {
    code: 'auto',
    labelTh: 'ตรวจจับอัตโนมัติ (Auto)',
    labelEn: 'Auto-Detect',
    previewSample: 'สวัสดี ยินดีต้อนรับสู่สตูดิโอสร้างเสียงที่ฟังเป็นธรรมชาติเหมือนคนพูดจริง',
    previewSampleMale: 'สวัสดีครับ ยินดีต้อนรับสู่สตูดิโอสร้างเสียงที่ฟังเป็นธรรมชาติเหมือนคนพูดจริงครับ',
    previewSampleFemale: 'สวัสดีค่ะ ยินดีต้อนรับสู่สตูดิโอสร้างเสียงที่ฟังเป็นธรรมชาติเหมือนคนพูดจริงค่ะ',
    previewSampleNeutral: 'สวัสดี ยินดีต้อนรับสู่สตูดิโอสร้างเสียงที่ฟังเป็นธรรมชาติเหมือนคนพูดจริง',
  },
  {
    code: 'th',
    labelTh: 'ภาษาไทย (Thai)',
    labelEn: 'Thai (ภาษาไทย)',
    previewSample: 'สวัสดี วันนี้อากาศดีมากเลยนะ <breath> พร้อมเริ่มสร้างงานเสียงคุณภาพระดับสตูดิโอกันหรือยัง',
    previewSampleMale: 'สวัสดีครับ วันนี้อากาศดีมากเลยนะ <breath> พร้อมเริ่มสร้างงานเสียงคุณภาพระดับสตูดิโอกันหรือยังครับ',
    previewSampleFemale: 'สวัสดีค่ะ วันนี้อากาศดีมากเลยนะคะ <breath> พร้อมเริ่มสร้างงานเสียงคุณภาพระดับสตูดิโอกันหรือยังคะ',
    previewSampleNeutral: 'สวัสดี วันนี้อากาศดีมากเลยนะ <breath> พร้อมเริ่มสร้างงานเสียงคุณภาพระดับสตูดิโอกันหรือยัง',
  },
  {
    code: 'en',
    labelTh: 'ภาษาอังกฤษ (English)',
    labelEn: 'English',
    previewSample: 'Hello there! <breath> Welcome to the voice studio, where every line sounds alive and natural.',
  },
  {
    code: 'ja',
    labelTh: 'ภาษาญี่ปุ่น (Japanese)',
    labelEn: 'Japanese (日本語)',
    previewSample: 'こんにちは。自然な息づかいと感情を込めて、あなたの言葉を声にします。',
  },
  {
    code: 'ko',
    labelTh: 'ภาษาเกาหลี (Korean)',
    labelEn: 'Korean (한국어)',
    previewSample: '안녕하세요. 자연스러운 호흡과 감정을 담아 생생한 목소리를 만들어 드립니다.',
  },
  {
    code: 'zh',
    labelTh: 'ภาษาจีน (Mandarin)',
    labelEn: 'Chinese (中文)',
    previewSample: '你好，欢迎来到语音工作室，让我们一起创作自然动听的声音作品。',
  },
  {
    code: 'es',
    labelTh: 'ภาษาสเปน (Spanish)',
    labelEn: 'Spanish (Español)',
    previewSample: 'Hola, te doy la bienvenida al estudio de voz donde cada frase cobra vida con naturalidad.',
    previewSampleMale: 'Hola, bienvenido al estudio de voz donde cada frase cobra vida con naturalidad.',
    previewSampleFemale: 'Hola, bienvenida al estudio de voz donde cada frase cobra vida con naturalidad.',
  },
  {
    code: 'fr',
    labelTh: 'ภาษาฝรั่งเศส (French)',
    labelEn: 'French (Français)',
    previewSample: 'Bonjour et bienvenue dans le studio vocal, pour donner vie à vos textes naturellement.',
    previewSampleMale: 'Bonjour et bienvenue dans le studio vocal, prêt à donner vie à vos textes.',
    previewSampleFemale: 'Bonjour et bienvenue dans le studio vocal, prête à donner vie à vos textes.',
  },
  {
    code: 'de',
    labelTh: 'ภาษาเยอรมัน (German)',
    labelEn: 'German (Deutsch)',
    previewSample: 'Hallo und willkommen im Sprachstudio für natürliche und ausdrucksstarke Stimmen.',
  },
  {
    code: 'vi',
    labelTh: 'ภาษาเวียดนาม (Vietnamese)',
    labelEn: 'Vietnamese (Tiếng Việt)',
    previewSample: 'Xin chào, chào mừng bạn đến với phòng thu giọng nói tự nhiên và giàu cảm xúc.',
  },
  {
    code: 'id',
    labelTh: 'ภาษาอินโดนีเซีย (Indonesian)',
    labelEn: 'Indonesian (Bahasa Indonesia)',
    previewSample: 'Halo, selamat datang di studio suara untuk menghasilkan narasi yang hidup dan alami.',
  },
];

export function getVoicePreviewSample(
  languageCode: string,
  gender: VoiceEntry['gender'],
): string {
  const langObj =
    SUPPORTED_LANGUAGES.find((l) => l.code === languageCode) ?? SUPPORTED_LANGUAGES[0];
  if (gender === 'female') {
    return langObj.previewSampleFemale ?? langObj.previewSample;
  }
  if (gender === 'male') {
    return langObj.previewSampleMale ?? langObj.previewSample;
  }
  return langObj.previewSampleNeutral ?? langObj.previewSample;
}

export function getVoicePreviewCacheKey(
  voiceRef: string,
  languageCode: string,
  gender: VoiceEntry['gender'],
): string {
  const langObj =
    SUPPORTED_LANGUAGES.find((l) => l.code === languageCode) ?? SUPPORTED_LANGUAGES[0];
  return `${voiceRef}:${langObj.code}:${gender}:v2`;
}

export interface EmotionPreset {
  id: string;
  labelTh: string;
  labelEn: string;
  directive: string;
}

export const EMOTION_PRESETS: EmotionPreset[] = [
  { id: 'natural', labelTh: 'เป็นธรรมชาติ', labelEn: 'Natural', directive: 'Natural, conversational, grounded human delivery' },
  { id: 'warm', labelTh: 'อบอุ่น เป็นกันเอง', labelEn: 'Warm & Friendly', directive: 'Warm, welcoming, gentle smile in the voice' },
  { id: 'excited', labelTh: 'ตื่นเต้น สดใส', labelEn: 'Excited & Upbeat', directive: 'Enthusiastic, energetic, bright and lively delivery' },
  { id: 'calm', labelTh: 'สงบ นุ่มนวล', labelEn: 'Calm & Soothing', directive: 'Calm, unhurried, soothing and reassuring tone' },
  { id: 'dramatic', labelTh: 'เข้มข้น ดราม่า', labelEn: 'Dramatic', directive: 'Cinematic, dramatic intensity with deliberate pauses' },
  { id: 'sad', labelTh: 'เศร้า ซาบซึ้ง', labelEn: 'Melancholic', directive: 'Soft, tender, slightly vulnerable and heartfelt sorrow' },
  { id: 'whisper', labelTh: 'กระซิบ แผ่วเบา', labelEn: 'Whispering', directive: 'Intimate soft whisper, close to the microphone, airy breath' },
  { id: 'news', labelTh: 'ผู้ประกาศ มืออาชีพ', labelEn: 'Broadcast News', directive: 'Crisp, authoritative, articulate broadcast anchor delivery' },
  { id: 'storyteller', labelTh: 'นักเล่านิทาน', labelEn: 'Storyteller', directive: 'Expressive storyteller with rich cadence, suspense, and warmth' },
  { id: 'playful', labelTh: 'ขี้เล่น อารมณ์ดี', labelEn: 'Playful', directive: 'Playful, witty, light-hearted with subtle amusement' },
];

export interface VocalTagItem {
  tag: string;
  labelTh: string;
  labelEn: string;
  dualOnly?: boolean;
}

export const VOCAL_EFFECT_TAGS: VocalTagItem[] = [
  { tag: '<breath>', labelTh: 'เสียงหายใจ', labelEn: 'Breath' },
  { tag: '<laugh>', labelTh: 'หัวเราะ', labelEn: 'Laugh' },
  { tag: '<gasp>', labelTh: 'สะดุ้ง/สูดลม', labelEn: 'Gasp' },
  { tag: '<sigh>', labelTh: 'ถอนหายใจ', labelEn: 'Sigh' },
  { tag: '|mhm|', labelTh: 'อืม (ตอบรับ)', labelEn: 'Acknowledge', dualOnly: true },
  { tag: '|yeah|', labelTh: 'ใช่เลย (ตอบรับ)', labelEn: 'Agree', dualOnly: true },
];

export const VOICE_PITCH_OPTIONS: Array<{ id: 'all' | 'low' | 'medium' | 'high'; labelTh: string; labelEn: string }> = [
  { id: 'all', labelTh: 'ทุกโทนเสียง', labelEn: 'All Pitches' },
  { id: 'low', labelTh: 'โทนต่ำ (ทุ้มลึก)', labelEn: 'Low (Deep)' },
  { id: 'medium', labelTh: 'โทนกลาง (สมดุล)', labelEn: 'Medium (Balanced)' },
  { id: 'high', labelTh: 'โทนสูง (สดใส)', labelEn: 'High (Bright)' },
];

export const VOICE_CONTEXT_OPTIONS: Array<{
  id: 'all' | 'Conversational' | 'Podcast' | 'Audiobook' | 'News' | 'Commercial' | 'Education' | 'Gaming' | 'Meditation';
  labelTh: string;
  labelEn: string;
}> = [
  { id: 'all', labelTh: 'ทุกลักษณะงาน', labelEn: 'All Use Cases' },
  { id: 'Conversational', labelTh: 'สนทนา / ทั่วไป', labelEn: 'Conversational' },
  { id: 'Podcast', labelTh: 'พอดแคสต์ / พิธีกร', labelEn: 'Podcast' },
  { id: 'Audiobook', labelTh: 'หนังสือเสียง / เล่าเรื่อง', labelEn: 'Audiobook' },
  { id: 'News', labelTh: 'ข่าว / ผู้ประกาศ', labelEn: 'News' },
  { id: 'Commercial', labelTh: 'โฆษณา / โปรโมต', labelEn: 'Commercial' },
  { id: 'Education', labelTh: 'สื่อการสอน / อธิบาย', labelEn: 'Education' },
  { id: 'Gaming', labelTh: 'ตัวละคร / ดราม่า / เกม', labelEn: 'Gaming' },
  { id: 'Meditation', labelTh: 'ผ่อนคลาย / สมาธิ', labelEn: 'Meditation' },
];

export const VOICE_LANGUAGE_FILTERS: Array<{ code: string; labelTh: string; labelEn: string }> = [
  { code: 'all', labelTh: 'ทุกสำเนียง (พูดไทยได้ทั้งหมด)', labelEn: 'All Accents (Multilingual)' },
  { code: 'th-TH', labelTh: 'สำเนียงไทยแท้ (th-TH · 2 เสียง)', labelEn: 'Native Thai Tag (th-TH · 2)' },
  { code: 'en-US', labelTh: 'อังกฤษ อเมริกัน (en-US)', labelEn: 'English US (en-US)' },
  { code: 'en-GB', labelTh: 'อังกฤษ บริติช (en-GB)', labelEn: 'English UK (en-GB)' },
  { code: 'ja-JP', labelTh: 'ญี่ปุ่น (ja-JP)', labelEn: 'Japanese (ja-JP)' },
  { code: 'ko-KR', labelTh: 'เกาหลี (ko-KR)', labelEn: 'Korean (ko-KR)' },
  { code: 'zh-CN', labelTh: 'จีนกลาง (zh-CN)', labelEn: 'Mandarin (zh-CN)' },
  { code: 'es-ES', labelTh: 'สเปน (es-ES)', labelEn: 'Spanish (es-ES)' },
  { code: 'fr-FR', labelTh: 'ฝรั่งเศส (fr-FR)', labelEn: 'French (fr-FR)' },
  { code: 'de-DE', labelTh: 'เยอรมัน (de-DE)', labelEn: 'German (de-DE)' },
  { code: 'vi-VN', labelTh: 'เวียดนาม (vi-VN)', labelEn: 'Vietnamese (vi-VN)' },
  { code: 'id-ID', labelTh: 'อินโดนีเซีย (id-ID)', labelEn: 'Indonesian (id-ID)' },
];

export const CONSENT_STATEMENT_EN =
  'I am the owner of this voice and I consent to Google using this voice to create a synthetic voice model.';

export const PREBUILT_GEMINI_VOICES: VoiceEntry[] = [
  { id: 'prebuilt-Kore', name: 'Kore', kind: 'prebuilt', voiceRef: 'Kore', gender: 'female', pitch: 'medium', languageCode: 'multilingual', contexts: ['News', 'Education', 'Commercial'], traitEn: 'Firm', traitTh: 'มั่นใจ ชัดเจน', descriptionEn: 'Clear, poised, firm voice great for narration and explainers.', descriptionTh: 'เสียงคมชัด มั่นใจ เหมาะกับงานบรรยายและนำเสนอ' },
  { id: 'prebuilt-Puck', name: 'Puck', kind: 'prebuilt', voiceRef: 'Puck', gender: 'male', pitch: 'high', languageCode: 'multilingual', contexts: ['Podcast', 'Conversational', 'Commercial'], traitEn: 'Upbeat', traitTh: 'ร่าเริง สดใส', descriptionEn: 'Upbeat, charismatic, expressive host voice.', descriptionTh: 'เสียงสดใส มีพลัง เหมาะกับพิธีกรและพอดแคสต์' },
  { id: 'prebuilt-Zephyr', name: 'Zephyr', kind: 'prebuilt', voiceRef: 'Zephyr', gender: 'female', pitch: 'high', languageCode: 'multilingual', contexts: ['Conversational', 'Podcast', 'Commercial'], traitEn: 'Bright', traitTh: 'สว่าง พลิ้วไหว', descriptionEn: 'Bright, airy, friendly voice with nimble cadence.', descriptionTh: 'เสียงสว่าง ฟังสบาย เป็นมิตรและมีชีวิตชีวา' },
  { id: 'prebuilt-Charon', name: 'Charon', kind: 'prebuilt', voiceRef: 'Charon', gender: 'male', pitch: 'low', languageCode: 'multilingual', contexts: ['News', 'Education', 'Audiobook'], traitEn: 'Informative', traitTh: 'สุขุม น่าเชื่อถือ', descriptionEn: 'Steady, informative baritone suited for documentaries and news.', descriptionTh: 'โทนทุ้มสุขุม น่าเชื่อถือ เหมาะกับสารคดีและข่าว' },
  { id: 'prebuilt-Fenrir', name: 'Fenrir', kind: 'prebuilt', voiceRef: 'Fenrir', gender: 'male', pitch: 'low', languageCode: 'multilingual', contexts: ['Gaming', 'Commercial', 'Audiobook'], traitEn: 'Excitable', traitTh: 'ทรงพลัง เร้าใจ', descriptionEn: 'Dynamic, excitable voice ideal for trailers and storytelling.', descriptionTh: 'เสียงเข้มมีพลัง เร้าใจ เหมาะกับสปอตและเล่าเรื่อง' },
  { id: 'prebuilt-Aoede', name: 'Aoede', kind: 'prebuilt', voiceRef: 'Aoede', gender: 'female', pitch: 'medium', languageCode: 'multilingual', contexts: ['Podcast', 'Conversational', 'Audiobook'], traitEn: 'Breezy', traitTh: 'เบาสบาย ลื่นไหล', descriptionEn: 'Breezy, melodic tone for lifestyle and audio essays.', descriptionTh: 'น้ำเสียงเบาสบาย ฟังเพลิน เหมาะกับไลฟ์สไตล์' },
  { id: 'prebuilt-Leda', name: 'Leda', kind: 'prebuilt', voiceRef: 'Leda', gender: 'female', pitch: 'high', languageCode: 'multilingual', contexts: ['Conversational', 'Commercial', 'Gaming'], traitEn: 'Youthful', traitTh: 'วัยรุ่น สดใหม่', descriptionEn: 'Youthful, bright, approachable vocal character.', descriptionTh: 'เสียงใสวัยรุ่น เข้าถึงง่าย เหมาะกับคอนเทนต์โซเชียล' },
  { id: 'prebuilt-Orus', name: 'Orus', kind: 'prebuilt', voiceRef: 'Orus', gender: 'male', pitch: 'low', languageCode: 'multilingual', contexts: ['News', 'Commercial', 'Gaming'], traitEn: 'Firm', traitTh: 'หนักแน่น จริงจัง', descriptionEn: 'Resonant, firm voice with authoritative presence.', descriptionTh: 'เสียงกังวาน หนักแน่น มีน้ำหนักในการนำเสนอ' },
  { id: 'prebuilt-Callirrhoe', name: 'Callirrhoe', kind: 'prebuilt', voiceRef: 'Callirrhoe', gender: 'female', pitch: 'medium', languageCode: 'multilingual', contexts: ['Conversational', 'Podcast'], traitEn: 'Easy-going', traitTh: 'สบายๆ เป็นกันเอง', descriptionEn: 'Relaxed, conversational voice for casual chats.', descriptionTh: 'โทนผ่อนคลายเหมือนคุยกับเพื่อน' },
  { id: 'prebuilt-Autonoe', name: 'Autonoe', kind: 'prebuilt', voiceRef: 'Autonoe', gender: 'female', pitch: 'high', languageCode: 'multilingual', contexts: ['Education', 'News', 'Commercial'], traitEn: 'Bright', traitTh: 'กระจ่างใส', descriptionEn: 'Bright and articulate with clear diction.', descriptionTh: 'เสียงกระจ่างใส ออกเสียงคำชัดเจน' },
  { id: 'prebuilt-Enceladus', name: 'Enceladus', kind: 'prebuilt', voiceRef: 'Enceladus', gender: 'male', pitch: 'low', languageCode: 'multilingual', contexts: ['Meditation', 'Audiobook', 'Conversational'], traitEn: 'Breathy', traitTh: 'นุ่มละมุน มีลมหายใจ', descriptionEn: 'Soft, breathy timbre ideal for intimate and ultra-human reads.', descriptionTh: 'โทนเสียงนุ่ม มีลมหายใจธรรมชาติ ฟังเหมือนคนจริงมาก' },
  { id: 'prebuilt-Iapetus', name: 'Iapetus', kind: 'prebuilt', voiceRef: 'Iapetus', gender: 'male', pitch: 'medium', languageCode: 'multilingual', contexts: ['Education', 'News'], traitEn: 'Clear', traitTh: 'คมชัด สะอาด', descriptionEn: 'Clean, neutral, highly intelligible narration voice.', descriptionTh: 'เสียงสะอาด ฟังชัด เหมาะกับบทเรียนและคู่มือ' },
  { id: 'prebuilt-Umbriel', name: 'Umbriel', kind: 'prebuilt', voiceRef: 'Umbriel', gender: 'male', pitch: 'medium', languageCode: 'multilingual', contexts: ['Audiobook', 'Podcast', 'Meditation'], traitEn: 'Easy-going', traitTh: 'นุ่มนวล ใจเย็น', descriptionEn: 'Laid-back, warm voice for long-form listening.', descriptionTh: 'เสียงใจเย็น อบอุ่น ฟังต่อเนื่องได้นานไม่ล้าหู' },
  { id: 'prebuilt-Algieba', name: 'Algieba', kind: 'prebuilt', voiceRef: 'Algieba', gender: 'male', pitch: 'low', languageCode: 'multilingual', contexts: ['Commercial', 'Audiobook', 'Meditation'], traitEn: 'Smooth', traitTh: 'นุ่มลื่น หรูหรา', descriptionEn: 'Velvety smooth voice suited for luxury narration.', descriptionTh: 'น้ำเสียงนุ่มลื่น หรูหรา เหมาะกับงานแบรนด์พรีเมียม' },
  { id: 'prebuilt-Despina', name: 'Despina', kind: 'prebuilt', voiceRef: 'Despina', gender: 'female', pitch: 'low', languageCode: 'multilingual', contexts: ['Audiobook', 'Meditation'], traitEn: 'Smooth', traitTh: 'นุ่มนวล อ่อนโยน', descriptionEn: 'Smooth, flowing cadence for audiobooks and guided audio.', descriptionTh: 'เสียงนุ่มลื่นไหล เหมาะกับหนังสือเสียงและสมาธิ' },
  { id: 'prebuilt-Erinome', name: 'Erinome', kind: 'prebuilt', voiceRef: 'Erinome', gender: 'female', pitch: 'medium', languageCode: 'multilingual', contexts: ['Education', 'News'], traitEn: 'Clear', traitTh: 'ชัดเจน ตรงประเด็น', descriptionEn: 'Crisp, clear voice tailored for instructional media.', descriptionTh: 'เสียงชัดเจน ตรงประเด็น เหมาะกับสื่อการสอน' },
  { id: 'prebuilt-Algenib', name: 'Algenib', kind: 'prebuilt', voiceRef: 'Algenib', gender: 'male', pitch: 'low', languageCode: 'multilingual', contexts: ['Gaming', 'Audiobook'], traitEn: 'Gravelly', traitTh: 'แหบเสน่ห์ ดุดัน', descriptionEn: 'Textured, gravelly voice with distinct character.', descriptionTh: 'โทนเสียงแหบมีเสน่ห์ เหมาะกับตัวละครและงานดราม่า' },
  { id: 'prebuilt-Rasalgethi', name: 'Rasalgethi', kind: 'prebuilt', voiceRef: 'Rasalgethi', gender: 'male', pitch: 'medium', languageCode: 'multilingual', contexts: ['Education', 'Podcast', 'News'], traitEn: 'Informative', traitTh: 'ผู้เชี่ยวชาญ', descriptionEn: 'Thoughtful, informative delivery for deep-dive analysis.', descriptionTh: 'น้ำเสียงผู้เชี่ยวชาญ เหมาะกับงานวิเคราะห์และรีวิว' },
  { id: 'prebuilt-Laomedeia', name: 'Laomedeia', kind: 'prebuilt', voiceRef: 'Laomedeia', gender: 'female', pitch: 'high', languageCode: 'multilingual', contexts: ['Commercial', 'Podcast', 'Conversational'], traitEn: 'Upbeat', traitTh: 'กระฉับกระเฉง', descriptionEn: 'Lively, upbeat tone for commercials and promos.', descriptionTh: 'เสียงกระฉับกระเฉง เหมาะกับโฆษณาและโปรโมชัน' },
  { id: 'prebuilt-Achernar', name: 'Achernar', kind: 'prebuilt', voiceRef: 'Achernar', gender: 'female', pitch: 'high', languageCode: 'multilingual', contexts: ['Meditation', 'Audiobook'], traitEn: 'Soft', traitTh: 'อ่อนโยน แผ่วเบา', descriptionEn: 'Delicate, soft voice for calm storytelling.', descriptionTh: 'เสียงอ่อนโยน นุ่มเบา เหมาะกับนิทานก่อนนอน' },
  { id: 'prebuilt-Alnilam', name: 'Alnilam', kind: 'prebuilt', voiceRef: 'Alnilam', gender: 'male', pitch: 'low', languageCode: 'multilingual', contexts: ['News', 'Commercial'], traitEn: 'Firm', traitTh: 'เด็ดขาด คมเข้ม', descriptionEn: 'Strong, decisive voice for keynote announcements.', descriptionTh: 'เสียงเด็ดขาด คมเข้ม เหมาะกับงานประกาศและพรีเซนต์' },
  { id: 'prebuilt-Schedar', name: 'Schedar', kind: 'prebuilt', voiceRef: 'Schedar', gender: 'male', pitch: 'medium', languageCode: 'multilingual', contexts: ['Conversational', 'Education'], traitEn: 'Even', traitTh: 'สม่ำเสมอ สมดุล', descriptionEn: 'Balanced, even tone without harsh peaks.', descriptionTh: 'โทนเสียงสมดุล สม่ำเสมอ ฟังง่ายทุกบริบท' },
  { id: 'prebuilt-Gacrux', name: 'Gacrux', kind: 'prebuilt', voiceRef: 'Gacrux', gender: 'female', pitch: 'low', languageCode: 'multilingual', contexts: ['News', 'Audiobook', 'Education'], traitEn: 'Mature', traitTh: 'สุขุม มีวุฒิภาวะ', descriptionEn: 'Mature, grounded female voice with quiet authority.', descriptionTh: 'เสียงหญิงสุขุม อบอุ่น มีวุฒิภาวะและน่าเชื่อถือ' },
  { id: 'prebuilt-Pulcherrima', name: 'Pulcherrima', kind: 'prebuilt', voiceRef: 'Pulcherrima', gender: 'female', pitch: 'high', languageCode: 'multilingual', contexts: ['Commercial', 'Gaming', 'Podcast'], traitEn: 'Forward', traitTh: 'พุ่งชัด มีเสน่ห์', descriptionEn: 'Present, forward vocal projection that cuts through music.', descriptionTh: 'เสียงพุ่งชัดเจน ตัดกับเพลงประกอบได้ดี' },
  { id: 'prebuilt-Achird', name: 'Achird', kind: 'prebuilt', voiceRef: 'Achird', gender: 'male', pitch: 'medium', languageCode: 'multilingual', contexts: ['Conversational', 'Podcast'], traitEn: 'Friendly', traitTh: 'เป็นมิตร อบอุ่น', descriptionEn: 'Approachable, friendly neighbor-next-door vibe.', descriptionTh: 'เสียงเป็นมิตร อบอุ่น น่าฟังเหมือนคนรู้จัก' },
  { id: 'prebuilt-Zubenelgenubi', name: 'Zubenelgenubi', kind: 'prebuilt', voiceRef: 'Zubenelgenubi', gender: 'male', pitch: 'medium', languageCode: 'multilingual', contexts: ['Podcast', 'Conversational'], traitEn: 'Casual', traitTh: 'ชิลล์ ธรรมชาติ', descriptionEn: 'Relaxed, unscripted casual podcast feel.', descriptionTh: 'โทนพูดคุยสบายๆ เหมือนไม่ได้อ่านสคริปต์' },
  { id: 'prebuilt-Vindemiatrix', name: 'Vindemiatrix', kind: 'prebuilt', voiceRef: 'Vindemiatrix', gender: 'female', pitch: 'low', languageCode: 'multilingual', contexts: ['Meditation', 'Audiobook', 'Education'], traitEn: 'Gentle', traitTh: 'ละมุน สุภาพ', descriptionEn: 'Gentle, polite, refined vocal quality.', descriptionTh: 'เสียงสุภาพ ละมุน นุ่มนวลน่าฟัง' },
  { id: 'prebuilt-Sadachbia', name: 'Sadachbia', kind: 'prebuilt', voiceRef: 'Sadachbia', gender: 'male', pitch: 'high', languageCode: 'multilingual', contexts: ['Gaming', 'Commercial', 'Podcast'], traitEn: 'Lively', traitTh: 'มีชีวิตชีวา', descriptionEn: 'Animated, lively delivery with quick inflection.', descriptionTh: 'โทนเสียงมีชีวิตชีวา ลูกเล่นน้ำเสียงแพรวพราว' },
  { id: 'prebuilt-Sadaltager', name: 'Sadaltager', kind: 'prebuilt', voiceRef: 'Sadaltager', gender: 'male', pitch: 'medium', languageCode: 'multilingual', contexts: ['Education', 'News', 'Audiobook'], traitEn: 'Knowledgeable', traitTh: 'รอบรู้ วิชาการ', descriptionEn: 'Composed, knowledgeable narrator for educational content.', descriptionTh: 'เสียงนิ่งรอบรู้ เหมาะกับสาระความรู้และพอดแคสต์วิชาการ' },
  { id: 'prebuilt-Sulafat', name: 'Sulafat', kind: 'prebuilt', voiceRef: 'Sulafat', gender: 'female', pitch: 'low', languageCode: 'multilingual', contexts: ['Audiobook', 'Meditation', 'Conversational'], traitEn: 'Warm', traitTh: 'อบอุ่น โอบกอด', descriptionEn: 'Deeply warm, empathetic voice for heartfelt stories.', descriptionTh: 'เสียงอบอุ่นเปี่ยมความรู้สึก เหมาะกับเรื่องราวประทับใจ' },
];

export const CLASSIC_PREBUILT_VOICE_NAMES = new Set(
  PREBUILT_GEMINI_VOICES.map((v) => v.voiceRef),
);

export const STARTER_SCRIPTS = {
  singleTh:
    'เคยรู้สึกไหมครับว่า บางคืนที่ฝนตกเบาๆ <breath> โลกทั้งใบเหมือนจะหมุนช้าลงนิดนึง เพื่อให้เราได้ยินเสียงความคิดของตัวเองชัดขึ้น... ลองหายใจเข้าลึกๆ <breath> แล้วปล่อยวางเรื่องหนักใจของวันนี้ไว้ตรงนี้นะครับ',
  singleEn:
    'Have you ever noticed how quiet the city gets right before sunrise? <breath> Take a slow breath, pour a warm cup of coffee, and let the story begin.',
  dualTh: [
    {
      speaker: 'A' as const,
      text: 'ยินดีต้อนรับกลับมาที่พอดแคสต์ของเราครับ! <breath> วันนี้เรามีเรื่องเสียง AI ที่ฟังแล้วแทบแยกไม่ออกเลยว่าคนพูดจริงหรือเปล่า',
      emotion: 'excited',
      customStyle: 'กระตือรือร้น เป็นกันเองแบบพิธีกรพอดแคสต์',
      speed: 1.0,
      pauseAfterMs: 350,
    },
    {
      speaker: 'B' as const,
      text: 'จริงเลย |yeah| เมื่อกี้ตอนลองฟังเสียงหายใจระหว่างประโยค <laugh> ฉันเกือบนึกว่ามีคนมานั่งอัดเสียงในห้องเดียวกันเลยนะ',
      emotion: 'playful',
      customStyle: 'ขี้เล่น ตื่นตาตื่นใจ โต้ตอบเป็นธรรมชาติ',
      speed: 1.0,
      pauseAfterMs: 400,
    },
  ],
};
