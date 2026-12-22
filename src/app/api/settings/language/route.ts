import { api, body, json } from '@/http/api';
import { languageRequest } from '@/http/schemas';

export const PATCH = api(async ({ request, db, businessId }) => {
  const input = languageRequest.parse(await body(request));
  await db().query('UPDATE businesses SET preferred_language=$1 WHERE id=$2', [input.language, businessId]);
  await db().query('UPDATE conversations SET preferred_language=$1 WHERE business_id=$2', [input.language, businessId]);
  return json(200, { preferredLanguage: input.language });
});
