import { randomUUID } from 'node:crypto';
import { paisaToMoney, lineTotalPaisa, moneyToPaisa, signedMoneyToPaisa, quantityToMilli, signedQuantityToMilli, milliToQuantity } from './money.ts';
import { db,withTransaction } from './db.ts';
import { UserClarification } from './types.ts';
import type { IntentOutput, Language, Queryable, Unit } from './types.ts';

const id = () => randomUUID();
export const highValueSaleThresholdPaisa=moneyToPaisa('100000');
const cleanName = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/[\p{P}\p{S}]/gu, ' ').replace(/\s+/g, ' ').trim();
const belowMinimum=(quantity:string,minimum:string)=>signedQuantityToMilli(quantity)<quantityToMilli(minimum);

type Posting = { account: string; debit?: bigint; credit?: bigint; customerId?: string; supplierId?: string };
type ProductRow = { id: string; name: string; unit: Unit; sell_price: string | null; cost_price: string | null; minimum_stock: string; quantity: string };

function convertQuantity(quantity: string | number, from: Unit, to: Unit): string {
  const groups: Record<Unit, { dimension: string; factor: bigint }> = {
    kg: { dimension: 'mass', factor: 1000n }, g: { dimension: 'mass', factor: 1n },
    l: { dimension: 'volume', factor: 1000n }, ml: { dimension: 'volume', factor: 1n },
    piece: { dimension: 'count', factor: 1n }, packet: { dimension: 'packet', factor: 1n }, carton: { dimension: 'carton', factor: 1n }
  };
  if (groups[from].dimension !== groups[to].dimension) throw new UserClarification(`This product is tracked in ${to}. Please give the quantity in ${to}.`, 'UNIT_MISMATCH');
  const milli = quantityToMilli(quantity);
  const converted = milli * groups[from].factor / groups[to].factor;
  if (converted <= 0n) throw new UserClarification('That quantity is too small to record accurately. Please say a larger quantity.', 'QUANTITY_PRECISION');
  return milliToQuantity(converted);
}

async function resolveProduct(client: Queryable, businessId: string, name: string, lock = false): Promise<ProductRow> {
  const normalized = cleanName(name);
  const result = await client.query<ProductRow>(
    `SELECT p.id,p.name,p.unit,p.sell_price::text,p.cost_price::text,p.minimum_stock::text,
      i.quantity::text
     FROM products p JOIN inventory i ON i.business_id=p.business_id AND i.product_id=p.id
     LEFT JOIN product_aliases a ON a.business_id=p.business_id AND a.product_id=p.id
     WHERE p.business_id=$1 AND p.active=true AND (p.normalized_name=$2 OR a.normalized_alias=$2)
     ORDER BY p.id ${lock ? 'FOR UPDATE OF p,i' : ''}`,
    [businessId, normalized]
  );
  const unique = [...new Map(result.rows.map((row) => [row.id, row])).values()];
  if (!unique.length) throw new UserClarification(`I could not find “${name}” in the product list. Add the product first, then try again.`, 'PRODUCT_NOT_FOUND', { productName: name });
  if (unique.length > 1) throw new UserClarification(`More than one product matches “${name}”. Please say the exact product name.`, 'PRODUCT_AMBIGUOUS', { productName: name });
  return unique[0]!;
}

async function resolveParty(client: Queryable, businessId: string, partyType: 'customer' | 'supplier', name?: string, lock = false): Promise<{ id: string; name: string }> {
  if (!name) throw new UserClarification(`Please tell me which ${partyType} account you mean.`, `${partyType.toUpperCase()}_REQUIRED`);
  const table = partyType === 'customer' ? 'customers' : 'suppliers';
  const rows = await client.query<{ id: string; name: string }>(`SELECT id,name FROM ${table} WHERE business_id=$1 AND normalized_name LIKE $2 ORDER BY name LIMIT 4 ${lock?'FOR UPDATE':''}`, [businessId, `%${cleanName(name)}%`]);
  if (rows.rows.length === 0) throw new UserClarification(`I could not find ${partyType} “${name}”. Please say the full account name.`, `${partyType.toUpperCase()}_NOT_FOUND`, { [partyType === 'customer' ? 'customerName' : 'supplierName']: name });
  if (rows.rows.length > 1) throw new UserClarification(`There are several ${partyType} accounts matching “${name}”: ${rows.rows.map((r) => r.name).join(', ')}. Which one do you mean?`, `${partyType.toUpperCase()}_AMBIGUOUS`, { [partyType === 'customer' ? 'customerName' : 'supplierName']: name });
  return rows.rows[0]!;
}

async function postJournal(client: Queryable, businessId: string, transactionId: string, sourceType: string, description: string, postings: Posting[], reversalOf?: string): Promise<void> {
  const debits = postings.reduce((sum, p) => sum + (p.debit ?? 0n), 0n);
  const credits = postings.reduce((sum, p) => sum + (p.credit ?? 0n), 0n);
  if (debits <= 0n || debits !== credits) throw new Error('Unbalanced journal entry rejected.');
  const journalId = id();
  await client.query('INSERT INTO journal_entries(id,business_id,transaction_id,source_type,description,reversal_of) VALUES($1,$2,$3,$4,$5,$6)', [journalId,businessId,transactionId,sourceType,description,reversalOf ?? null]);
  for (const posting of postings) {
    await client.query(
      `INSERT INTO ledger_postings(id,business_id,journal_entry_id,account_code,debit,credit,customer_id,supplier_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id(),businessId,journalId,posting.account,paisaToMoney(posting.debit ?? 0n),paisaToMoney(posting.credit ?? 0n),posting.customerId ?? null,posting.supplierId ?? null]
    );
  }
}

async function createTransaction(client: Queryable, businessId: string, type: string, amount: bigint, idempotencyKey: string): Promise<string | undefined> {
  const txId = id();
  const result = await client.query<{ id: string }>(
    `INSERT INTO business_transactions(id,business_id,transaction_type,amount,idempotency_key)
     VALUES($1,$2,$3,$4,$5) ON CONFLICT(business_id,idempotency_key) DO NOTHING RETURNING id`,
    [txId,businessId,type,paisaToMoney(amount),idempotencyKey]
  );
  return result.rows[0]?.id;
}

function requireHighValueConfirmation(intent:IntentOutput,total:bigint,description:string):never{
  const amount=paisaToMoney(total);
  const pending:IntentOutput={...intent,confirmationType:'high_value_sale',confirmationApproved:false,confidence:1,missingFields:[],requiresConfirmation:true,reason:`HIGH_VALUE_CONFIRMATION:PKR ${amount}`};
  throw new UserClarification(`This ${description} totals PKR ${amount}. Reply yes to record it or no to cancel. No entry has been made yet.`,'HIGH_VALUE_CONFIRMATION',pending);
}

async function audit(client: Queryable, businessId: string, action: string, entityType: string, entityId: string | null, details: Record<string, unknown>, actorType = 'whatsapp'): Promise<void> {
  await client.query('INSERT INTO audit_logs(id,business_id,actor_type,action,entity_type,entity_id,details) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)', [id(),businessId,actorType,action,entityType,entityId,JSON.stringify(details)]);
}

function normalizeIntent(intent: IntentOutput): Array<{ name: string; quantity: number; unit?: Unit; unitPrice?: number }> {
  if (intent.lines?.length) return intent.lines.map((line) => ({ name: line.productName, quantity: line.quantity, unit: line.unit ?? intent.unit, unitPrice: line.unitPrice ?? intent.unitPrice }));
  if (intent.productName && intent.quantity) return [{ name: intent.productName, quantity: intent.quantity, unit: intent.unit, unitPrice: intent.unitPrice }];
  throw new UserClarification('Please say the product and quantity.', 'SALE_DETAILS_MISSING', intent);
}

export interface BusinessResult {
  kind: string;
  message: string;
  facts: Record<string, string | number | boolean | null>;
  transactionId?: string;
  duplicate?: boolean;
}

export async function executeIntent(intent: IntentOutput, businessId: string, idempotencyKey: string, actorType = 'whatsapp'): Promise<BusinessResult> {
  return withTransaction((client) => executeIntentInTransaction(client, intent, businessId, idempotencyKey, actorType));
}

export async function executeIntentInTransaction(client: Queryable, intent: IntentOutput, businessId: string, idempotencyKey: string, actorType = 'whatsapp'): Promise<BusinessResult> {
  if (intent.intent === 'RECORD_PURCHASE' && !intent.paymentType) {
    throw new UserClarification('Was this purchase paid now or bought on credit?','PAYMENT_TYPE_REQUIRED',intent);
  }
  const business = await client.query<{ default_payment_type: 'cash'|'credit'; allow_negative_stock: boolean }>('SELECT default_payment_type,allow_negative_stock FROM businesses WHERE id=$1', [businessId]);
  if (!business.rows[0]) throw new Error('Business account was not found.');
  const prior = await client.query<{result:BusinessResult|null}>('SELECT result FROM business_transactions WHERE business_id=$1 AND idempotency_key=$2',[businessId,idempotencyKey]);
  if (prior.rows[0]) return prior.rows[0].result ? { ...prior.rows[0].result,duplicate:true } : {kind:'duplicate',message:'This message was already recorded.',facts:{},duplicate:true};
  if(intent.intent==='RECORD_SALE'&&!intent.paymentType){
    const paymentOnlyClarification=intent.missingFields.length===1&&intent.missingFields[0]==='paymentType';
    const remainingMissing=intent.missingFields.filter((field)=>field!=='paymentType');
    intent={...intent,paymentType:business.rows[0].default_payment_type,missingFields:remainingMissing,requiresConfirmation:paymentOnlyClarification?false:intent.requiresConfirmation};
  }
  const onlyCatalogPriceMissing = intent.missingFields.length > 0 && intent.missingFields.every((field) => field === 'unitPrice') && ['RECORD_SALE','RECORD_PURCHASE'].includes(intent.intent);
  if (intent.confidence < 0.8 || (intent.requiresConfirmation && !onlyCatalogPriceMissing) || (intent.missingFields.length > 0 && !onlyCatalogPriceMissing)) {
    throw new UserClarification(intent.reason ?? 'I am not sure I understood. Please repeat the important details.', 'LOW_CONFIDENCE', intent);
  }
  const settings = business.rows[0];
  let result: BusinessResult;
  switch (intent.intent) {
    case 'ADD_PRODUCT':
    case 'UPDATE_PRODUCT': result = await updateProduct(client,businessId,intent,actorType); break;
    case 'CHECK_STOCK': {
      if (!intent.productName) throw new UserClarification('Which product stock should I check?', 'PRODUCT_REQUIRED', intent);
      const product = await resolveProduct(client,businessId,intent.productName);
      result = { kind:'stock', message:'Stock checked.', facts:{ product:product.name, quantity:product.quantity, unit:product.unit, low:belowMinimum(product.quantity,product.minimum_stock) } }; break;
    }
    case 'ADD_STOCK': result = await addStock(client,businessId,intent,idempotencyKey,actorType); break;
    case 'REMOVE_STOCK': result = await removeStock(client,businessId,intent,idempotencyKey,actorType); break;
    case 'RECORD_SALE': result = await recordSale(client,businessId,intent,idempotencyKey,settings,actorType); break;
    case 'RECORD_PURCHASE': result = await recordPurchase(client,businessId,intent,idempotencyKey,actorType); break;
    case 'RECORD_EXPENSE': result = await recordExpense(client,businessId,intent,idempotencyKey,actorType); break;
    case 'RECORD_INCOME': result = await recordIncome(client,businessId,intent,idempotencyKey,actorType); break;
    case 'CREATE_CUSTOMER': result = await createParty(client,businessId,intent.customerName,'customer',actorType); break;
    case 'CREATE_SUPPLIER': result = await createParty(client,businessId,intent.supplierName,'supplier',actorType); break;
    case 'RECORD_CUSTOMER_PAYMENT': result = await recordPartyPayment(client,businessId,intent,idempotencyKey,'customer',actorType); break;
    case 'RECORD_SUPPLIER_PAYMENT': result = await recordPartyPayment(client,businessId,intent,idempotencyKey,'supplier',actorType); break;
    case 'CHECK_CUSTOMER_BALANCE': result = await checkPartyBalance(client,businessId,intent.customerName,'customer'); break;
    case 'CHECK_SUPPLIER_BALANCE': result = await checkPartyBalance(client,businessId,intent.supplierName,'supplier'); break;
    case 'GENERATE_REPORT':
    case 'BUSINESS_QUERY': result = await generateReport(client,businessId,intent.reportPeriod ?? 'today'); break;
    case 'CLARIFICATION_REQUIRED': throw new UserClarification(intent.reason ?? 'Please tell me a little more so I can record this correctly.', 'INTENT_CLARIFICATION', intent);
    default: throw new UserClarification('I did not understand that request. Try asking about stock, a sale, a purchase, a payment, or today’s summary.', 'UNKNOWN_INTENT', intent);
  }
  if(result.transactionId) await client.query('UPDATE business_transactions SET result=$1::jsonb WHERE business_id=$2 AND id=$3',[JSON.stringify(result),businessId,result.transactionId]);
  return result;
}

async function updateProduct(client: Queryable, businessId: string, intent: IntentOutput, actor: string): Promise<BusinessResult> {
  const name = intent.productName?.trim();
  if (!name) throw new UserClarification('What is the product name?', 'PRODUCT_REQUIRED', intent);
  if (intent.intent === 'ADD_PRODUCT') {
    if (!intent.unit) throw new UserClarification(`What unit do you sell ${name} in (kg, liter, piece, packet)?`, 'UNIT_REQUIRED', intent);
    const productId = id();
    const normalized = cleanName(name);
    try {
      await client.query(
        'INSERT INTO products(id,business_id,name,normalized_name,unit,sell_price,cost_price,minimum_stock) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [productId,businessId,name,normalized,intent.unit,intent.unitPrice ? paisaToMoney(moneyToPaisa(intent.unitPrice)) : null,intent.costPrice ? paisaToMoney(moneyToPaisa(intent.costPrice)) : null,intent.minimumStock ?? 0]
      );
      await client.query('INSERT INTO inventory(business_id,product_id,quantity) VALUES($1,$2,0)', [businessId,productId]);
      const aliases = [...new Set([...(intent.aliases ?? []), name])];
      for (const alias of aliases) await client.query('INSERT INTO product_aliases(id,business_id,product_id,alias,normalized_alias,language) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(business_id,normalized_alias) DO NOTHING', [id(),businessId,productId,alias,cleanName(alias),intent.language]);
      await audit(client,businessId,'product.created','product',productId,{ unit:intent.unit, minimumStock:intent.minimumStock ?? 0 },actor);
      return { kind:'product', message:'Product added.', facts:{ product:name, unit:intent.unit } };
    } catch (error) {
      if (isUniqueViolation(error)) throw new UserClarification(`A product called “${name}” already exists. Use its existing record or choose another name.`, 'PRODUCT_EXISTS', intent);
      throw error;
    }
  }
  const product = await resolveProduct(client,businessId,name,true);
  const fields: string[] = [];
  if (intent.unitPrice !== undefined) { await client.query('UPDATE products SET sell_price=$1 WHERE business_id=$2 AND id=$3',[paisaToMoney(moneyToPaisa(intent.unitPrice)),businessId,product.id]); fields.push('price'); }
  if (intent.costPrice !== undefined) { await client.query('UPDATE products SET cost_price=$1 WHERE business_id=$2 AND id=$3',[paisaToMoney(moneyToPaisa(intent.costPrice)),businessId,product.id]); fields.push('cost'); }
  if (intent.minimumStock !== undefined) { await client.query('UPDATE products SET minimum_stock=$1 WHERE business_id=$2 AND id=$3',[intent.minimumStock,businessId,product.id]); fields.push('minimum stock'); }
  if (intent.aliases?.length) {
    for (const alias of intent.aliases) await client.query('INSERT INTO product_aliases(id,business_id,product_id,alias,normalized_alias,language) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(business_id,normalized_alias) DO NOTHING',[id(),businessId,product.id,alias,cleanName(alias),intent.language]);
    fields.push('aliases');
  }
  if (!fields.length) throw new UserClarification('What should I update: the sale price, cost price, minimum stock, or product aliases?', 'UPDATE_DETAILS_REQUIRED', intent);
  await audit(client,businessId,'product.updated','product',product.id,{ updated:fields },actor);
  return { kind:'product', message:'Product updated.', facts:{ product:product.name, updated:fields.join(', ') } };
}

async function addStock(client: Queryable, businessId: string, intent: IntentOutput, key: string, actor: string): Promise<BusinessResult> {
  if (!intent.productName || !intent.quantity) throw new UserClarification('Please tell me which product and how much stock to add.', 'STOCK_DETAILS_MISSING', intent);
  const product = await resolveProduct(client,businessId,intent.productName,true);
  const from = intent.unit ?? product.unit;
  const baseQuantity = convertQuantity(intent.quantity,from,product.unit);
  const qty = quantityToMilli(baseQuantity);
  const newQty = signedQuantityToMilli(product.quantity) + qty;
  const txId = await createTransaction(client,businessId,'stock_adjustment',0n,key);
  if (!txId) return { kind:'duplicate', message:'This message was already recorded.', facts:{}, duplicate:true };
  await client.query('UPDATE inventory SET quantity=$1,updated_at=now() WHERE business_id=$2 AND product_id=$3',[milliToQuantity(newQty),businessId,product.id]);
  await client.query('INSERT INTO stock_movements(id,business_id,product_id,transaction_id,movement_type,quantity_delta,unit,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id(),businessId,product.id,txId,'adjustment_in',baseQuantity,product.unit,'manual stock addition']);
  const cost= intent.costPrice ?? (product.cost_price ?? undefined);
  if(cost!==undefined){
    const value=lineTotalPaisa(moneyToPaisa(cost),qty);
    await postJournal(client,businessId,txId,'stock_adjustment','Manual stock increase',[{account:'inventory',debit:value},{account:'owner_equity',credit:value}]);
    await client.query('UPDATE products SET cost_price=$1 WHERE business_id=$2 AND id=$3',[paisaToMoney(moneyToPaisa(cost)),businessId,product.id]);
  }
  await audit(client,businessId,'inventory.increased','product',product.id,{ quantity:baseQuantity, balance:milliToQuantity(newQty) },actor);
  return { kind:'stock_added', message:'Stock increased.', facts:{ product:product.name, added:intent.quantity, inputUnit:from, quantity:milliToQuantity(newQty), unit:product.unit, low:belowMinimum(milliToQuantity(newQty),product.minimum_stock) } };
}

async function removeStock(client:Queryable,businessId:string,intent:IntentOutput,key:string,actor:string):Promise<BusinessResult>{
  if(!intent.productName||!intent.quantity)throw new UserClarification('Which product and how much stock should I remove?','STOCK_DETAILS_MISSING',intent);
  const product=await resolveProduct(client,businessId,intent.productName,true);
  const unit=intent.unit??product.unit;
  const baseQuantity=convertQuantity(intent.quantity,unit,product.unit);
  const baseMilli=quantityToMilli(baseQuantity); const current=signedQuantityToMilli(product.quantity);
  const business=await client.query<{allow_negative_stock:boolean}>('SELECT allow_negative_stock FROM businesses WHERE id=$1',[businessId]);
  if(current<baseMilli&&!business.rows[0]?.allow_negative_stock)throw new UserClarification(`${product.name} has only ${product.quantity} ${product.unit} in stock. No stock was changed.`,'INSUFFICIENT_STOCK',intent);
  const cost=product.cost_price&&moneyToPaisa(product.cost_price)>0n?lineTotalPaisa(moneyToPaisa(product.cost_price),baseMilli):0n;
  const txId=await createTransaction(client,businessId,cost?'expense':'stock_adjustment',cost,key);
  if(!txId)return {kind:'duplicate',message:'This message was already recorded.',facts:{},duplicate:true};
  const after=current-baseMilli;
  await client.query('UPDATE inventory SET quantity=$1,updated_at=now() WHERE business_id=$2 AND product_id=$3',[milliToQuantity(after),businessId,product.id]);
  await client.query('INSERT INTO stock_movements(id,business_id,product_id,transaction_id,movement_type,quantity_delta,unit,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id(),businessId,product.id,txId,'adjustment_out',`-${baseQuantity}`,product.unit,'manual stock removal']);
  if(cost){
    const expenseId=id();
    await client.query("INSERT INTO expenses(id,business_id,transaction_id,category,description,amount) VALUES($1,$2,$3,'stock_loss',$4,$5)",[expenseId,businessId,txId,`Stock removed: ${product.name}`,paisaToMoney(cost)]);
    await postJournal(client,businessId,txId,'stock_loss',`Stock loss: ${product.name}`,[{account:'expense',debit:cost},{account:'inventory',credit:cost}]);
  }
  await audit(client,businessId,'inventory.decreased','product',product.id,{quantity:baseQuantity,balance:milliToQuantity(after),valued:cost>0n},actor);
  return {kind:'stock_removed',message:'Stock decreased.',facts:{product:product.name,removed:intent.quantity,inputUnit:unit,quantity:milliToQuantity(after),unit:product.unit,loss:cost?paisaToMoney(cost):null,low:belowMinimum(milliToQuantity(after),product.minimum_stock)}};
}

async function recordSale(client: Queryable, businessId: string, intent: IntentOutput, key: string, settings: { default_payment_type: 'cash'|'credit'; allow_negative_stock: boolean }, actor: string): Promise<BusinessResult> {
  if(!intent.productName && !intent.lines && intent.amount && (intent.paymentType==='credit' || settings.default_payment_type==='credit')){
    const customer=await resolveParty(client,businessId,'customer',intent.customerName);
    const total=moneyToPaisa(intent.amount);
    if(total>=highValueSaleThresholdPaisa&&intent.confirmationApproved!==true)requireHighValueConfirmation(intent,total,`credit sale to ${customer.name}`);
    const txId=await createTransaction(client,businessId,'sale',total,key);
    if(!txId)return {kind:'duplicate',message:'This message was already recorded.',facts:{},duplicate:true};
    const saleId=id();
    await client.query('INSERT INTO sales(id,business_id,transaction_id,customer_id,payment_type,discount,paid_amount) VALUES($1,$2,$3,$4,$5,0,0)',[saleId,businessId,txId,customer.id,'credit']);
    await postJournal(client,businessId,txId,'credit_sale',`Credit sale to ${customer.name}`,[{account:'accounts_receivable',debit:total,customerId:customer.id},{account:'sales_revenue',credit:total}]);
    await audit(client,businessId,'credit_sale.recorded','sale',saleId,{amount:paisaToMoney(total),customer:customer.name,items:0},actor);
    return {kind:'sale',message:'Credit sale recorded.',transactionId:txId,facts:{amount:paisaToMoney(total),paymentType:'credit',paid:'0.00',balance:paisaToMoney(total),customer:customer.name,products:'credit sale (no product stock change)',stock:'',lowStock:null,grossProfit:null}};
  }
  const specs = normalizeIntent(intent);
  const candidates=await Promise.all(specs.map(async(spec)=>({spec,product:await resolveProduct(client,businessId,spec.name)})));
  const lockedProducts=new Map<string,ProductRow>();
  for(const product of [...new Map(candidates.map((item)=>[item.product.id,item.product])).values()].sort((a,b)=>a.id.localeCompare(b.id))){
    lockedProducts.set(product.id,await resolveProduct(client,businessId,product.name,true));
  }
  const prepared=[] as Array<{product:ProductRow;quantity:number;unit:Unit;baseQuantity:string;baseMilli:bigint;price:bigint;total:bigint;cost:bigint|null}>;
  for(const {spec,product:candidate} of candidates){
    const product=lockedProducts.get(candidate.id)!;const quantity=spec.quantity;const unit=spec.unit??product.unit;
    const baseQuantity=convertQuantity(quantity,unit,product.unit);const baseMilli=quantityToMilli(baseQuantity);
    const priceInput=spec.unitPrice??(product.sell_price??undefined);
    if(!priceInput)throw new UserClarification(`I don’t have a sale price for ${product.name}. What price should I use per ${unit}?`,'PRICE_REQUIRED',intent);
    const price=moneyToPaisa(priceInput);const total=lineTotalPaisa(price,quantityToMilli(quantity));
    const productCost=product.cost_price?moneyToPaisa(product.cost_price):0n;
    const cost=productCost>0n?lineTotalPaisa(productCost,baseMilli):null;
    prepared.push({product,quantity,unit,baseQuantity,baseMilli,price,total,cost});
  }
  prepared.sort((a,b)=>a.product.id.localeCompare(b.product.id));
  const requiredByProduct=new Map<string,bigint>();
  for(const item of prepared)requiredByProduct.set(item.product.id,(requiredByProduct.get(item.product.id)??0n)+item.baseMilli);
  for(const [productId,required] of requiredByProduct){
    const product=prepared.find((item)=>item.product.id===productId)!.product;
    if(signedQuantityToMilli(product.quantity)<required&&!settings.allow_negative_stock)throw new UserClarification(`${product.name} has only ${product.quantity} ${product.unit} in stock. No sale was recorded.`,'INSUFFICIENT_STOCK',intent);
  }
  const items=prepared;
  const subtotal = items.reduce((sum,item) => sum+item.total,0n);
  const discount = intent.discount !== undefined ? moneyToPaisa(intent.discount) : 0n;
  if (discount < 0n || discount >= subtotal) throw new UserClarification('The discount must be less than the sale total.', 'INVALID_DISCOUNT', intent);
  const total = subtotal-discount;
  const paymentType = intent.paymentType ?? settings.default_payment_type;
  let customer: {id:string;name:string}|undefined;
  if (paymentType !== 'cash') customer = await resolveParty(client,businessId,'customer',intent.customerName,true);
  let paid = paymentType === 'cash' ? total : paymentType === 'partial' ? (intent.paidAmount === undefined ? 0n : moneyToPaisa(intent.paidAmount)) : 0n;
  if (paymentType === 'partial' && paid <= 0n) throw new UserClarification('How much did the customer pay now?', 'PAID_AMOUNT_REQUIRED', intent);
  if (paid > total) throw new UserClarification('The amount paid is greater than the sale total. Please check the amount.', 'PAID_AMOUNT_TOO_HIGH', intent);
  if (paymentType === 'partial' && paid === total) paid = total;
  if(total>=highValueSaleThresholdPaisa&&intent.confirmationApproved!==true){
    const details=items.map(item=>`${item.quantity} ${item.unit} ${item.product.name} at PKR ${paisaToMoney(item.price)} per ${item.unit}`).join(', ');
    requireHighValueConfirmation(intent,total,`sale (${details})`);
  }
  const txId = await createTransaction(client,businessId,'sale',total,key);
  if (!txId) return { kind:'duplicate', message:'This message was already recorded.', facts:{}, duplicate:true };
  const saleId = id();
  await client.query('INSERT INTO sales(id,business_id,transaction_id,customer_id,payment_type,discount,paid_amount) VALUES($1,$2,$3,$4,$5,$6,$7)',[saleId,businessId,txId,customer?.id ?? null,paymentType,paisaToMoney(discount),paisaToMoney(paid)]);
  for (const item of items) {
    await client.query('INSERT INTO sale_items(id,business_id,sale_id,product_id,quantity,unit,base_quantity,unit_price,line_total,cost_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[id(),businessId,saleId,item.product.id,String(item.quantity),item.unit,item.baseQuantity,paisaToMoney(item.price),paisaToMoney(item.total),item.cost === null ? null : paisaToMoney(item.cost)]);
    await client.query('INSERT INTO stock_movements(id,business_id,product_id,transaction_id,movement_type,quantity_delta,unit,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id(),businessId,item.product.id,txId,'sale',`-${item.baseQuantity}`,item.product.unit,`Sale ${txId}`]);
  }
  for(const [productId,required] of requiredByProduct){
    const product=items.find((item)=>item.product.id===productId)!.product;
    const changed=await client.query<{quantity:string}>(
      `UPDATE inventory SET quantity=quantity-$1::numeric,updated_at=now()
       WHERE business_id=$2 AND product_id=$3 AND ($4::boolean OR quantity >= $1::numeric)
       RETURNING quantity::text`,[milliToQuantity(required),businessId,productId,settings.allow_negative_stock]);
    if(!changed.rows[0]){
      const current=await client.query<{quantity:string}>('SELECT quantity::text FROM inventory WHERE business_id=$1 AND product_id=$2',[businessId,productId]);
      throw new UserClarification(`${product.name} has only ${current.rows[0]?.quantity??'0'} ${product.unit} in stock. No sale was recorded.`,'INSUFFICIENT_STOCK',intent);
    }
  }
  const postings: Posting[] = [];
  if (paid) postings.push({ account:'cash',debit:paid });
  const receivable = total-paid;
  if (receivable) postings.push({ account:'accounts_receivable',debit:receivable,customerId:customer!.id });
  if (discount) postings.push({ account:'sales_revenue',debit:discount });
  postings.push({ account:'sales_revenue',credit:subtotal });
  const cogs = items.reduce((sum,item) => sum+(item.cost ?? 0n),0n);
  if (cogs) { postings.push({ account:'cost_of_goods_sold',debit:cogs },{ account:'inventory',credit:cogs }); }
  await postJournal(client,businessId,txId,'sale',`Sale ${txId}`,postings);
  await audit(client,businessId,'sale.recorded','sale',saleId,{ amount:paisaToMoney(total),items:items.length,paymentType,paid:paisaToMoney(paid) },actor);
  const stock = await client.query<{name:string;quantity:string;unit:string;minimum_stock:string}>(
    'SELECT p.name,i.quantity::text,p.unit,p.minimum_stock::text FROM products p JOIN inventory i ON i.business_id=p.business_id AND i.product_id=p.id WHERE p.business_id=$1 AND p.id=ANY($2::text[]) ORDER BY p.name',
    [businessId,items.map((item)=>item.product.id)]
  );
  return { kind:'sale',message:'Sale recorded.',transactionId:txId,facts:{ amount:paisaToMoney(total), paymentType,paid:paisaToMoney(paid), balance:paisaToMoney(receivable), customer:customer?.name ?? null, products:items.map((item)=>`${item.quantity} ${item.unit} ${item.product.name}`).join(', '),stock:stock.rows.map((row)=>`${row.name}:${row.quantity} ${row.unit}`).join('; '),lowStock:stock.rows.filter((row)=>Number(row.quantity)<Number(row.minimum_stock)).map((row)=>row.name).join(', ') || null, grossProfit:cogs ? paisaToMoney(items.reduce((s,i)=>s+i.total,0n)-discount-cogs) : null } };
}

async function recordPurchase(client: Queryable, businessId: string, intent: IntentOutput, key: string, actor: string): Promise<BusinessResult> {
  if(!intent.paymentType)throw new UserClarification('Was this purchase paid now or bought on credit?','PAYMENT_TYPE_REQUIRED',intent);
  const specs=normalizeIntent(intent);
  const candidates=await Promise.all(specs.map(async(spec)=>({spec,product:await resolveProduct(client,businessId,spec.name)})));
  const lockedProducts=new Map<string,ProductRow>();
  for(const product of [...new Map(candidates.map((item)=>[item.product.id,item.product])).values()].sort((a,b)=>a.id.localeCompare(b.id))){
    lockedProducts.set(product.id,await resolveProduct(client,businessId,product.name,true));
  }
  const items=[] as Array<{product:ProductRow;quantity:number;unit:Unit;baseQuantity:string;baseMilli:bigint;unitCost:bigint;total:bigint}>;
  for(const {spec,product:candidate} of candidates){
    const product=lockedProducts.get(candidate.id)!;const unitCost=spec.unitPrice??(product.cost_price??undefined);
    if(!unitCost)throw new UserClarification(`What was the purchase price for ${product.name}?`,'PRICE_REQUIRED',intent);
    const unit=spec.unit??product.unit;const baseQuantity=convertQuantity(spec.quantity,unit,product.unit);const baseMilli=quantityToMilli(baseQuantity);const cost=moneyToPaisa(unitCost);
    items.push({product,quantity:spec.quantity,unit,baseQuantity,baseMilli,unitCost:cost,total:lineTotalPaisa(cost,quantityToMilli(spec.quantity))});
  }
  items.sort((a,b)=>a.product.id.localeCompare(b.product.id));
  const purchasedByProduct=new Map<string,bigint>();
  for(const item of items)purchasedByProduct.set(item.product.id,(purchasedByProduct.get(item.product.id)??0n)+item.baseMilli);
  const total=items.reduce((sum,item)=>sum+item.total,0n);
  const paymentType=intent.paymentType;
  let supplier:{id:string;name:string}|undefined;
  if (paymentType !== 'cash' || intent.supplierName) supplier=await resolveParty(client,businessId,'supplier',intent.supplierName);
  let paid=paymentType==='cash'?total:paymentType==='partial'?(intent.paidAmount===undefined?0n:moneyToPaisa(intent.paidAmount)):0n;
  if (paymentType==='partial' && paid<=0n) throw new UserClarification('How much did you pay the supplier now?','PAID_AMOUNT_REQUIRED',intent);
  if (paid>total) throw new UserClarification('The payment is greater than the purchase total. Please check the amount.','PAID_AMOUNT_TOO_HIGH',intent);
  const txId=await createTransaction(client,businessId,'purchase',total,key);
  if (!txId) return {kind:'duplicate',message:'This message was already recorded.',facts:{},duplicate:true};
  const purchaseId=id();
  await client.query('INSERT INTO purchases(id,business_id,transaction_id,supplier_id,payment_type,paid_amount) VALUES($1,$2,$3,$4,$5,$6)',[purchaseId,businessId,txId,supplier?.id??null,paymentType,paisaToMoney(paid)]);
  for (const item of items) {
    await client.query('INSERT INTO purchase_items(id,business_id,purchase_id,product_id,quantity,unit,base_quantity,unit_cost,line_total) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[id(),businessId,purchaseId,item.product.id,String(item.quantity),item.unit,item.baseQuantity,paisaToMoney(item.unitCost),paisaToMoney(item.total)]);
    await client.query('INSERT INTO stock_movements(id,business_id,product_id,transaction_id,movement_type,quantity_delta,unit,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id(),businessId,item.product.id,txId,'purchase',item.baseQuantity,item.product.unit,`Purchase ${txId}`]);
  }
  for(const [productId,added] of purchasedByProduct){
    const product=items.find((item)=>item.product.id===productId)!.product;const oldMilli=signedQuantityToMilli(product.quantity);const newMilli=oldMilli+added;
    const costAdded=items.filter((item)=>item.product.id===productId).reduce((sum,item)=>sum+item.total,0n);
    await client.query('UPDATE inventory SET quantity=$1,updated_at=now() WHERE business_id=$2 AND product_id=$3',[milliToQuantity(newMilli),businessId,productId]);
    const previousCost=product.cost_price?moneyToPaisa(product.cost_price):0n;
    const weighted=(previousCost*oldMilli+costAdded*1000n)/(newMilli||1n);
    await client.query('UPDATE products SET cost_price=$1 WHERE business_id=$2 AND id=$3',[paisaToMoney(weighted),businessId,productId]);
  }
  const postings:Posting[]=[{account:'inventory',debit:total}];
  if (paid) postings.push({account:'cash',credit:paid});
  if (total-paid) postings.push({account:'accounts_payable',credit:total-paid,supplierId:supplier!.id});
  await postJournal(client,businessId,txId,'purchase',`Purchase ${txId}`,postings);
  await audit(client,businessId,'purchase.recorded','purchase',purchaseId,{amount:paisaToMoney(total),items:items.length,paymentType},actor);
  return {kind:'purchase',message:'Purchase recorded.',transactionId:txId,facts:{amount:paisaToMoney(total),paymentType,supplier:supplier?.name??null,products:items.map((item)=>`${item.quantity} ${item.unit} ${item.product.name}`).join(', ')}};
}

async function recordExpense(client:Queryable,businessId:string,intent:IntentOutput,key:string,actor:string):Promise<BusinessResult>{
  if(!intent.amount) throw new UserClarification('How much was the expense?','AMOUNT_REQUIRED',intent);
  const amount=moneyToPaisa(intent.amount); if(!amount) throw new UserClarification('The amount must be greater than zero.','AMOUNT_REQUIRED',intent);
  const txId=await createTransaction(client,businessId,'expense',amount,key); if(!txId)return {kind:'duplicate',message:'This message was already recorded.',facts:{},duplicate:true};
  const expenseId=id(); const category=(intent.category??'miscellaneous').toLowerCase().slice(0,80); const description=(intent.description??category).slice(0,240);
  await client.query('INSERT INTO expenses(id,business_id,transaction_id,category,description,amount) VALUES($1,$2,$3,$4,$5,$6)',[expenseId,businessId,txId,category,description,paisaToMoney(amount)]);
  await postJournal(client,businessId,txId,'expense',`Expense: ${category}`,[{account:'expense',debit:amount},{account:'cash',credit:amount}]);
  await audit(client,businessId,'expense.recorded','expense',expenseId,{amount:paisaToMoney(amount),category},actor);
  return {kind:'expense',message:'Expense recorded.',transactionId:txId,facts:{amount:paisaToMoney(amount),category}};
}

async function recordIncome(client:Queryable,businessId:string,intent:IntentOutput,key:string,actor:string):Promise<BusinessResult>{
  if(!intent.amount) throw new UserClarification('How much income did you receive?','AMOUNT_REQUIRED',intent);
  const amount=moneyToPaisa(intent.amount); if(!amount) throw new UserClarification('The amount must be greater than zero.','AMOUNT_REQUIRED',intent);
  const txId=await createTransaction(client,businessId,'income',amount,key); if(!txId)return {kind:'duplicate',message:'This message was already recorded.',facts:{},duplicate:true};
  const incomeId=id(); const category=(intent.category??'other').toLowerCase().slice(0,80); const description=(intent.description??category).slice(0,240);
  await client.query('INSERT INTO incomes(id,business_id,transaction_id,category,description,amount) VALUES($1,$2,$3,$4,$5,$6)',[incomeId,businessId,txId,category,description,paisaToMoney(amount)]);
  await postJournal(client,businessId,txId,'income',`Income: ${category}`,[{account:'cash',debit:amount},{account:'other_income',credit:amount}]);
  await audit(client,businessId,'income.recorded','income',incomeId,{amount:paisaToMoney(amount),category},actor);
  return {kind:'income',message:'Income recorded.',transactionId:txId,facts:{amount:paisaToMoney(amount),category}};
}

async function createParty(client:Queryable,businessId:string,name:string|undefined,type:'customer'|'supplier',actor:string):Promise<BusinessResult>{
  if(!name?.trim())throw new UserClarification(`What is the ${type} name?`,`${type.toUpperCase()}_NAME_REQUIRED`);
  const table=type==='customer'?'customers':'suppliers'; const partyId=id();
  try { await client.query(`INSERT INTO ${table}(id,business_id,name,normalized_name) VALUES($1,$2,$3,$4)`,[partyId,businessId,name.trim(),cleanName(name)]); }
  catch(error){if(isUniqueViolation(error))throw new UserClarification(`A ${type} called “${name}” already exists.`,`${type.toUpperCase()}_EXISTS`);throw error;}
  await audit(client,businessId,`${type}.created`,type,partyId,{},actor);
  return {kind:type,message:`${type==='customer'?'Customer':'Supplier'} added.`,facts:{name:name.trim()}};
}

async function partyBalance(client:Queryable,businessId:string,partyId:string,type:'customer'|'supplier'):Promise<bigint>{
  const column=type==='customer'?'customer_id':'supplier_id'; const account=type==='customer'?'accounts_receivable':'accounts_payable';
  const result=await client.query<{balance:string}>(`SELECT COALESCE(sum(${type==='customer'?'debit-credit':'credit-debit'}),0)::text AS balance FROM ledger_postings WHERE business_id=$1 AND ${column}=$2 AND account_code=$3`,[businessId,partyId,account]);
  return signedMoneyToPaisa(result.rows[0]?.balance??'0');
}

async function recordPartyPayment(client:Queryable,businessId:string,intent:IntentOutput,key:string,type:'customer'|'supplier',actor:string):Promise<BusinessResult>{
  if(!intent.amount)throw new UserClarification('How much was paid?','AMOUNT_REQUIRED',intent);
  const party=await resolveParty(client,businessId,type,type==='customer'?intent.customerName:intent.supplierName,true); const amount=moneyToPaisa(intent.amount);
  const outstanding=await partyBalance(client,businessId,party.id,type);
  if(outstanding<=0n)throw new UserClarification(`${party.name} has no outstanding ${type==='customer'?'customer':'supplier'} balance to settle. Please check the account.`, 'NO_OUTSTANDING_BALANCE',intent);
  if(amount>outstanding)throw new UserClarification(`The balance for ${party.name} is ${paisaToMoney(outstanding)}. The payment is larger than the balance. Please check it.`, 'PAYMENT_EXCEEDS_BALANCE',intent);
  const txId=await createTransaction(client,businessId,type==='customer'?'customer_payment':'supplier_payment',amount,key); if(!txId)return {kind:'duplicate',message:'This message was already recorded.',facts:{},duplicate:true};
  const paymentId=id(); const direction=type==='customer'?'received':'paid';
  await client.query('INSERT INTO payments(id,business_id,transaction_id,party_type,party_id,customer_id,supplier_id,amount,direction) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[paymentId,businessId,txId,type,party.id,type==='customer'?party.id:null,type==='supplier'?party.id:null,paisaToMoney(amount),direction]);
  const postings:Posting[]=type==='customer'?[{account:'cash',debit:amount},{account:'accounts_receivable',credit:amount,customerId:party.id}]:[{account:'accounts_payable',debit:amount,supplierId:party.id},{account:'cash',credit:amount}];
  await postJournal(client,businessId,txId,`${type}_payment`,`${type} payment: ${party.name}`,postings);
  await audit(client,businessId,`${type}.payment.recorded`,'payment',paymentId,{amount:paisaToMoney(amount),party:party.name},actor);
  return {kind:'payment',message:'Payment recorded.',transactionId:txId,facts:{amount:paisaToMoney(amount),party:party.name,balance:paisaToMoney(outstanding-amount),partyType:type}};
}

async function checkPartyBalance(client:Queryable,businessId:string,name:string|undefined,type:'customer'|'supplier'):Promise<BusinessResult>{
  const party=await resolveParty(client,businessId,type,name); const balance=await partyBalance(client,businessId,party.id,type);
  return {kind:'balance',message:'Balance checked.',facts:{party:party.name,partyType:type,balance:paisaToMoney(balance)}};
}

export async function generateReport(client:Queryable,businessId:string,period:'today'|'week'|'month'|'all'='today'):Promise<BusinessResult>{
  const range=await client.query<{start_at:string|null;end_at:string|null}>(
    `SELECT CASE $2 WHEN 'today' THEN date_trunc('day',now() AT TIME ZONE b.timezone) AT TIME ZONE b.timezone
       WHEN 'week' THEN date_trunc('week',now() AT TIME ZONE b.timezone) AT TIME ZONE b.timezone
       WHEN 'month' THEN date_trunc('month',now() AT TIME ZONE b.timezone) AT TIME ZONE b.timezone
       ELSE NULL END AS start_at,
       CASE WHEN $2='all' THEN NULL ELSE now() END AS end_at
     FROM businesses b WHERE b.id=$1`,[businessId,period]);
  const start=range.rows[0]?.start_at; const end=range.rows[0]?.end_at;
  const totals=await client.query<Record<string,string>>(
    `SELECT bt.transaction_type,COALESCE(sum(bt.amount),0)::text AS amount
     FROM business_transactions bt WHERE bt.business_id=$1 AND bt.status='posted'
       AND ($2::timestamptz IS NULL OR bt.created_at >= $2)
       AND ($3::timestamptz IS NULL OR bt.created_at < $3)
     GROUP BY bt.transaction_type`,[businessId,start??null,end??null]);
  const byType=Object.fromEntries(totals.rows.map((row)=>[row.transaction_type,moneyToPaisa(row.amount)]));
  const cogsResult=await client.query<{amount:string;complete:boolean}>(
    `SELECT COALESCE(sum(si.cost_snapshot),0)::text AS amount,
       COALESCE(bool_and(si.cost_snapshot IS NOT NULL),false) AS complete
     FROM sale_items si JOIN sales s ON s.business_id=si.business_id AND s.id=si.sale_id
       JOIN business_transactions bt ON bt.business_id=s.business_id AND bt.id=s.transaction_id
     WHERE si.business_id=$1 AND bt.status='posted' AND ($2::timestamptz IS NULL OR bt.created_at >= $2) AND ($3::timestamptz IS NULL OR bt.created_at < $3)`,[businessId,start??null,end??null]);
  const customerDues=await client.query<{amount:string}>('SELECT COALESCE(sum(balance),0)::text AS amount FROM customer_ledger WHERE business_id=$1',[businessId]);
  const supplierDues=await client.query<{amount:string}>('SELECT COALESCE(sum(balance),0)::text AS amount FROM supplier_ledger WHERE business_id=$1',[businessId]);
  const top=await client.query<{name:string;quantity:string;unit:string}>(
    `SELECT p.name,sum(si.base_quantity)::text AS quantity,p.unit FROM sale_items si JOIN sales s ON s.business_id=si.business_id AND s.id=si.sale_id
      JOIN business_transactions bt ON bt.business_id=s.business_id AND bt.id=s.transaction_id JOIN products p ON p.business_id=si.business_id AND p.id=si.product_id
     WHERE si.business_id=$1 AND bt.status='posted' AND ($2::timestamptz IS NULL OR bt.created_at >= $2) AND ($3::timestamptz IS NULL OR bt.created_at < $3)
     GROUP BY p.name,p.unit ORDER BY sum(si.base_quantity) DESC LIMIT 1`,[businessId,start??null,end??null]);
  const revenue=byType.sale??0n; const expense=byType.expense??0n; const income=byType.income??0n; const cogs=moneyToPaisa(cogsResult.rows[0]?.amount??'0');
  const grossProfit=revenue-cogs; const netProfit=grossProfit-expense+income;
  return {kind:'report',message:'Business summary.',facts:{period,sales:paisaToMoney(revenue),purchases:paisaToMoney(byType.purchase??0n),expenses:paisaToMoney(expense),otherIncome:paisaToMoney(income),collections:paisaToMoney(byType.customer_payment??0n),customerDues:paisaToMoney(signedMoneyToPaisa(customerDues.rows[0]?.amount??'0')),supplierDues:paisaToMoney(signedMoneyToPaisa(supplierDues.rows[0]?.amount??'0')),grossProfit:paisaToMoney(grossProfit),netProfit:paisaToMoney(netProfit),profitComplete:cogsResult.rows[0]?.complete??false,topProduct:top.rows[0]?`${top.rows[0].name} (${top.rows[0].quantity} ${top.rows[0].unit})`:null}};
}

export async function reverseTransaction(businessId:string,transactionId:string,reason:string,actorType='dashboard'):Promise<BusinessResult>{
  return withTransaction(async(client)=>{
    const original=await client.query<{id:string;transaction_type:string;status:string;amount:string}>(
      'SELECT id,transaction_type,status,amount::text FROM business_transactions WHERE business_id=$1 AND id=$2 FOR UPDATE',[businessId,transactionId]);
    const row=original.rows[0];
    if(!row)throw new UserClarification('I could not find that transaction.','TRANSACTION_NOT_FOUND');
    if(row.status==='reversed')throw new UserClarification('That transaction has already been reversed.','ALREADY_REVERSED');
    const newId=await createTransaction(client,businessId,'reversal',moneyToPaisa(row.amount),`reverse:${transactionId}`);
    if(!newId)throw new UserClarification('A reversal for this transaction already exists.','ALREADY_REVERSED');
    const movements=await client.query<{product_id:string;quantity_delta:string;unit:string;name:string}>(
      `SELECT sm.product_id,sm.quantity_delta::text,sm.unit,p.name FROM stock_movements sm JOIN products p ON p.business_id=sm.business_id AND p.id=sm.product_id
       WHERE sm.business_id=$1 AND sm.transaction_id=$2 ORDER BY sm.product_id FOR UPDATE OF sm`,[businessId,transactionId]);
    for(const movement of movements.rows){
      const balance=await client.query<{quantity:string}>('SELECT quantity::text FROM inventory WHERE business_id=$1 AND product_id=$2 FOR UPDATE',[businessId,movement.product_id]);
      const changeMilli=-signedQuantityToMilli(movement.quantity_delta); const afterMilli=signedQuantityToMilli(balance.rows[0]?.quantity??'0')+changeMilli;
      const business=await client.query<{allow_negative_stock:boolean}>('SELECT allow_negative_stock FROM businesses WHERE id=$1',[businessId]);
      if(afterMilli<0n&&!business.rows[0]?.allow_negative_stock)throw new UserClarification(`Reversing this transaction would make ${movement.name} stock negative. Adjust stock first.`, 'REVERSAL_INSUFFICIENT_STOCK');
      await client.query('UPDATE inventory SET quantity=$1,updated_at=now() WHERE business_id=$2 AND product_id=$3',[milliToQuantity(afterMilli),businessId,movement.product_id]);
      await client.query('INSERT INTO stock_movements(id,business_id,product_id,transaction_id,movement_type,quantity_delta,unit,note) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id(),businessId,movement.product_id,newId,'reversal',milliToQuantity(changeMilli),movement.unit,`Reversal of ${transactionId}`]);
    }
    const journals=await client.query<{id:string;description:string}>(
      'SELECT id,description FROM journal_entries WHERE business_id=$1 AND transaction_id=$2 ORDER BY created_at',[businessId,transactionId]);
    for(const journal of journals.rows){
      const postings=await client.query<{account_code:string;debit:string;credit:string;customer_id:string|null;supplier_id:string|null}>(
        'SELECT account_code,debit::text,credit::text,customer_id,supplier_id FROM ledger_postings WHERE business_id=$1 AND journal_entry_id=$2',[businessId,journal.id]);
      const reversed:Posting[]=postings.rows.map((p)=>({account:p.account_code,debit:moneyToPaisa(p.credit),credit:moneyToPaisa(p.debit),customerId:p.customer_id??undefined,supplierId:p.supplier_id??undefined}));
      await postJournal(client,businessId,newId,'reversal',`Reversal: ${journal.description}`,reversed,journal.id);
    }
    await client.query("UPDATE business_transactions SET status='reversed' WHERE business_id=$1 AND id=$2",[businessId,transactionId]);
    await audit(client,businessId,'transaction.reversed','transaction',transactionId,{reversalTransactionId:newId,reason:reason.slice(0,240)},actorType);
    return {kind:'reversal',message:'Transaction reversed. Original history remains in the audit trail.',transactionId:newId,facts:{originalTransactionId:transactionId,reason:reason.slice(0,240)}};
  });
}

export async function findLatestReversibleTransaction(businessId:string):Promise<{id:string;transaction_type:string;amount:string}|undefined>{
  const result=await db().query<{id:string;transaction_type:string;amount:string}>(
    `SELECT id,transaction_type,amount::text FROM business_transactions
     WHERE business_id=$1 AND status='posted' AND transaction_type<>'reversal'
     ORDER BY created_at DESC,id DESC LIMIT 1`,[businessId]);
  return result.rows[0];
}

function isUniqueViolation(error: unknown): boolean { return Boolean(error && typeof error === 'object' && 'code' in error && (error as {code:string}).code==='23505'); }
