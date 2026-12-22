import { api, json } from '@/http/api';

export const GET = api(async ({ whatsapp, config, databaseReady }) => json(200, {
  whatsapp: await whatsapp.health(), llm: config.LLM_PROVIDER, stt: config.STT_PROVIDER, tts: config.TTS_PROVIDER,
  database: (await databaseReady()) ? 'ready' : 'unavailable'
}));
