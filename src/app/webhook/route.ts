import { after } from 'next/server';
import { equals, failure, json, limited, parseJson, readBody } from '@/http/api';
import { core, drainQueue } from '@/http/core';

// Imported lazily because it reads the environment when loaded.
const whatsappWebhook = () => import('@/whatsapp');

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  try {
    await core();
    const { verifyWebhookToken } = await whatsappWebhook();
    const challenge = verifyWebhookToken(query.get('hub.mode'), query.get('hub.verify_token'), query.get('hub.challenge'));
    if (!challenge) return new Response('Forbidden', { status: 403 });
    return new Response(challenge, { headers: { 'Content-Type': 'text/plain' } });
  } catch (error) { return failure(error, '/webhook'); }
}

export async function POST(request: Request) {
  try {
    const overLimit = limited(request, 'public');
    if (overLimit) return overLimit;
    const { config, saveIncoming, processStatusWebhook } = await core();
    const { parseMetaWebhook, resolveConfiguredBusiness, verifyMetaSignature } = await whatsappWebhook();
    const raw = await readBody(request, 2_000_000);
    if (config.WHATSAPP_PROVIDER === 'meta-cloud-api' && !verifyMetaSignature(raw, request.headers.get('x-hub-signature-256') ?? undefined)) return json(401, { error: 'Invalid webhook signature.' });
    if (config.WHATSAPP_PROVIDER === 'mock' && !equals(request.headers.get('x-demo-webhook-token'), config.WHATSAPP_VERIFY_TOKEN)) return json(401, { error: 'Invalid demo webhook token.' });
    const payload = parseJson(raw);
    const messages = parseMetaWebhook(payload, (phoneId) => resolveConfiguredBusiness(phoneId));
    for (const message of messages) await saveIncoming(message);
    if (config.WHATSAPP_PHONE_NUMBER_ID && resolveConfiguredBusiness(config.WHATSAPP_PHONE_NUMBER_ID)) await processStatusWebhook(payload, config.ADMIN_BUSINESS_ID);
    after(drainQueue);
    return json(200, { received: messages.length });
  } catch (error) { return failure(error, '/webhook'); }
}
