import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {PGlite} from '@electric-sql/pglite';
import {setDatabaseForTests,db,closeDb} from '../src/db.ts';
import {executeIntent,generateReport,reverseTransaction} from '../src/business.ts';
import {validateIntent,mockInterpret} from '../src/ai/intent.ts';
import {saveIncoming,processQueueOnce} from '../src/worker.ts';

class EmbeddedPostgresPool{
  readonly engine=new PGlite();
  query(sql:string,params?:unknown[]){return this.engine.query(sql,params as never[]|undefined);}
  async connect(){return {query:(sql:string,params?:unknown[])=>this.query(sql,params),release:()=>undefined};}
  async end(){await this.engine.close();}
}

let pool:EmbeddedPostgresPool;
before(async()=>{
  pool=new EmbeddedPostgresPool();
  setDatabaseForTests(pool);
  const files=(await readdir(resolve('db/migrations'))).filter((name)=>name.endsWith('.sql')).sort();
  for(const name of files)await pool.engine.exec(await readFile(resolve('db/migrations',name),'utf8'));
});
after(async()=>{await closeDb();});

async function createShop(language='auto'){
  const businessId=`test-${randomUUID()}`;
  await db().query("INSERT INTO businesses(id,name,preferred_language) VALUES($1,'Integration Test Shop',$2)",[businessId,language]);
  return businessId;
}
async function addSugar(businessId:string){
  await executeIntent(validateIntent({intent:'ADD_PRODUCT',language:'en',productName:'Cheeni',unit:'kg',unitPrice:180,costPrice:150,minimumStock:5,aliases:['sugar','cheeni'],confidence:1,missingFields:[],requiresConfirmation:false}),businessId,`product:${businessId}`,'test');
  await executeIntent(validateIntent({intent:'ADD_STOCK',language:'en',productName:'cheeni',quantity:50,unit:'kg',confidence:1,missingFields:[],requiresConfirmation:false}),businessId,`stock:${businessId}`,'test');
}

test('PostgreSQL sale is atomic, balanced and idempotent; shortage rolls back',async()=>{
  const businessId=await createShop();await addSugar(businessId);
  const intent=mockInterpret('Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai.','ur-Latn');
  const result=await executeIntent(intent,businessId,'whatsapp:one-sale','test');
  assert.equal(result.facts.amount,'1800.00');
  const balance=await db().query<{quantity:string}>('SELECT quantity::text FROM inventory i JOIN products p ON p.business_id=i.business_id AND p.id=i.product_id WHERE i.business_id=$1 AND p.normalized_name=$2',[businessId,'cheeni']);
  assert.equal(balance.rows[0]?.quantity,'40.000');
  const replay=await executeIntent(intent,businessId,'whatsapp:one-sale','test');
  assert.equal(replay.duplicate,true);
  const replayBalance=await db().query<{quantity:string}>('SELECT quantity::text FROM inventory i JOIN products p ON p.business_id=i.business_id AND p.id=i.product_id WHERE i.business_id=$1 AND p.normalized_name=$2',[businessId,'cheeni']);
  assert.equal(replayBalance.rows[0]?.quantity,'40.000');
  const totals=await db().query<{debits:string;credits:string}>(
    'SELECT sum(debit)::text AS debits,sum(credit)::text AS credits FROM ledger_postings WHERE business_id=$1',[businessId]);
  assert.equal(totals.rows[0]?.debits,totals.rows[0]?.credits);
  const failed={...intent,quantity:1000};
  await assert.rejects(()=>executeIntent(failed,businessId,'whatsapp:shortage','test'),/only 40/);
  const count=await db().query<{count:string}>("SELECT count(*)::text AS count FROM business_transactions WHERE business_id=$1 AND idempotency_key='whatsapp:shortage'",[businessId]);
  assert.equal(count.rows[0]?.count,'0');
});

test('assignment sale sentence records PKR 1,800 and deducts exactly 10 kg',async()=>{
  const businessId=await createShop();await addSugar(businessId);
  const sentence='Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai.';
  const intent=mockInterpret(sentence,'ur-Latn');
  assert.equal(intent.unitPrice,180);
  assert.equal(intent.quantity,10);
  const result=await executeIntent(intent,businessId,'assignment:exact-sale','test');
  assert.equal(result.facts.amount,'1800.00');
  const stock=await db().query<{quantity:string}>(
    'SELECT i.quantity::text FROM inventory i JOIN products p ON p.business_id=i.business_id AND p.id=i.product_id WHERE i.business_id=$1 AND p.normalized_name=$2',[businessId,'cheeni']);
  assert.equal(stock.rows[0]?.quantity,'40.000');
});

test('itemized credit sale records receivable and deducts stock for the named customer',async()=>{
  const businessId=await createShop('ur-Latn');
  await executeIntent(validateIntent({intent:'ADD_PRODUCT',language:'en',productName:'Chawal',unit:'kg',unitPrice:200,costPrice:150,confidence:1,missingFields:[],requiresConfirmation:false}),businessId,'rice:product','test');
  await executeIntent(validateIntent({intent:'ADD_STOCK',language:'en',productName:'Chawal',quantity:10,unit:'kg',confidence:1,missingFields:[],requiresConfirmation:false}),businessId,'rice:stock','test');
  await db().query('INSERT INTO customers(id,business_id,name,normalized_name) VALUES($1,$2,$3,$4)',[randomUUID(),businessId,'Ali','ali']);
  const intent=mockInterpret('Ali ko 5 kilo chawal udhaar di 200 rupay kilo','ur-Latn');
  const result=await executeIntent(intent,businessId,'rice:credit-sale','test');
  assert.equal(result.facts.amount,'1000.00');
  assert.equal(result.facts.paymentType,'credit');
  const stock=await db().query<{quantity:string}>('SELECT quantity::text FROM inventory i JOIN products p ON p.business_id=i.business_id AND p.id=i.product_id WHERE i.business_id=$1 AND p.normalized_name=$2',[businessId,'chawal']);
  assert.equal(stock.rows[0]?.quantity,'5.000');
  const balance=await db().query<{balance:string}>('SELECT balance::text FROM customer_ledger cl JOIN customers c ON c.business_id=cl.business_id AND c.id=cl.customer_id WHERE c.business_id=$1 AND c.name=$2',[businessId,'Ali']);
  assert.equal(balance.rows[0]?.balance,'1000.00');
});

test('credit sale, partial customer payment and reversal preserve balances and history',async()=>{
  const businessId=await createShop();
  await db().query('INSERT INTO customers(id,business_id,name,normalized_name) VALUES($1,$2,$3,$4)',[randomUUID(),businessId,'Ali Khan','ali khan']);
  await db().query('INSERT INTO customers(id,business_id,name,normalized_name) VALUES($1,$2,$3,$4)',[randomUUID(),businessId,'Ali Ahmed','ali ahmed']);
  const ambiguous=mockInterpret('Ali ko 2000 rupay udhaar de diye.','ur-Latn');
  await assert.rejects(()=>executeIntent(ambiguous,businessId,'credit:ambiguous','test'),/Ali Ahmed, Ali Khan/);
  const credit=mockInterpret('Ali Khan ko 2000 rupay udhaar de diye.','ur-Latn');
  const creditResult=await executeIntent(credit,businessId,'credit:ali-khan','test');
  assert.equal(creditResult.facts.balance,'2000.00');
  const payment=mockInterpret('Ali Khan ne 1000 rupay wapas kar diye.','ur-Latn');
  const paymentResult=await executeIntent(payment,businessId,'payment:ali-khan','test');
  assert.equal(paymentResult.facts.balance,'1000.00');
  const cust=await db().query<{balance:string}>('SELECT balance::text FROM customer_ledger cl JOIN customers c ON c.business_id=cl.business_id AND c.id=cl.customer_id WHERE c.business_id=$1 AND c.name=$2',[businessId,'Ali Khan']);
  assert.equal(cust.rows[0]?.balance,'1000.00');
  const reversed=await reverseTransaction(businessId,creditResult.transactionId!,'Incorrect credit amount','test');
  assert.equal(reversed.kind,'reversal');
  const txn=await db().query<{status:string}>('SELECT status FROM business_transactions WHERE business_id=$1 AND id=$2',[businessId,creditResult.transactionId]);
  assert.equal(txn.rows[0]?.status,'reversed');
  const after=await db().query<{balance:string}>('SELECT balance::text FROM customer_ledger cl JOIN customers c ON c.business_id=cl.business_id AND c.id=cl.customer_id WHERE c.business_id=$1 AND c.name=$2',[businessId,'Ali Khan']);
  assert.equal(after.rows[0]?.balance,'-1000.00');
  const report=await generateReport(db(),businessId,'today');
  assert.equal(report.facts.sales,'0.00');
  const reversal=await db().query<{transaction_type:string}>('SELECT transaction_type FROM business_transactions WHERE business_id=$1 AND id=$2',[businessId,reversed.transactionId]);
  assert.equal(reversal.rows[0]?.transaction_type,'reversal');
});

test('tenant isolation prevents product lookup across businesses and aggregates repeated sale lines for stock checks',async()=>{
  const ownerBusiness=await createShop();await addSugar(ownerBusiness);
  const otherBusiness=await createShop();
  const missing=validateIntent({intent:'CHECK_STOCK',language:'en',productName:'sugar',confidence:1,missingFields:[],requiresConfirmation:false});
  await assert.rejects(()=>executeIntent(missing,otherBusiness,'tenant:lookup','test'),/could not find/i);

  const repeatedLines=validateIntent({intent:'RECORD_SALE',language:'en',lines:[
    {productName:'sugar',quantity:30,unit:'kg',unitPrice:180},
    {productName:'cheeni',quantity:30,unit:'kg',unitPrice:180}
  ],paymentType:'cash',confidence:1,missingFields:[],requiresConfirmation:false});
  await assert.rejects(()=>executeIntent(repeatedLines,ownerBusiness,'sale:repeated-lines','test'),/only 50.*No sale was recorded/i);
  const transactions=await db().query<{count:string}>("SELECT count(*)::text AS count FROM business_transactions WHERE business_id=$1 AND idempotency_key='sale:repeated-lines'",[ownerBusiness]);
  assert.equal(transactions.rows[0]?.count,'0');
});

test('product name colliding with another product alias asks for clarification',async()=>{
  const businessId=await createShop();await addSugar(businessId);
  await executeIntent(validateIntent({intent:'ADD_PRODUCT',language:'en',productName:'Sugar',unit:'kg',confidence:1,missingFields:[],requiresConfirmation:false}),businessId,'ambiguous:product','test');
  await assert.rejects(()=>executeIntent(validateIntent({intent:'CHECK_STOCK',language:'en',productName:'sugar',confidence:1,missingFields:[],requiresConfirmation:false}),businessId,'ambiguous:lookup','test'),/More than one product matches/i);
});

test('stock guards prevent overselling and the configured credit default is honored',async()=>{
  const businessId=await createShop();await addSugar(businessId);
  const sale=validateIntent({intent:'RECORD_SALE',language:'en',productName:'sugar',quantity:30,unit:'kg',unitPrice:180,paymentType:'cash',confidence:1,missingFields:[],requiresConfirmation:false});
  await executeIntent(sale,businessId,'concurrent:sale-a','test');
  await assert.rejects(()=>executeIntent(sale,businessId,'concurrent:sale-b','test'),/only 20.*No sale was recorded/i);
  const remaining=await db().query<{quantity:string}>('SELECT i.quantity::text FROM inventory i JOIN products p ON p.business_id=i.business_id AND p.id=i.product_id WHERE i.business_id=$1 AND p.normalized_name=$2',[businessId,'cheeni']);
  assert.equal(remaining.rows[0]?.quantity,'20.000');
  const saleCount=await db().query<{count:string}>('SELECT count(*)::text AS count FROM business_transactions WHERE business_id=$1 AND transaction_type=$2',[businessId,'sale']);
  assert.equal(saleCount.rows[0]?.count,'1');

  await db().query("UPDATE businesses SET default_payment_type='credit' WHERE id=$1",[businessId]);
  await db().query('INSERT INTO customers(id,business_id,name,normalized_name) VALUES($1,$2,$3,$4)',[randomUUID(),businessId,'Ali Khan','ali khan']);
  const defaultCredit=validateIntent({intent:'RECORD_SALE',language:'en',productName:'sugar',quantity:1,unit:'kg',unitPrice:180,customerName:'Ali Khan',confidence:1,missingFields:['paymentType'],requiresConfirmation:true});
  const credited=await executeIntent(defaultCredit,businessId,'sale:default-credit','test');
  assert.equal(credited.facts.paymentType,'credit');
  assert.equal(credited.facts.balance,'180.00');
});

test('negative inventory works only after the business setting is enabled',async()=>{
  const businessId=await createShop();await addSugar(businessId);
  const sale=validateIntent({intent:'RECORD_SALE',language:'en',productName:'sugar',quantity:60,unit:'kg',unitPrice:180,paymentType:'cash',confidence:1,missingFields:[],requiresConfirmation:false});
  await assert.rejects(()=>executeIntent(sale,businessId,'stock:negative-disabled','test'),/only 50/i);
  await db().query('UPDATE businesses SET allow_negative_stock=true WHERE id=$1',[businessId]);
  await executeIntent(sale,businessId,'stock:negative-enabled','test');
  const check=await executeIntent(validateIntent({intent:'CHECK_STOCK',language:'en',productName:'sugar',confidence:1,missingFields:[],requiresConfirmation:false}),businessId,'stock:check-negative','test');
  assert.equal(check.facts.quantity,'-10.000');
});

test('purchase, supplier payment, expense, income and profit report use ledger records',async()=>{
  const businessId=await createShop();await addSugar(businessId);
  await executeIntent(validateIntent({intent:'CREATE_SUPPLIER',language:'en',supplierName:'Mian Traders',confidence:1,missingFields:[],requiresConfirmation:false}),businessId,'supplier:create','test');
  const ambiguousPurchase=validateIntent({intent:'RECORD_PURCHASE',language:'ur-Latn',productName:'sugar',quantity:1,unit:'kg',unitPrice:120,confidence:.9,missingFields:[],requiresConfirmation:false});
  await assert.rejects(()=>executeIntent(ambiguousPurchase,businessId,'purchase:ambiguous','test'),/paid now or bought on credit/i);
  const purchase=validateIntent({intent:'RECORD_PURCHASE',language:'ur-Latn',productName:'sugar',quantity:10,unit:'kg',unitPrice:120,supplierName:'Mian Traders',paymentType:'credit',confidence:1,missingFields:[],requiresConfirmation:false});
  const purchased=await executeIntent(purchase,businessId,'purchase:credit','test');
  assert.equal(purchased.facts.amount,'1200.00');
  const supplierPayment=validateIntent({intent:'RECORD_SUPPLIER_PAYMENT',language:'ur-Latn',supplierName:'Mian Traders',amount:500,confidence:1,missingFields:[],requiresConfirmation:false});
  const supplierPaid=await executeIntent(supplierPayment,businessId,'supplier:payment','test');
  assert.equal(supplierPaid.facts.balance,'700.00');
  const sale=validateIntent({intent:'RECORD_SALE',language:'ur-Latn',productName:'Cheeni',quantity:1,unit:'kg',unitPrice:180,paymentType:'cash',confidence:1,missingFields:[],requiresConfirmation:false});
  await executeIntent(sale,businessId,'sale:after-purchase','test');
  const expense=validateIntent({intent:'RECORD_EXPENSE',language:'ur-Latn',amount:4500,category:'utilities',description:'Electricity bill',confidence:1,missingFields:[],requiresConfirmation:false});
  await executeIntent(expense,businessId,'expense:electricity','test');
  const income=validateIntent({intent:'RECORD_INCOME',language:'ur-Latn',amount:300,category:'other',description:'Other income',confidence:1,missingFields:[],requiresConfirmation:false});
  await executeIntent(income,businessId,'income:other','test');
  const report=await generateReport(db(),businessId,'today');
  assert.equal(report.facts.sales,'180.00');
  assert.equal(report.facts.purchases,'1200.00');
  assert.equal(report.facts.expenses,'4500.00');
  assert.equal(report.facts.otherIncome,'300.00');
  assert.equal(report.facts.supplierDues,'700.00');
  assert.equal(report.facts.grossProfit,'35.00');
  assert.equal(report.facts.netProfit,'-4165.00');
  assert.equal(report.facts.profitComplete,true);
});

test('simulated WhatsApp voice message is deduplicated, transcribed and answered',async()=>{
  const businessId=await createShop('ur');await addSugar(businessId);
  const message={providerMessageId:`voice-${randomUUID()}`,businessId,sender:'923001234567',phoneNumberId:'test-shop',type:'audio' as const,mediaId:'DEMO:Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai.',mimeType:'audio/ogg',timestamp:new Date().toISOString()};
  assert.equal(await saveIncoming(message),true);
  assert.equal(await saveIncoming(message),false);
  assert.equal(await processQueueOnce(),true);
  const inbound=await db().query<{sender:string;text_body:string;status:string}>('SELECT sender,text_body,status FROM whatsapp_messages WHERE business_id=$1 AND provider_message_id=$2',[businessId,message.providerMessageId]);
  assert.ok(inbound.rows[0]?.sender.startsWith('enc:v1:'));
  assert.match(inbound.rows[0]?.text_body??'',/10 kilo cheeni/);
  assert.equal(inbound.rows[0]?.status,'processed');
  const outbound=await db().query<{message_type:string;text_body:string}>('SELECT message_type,text_body FROM whatsapp_messages WHERE business_id=$1 AND direction=$2 ORDER BY created_at DESC LIMIT 1',[businessId,'outbound']);
  assert.equal(outbound.rows[0]?.message_type,'audio');
  assert.match(outbound.rows[0]?.text_body??'',/1800/);
  const tx=await db().query<{count:string}>('SELECT count(*)::text AS count FROM business_transactions WHERE business_id=$1 AND transaction_type=$2',[businessId,'sale']);
  assert.equal(tx.rows[0]?.count,'1');
});

test('unclear voice transcript asks for a repeat and records no transaction',async()=>{
  const businessId=await createShop('en');await addSugar(businessId);
  const message={providerMessageId:`unclear-${randomUUID()}`,businessId,sender:'923001234567',phoneNumberId:'test-shop',type:'audio' as const,mediaId:'DEMO:   ',mimeType:'audio/ogg',timestamp:new Date().toISOString()};
  await saveIncoming(message);await processQueueOnce();
  const saleCount=await db().query<{count:string}>('SELECT count(*)::text AS count FROM business_transactions WHERE business_id=$1 AND transaction_type=$2',[businessId,'sale']);
  assert.equal(saleCount.rows[0]?.count,'0');
  const reply=await db().query<{text_body:string}>('SELECT text_body FROM whatsapp_messages WHERE business_id=$1 AND direction=$2 ORDER BY created_at DESC LIMIT 1',[businessId,'outbound']);
  assert.match(reply.rows[0]?.text_body??'',/could not understand/i);
});

test('garbled voice transcript asks to repeat or send text without recording',async()=>{
  const businessId=await createShop('en');await addSugar(businessId);
  const message={providerMessageId:`garbled-${randomUUID()}`,businessId,sender:'923001234567',phoneNumberId:'test-shop',type:'audio' as const,mediaId:'DEMO:unintelligible noise words',mimeType:'audio/ogg',timestamp:new Date().toISOString()};
  await saveIncoming(message);await processQueueOnce();
  const saleCount=await db().query<{count:string}>('SELECT count(*)::text AS count FROM business_transactions WHERE business_id=$1 AND transaction_type=$2',[businessId,'sale']);
  assert.equal(saleCount.rows[0]?.count,'0');
  const reply=await db().query<{text_body:string}>('SELECT text_body FROM whatsapp_messages WHERE business_id=$1 AND direction=$2 ORDER BY created_at DESC LIMIT 1',[businessId,'outbound']);
  assert.match(reply.rows[0]?.text_body??'',/repeat it slowly or send a text message/i);
  assert.match(reply.rows[0]?.text_body??'',/No entry was recorded/i);
});

test('high-value sale waits for explicit yes before posting',async()=>{
  const businessId=await createShop('auto');await addSugar(businessId);
  const template={businessId,sender:'923001234568',phoneNumberId:'test-shop',type:'text' as const,timestamp:new Date().toISOString()};
  const first={...template,providerMessageId:`high-no-${randomUUID()}`,text:'Aaj 10 kilo cheeni 12000 rupay kilo ke hisaab se bechi hai.'};
  await saveIncoming(first);await processQueueOnce();
  const clarification=await db().query<{text_body:string}>('SELECT text_body FROM whatsapp_messages WHERE business_id=$1 AND direction=$2 ORDER BY created_at DESC LIMIT 1',[businessId,'outbound']);
  assert.match(clarification.rows[0]?.text_body??'',/10 kg cheeni.*12000.*120000/i);
  const no={...template,providerMessageId:`high-no-confirm-${randomUUID()}`,text:'no'};
  await saveIncoming(no);await processQueueOnce();
  const cancelled=await db().query<{count:string}>('SELECT count(*)::text AS count FROM business_transactions WHERE business_id=$1 AND transaction_type=$2',[businessId,'sale']);
  assert.equal(cancelled.rows[0]?.count,'0');
  const second={...template,providerMessageId:`high-yes-${randomUUID()}`,text:first.text};
  await saveIncoming(second);await processQueueOnce();
  const before=await db().query<{count:string;stock:string}>('SELECT (SELECT count(*) FROM business_transactions WHERE business_id=$1 AND transaction_type=$2)::text AS count,(SELECT quantity::text FROM inventory i JOIN products p ON p.business_id=i.business_id AND p.id=i.product_id WHERE i.business_id=$1 AND p.normalized_name=$3) AS stock',[businessId,'sale','cheeni']);
  assert.equal(before.rows[0]?.count,'0');
  assert.equal(before.rows[0]?.stock,'50.000');
  const confirm={...template,providerMessageId:`high-confirm-${randomUUID()}`,text:'yes'};
  await saveIncoming(confirm);await processQueueOnce();
  const after=await db().query<{count:string;stock:string}>('SELECT (SELECT count(*) FROM business_transactions WHERE business_id=$1 AND transaction_type=$2)::text AS count,(SELECT quantity::text FROM inventory i JOIN products p ON p.business_id=i.business_id AND p.id=i.product_id WHERE i.business_id=$1 AND p.normalized_name=$3) AS stock',[businessId,'sale','cheeni']);
  assert.equal(after.rows[0]?.count,'1');
  assert.equal(after.rows[0]?.stock,'40.000');
});

test('voice cancel-last asks first, then creates an audited reversal after yes',async()=>{
  const businessId=await createShop('ur-Latn');await addSugar(businessId);
  const intent=mockInterpret('Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai.','ur-Latn');
  const sale=await executeIntent(intent,businessId,'voice-reversal:sale','test');
  const sender='923001234569';
  const cancel={providerMessageId:`cancel-${randomUUID()}`,businessId,sender,phoneNumberId:'test-shop',type:'text' as const,text:'cancel last entry',timestamp:new Date().toISOString()};
  await saveIncoming(cancel);await processQueueOnce();
  const before=await db().query<{status:string;stock:string}>('SELECT bt.status,i.quantity::text AS stock FROM business_transactions bt JOIN stock_movements sm ON sm.business_id=bt.business_id AND sm.transaction_id=bt.id JOIN inventory i ON i.business_id=sm.business_id AND i.product_id=sm.product_id WHERE bt.business_id=$1 AND bt.id=$2 LIMIT 1',[businessId,sale.transactionId]);
  assert.equal(before.rows[0]?.status,'posted');
  assert.equal(before.rows[0]?.stock,'40.000');
  const yes={...cancel,providerMessageId:`cancel-confirm-${randomUUID()}`,text:'yes'};
  await saveIncoming(yes);await processQueueOnce();
  const after=await db().query<{status:string;stock:string;reversals:string}>('SELECT bt.status,i.quantity::text AS stock,(SELECT count(*) FROM business_transactions r WHERE r.business_id=$1 AND r.transaction_type=$2)::text AS reversals FROM business_transactions bt JOIN stock_movements sm ON sm.business_id=bt.business_id AND sm.transaction_id=bt.id JOIN inventory i ON i.business_id=sm.business_id AND i.product_id=sm.product_id WHERE bt.business_id=$1 AND bt.id=$3 LIMIT 1',[businessId,'reversal',sale.transactionId]);
  assert.equal(after.rows[0]?.status,'reversed');
  assert.equal(after.rows[0]?.stock,'50.000');
  assert.equal(after.rows[0]?.reversals,'1');
});
