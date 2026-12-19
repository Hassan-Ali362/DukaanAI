import { randomUUID } from 'node:crypto';
import { config } from './config.ts';
import { initDb,db,closeDb,withTransaction } from './db.ts';
import { lineTotalPaisa,moneyToPaisa,paisaToMoney,quantityToMilli } from './money.ts';

if(config.APP_MODE!=='demo'||config.NODE_ENV==='production')throw new Error('The sample seed is restricted to non-production demo mode.');
await initDb();
try{
  await withTransaction(async(client)=>{
    const businessId=config.ADMIN_BUSINESS_ID;
    await client.query(
      `INSERT INTO businesses(id,name,currency,timezone,preferred_language,default_payment_type,allow_negative_stock)
       VALUES($1,'Rehmat General Store','PKR','Asia/Karachi','auto','cash',false)
       ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,currency=EXCLUDED.currency,timezone=EXCLUDED.timezone`,[businessId]);
    const owner=await client.query<{id:string}>('INSERT INTO users(id,display_name) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET display_name=EXCLUDED.display_name RETURNING id',['demo-owner','Demo shop owner']);
    await client.query("INSERT INTO business_memberships(business_id,user_id,role) VALUES($1,$2,'owner') ON CONFLICT DO NOTHING",[businessId,owner.rows[0]!.id]);
    const products=[
      {name:'Cheeni',unit:'kg',price:'180.00',cost:'150.00',minimum:'5',stock:'50',aliases:['sugar','chini','cheeni','چینی']},
      {name:'Atta',unit:'kg',price:'160.00',cost:'125.00',minimum:'5',stock:'25',aliases:['flour','aata','آٹا']},
      {name:'Doodh',unit:'l',price:'240.00',cost:'195.00',minimum:'8',stock:'20',aliases:['milk','دودھ']},
      {name:'Chai',unit:'packet',price:'150.00',cost:'110.00',minimum:'6',stock:'18',aliases:['tea','چائے']}
    ];
    for(const product of products){
      const normalized=product.name.toLowerCase();
      const inserted=await client.query<{id:string}>(
        `INSERT INTO products(id,business_id,name,normalized_name,unit,sell_price,cost_price,minimum_stock)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(business_id,normalized_name) DO NOTHING RETURNING id`,
        [randomUUID(),businessId,product.name,normalized,product.unit,product.price,product.cost,product.minimum]);
      const found=inserted.rows[0]??(await client.query<{id:string}>('SELECT id FROM products WHERE business_id=$1 AND normalized_name=$2',[businessId,normalized])).rows[0];
      if(!found)throw new Error(`Unable to seed ${product.name}.`);
      for(const alias of product.aliases){
        const key=alias.normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}]/gu,' ').replace(/\s+/g,' ').trim();
        await client.query('INSERT INTO product_aliases(id,business_id,product_id,alias,normalized_alias,language) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(business_id,normalized_alias) DO NOTHING',[randomUUID(),businessId,found.id,alias,key,'ur-Latn']);
      }
      if(inserted.rows[0]){
        await client.query('INSERT INTO inventory(business_id,product_id,quantity) VALUES($1,$2,$3)',[businessId,found.id,product.stock]);
        const txId=randomUUID();const movementId=randomUUID();const journalId=randomUUID();
        const openingValue=lineTotalPaisa(moneyToPaisa(product.cost),quantityToMilli(product.stock));
        await client.query("INSERT INTO business_transactions(id,business_id,transaction_type,amount,idempotency_key) VALUES($1,$2,'stock_adjustment',$3,$4)",[txId,businessId,paisaToMoney(openingValue),`seed:opening:${found.id}`]);
        await client.query("INSERT INTO stock_movements(id,business_id,product_id,transaction_id,movement_type,quantity_delta,unit,note) VALUES($1,$2,$3,$4,'opening',$5,$6,'Demo sample opening inventory')",[movementId,businessId,found.id,txId,product.stock,product.unit]);
        await client.query("INSERT INTO journal_entries(id,business_id,transaction_id,source_type,description) VALUES($1,$2,$3,'opening_stock','Seeded opening inventory')",[journalId,businessId,txId]);
        await client.query("INSERT INTO ledger_postings(id,business_id,journal_entry_id,account_code,debit,credit) VALUES($1,$2,$3,'inventory',$4,0),($5,$2,$3,'owner_equity',0,$4)",[randomUUID(),businessId,journalId,paisaToMoney(openingValue),randomUUID()]);
        await client.query("INSERT INTO audit_logs(id,business_id,actor_type,action,entity_type,entity_id,details) VALUES($1,$2,'seed','inventory.opening','product',$3,'{\"demo\":true}'::jsonb)",[randomUUID(),businessId,found.id]);
      }
    }
    for(const name of ['Ali Khan','Ali Ahmed']){
      const normalized=name.toLowerCase();await client.query('INSERT INTO customers(id,business_id,name,normalized_name) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[randomUUID(),businessId,name,normalized]);
    }
    await client.query('INSERT INTO suppliers(id,business_id,name,normalized_name) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[randomUUID(),businessId,'Mian Traders','mian traders']);
    await client.query("INSERT INTO whatsapp_integrations(business_id,phone_number_id,provider,active) VALUES($1,$2,'mock',true) ON CONFLICT(phone_number_id) DO NOTHING",[businessId,config.WHATSAPP_BUSINESS_PHONE_ID]);
  });
  console.log(`Demo data is ready for business ${config.ADMIN_BUSINESS_ID}.`);
}finally{await closeDb();}
