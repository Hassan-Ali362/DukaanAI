import { api, json } from '@/http/api';

export const GET = api(async ({ db, businessId }) => {
  const result=await db().query(
        `SELECT c.id,c.preferred_language,c.last_message_at,m.direction,m.message_type,m.text_body,m.status,m.created_at
         FROM conversations c LEFT JOIN LATERAL (SELECT direction,message_type,text_body,status,created_at FROM whatsapp_messages w
          WHERE w.business_id=c.business_id AND w.conversation_id=c.id ORDER BY created_at DESC LIMIT 30) m ON true
         WHERE c.business_id=$1 ORDER BY c.last_message_at DESC LIMIT 300`,[businessId]);
  return json(200, result.rows);
});
