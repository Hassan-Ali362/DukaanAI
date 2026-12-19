import type { Language } from './types.ts';

const languageNames: Record<string, Language> = {
  ur: 'ur', urdu: 'ur', 'ur-pk': 'ur', 'ur-latn': 'ur-Latn', 'roman urdu': 'ur-Latn', romanurdu: 'ur-Latn',
  pa: 'pa', punjabi: 'pa', panjabi: 'pa', ps: 'ps', pashto: 'ps', pushto: 'ps',
  sd: 'sd', sindhi: 'sd', skr: 'skr', saraiki: 'skr', sariki: 'skr',
  bal: 'bal', balochi: 'bal', baluchi: 'bal', hi: 'hi', hindi: 'hi', en: 'en', english: 'en'
};

export function normalizeLanguage(value?: string | null): Language {
  if (!value) return 'unknown';
  const key = value.trim().toLowerCase().replaceAll('_', '-');
  return languageNames[key] ?? 'unknown';
}

export function detectTextLanguage(text: string, preferred: string = 'ur-Latn'): Language {
  const lower=text.toLowerCase();
  if (/\b(?:emroz|forokht|shakk)\b/u.test(lower)) return 'bal';
  if (/[\u0a00-\u0a7f]/u.test(text)) return 'pa';
  if (/[\u0900-\u097f]/u.test(text)) return 'hi';
  if (/[\u0600-\u06ff\u0750-\u077f]/u.test(text)) {
    if (/روپئے|ویچی/u.test(text)) return 'skr';
    if (/[ڪڄڳڻڙڏ]|کنڊ|رپيا|وڪڻي/u.test(text)) return 'sd';
    if (/[ټډړښګڼڅځې]|بوره|خرڅه|روپۍ/u.test(text)) return 'ps';
    if (/نال|وِچی|اج/u.test(text)) return 'pa';
    return 'ur';
  }
  if (/[a-z]/iu.test(text)) {
    const words = text.toLowerCase().match(/[a-z]+/g)?.join(' ') ?? '';
    if (/\b(kilo|rupay|rupees|bechi|bech|dukaan|udhaar|jama|paise|kitna|kitne|batao|kar do|add kar|maal|cheeni)\b/.test(words)) return 'ur-Latn';
    return normalizeLanguage(preferred) === 'unknown' ? 'en' : normalizeLanguage(preferred);
  }
  return normalizeLanguage(preferred);
}

export function normalizeSpokenDigits(text:string):string {
  return text.replace(/[۰-۹٠-٩०-९]/gu,(digit)=>{
    const code=digit.codePointAt(0)!;
    if(code>=0x06f0&&code<=0x06f9)return String(code-0x06f0);
    if(code>=0x0660&&code<=0x0669)return String(code-0x0660);
    if(code>=0x0966&&code<=0x096f)return String(code-0x0966);
    return digit;
  });
}

export const sttCoverage = {
  'openai-whisper': {
    supported: ['en','ur', 'hi', 'pa', 'ps', 'sd'] as Language[],
    unverified: ['ur-Latn'],
    unavailable: ['skr', 'bal'] as Language[]
  }
} as const;

export function canTranscribe(language: Language, provider: string, model = 'whisper-1', baseUrl = 'https://api.openai.com/v1'): boolean {
  if (provider === 'mock') return true;
  if (language === 'unknown') return true;
  const endpoint=baseUrl.replace(/\/$/,'').toLowerCase();
  if (provider === 'openai-compatible' && endpoint === 'https://api.openai.com/v1' && model === 'whisper-1') {
    return language==='ur-Latn'||(sttCoverage['openai-whisper'].supported as readonly string[]).includes(language);
  }
  return false;
}

export function validateDetectedLanguage(value: string | undefined, provider: string, model: string, baseUrl: string): Language {
  const detected=normalizeLanguage(value);
  if(value&&detected==='unknown')throw new Error('Configured speech service detected a language without verified coverage.');
  if(detected!=='unknown'&&!canTranscribe(detected,provider,model,baseUrl)){
    throw new Error(`Configured speech service has no verified coverage for ${detected}.`);
  }
  return detected;
}

export function responseMode(language: Language, ttsLanguages: Set<string>): 'voice' | 'text-fallback' {
  return ttsLanguages.has(language.toLowerCase()) ? 'voice' : 'text-fallback';
}
