import { api, body, json } from '@/http/api';
import { productRequest } from '@/http/schemas';

export const GET = api(async ({ db, businessId }) => {
  const result=await db().query(
        `SELECT p.id,p.name,p.unit,p.sell_price::text,p.cost_price::text,p.minimum_stock::text,i.quantity::text AS stock,
          COALESCE(array_agg(DISTINCT a.alias) FILTER(WHERE a.alias IS NOT NULL),'{}') AS aliases
         FROM products p JOIN inventory i ON i.business_id=p.business_id AND i.product_id=p.id
         LEFT JOIN product_aliases a ON a.business_id=p.business_id AND a.product_id=p.id
         WHERE p.business_id=$1 AND p.active=true GROUP BY p.id,i.quantity ORDER BY p.name`,[businessId]);
  return json(200, result.rows);
});

export const POST = api(async ({ request, businessId, idempotencyKey, validateIntent, executeIntent }) => {
  const value = productRequest.parse(await body(request));
  const intent = validateIntent({ intent: 'ADD_PRODUCT', language: 'en', productName: value.name, unit: value.unit, unitPrice: value.sellPrice, costPrice: value.costPrice, minimumStock: value.minimumStock, aliases: value.aliases, confidence: 1, missingFields: [], requiresConfirmation: false });
  return json(201, await executeIntent(intent, businessId, idempotencyKey, 'dashboard'));
});
