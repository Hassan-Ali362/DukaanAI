import { api, body, json } from '@/http/api';
import { partyRequest } from '@/http/schemas';

export const GET = api(async ({ db, businessId }) => {
  const result=await db().query('SELECT c.id,c.name,COALESCE(l.balance,0)::text AS balance FROM customers c LEFT JOIN customer_ledger l ON l.business_id=c.business_id AND l.customer_id=c.id WHERE c.business_id=$1 ORDER BY c.name',[businessId]);
  return json(200, result.rows);
});

export const POST = api(async ({ request, businessId, idempotencyKey, validateIntent, executeIntent }) => {
  const value = partyRequest.parse(await body(request));
  const intent = validateIntent({ intent: 'CREATE_CUSTOMER', language: 'en', customerName: value.name, confidence: 1, missingFields: [], requiresConfirmation: false });
  return json(201, await executeIntent(intent, businessId, idempotencyKey, 'dashboard'));
});
