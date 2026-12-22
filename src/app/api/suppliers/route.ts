import { api, body, json } from '@/http/api';
import { partyRequest } from '@/http/schemas';

export const GET = api(async ({ db, businessId }) => {
  const result=await db().query('SELECT s.id,s.name,COALESCE(l.balance,0)::text AS balance FROM suppliers s LEFT JOIN supplier_ledger l ON l.business_id=s.business_id AND l.supplier_id=s.id WHERE s.business_id=$1 ORDER BY s.name',[businessId]);
  return json(200, result.rows);
});

export const POST = api(async ({ request, businessId, idempotencyKey, validateIntent, executeIntent }) => {
  const value = partyRequest.parse(await body(request));
  const intent = validateIntent({ intent: 'CREATE_SUPPLIER', language: 'en', supplierName: value.name, confidence: 1, missingFields: [], requiresConfirmation: false });
  return json(201, await executeIntent(intent, businessId, idempotencyKey, 'dashboard'));
});
