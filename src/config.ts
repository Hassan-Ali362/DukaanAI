import { z } from 'zod';

const optionalSecret = z.string().optional().default('');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_MODE: z.enum(['demo', 'live']).default('demo'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  DATABASE_URL: z.string().min(1),
  ADMIN_API_TOKEN: z.string().min(24),
  ADMIN_VIEWER_TOKEN: optionalSecret,
  ADMIN_BUSINESS_ID: z.string().min(1).default('demo-shop'),
  BUSINESS_NAME: z.string().trim().min(1).default('My Shop'),
  BUSINESS_TIMEZONE: z.string().min(1).default('Asia/Karachi'),
  BUSINESS_PREFERRED_LANGUAGE: z.enum(['auto','ur','ur-Latn','pa','ps','sd','skr','bal','hi','en']).default('ur-Latn'),
  BUSINESS_DEFAULT_PAYMENT_TYPE: z.enum(['cash','credit']).default('cash'),
  DATA_ENCRYPTION_KEY: z.string().default(''),
  LLM_PROVIDER: z.enum(['mock', 'openai-compatible']).default('mock'),
  LLM_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  LLM_API_KEY: optionalSecret,
  LLM_MODEL: z.string().default(''),
  STT_PROVIDER: z.enum(['mock', 'openai-compatible']).default('mock'),
  STT_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  STT_API_KEY: optionalSecret,
  STT_MODEL: z.string().default('whisper-1'),
  TTS_PROVIDER: z.enum(['mock', 'openai-compatible']).default('mock'),
  TTS_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  TTS_API_KEY: optionalSecret,
  TTS_MODEL: z.string().default('gpt-4o-mini-tts'),
  TTS_VOICE: z.string().default('alloy'),
  TTS_SUPPORTED_LANGUAGES: z.string().default('ur,hi,en'),
  WHATSAPP_PROVIDER: z.enum(['mock', 'meta-cloud-api']).default('mock'),
  WHATSAPP_VERIFY_TOKEN: optionalSecret,
  WHATSAPP_APP_SECRET: optionalSecret,
  WHATSAPP_ACCESS_TOKEN: optionalSecret,
  WHATSAPP_PHONE_NUMBER_ID: optionalSecret,
  WHATSAPP_API_VERSION: optionalSecret,
  WHATSAPP_BUSINESS_PHONE_ID: z.string().default('demo-shop'),
  MAX_AUDIO_BYTES: z.coerce.number().int().min(1).max(25_000_000).default(25_000_000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info')
}).passthrough();

export const config = envSchema.parse(process.env);

if (config.ADMIN_VIEWER_TOKEN && (config.ADMIN_VIEWER_TOKEN.length < 24 || config.ADMIN_VIEWER_TOKEN === config.ADMIN_API_TOKEN)) {
  throw new Error('ADMIN_VIEWER_TOKEN must be at least 24 characters and different from ADMIN_API_TOKEN.');
}

if (config.APP_MODE === 'live' && config.NODE_ENV !== 'production') {
  throw new Error('APP_MODE=live requires NODE_ENV=production.');
}
if (config.APP_MODE === 'live' && config.ADMIN_BUSINESS_ID === 'demo-shop') {
  throw new Error('Set ADMIN_BUSINESS_ID to a unique live business identifier.');
}
// A hosted class/portfolio demo must opt in explicitly; otherwise production still refuses demo mode.
const publicDemo = config.APP_MODE === 'demo' && process.env.ALLOW_PUBLIC_DEMO === 'true';
if (config.NODE_ENV === 'production' && !publicDemo) {
  if (config.APP_MODE !== 'live') throw new Error('Production cannot use demo mode.');
  if ([config.ADMIN_API_TOKEN, config.WHATSAPP_VERIFY_TOKEN, config.WHATSAPP_APP_SECRET,
    config.WHATSAPP_ACCESS_TOKEN, config.WHATSAPP_PHONE_NUMBER_ID, config.WHATSAPP_API_VERSION]
    .some((value) => !value || value.includes('replace-with'))) {
    throw new Error('Production requires configured dashboard and Meta credentials.');
  }
  if (!/^[0-9a-f]{64}$/i.test(config.DATA_ENCRYPTION_KEY)) throw new Error('Production requires DATA_ENCRYPTION_KEY as 64 hexadecimal characters.');
  if (config.LLM_PROVIDER === 'mock' || config.STT_PROVIDER === 'mock' || config.TTS_PROVIDER === 'mock' || config.WHATSAPP_PROVIDER === 'mock') {
    throw new Error('Mock providers are available only outside production.');
  }
}
if (config.LLM_PROVIDER === 'openai-compatible' && (!config.LLM_API_KEY || !config.LLM_MODEL)) {
  throw new Error('LLM_API_KEY and LLM_MODEL are required for the configured LLM provider.');
}
if (config.STT_PROVIDER === 'openai-compatible' && !config.STT_API_KEY) {
  throw new Error('STT_API_KEY is required for the configured speech-to-text provider.');
}
if (config.TTS_PROVIDER === 'openai-compatible' && !config.TTS_API_KEY) {
  throw new Error('TTS_API_KEY is required for the configured text-to-speech provider.');
}

export const ttsLanguages = new Set(config.TTS_SUPPORTED_LANGUAGES.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
