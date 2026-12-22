import { api, json } from '@/http/api';

export const GET = api(async ({ url, db, businessId, generateReport }) => {
  const period = url.searchParams.get('period') ?? 'today';
  if (!['today', 'week', 'month', 'all'].includes(period)) return json(400, { error: 'Invalid report period.' });
  return json(200, (await generateReport(db(), businessId, period as 'today' | 'week' | 'month' | 'all')).facts);
});
