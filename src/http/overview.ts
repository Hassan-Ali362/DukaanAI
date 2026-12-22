import { core } from './core';

export async function overview(businessId:string):Promise<unknown>{
  const { generateReport, db } = await core();
  const [report,stock,recent,customers,suppliers]=await Promise.all([
    generateReport(db(),businessId,'today'),
    db().query<{id:string;name:string;quantity:string;unit:string;minimum_stock:string}>(
      `SELECT p.id,p.name,i.quantity::text,p.unit,p.minimum_stock::text FROM products p JOIN inventory i ON i.business_id=p.business_id AND i.product_id=p.id
       WHERE p.business_id=$1 AND p.active=true AND i.quantity<=p.minimum_stock ORDER BY i.quantity LIMIT 20`,[businessId]),
    db().query<{id:string;transaction_type:string;amount:string;created_at:string;status:string}>(
      'SELECT id,transaction_type,amount::text,created_at,status FROM business_transactions WHERE business_id=$1 ORDER BY created_at DESC LIMIT 12',[businessId]),
    db().query<{amount:string}>('SELECT COALESCE(sum(balance),0)::text AS amount FROM customer_ledger WHERE business_id=$1',[businessId]),
    db().query<{amount:string}>('SELECT COALESCE(sum(balance),0)::text AS amount FROM supplier_ledger WHERE business_id=$1',[businessId])
  ]);
  const settings=await db().query<{name:string;preferred_language:string;allow_negative_stock:boolean;default_payment_type:'cash'|'credit';timezone:string}>('SELECT name,preferred_language,allow_negative_stock,default_payment_type,timezone FROM businesses WHERE id=$1',[businessId]);
  return {businessId,businessName:settings.rows[0]?.name,businessTimezone:settings.rows[0]?.timezone,preferredLanguage:settings.rows[0]?.preferred_language,allowNegativeStock:settings.rows[0]?.allow_negative_stock??false,defaultPaymentType:settings.rows[0]?.default_payment_type??'cash',summary:report.facts,lowStock:stock.rows,recentTransactions:recent.rows,customerDues:customers.rows[0]?.amount??'0.00',supplierDues:suppliers.rows[0]?.amount??'0.00'};
}
