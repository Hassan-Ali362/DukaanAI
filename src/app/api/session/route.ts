import { api, json } from '@/http/api';

export const GET = api(async ({ role, businessId }) => json(200, { role, businessId }));
