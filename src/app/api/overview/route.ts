import { api, json } from '@/http/api';
import { overview } from '@/http/overview';

export const GET = api(async ({ businessId }) => json(200, await overview(businessId)));
