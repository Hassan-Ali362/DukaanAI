import { api, body, json } from '@/http/api';
import { reverseRequest } from '@/http/schemas';

export const POST = api<{ id: string }>(async ({ request, businessId, reverseTransaction }, { id }) => {
  const input = reverseRequest.parse(await body(request));
  return json(200, await reverseTransaction(businessId, id, input.reason));
});
