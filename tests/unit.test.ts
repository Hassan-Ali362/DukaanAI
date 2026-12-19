import test from 'node:test';
import assert from 'node:assert/strict';
import { moneyToPaisa,paisaToMoney,quantityToMilli,milliToQuantity,lineTotalPaisa,moneyText,signedMoneyToPaisa } from '../src/money.ts';
import { IntentInterpreter,validateIntent,mockInterpret } from '../src/ai/intent.ts';
import { normalizeLanguage,detectTextLanguage,canTranscribe,responseMode,validateDetectedLanguage } from '../src/language.ts';
import { parseMetaWebhook,verifyMetaSignature,verifyWebhookToken } from '../src/whatsapp.ts';
import { createHmac } from 'node:crypto';
import { dashboardCanWrite,dashboardRoleFromToken } from '../src/auth.ts';
import { dashboardOperationSchema } from '../src/dashboard.ts';
import { MetaCloudWhatsAppProvider } from '../src/providers.ts';
import { speechResultFailure } from '../src/worker.ts';

test('money is represented as exact paisa and rounds only at line totals',()=>{
  assert.equal(moneyToPaisa('1800.05'),180005n);
  assert.equal(paisaToMoney(moneyToPaisa('000'.replace(/^0+/,'0'))),'0.00');
  assert.equal(lineTotalPaisa(moneyToPaisa('180.00'),quantityToMilli('10')) ,180000n);
  assert.equal(lineTotalPaisa(moneyToPaisa('0.01'),quantityToMilli('0.5')),1n);
  assert.equal(moneyText(123456789012345n),'PKR 1,234,567,890,123.45');
  assert.equal(signedMoneyToPaisa('-10.50'),-1050n);
  assert.throws(()=>moneyToPaisa('-0.01'));
  assert.throws(()=>moneyToPaisa('10.001'));
  assert.throws(()=>quantityToMilli('1.0001'));
});

test('dashboard credentials distinguish owner, read-only viewer and invalid tokens',()=>{
  assert.equal(dashboardRoleFromToken('owner-secret','owner-secret','viewer-secret'),'owner');
  assert.equal(dashboardRoleFromToken('viewer-secret','owner-secret','viewer-secret'),'viewer');
  assert.equal(dashboardRoleFromToken('viewer-secret','owner-secret'),undefined);
  assert.equal(dashboardRoleFromToken('wrong','owner-secret','viewer-secret'),undefined);
  assert.equal(dashboardCanWrite('owner'),true);
  assert.equal(dashboardCanWrite('viewer'),false);
  assert.equal(dashboardCanWrite(undefined),false);
});

test('dashboard operation input is constrained before business processing',()=>{
  assert.deepEqual(dashboardOperationSchema.parse({intent:'RECORD_EXPENSE',amount:4500,category:'utilities'}),{intent:'RECORD_EXPENSE',amount:4500,category:'utilities'});
  assert.throws(()=>dashboardOperationSchema.parse({intent:'RECORD_SALE',quantity:-1,sql:'select 1'}));
  assert.throws(()=>dashboardOperationSchema.parse({intent:'RECORD_PURCHASE',unitPrice:0}));
  assert.throws(()=>dashboardOperationSchema.parse({intent:'REMOVE_STOCK',unit:'box'}));
  assert.throws(()=>dashboardOperationSchema.parse({intent:'RECORD_SALE',quantity:1}));
  assert.throws(()=>dashboardOperationSchema.parse({intent:'RECORD_PURCHASE',productName:'sugar',quantity:1,unitPrice:12}));
  assert.throws(()=>dashboardOperationSchema.parse({intent:'RECORD_CUSTOMER_PAYMENT',amount:100}));
});

test('intent schema rejects unsafe or malformed structured output',()=>{
  assert.throws(()=>validateIntent({intent:'RECORD_SALE',language:'ur',quantity:-1,confidence:.99,missingFields:[],requiresConfirmation:false}));
  assert.throws(()=>validateIntent({intent:'RECORD_SALE',language:'ur',quantity:1,confidence:1,missingFields:[],requiresConfirmation:false,sql:'DROP TABLE products'}));
  assert.throws(()=>validateIntent({intent:'RECORD_SALE',language:'ur',quantity:1,unit:'box',confidence:1,missingFields:[],requiresConfirmation:false}));
});

test('Roman Urdu sale is normalized to a structured, non-executable intent',()=>{
  const intent=mockInterpret('Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai.','ur-Latn');
  assert.equal(intent.intent,'RECORD_SALE');
  assert.equal(intent.productName,'cheeni');
  assert.equal(intent.quantity,10);
  assert.equal(intent.unit,'kg');
  assert.equal(intent.unitPrice,180);
  assert.equal(intent.paymentType,undefined);
  assert.deepEqual(intent.missingFields,[]);
  assert.equal(intent.confidence,.88);
});

test('curated assignment sale phrases normalize across the eight demo languages',()=>{
  const samples:Array<[string,string]>=[
    ['ur','آج 10 کلو چینی 180 روپے فی کلو کے حساب سے بیچی ہے۔'],
    ['ur-Latn','Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai.'],
    ['pa','اج 10 کلو چینی 180 روپے فی کلو دے حساب نال وِچی اے۔'],
    ['ps','نن مې 10 کیلو بوره په یو کیلو 180 روپۍ خرڅه کړه.'],
    ['sd','اڄ مون 10 ڪلو کنڊ 180 رپيا في ڪلو جي حساب سان وڪڻي.'],
    ['skr','اڄ 10 کلو چینی 180 روپئے فی کلو دے حساب نال ویچی۔'],
    ['bal','Man emroz 10 kilo shakk, har kilo 180 rupya, forokht kanag.'],
    ['hi','आज 10 किलो चीनी 180 रुपये प्रति किलो के हिसाब से बेची है۔']
  ];
  for(const [language,text] of samples){
    const intent=mockInterpret(text,'unknown');
    assert.equal(intent.intent,'RECORD_SALE',language);
    assert.equal(intent.language,language,language);
    assert.equal(intent.productName,'cheeni',language);
    assert.equal(intent.quantity,10,language);
    assert.equal(intent.unit,'kg',language);
    assert.equal(intent.unitPrice,180,language);
    assert.deepEqual(intent.missingFields,[],language);
  }
  const urduDigits=mockInterpret('آج ۱۰ کلو چینی ۱۸۰ روپے فی کلو کے حساب سے بیچی ہے۔','unknown');
  assert.equal(urduDigits.intent,'RECORD_SALE');
  assert.equal(urduDigits.quantity,10);
  assert.equal(urduDigits.unitPrice,180);
});

test('credit sale with items keeps the customer balance and item price separate',()=>{
  const intent=mockInterpret('Ali ko 5 kilo chawal udhaar di 200 rupay kilo','ur-Latn');
  assert.equal(intent.intent,'RECORD_SALE');
  assert.equal(intent.productName,'chawal');
  assert.equal(intent.quantity,5);
  assert.equal(intent.unitPrice,200);
  assert.equal(intent.paymentType,'credit');
  assert.equal(intent.customerName,'Ali');
  assert.deepEqual(intent.missingFields,[]);
});

test('Punjabi Gurmukhi and Pashto lexicons cover sale, purchase, account payment, expenses and stock',()=>{
  const punjabiSale=mockInterpret('ਅੱਜ ਦਸ ਕਿਲੋ ਖੰਡ 180 ਰੁਪਏ ਕਿਲੋ ਵੇਚੀ','unknown');
  assert.equal(punjabiSale.intent,'RECORD_SALE');
  assert.equal(punjabiSale.language,'pa');
  assert.equal(punjabiSale.quantity,10);
  assert.equal(punjabiSale.unitPrice,180);
  assert.equal(punjabiSale.productName,'cheeni');
  const punjabiPurchase=mockInterpret('5 ਕਿਲੋ ਖੰਡ ਖਰੀਦੀ 100 ਰੁਪਏ ਕਿਲੋ ਨਕਦ','unknown');
  assert.equal(punjabiPurchase.intent,'RECORD_PURCHASE');
  assert.equal(punjabiPurchase.paymentType,'cash');
  const punjabiPayment=mockInterpret('ਅਲੀ ਨੇ 500 ਰੁਪਏ ਜਮ੍ਹਾਂ ਕਰਵਾਏ','unknown');
  assert.equal(punjabiPayment.intent,'RECORD_CUSTOMER_PAYMENT');
  assert.equal(punjabiPayment.amount,500);
  assert.equal(punjabiPayment.customerName,'ਅਲੀ');
  const punjabiExpense=mockInterpret('ਬਿਜਲੀ ਦਾ ਬਿੱਲ 4500 ਰੁਪਏ ਦਿੱਤਾ','unknown');
  assert.equal(punjabiExpense.intent,'RECORD_EXPENSE');
  assert.equal(punjabiExpense.amount,4500);
  const punjabiStock=mockInterpret('ਦਸ ਕਿਲੋ ਖੰਡ ਜੋੜੋ','unknown');
  assert.equal(punjabiStock.intent,'ADD_STOCK');
  assert.equal(punjabiStock.quantity,10);

  const pashtoSale=mockInterpret('ما پنځه کیلو بوره په یو کیلو 180 روپۍ خرڅه کړه','unknown');
  assert.equal(pashtoSale.intent,'RECORD_SALE');
  assert.equal(pashtoSale.language,'ps');
  assert.equal(pashtoSale.quantity,5);
  assert.equal(pashtoSale.unitPrice,180);
  const pashtoPurchase=mockInterpret('پنځه کیلو بوره واخیست 120 روپۍ کیلو پور','unknown');
  assert.equal(pashtoPurchase.intent,'RECORD_PURCHASE');
  assert.equal(pashtoPurchase.paymentType,'credit');
  const pashtoExpense=mockInterpret('د برېښنا بل 4500 روپۍ ورکړل','unknown');
  assert.equal(pashtoExpense.intent,'RECORD_EXPENSE');
  assert.equal(pashtoExpense.amount,4500);
  const pashtoStock=mockInterpret('لس کیلو بوره زیات کړه','unknown');
  assert.equal(pashtoStock.intent,'ADD_STOCK');
  assert.equal(pashtoStock.quantity,10);
  const pashtoPayment=mockInterpret('علي ته 500 روپۍ ورکړل','unknown');
  assert.equal(pashtoPayment.intent,'RECORD_CUSTOMER_PAYMENT');
  assert.equal(pashtoPayment.amount,500);
  assert.equal(pashtoPayment.customerName,'علي');
});

test('Sindhi, Saraiki and Balochi lexicons recognize their sample sale and common verbs',()=>{
  const samples:Array<[string,string]>=[
    ['sd','اڄ مون 10 ڪلو کنڊ 180 رپيا في ڪلو جي حساب سان وڪڻي.'],
    ['skr','اڄ 10 کلو چینی 180 روپئے فی کلو دے حساب نال ویچی۔'],
    ['bal','Man emroz 10 kilo shakk, har kilo 180 rupya, forokht kanag.']
  ];
  for(const [language,text] of samples){
    const result=mockInterpret(text,'unknown');
    assert.equal(result.intent,'RECORD_SALE',language);
    assert.equal(result.language,language,language);
    assert.equal(result.productName,'cheeni',language);
    assert.equal(result.quantity,10,language);
    assert.equal(result.unitPrice,180,language);
  }
  assert.equal(mockInterpret('10 ڪلو کنڊ شامل ڪريو','unknown').intent,'ADD_STOCK');
  assert.equal(mockInterpret('10 کلو چینی شامل کرو','unknown').intent,'ADD_STOCK');
  assert.equal(mockInterpret('10 kilo shakk add kanag','unknown').intent,'ADD_STOCK');
});

test('daily sales questions are reports, never incomplete sale entries',()=>{
  const result=mockInterpret('aaj ki sale kitni hui','ur-Latn');
  assert.equal(result.intent,'GENERATE_REPORT');
  assert.equal(result.reportPeriod,'today');
});

test('LLM fallback runs only when deterministic rules have low confidence',async()=>{
  let calls=0;
  const interpreter=new IntentInterpreter({provider:'openai-compatible',requestStructuredOutput:async(prompt)=>{
    calls+=1;
    assert.match(prompt,/Transcript JSON/);
    return {intent:'RECORD_EXPENSE',language:'ur-Latn',amount:4500,category:'utilities',confidence:.91,missingFields:[],requiresConfirmation:false};
  }});
  const known=await interpreter.interpret('Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai.','ur-Latn');
  assert.equal(known.intent,'RECORD_SALE');
  assert.equal(calls,0);
  const unknown=await interpreter.interpret('please do the usual thing','en');
  assert.equal(unknown.intent,'RECORD_EXPENSE');
  assert.equal(calls,1);
});

test('mock interpreter asks for missing financial or account information',()=>{
  const incomplete=mockInterpret('Aaj cheeni bech di.','ur-Latn');
  assert.equal(incomplete.intent,'RECORD_SALE');
  assert.ok(incomplete.requiresConfirmation);
  assert.ok(incomplete.missingFields.includes('quantity'));
  assert.ok(incomplete.missingFields.includes('unitPrice'));
  const purchase=mockInterpret('Dukaan se 5 kilo cheeni 140 rupay kilo ke hisaab se khareedi.','ur-Latn');
  assert.ok(purchase.missingFields.includes('paymentType'));
  const pendingSale=mockInterpret('10 kilo 180 rupay kilo','ur-Latn',{intent:'RECORD_SALE',productName:'cheeni',confidence:.88,missingFields:['quantity','unitPrice'],requiresConfirmation:true});
  assert.equal(pendingSale.intent,'RECORD_SALE');
  assert.equal(pendingSale.quantity,10);
  assert.equal(pendingSale.unitPrice,180);
  const ambiguous=mockInterpret('Ali ko paise de diye.','ur-Latn');
  assert.equal(ambiguous.intent,'CLARIFICATION_REQUIRED');
  assert.ok(ambiguous.missingFields.includes('partyType'));
});

test('language normalization keeps provider coverage and voice fallback explicit',()=>{
  assert.equal(normalizeLanguage('Roman Urdu'),'ur-Latn');
  assert.equal(detectTextLanguage('Aaj 5 kilo cheeni add kar do.','auto'),'ur-Latn');
  assert.equal(detectTextLanguage('آج فروخت درج کریں','auto'),'ur');
  assert.equal(detectTextLanguage('आज बिक्री हुई','auto'),'hi');
  assert.equal(canTranscribe('pa','openai-compatible'),true);
  assert.equal(canTranscribe('en','openai-compatible'),true);
  assert.equal(canTranscribe('skr','openai-compatible'),false);
  assert.equal(canTranscribe('pa','openai-compatible','unverified-model'),false);
  assert.equal(canTranscribe('pa','openai-compatible','whisper-1','https://speech.example/v1'),false);
  assert.equal(responseMode('ur',new Set(['ur','hi'])),'voice');
  assert.equal(responseMode('ps',new Set(['ur','hi'])),'text-fallback');
  assert.equal(validateDetectedLanguage('Punjabi','openai-compatible','whisper-1','https://api.openai.com/v1'),'pa');
  assert.throws(()=>validateDetectedLanguage('Saraiki','openai-compatible','whisper-1','https://api.openai.com/v1'),/no verified coverage for skr/);
  assert.throws(()=>validateDetectedLanguage('an unknown language','openai-compatible','whisper-1','https://api.openai.com/v1'),/without verified coverage/);
});

test('Meta webhook verification uses the raw body and rejects unknown phone IDs',()=>{
  const raw=Buffer.from('{"entry":[]}');
  const signature=`sha256=${createHmac('sha256','test-signature-secret').update(raw).digest('hex')}`;
  assert.equal(verifyMetaSignature(raw,signature),true);
  assert.equal(verifyMetaSignature(raw,'sha256=00'),false);
  assert.equal(verifyWebhookToken('subscribe','tests-webhook-token','abc123'),'abc123');
  assert.equal(verifyWebhookToken('subscribe','wrong','abc123'),undefined);
  const payload={entry:[{changes:[{value:{metadata:{phone_number_id:'known'},messages:[{id:'m-1',from:'923001234567',type:'text',text:{body:'hello'}}]}}]}]};
  assert.equal(parseMetaWebhook(payload,(id)=>id==='known'?'shop-a':undefined).length,1);
  assert.equal(parseMetaWebhook(payload,()=>undefined).length,0);
});

test('Meta audio reply uploads media, then sends the text and audio messages',async()=>{
  const calls:Array<{url:string;method:string;body:BodyInit|null|undefined}> = [];
  let messageCount=0;
  const fetcher:typeof fetch=async(input,init)=>{
    const url=String(input);const method=init?.method??'GET';calls.push({url,method,body:init?.body});
    if(url.endsWith('/media'))return Response.json({id:'media-123'});
    if(url.endsWith('/messages'))return Response.json({messages:[{id:`wamid.test-${++messageCount}`} ]});
    throw new Error(`Unexpected mock Meta URL: ${url}`);
  };
  const provider=new MetaCloudWhatsAppProvider({accessToken:'test-token',phoneNumberId:'phone-123',apiVersion:'v99.0',fetcher});
  const sent=await provider.send({to:'923001234567',text:'Sale recorded.',audio:new Uint8Array([1,2,3]),audioMimeType:'audio/mpeg',language:'ur'});
  assert.equal(sent.providerMessageId,'wamid.test-1');
  assert.deepEqual(calls.map(call=>new URL(call.url).pathname),[
    '/v99.0/phone-123/media','/v99.0/phone-123/messages','/v99.0/phone-123/messages'
  ]);
  assert.equal(calls[0]?.method,'POST');
  assert.ok(calls[0]?.body instanceof FormData);
  const textPayload=JSON.parse(String(calls[1]?.body)) as {type:string;text:{body:string}};
  const audioPayload=JSON.parse(String(calls[2]?.body)) as {type:string;audio:{id:string}};
  assert.equal(textPayload.type,'text');
  assert.equal(textPayload.text.body,'Sale recorded.');
  assert.equal(audioPayload.type,'audio');
  assert.equal(audioPayload.audio.id,'media-123');
});

test('speech pipeline rejects empty, unknown-language and low-confidence transcripts before interpretation',()=>{
  assert.equal(speechResultFailure({text:'   ',language:'ur'}),'empty');
  assert.equal(speechResultFailure({text:'random words',language:'unknown'}),'unknown-language');
  assert.equal(speechResultFailure({text:'Aaj sale',language:'ur-Latn',confidence:.4}),'low-confidence');
  assert.equal(speechResultFailure({text:'Aaj sale',language:'ur-Latn',confidence:.8}),undefined);
});
