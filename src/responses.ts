import { config } from './config.ts';
import type { BusinessResult, } from './business.ts';
import type { Language } from './types.ts';
import type { IntentOutput, UserClarification } from './types.ts';

function fact(result: BusinessResult, key: string): string { return String(result.facts[key] ?? ''); }

function english(result: BusinessResult): string {
  const f=result.facts;
  switch(result.kind){
    case 'sale': return `Sale recorded: ${fact(result,'products')}. Total ${fact(result,'amount')} PKR. Payment: ${fact(result,'paymentType')}. Stock now: ${fact(result,'stock')}.${f.lowStock?` Low stock: ${fact(result,'lowStock')}.`:''}`;
    case 'purchase': return `Purchase recorded: ${fact(result,'products')}. Total ${fact(result,'amount')} PKR.${f.supplier?` Supplier: ${fact(result,'supplier')}.`:''}`;
    case 'expense': return `Expense recorded: ${fact(result,'amount')} PKR for ${fact(result,'category')}.`;
    case 'income': return `Income recorded: ${fact(result,'amount')} PKR.`;
    case 'payment': return `${fact(result,'partyType')==='customer'?'Customer payment':'Supplier payment'} recorded: ${fact(result,'amount')} PKR from/to ${fact(result,'party')}. Remaining balance: ${fact(result,'balance')} PKR.`;
    case 'balance': return `${fact(result,'party')} balance: ${fact(result,'balance')} PKR.`;
    case 'stock': return `${fact(result,'product')}: ${fact(result,'quantity')} ${fact(result,'unit')} in stock.${f.low?' Stock is below the minimum level.':''}`;
    case 'stock_added': return `Added ${fact(result,'added')} ${fact(result,'inputUnit')} ${fact(result,'product')}. New stock: ${fact(result,'quantity')} ${fact(result,'unit')}.`;
    case 'stock_removed': return `Removed ${fact(result,'removed')} ${fact(result,'inputUnit')} ${fact(result,'product')}. Stock now: ${fact(result,'quantity')} ${fact(result,'unit')}.${f.loss?` Stock loss: ${fact(result,'loss')} PKR.`:''}`;
    case 'product': return `${f.updated?`${fact(result,'product')} updated (${fact(result,'updated')}).`:`${fact(result,'product')} added. Unit: ${fact(result,'unit')}.`}`;
    case 'report': return `${fact(result,'period')} summary: sales ${fact(result,'sales')} PKR; purchases ${fact(result,'purchases')} PKR; expenses ${fact(result,'expenses')} PKR; collections ${fact(result,'collections')} PKR; customer dues ${fact(result,'customerDues')} PKR; supplier dues ${fact(result,'supplierDues')} PKR. ${f.profitComplete?'Gross profit after known product costs':'Profit is incomplete because some product costs are missing'}: ${fact(result,'grossProfit')} PKR; net profit after expenses and other income: ${fact(result,'netProfit')} PKR.${f.topProduct?` Top seller: ${fact(result,'topProduct')}.`:''}`;
    case 'duplicate': return 'This message was already recorded. No duplicate transaction was created.';
    default: return result.message;
  }
}

function template(language: Language, result: BusinessResult): string | undefined {
  const products=fact(result,'products'), amount=fact(result,'amount'), stock=fact(result,'stock');
  if(language==='ur-Latn'){
    switch(result.kind){
      case 'sale': return `${products} ki sale record ho gayi. Kul raqam ${amount} rupay hai. Naya stock: ${stock}.${result.facts.lowStock?` Stock kam reh gaya hai: ${fact(result,'lowStock')}.`:''}`;
      case 'purchase': return `${products} ki purchase ${amount} rupay mein record ho gayi.`;
      case 'expense': return `${fact(result,'category')} ka ${amount} rupay kharcha record ho gaya.`;
      case 'income': return `${amount} rupay ki aamdani record ho gayi.`;
      case 'payment': return `${fact(result,'party')} ki ${amount} rupay payment record ho gayi. Baqi raqam ${fact(result,'balance')} rupay hai.`;
      case 'balance': return `${fact(result,'party')} ke ${fact(result,'balance')} rupay baqi hain.`;
      case 'stock': return `${fact(result,'product')} ka stock ${fact(result,'quantity')} ${fact(result,'unit')} hai.${result.facts.low?' Stock kam hai.':''}`;
      case 'stock_added': return `${fact(result,'product')} mein ${fact(result,'added')} ${fact(result,'inputUnit')} izafa kiye. Naya stock ${fact(result,'quantity')} ${fact(result,'unit')} hai.`;
      case 'stock_removed': return `${fact(result,'product')} se ${fact(result,'removed')} ${fact(result,'inputUnit')} stock kam kiya. Ab ${fact(result,'quantity')} ${fact(result,'unit')} baqi hai.`;
      case 'product': return result.facts.updated?`${fact(result,'product')} ki maloomat update ho gayi.`:`${fact(result,'product')} product list mein add ho gaya.`;
      case 'report': return `Aaj ka hisaab: sale ${fact(result,'sales')} rupay, khareed ${fact(result,'purchases')} rupay, kharchay ${fact(result,'expenses')} rupay, customer dues ${fact(result,'customerDues')} rupay, supplier dues ${fact(result,'supplierDues')} rupay. ${result.facts.profitComplete?'Maal ki lagat ke baad gross munafa':'Kuch products ki cost maloom nahi'} ${fact(result,'grossProfit')} rupay hai; expenses aur other income ke baad net ${fact(result,'netProfit')} rupay hai.`;
      case 'duplicate': return 'Yeh paigham pehle record ho chuka hai. Dobara entry nahi bani.';
    }
  }
  if(language==='ur'){
    switch(result.kind){
      case 'sale': return `${products} کی فروخت درج ہو گئی۔ کل رقم ${amount} روپے ہے۔ نیا اسٹاک: ${stock}۔${result.facts.lowStock?` اسٹاک کم ہے: ${fact(result,'lowStock')}۔`:''}`;
      case 'purchase': return `${products} کی خریداری ${amount} روپے میں درج ہو گئی۔`;
      case 'expense': return `${fact(result,'category')} کا ${amount} روپے خرچ درج ہو گیا۔`;
      case 'income': return `${amount} روپے کی آمدنی درج ہو گئی۔`;
      case 'payment': return `${fact(result,'party')} کی ${amount} روپے ادائیگی درج ہو گئی۔ باقی رقم ${fact(result,'balance')} روپے ہے۔`;
      case 'balance': return `${fact(result,'party')} کے ${fact(result,'balance')} روپے باقی ہیں۔`;
      case 'stock': return `${fact(result,'product')} کا اسٹاک ${fact(result,'quantity')} ${fact(result,'unit')} ہے۔${result.facts.low?' اسٹاک کم ہے۔':''}`;
      case 'stock_added': return `${fact(result,'product')} میں ${fact(result,'added')} ${fact(result,'inputUnit')} شامل کیے۔ نیا اسٹاک ${fact(result,'quantity')} ${fact(result,'unit')} ہے۔`;
      case 'stock_removed': return `${fact(result,'product')} سے ${fact(result,'removed')} ${fact(result,'inputUnit')} اسٹاک کم کیا۔ اب ${fact(result,'quantity')} ${fact(result,'unit')} باقی ہے۔`;
      case 'product': return result.facts.updated?`${fact(result,'product')} کی معلومات تبدیل ہو گئیں۔`:`${fact(result,'product')} فہرست میں شامل ہو گیا۔`;
      case 'report': return `آج کا حساب: فروخت ${fact(result,'sales')} روپے، خریداری ${fact(result,'purchases')} روپے، اخراجات ${fact(result,'expenses')} روپے، گاہکوں کے بقایا ${fact(result,'customerDues')} روپے، سپلائر کے بقایا ${fact(result,'supplierDues')} روپے۔ ${result.facts.profitComplete?'لاگت کے بعد مجموعی منافع':'کچھ اشیا کی لاگت موجود نہیں'} ${fact(result,'grossProfit')} روپے، اخراجات اور دوسری آمدنی کے بعد خالص منافع ${fact(result,'netProfit')} روپے ہے۔`;
      case 'duplicate': return 'یہ پیغام پہلے درج ہو چکا ہے۔ دوبارہ اندراج نہیں ہوا۔';
    }
  }
  return undefined;
}

export async function renderResponse(result: BusinessResult, language: Language): Promise<string> {
  const exact=template(language,result);
  if(exact)return exact;
  if(config.LLM_PROVIDER==='openai-compatible'){
    try{
      const source=english(result);
      const response=await fetch(`${config.LLM_BASE_URL.replace(/\/$/,'')}/chat/completions`,{
        method:'POST',headers:{Authorization:`Bearer ${config.LLM_API_KEY}`,'Content-Type':'application/json'},
        body:JSON.stringify({model:config.LLM_MODEL,temperature:0,response_format:{type:'json_object'},messages:[
          {role:'system',content:'Translate the supplied short business reply into the requested language. Preserve every number, product name, and amount exactly. Return JSON with one string field: message.'},
          {role:'user',content:JSON.stringify({language,reply:source})}
        ]}),signal:AbortSignal.timeout(15_000)
      });
      if(response.ok){
        const data=await response.json() as {choices?:Array<{message?:{content?:string}}>};
        const parsed=JSON.parse(data.choices?.[0]?.message?.content??'{}') as {message?:string};
        if(parsed.message && numbers(parsed.message).join('|')===numbers(source).join('|'))return parsed.message;
      }
    }catch(error){console.error(JSON.stringify({level:'warn',event:'response_localization_failed',errorType:error instanceof Error?error.name:'UnknownError'}));}
  }
  return `I can’t send this reply reliably in ${language}. ${english(result)}`;
}

export async function renderClarification(error: UserClarification, language: Language, intent?: Partial<IntentOutput>): Promise<string> {
  const quote=error.message.match(/[“"]([^”"]+)[”"]/u)?.[1];
  if(language==='ur-Latn'){
    const messages:Record<string,string>={
      PRICE_REQUIRED:`${quote??intent?.productName??'Is product'} ka rate kya hai?`,
      AMOUNT_REQUIRED:'Kitni raqam?',
      QUANTITY_REQUIRED:'Kitni quantity?',
      PRODUCT_REQUIRED:'Kis product ki baat kar rahe hain?',
      PRODUCT_NOT_FOUND:`${quote??intent?.productName??'Yeh product'} list mein nahi. Pehle product add kar dein.`,
      PRODUCT_AMBIGUOUS:`${quote??intent?.productName??'Is naam'} ke kai products hain. Exact naam bata dein.`,
      CUSTOMER_AMBIGUOUS:`${quote??intent?.customerName??'Is naam'} ke kai customer hain. Poora naam bata dein.`,
      SUPPLIER_AMBIGUOUS:`${quote??intent?.supplierName??'Is naam'} ke kai supplier hain. Poora naam bata dein.`,
      INSUFFICIENT_STOCK:error.message,
      UNIT_REQUIRED:'Kis unit mein? Misal ke taur par kg, liter, piece ya packet.',
      PAID_AMOUNT_REQUIRED:'Abhi kitni raqam di ya mili?',
      PAYMENT_TYPE_REQUIRED:'Yeh khareed cash mein ki ya udhaar par?',
      LOW_CONFIDENCE:'Mujhe poora yaqeen nahi hua. Meherbani karke zaroori tafseel dobara bata dein.',
      INTENT_CLARIFICATION:'Thori si wazahat kar dein taa ke main sahi entry kar sakun.',
      UNKNOWN_INTENT:'Main samajh nahi saka. Stock, sale, khareed, payment ya hisaab ke baare mein pooch sakte hain.'
    };
    return messages[error.code]??error.message;
  }
  if(language==='ur'){
    const messages:Record<string,string>={
      PRICE_REQUIRED:`${quote??intent?.productName??'اس چیز'} کا ریٹ کیا ہے؟`,
      AMOUNT_REQUIRED:'کتنی رقم؟',QUANTITY_REQUIRED:'کتنی مقدار؟',PRODUCT_REQUIRED:'کون سی چیز؟',
      PRODUCT_NOT_FOUND:`${quote??intent?.productName??'یہ چیز'} فہرست میں نہیں۔ پہلے اسے شامل کریں۔`,
      CUSTOMER_AMBIGUOUS:`${quote??intent?.customerName??'اس نام'} کے کئی گاہک ہیں۔ پورا نام بتائیں۔`,
      SUPPLIER_AMBIGUOUS:`${quote??intent?.supplierName??'اس نام'} کے کئی سپلائر ہیں۔ پورا نام بتائیں۔`,
      UNIT_REQUIRED:'کون سا پیمانہ؟ مثلاً کلو، لیٹر، عدد یا پیکٹ۔',
      PAID_AMOUNT_REQUIRED:'ابھی کتنی رقم دی یا ملی؟',
      PAYMENT_TYPE_REQUIRED:'یہ خریداری نقد ادا کی یا ادھار پر لی؟',
      LOW_CONFIDENCE:'مجھے پوری بات سمجھ نہیں آئی۔ ضروری تفصیل دوبارہ بتا دیں۔'
    };
    return messages[error.code]??error.message;
  }
  const fake:BusinessResult={kind:'clarification',message:error.message,facts:{}};
  return renderResponse(fake,language);
}

function numbers(value:string):string[]{return value.match(/\d+(?:\.\d+)?/g)??[];}
