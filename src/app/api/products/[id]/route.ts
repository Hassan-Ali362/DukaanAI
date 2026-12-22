import { api, body, json } from '@/http/api';
import { productPatch } from '@/http/schemas';

export const PATCH = api<{ id: string }>(async ({ request, db, businessId, idempotencyKey, validateIntent, executeIntent }, { id }) => {
  const value = productPatch.parse(await body(request));
  const target = await db().query<{ name: string }>('SELECT name FROM products WHERE business_id=$1 AND id=$2 AND active=true', [businessId, id]);
  if (!target.rows[0]) return json(404, { error: 'Product not found.' });
  const intent = validateIntent({ intent: 'UPDATE_PRODUCT', language: 'en', productName: target.rows[0].name, unitPrice: value.sellPrice, costPrice: value.costPrice, minimumStock: value.minimumStock, aliases: value.aliases, confidence: 1, missingFields: [], requiresConfirmation: false });
  return json(200, await executeIntent(intent, businessId, idempotencyKey, 'dashboard'));
});
