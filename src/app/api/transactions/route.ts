import { api, json } from '@/http/api';

export const GET = api(async ({ db, businessId }) => {
  const result=await db().query(
        `SELECT bt.id,bt.transaction_type,bt.amount::text,bt.status,bt.created_at,
          COALESCE(c.name,s.name,e.category,i.category,cp.name,sp.name,'') AS party
         FROM business_transactions bt
         LEFT JOIN sales sa ON sa.business_id=bt.business_id AND sa.transaction_id=bt.id LEFT JOIN customers c ON c.business_id=sa.business_id AND c.id=sa.customer_id
         LEFT JOIN purchases pu ON pu.business_id=bt.business_id AND pu.transaction_id=bt.id LEFT JOIN suppliers s ON s.business_id=pu.business_id AND s.id=pu.supplier_id
         LEFT JOIN expenses e ON e.business_id=bt.business_id AND e.transaction_id=bt.id
         LEFT JOIN incomes i ON i.business_id=bt.business_id AND i.transaction_id=bt.id
         LEFT JOIN payments pay ON pay.business_id=bt.business_id AND pay.transaction_id=bt.id
         LEFT JOIN customers cp ON pay.party_type='customer' AND cp.business_id=pay.business_id AND cp.id=pay.party_id
         LEFT JOIN suppliers sp ON pay.party_type='supplier' AND sp.business_id=pay.business_id AND sp.id=pay.party_id
         WHERE bt.business_id=$1 ORDER BY bt.created_at DESC LIMIT 100`,[businessId]);
  return json(200, result.rows);
});
