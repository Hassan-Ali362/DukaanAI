import { randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { api, body, json } from '@/http/api';
import { drainQueue } from '@/http/core';
import { demoMessageRequest } from '@/http/schemas';

export const POST = api(async ({ request, config, businessId, saveIncoming }) => {
  if (config.APP_MODE !== 'demo') return json(403, { error: 'The message simulator is available only in demo mode.' });
  const value = demoMessageRequest.parse(await body(request));
  if (value.type === 'audio' && config.STT_PROVIDER !== 'mock') return json(422, { error: 'Transcript simulation is available only with mock speech recognition. Use Record voice to transcribe real audio.' });
  const messageId = value.messageId ?? `demo-${randomUUID()}`;
  const accepted = await saveIncoming({ providerMessageId: messageId, businessId, sender: '923000000001', phoneNumberId: config.WHATSAPP_BUSINESS_PHONE_ID, type: value.type, text: value.type === 'text' ? value.text : undefined, mediaId: value.type === 'audio' ? `DEMO:${value.text}` : undefined, timestamp: new Date().toISOString() });
  after(drainQueue);
  return json(accepted ? 202 : 200, { accepted, providerMessageId: messageId });
});
