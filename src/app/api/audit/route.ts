import { api, json } from '@/http/api';

export const GET = api(async ({ db, businessId }) => {
  const result=await db().query('SELECT id,actor_type,action,entity_type,entity_id,details,created_at FROM audit_logs WHERE business_id=$1 ORDER BY created_at DESC LIMIT 100',[businessId]);
  return json(200, result.rows);
});
