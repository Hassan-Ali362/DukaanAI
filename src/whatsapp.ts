import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.ts';
import type { IncomingMessage } from './types.ts';

export function verifyMetaSignature(rawBody: Uint8Array, signature: string | undefined): boolean {
  if (!config.WHATSAPP_APP_SECRET || !signature?.startsWith('sha256=')) return false;
  const supplied = Buffer.from(signature.slice(7), 'hex');
  const expected = createHmac('sha256', config.WHATSAPP_APP_SECRET).update(rawBody).digest();
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function verifyWebhookToken(mode: string | null, token: string | null, challenge: string | null): string | undefined {
  if (mode === 'subscribe' && config.WHATSAPP_VERIFY_TOKEN && token === config.WHATSAPP_VERIFY_TOKEN && challenge) return challenge;
  return undefined;
}

export function parseMetaWebhook(payload: unknown, resolveBusinessId: (phoneNumberId: string) => string | undefined): IncomingMessage[] {
  if (!payload || typeof payload !== 'object') return [];
  const messages: IncomingMessage[] = [];
  const entries = (payload as { entry?: unknown[] }).entry;
  if (!Array.isArray(entries)) return messages;
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = (change as { value?: { metadata?: { phone_number_id?: string }; messages?: unknown[] } })?.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      const businessId = phoneNumberId ? resolveBusinessId(phoneNumberId) : undefined;
      if (!businessId || !Array.isArray(value?.messages)) continue;
      for (const raw of value.messages) {
        const msg = raw as { id?: string; from?: string; type?: string; timestamp?: string; text?: { body?: string }; audio?: { id?: string; mime_type?: string } };
        if (!msg.id || !msg.from || !phoneNumberId) continue;
        if (msg.type === 'text' && msg.text?.body) {
          messages.push({ providerMessageId: msg.id, businessId, sender: msg.from, phoneNumberId, type: 'text', text: msg.text.body.slice(0, 8_000), timestamp: msg.timestamp ?? new Date().toISOString() });
        } else if (msg.type === 'audio' && msg.audio?.id) {
          messages.push({ providerMessageId: msg.id, businessId, sender: msg.from, phoneNumberId, type: 'audio', mediaId: msg.audio.id, mimeType: msg.audio.mime_type, timestamp: msg.timestamp ?? new Date().toISOString() });
        }
      }
    }
  }
  return messages;
}

export function resolveConfiguredBusiness(phoneNumberId: string): string | undefined {
  if (config.WHATSAPP_PROVIDER === 'mock' && phoneNumberId === config.WHATSAPP_BUSINESS_PHONE_ID) return config.ADMIN_BUSINESS_ID;
  if (phoneNumberId === config.WHATSAPP_PHONE_NUMBER_ID) return config.ADMIN_BUSINESS_ID;
  return undefined;
}
