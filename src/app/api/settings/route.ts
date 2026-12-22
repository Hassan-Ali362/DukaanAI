import { api, body, json } from '@/http/api';
import { settingsRequest } from '@/http/schemas';

export const GET = api(async ({ db, businessId }) => {
  const result = await db().query('SELECT name,preferred_language,timezone,default_payment_type,allow_negative_stock FROM businesses WHERE id=$1', [businessId]);
  return json(200, result.rows[0] ?? {});
});

export const PATCH = api(async ({ request, db, businessId }) => {
  const input = settingsRequest.parse(await body(request));
  if (input.preferredLanguage !== undefined) {
    await db().query('UPDATE businesses SET preferred_language=$1 WHERE id=$2', [input.preferredLanguage, businessId]);
    await db().query('UPDATE conversations SET preferred_language=$1 WHERE business_id=$2', [input.preferredLanguage, businessId]);
  }
  if (input.allowNegativeStock !== undefined) await db().query('UPDATE businesses SET allow_negative_stock=$1 WHERE id=$2', [input.allowNegativeStock, businessId]);
  if (input.defaultPaymentType !== undefined) await db().query('UPDATE businesses SET default_payment_type=$1 WHERE id=$2', [input.defaultPaymentType, businessId]);
  return json(200, { updated: true });
});
