import { api, body, json } from '@/http/api';
import { dashboardOperationSchema } from '@/dashboard';

export const POST = api(async ({ request, businessId, idempotencyKey, validateIntent, executeIntent }) => {
  const value = dashboardOperationSchema.parse(await body(request));
  const intent = validateIntent({ ...value, language: 'en', confidence: 1, missingFields: [], requiresConfirmation: false });
  return json(201, await executeIntent(intent, businessId, idempotencyKey, 'dashboard'));
});
