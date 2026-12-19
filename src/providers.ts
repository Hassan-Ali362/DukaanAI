import { config, ttsLanguages } from './config.ts';
import { normalizeLanguage, responseMode, canTranscribe, detectTextLanguage,validateDetectedLanguage } from './language.ts';
import type { IncomingMessage, Language, OutgoingMessage, SpeechResult } from './types.ts';

export interface SpeechToTextProvider {
  transcribe(bytes: Uint8Array, mimeType: string, preferredLanguage: Language): Promise<SpeechResult>;
}
export interface TextToSpeechProvider {
  speak(text: string, language: Language): Promise<Uint8Array | undefined>;
}
export interface WhatsAppProvider {
  downloadAudio(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string }>;
  send(message: OutgoingMessage): Promise<{ providerMessageId: string }>;
  health(): Promise<{ status: 'ready' | 'misconfigured'; provider: string }>;
}

function arrayBuffer(bytes:Uint8Array):ArrayBuffer{const copy=new Uint8Array(bytes.byteLength);copy.set(bytes);return copy.buffer;}

export class MockSpeechProvider implements SpeechToTextProvider {
  async transcribe(bytes: Uint8Array, mimeType: string, preferredLanguage: Language): Promise<SpeechResult> {
    const decoded = new TextDecoder().decode(bytes);
    const header = decoded.slice(0, 8);
    if (!header.startsWith('DEMO:')) throw new Error('Mock voice mode expects a demo audio payload beginning with DEMO:.');
    const text = decoded.slice(5).trim();
    const language=normalizeLanguage(preferredLanguage)==='unknown'?detectTextLanguage(text,'auto'):preferredLanguage;
    return { text, language:language==='unknown'?'ur-Latn':language, confidence: 0.99 };
  }
}

export class OpenAICompatibleSpeechProvider implements SpeechToTextProvider {
  async transcribe(bytes: Uint8Array, mimeType: string, preferredLanguage: Language): Promise<SpeechResult> {
    if (!canTranscribe(preferredLanguage, 'openai-compatible', config.STT_MODEL, config.STT_BASE_URL)) {
      throw new Error(`Configured speech service has no verified coverage for ${preferredLanguage}.`);
    }
    const body = new FormData();
    const safeMime = mimeType.split(';')[0]?.trim() || 'audio/ogg';
    const extension = safeMime.includes('mp4') || safeMime.includes('m4a') ? 'm4a' : safeMime.includes('mpeg') ? 'mp3' : safeMime.includes('wav') ? 'wav' : 'ogg';
    body.append('file', new Blob([arrayBuffer(bytes)], { type: safeMime }), `voice.${extension}`);
    body.append('model', config.STT_MODEL);
    body.append('response_format', 'verbose_json');
    if (preferredLanguage !== 'unknown') body.append('language', preferredLanguage === 'ur-Latn' ? 'ur' : preferredLanguage.slice(0, 2));
    const response = await fetch(`${config.STT_BASE_URL.replace(/\/$/, '')}/audio/transcriptions`, {
      method: 'POST', headers: { Authorization: `Bearer ${config.STT_API_KEY}` }, body,
      signal: AbortSignal.timeout(50_000)
    });
    if (!response.ok) throw new Error(`Speech provider returned HTTP ${response.status}.`);
    const result = await response.json() as { text?: string; language?: string };
    if (!result.text?.trim()) throw new Error('Speech provider returned an empty transcript.');
    const detectedLanguage=validateDetectedLanguage(result.language,'openai-compatible',config.STT_MODEL,config.STT_BASE_URL);
    return { text: result.text.trim(), language: detectedLanguage==='unknown' ? preferredLanguage : detectedLanguage };
  }
}

export class MockTextToSpeechProvider implements TextToSpeechProvider {
  async speak(text: string, language: Language): Promise<Uint8Array | undefined> {
    if (responseMode(language, ttsLanguages) !== 'voice') return undefined;
    return new TextEncoder().encode(`DEMO-AUDIO:${text}`);
  }
}

export class OpenAICompatibleTextToSpeechProvider implements TextToSpeechProvider {
  async speak(text: string, language: Language): Promise<Uint8Array | undefined> {
    if (responseMode(language, ttsLanguages) !== 'voice') return undefined;
    const languageName:Record<string,string>={ur:'Urdu',hi:'Hindi',en:'English'};
    const response = await fetch(`${config.TTS_BASE_URL.replace(/\/$/, '')}/audio/speech`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.TTS_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: config.TTS_MODEL, voice: config.TTS_VOICE, input: text, response_format: 'mp3', instructions: `Speak clearly in ${languageName[language]??language}.` }),
      signal: AbortSignal.timeout(45_000)
    });
    if (!response.ok) throw new Error(`Text-to-speech provider returned HTTP ${response.status}.`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

export class MockWhatsAppProvider implements WhatsAppProvider {
  async downloadAudio(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
    const value = mediaId.startsWith('DEMO:') ? mediaId : `DEMO:${mediaId}`;
    return { bytes: new TextEncoder().encode(value), mimeType: 'audio/ogg' };
  }
  async send(message: OutgoingMessage): Promise<{ providerMessageId: string }> {
    console.log(JSON.stringify({ level: 'info', event: 'mock_whatsapp_send', to: maskPhone(message.to), textLength: message.text.length, audio: Boolean(message.audio), language: message.language }));
    return { providerMessageId: `mock-${crypto.randomUUID()}` };
  }
  async health() { return { status: 'ready' as const, provider: 'mock' }; }
}

export class MetaCloudWhatsAppProvider implements WhatsAppProvider {
  private readonly accessToken:string;
  private readonly phoneNumberId:string;
  private readonly apiVersion:string;
  private readonly fetcher:typeof fetch;
  constructor(options:{accessToken?:string;phoneNumberId?:string;apiVersion?:string;fetcher?:typeof fetch}={}){
    this.accessToken=options.accessToken??config.WHATSAPP_ACCESS_TOKEN;
    this.phoneNumberId=options.phoneNumberId??config.WHATSAPP_PHONE_NUMBER_ID;
    this.apiVersion=options.apiVersion??config.WHATSAPP_API_VERSION;
    this.fetcher=options.fetcher??fetch;
  }
  private get apiRoot(): string {
    if (!this.apiVersion || !this.phoneNumberId) throw new Error('Meta WhatsApp credentials are incomplete.');
    return `https://graph.facebook.com/${this.apiVersion}`;
  }

  async downloadAudio(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
    const metadataResponse = await this.fetcher(`${this.apiRoot}/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${this.accessToken}` }, signal: AbortSignal.timeout(20_000)
    });
    if (!metadataResponse.ok) throw new Error(`WhatsApp media metadata returned HTTP ${metadataResponse.status}.`);
    const metadata = await metadataResponse.json() as { url?: string; mime_type?: string; file_size?: number };
    if (!metadata.url || !metadata.mime_type?.startsWith('audio/')) throw new Error('WhatsApp media is not a supported audio file.');
    if ((metadata.file_size ?? 0) > config.MAX_AUDIO_BYTES) throw new Error('WhatsApp audio exceeds the configured size limit.');
    const fileResponse = await this.fetcher(metadata.url, { headers: { Authorization: `Bearer ${this.accessToken}` }, signal: AbortSignal.timeout(30_000) });
    if (!fileResponse.ok) throw new Error(`WhatsApp media download returned HTTP ${fileResponse.status}.`);
    const bytes = new Uint8Array(await fileResponse.arrayBuffer());
    if (bytes.byteLength > config.MAX_AUDIO_BYTES) throw new Error('WhatsApp audio exceeds the configured size limit.');
    return { bytes, mimeType: metadata.mime_type };
  }

  async send(message: OutgoingMessage): Promise<{ providerMessageId: string }> {
    let audioId: string | undefined;
    if (message.audio) audioId = await this.uploadAudio(message.audio, message.audioMimeType ?? 'audio/mpeg');
    const ids: string[] = [];
    if (message.text) ids.push(await this.sendBody({ messaging_product: 'whatsapp', to: message.to, type: 'text', text: { body: message.text, preview_url: false } }));
    if (audioId) ids.push(await this.sendBody({ messaging_product: 'whatsapp', to: message.to, type: 'audio', audio: { id: audioId } }));
    if (!ids.length) throw new Error('Outgoing WhatsApp message has no text or audio.');
    return { providerMessageId: ids[0]! };
  }

  async health() {
    const ready = Boolean(this.accessToken && this.phoneNumberId && this.apiVersion);
    return { status: ready ? 'ready' as const : 'misconfigured' as const, provider: 'meta-cloud-api' };
  }

  private async uploadAudio(audio: Uint8Array, mimeType: string): Promise<string> {
    const body = new FormData();
    body.append('messaging_product', 'whatsapp');
    body.append('file', new Blob([arrayBuffer(audio)], { type: mimeType }), 'reply.mp3');
    const response = await this.fetcher(`${this.apiRoot}/${this.phoneNumberId}/media`, {
      method: 'POST', headers: { Authorization: `Bearer ${this.accessToken}` }, body, signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok) throw new Error(`WhatsApp audio upload returned HTTP ${response.status}.`);
    const result = await response.json() as { id?: string };
    if (!result.id) throw new Error('WhatsApp media upload did not return a media identifier.');
    return result.id;
  }

  private async sendBody(payload: Record<string, unknown>): Promise<string> {
    const response = await this.fetcher(`${this.apiRoot}/${this.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(25_000)
    });
    if (!response.ok) throw new Error(`WhatsApp send returned HTTP ${response.status}.`);
    const result = await response.json() as { messages?: Array<{ id?: string }> };
    const id = result.messages?.[0]?.id;
    if (!id) throw new Error('WhatsApp send did not return a message identifier.');
    return id;
  }
}

export function createSpeechProvider(): SpeechToTextProvider {
  return config.STT_PROVIDER === 'mock' ? new MockSpeechProvider() : new OpenAICompatibleSpeechProvider();
}
export function createTtsProvider(): TextToSpeechProvider {
  return config.TTS_PROVIDER === 'mock' ? new MockTextToSpeechProvider() : new OpenAICompatibleTextToSpeechProvider();
}
export function createWhatsAppProvider(): WhatsAppProvider {
  return config.WHATSAPP_PROVIDER === 'mock' ? new MockWhatsAppProvider() : new MetaCloudWhatsAppProvider();
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length < 6 ? '[redacted]' : `${digits.slice(0, 3)}***${digits.slice(-2)}`;
}
