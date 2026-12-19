import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { config } from './config.ts';
import { lineTotalPaisa,moneyToPaisa,paisaToMoney,quantityToMilli } from './money.ts';
import { db, withTransaction } from './db.ts';
import { executeIntent,findLatestReversibleTransaction,reverseTransaction } from './business.ts';
import { IntentInterpreter } from './ai/intent.ts';
import { normalizeLanguage,detectTextLanguage } from './language.ts';
import { renderClarification, renderResponse } from './responses.ts';
import { createSpeechProvider, createTtsProvider, createWhatsAppProvider } from './providers.ts';
import type { IncomingMessage, IntentOutput, Language, SpeechResult } from './types.ts';
import { UserClarification } from './types.ts';

const interpreter=new IntentInterpreter();
const whatsapp=createWhatsAppProvider();
const speech=createSpeechProvider();
const tts=createTtsProvider();
const audioLimit=config.MAX_AUDIO_BYTES;
let busy=false;

export function speechResultFailure(result:SpeechResult):'empty'|'low-confidence'|'unknown-language'|undefined{
  if(!result.text.trim())return 'empty';
  if(result.confidence!==undefined&&result.confidence<0.55)return 'low-confidence';
  if(normalizeLanguage(result.language)==='unknown')return 'unknown-language';
  return undefined;
}

function dataKey():Buffer{
  return config.DATA_ENCRYPTION_KEY ? Buffer.from(config.DATA_ENCRYPTION_KEY,'hex') : createHash('sha256').update(config.ADMIN_API_TOKEN).digest();
}
function senderHash(businessId:string,sender:string):string{return createHmac('sha256',dataKey()).update(`${businessId}|${sender}`).digest('hex');}
function encryptSender(sender:string):string{
  const nonce=randomBytes(12); const cipher=createCipheriv('aes-256-gcm',dataKey(),nonce);
  const encrypted=Buffer.concat([cipher.update(sender,'utf8'),cipher.final()]);
  return `enc:v1:${nonce.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${encrypted.toString('hex')}`;
}
function decryptSender(value:string):string{
  const [prefix,version,nonce,tag,ciphertext]=value.split(':');
  if(prefix!=='enc'||version!=='v1'||!nonce||!tag||!ciphertext)throw new Error('Stored phone number is not encrypted with a supported format.');
  const decipher=createDecipheriv('aes-256-gcm',dataKey(),Buffer.from(nonce,'hex'));
  decipher.setAuthTag(Buffer.from(tag,'hex'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext,'hex')),decipher.final()]).toString('utf8');
}

export async function resolveBusinessForPhone(phoneNumberId:string):Promise<string|undefined>{
  const mapped=await db().query<{business_id:string}>(
    'SELECT business_id FROM whatsapp_integrations WHERE phone_number_id=$1 AND active=true',[phoneNumberId]);
  if(mapped.rows[0])return mapped.rows[0].business_id;
  if((config.WHATSAPP_PROVIDER==='mock'&&phoneNumberId===config.WHATSAPP_BUSINESS_PHONE_ID)||(config.WHATSAPP_PROVIDER==='meta-cloud-api'&&phoneNumberId===config.WHATSAPP_PHONE_NUMBER_ID))return config.ADMIN_BUSINESS_ID;
  return undefined;
}

export async function saveIncoming(message:IncomingMessage):Promise<boolean>{
  return withTransaction(async(client)=>{
    const business=await client.query<{preferred_language:string}>('SELECT preferred_language FROM businesses WHERE id=$1',[message.businessId]);
    if(!business.rows[0])return false;
    const convo=await client.query<{id:string}>(
      `INSERT INTO conversations(id,business_id,sender_hash,preferred_language,last_message_at)
       VALUES($1,$2,$3,$4,now()) ON CONFLICT(business_id,sender_hash) DO UPDATE SET last_message_at=now()
       RETURNING id`,[randomUUID(),message.businessId,senderHash(message.businessId,message.sender),business.rows[0].preferred_language]);
    const transcript=message.type==='text'?message.text:null;
    const inserted=await client.query<{id:string}>(
      `INSERT INTO whatsapp_messages(id,business_id,conversation_id,provider_message_id,direction,message_type,sender,text_body,media_id,status)
       VALUES($1,$2,$3,$4,'inbound',$5,$6,$7,$8,'queued') ON CONFLICT(business_id,provider_message_id) DO NOTHING RETURNING id`,
      [randomUUID(),message.businessId,convo.rows[0]!.id,message.providerMessageId,message.type,encryptSender(message.sender),transcript,message.mediaId??null]);
    return Boolean(inserted.rows[0]);
  });
}

type QueueRow={id:string;business_id:string;conversation_id:string;provider_message_id:string;message_type:'text'|'audio';sender:string;text_body:string|null;media_id:string|null;attempts:number;preferred_language:string;default_payment_type:'cash'|'credit';pending_intent:Partial<IntentOutput>|null;last_question:string|null};

async function claimMessage():Promise<QueueRow|undefined>{
  return withTransaction(async(client)=>{
    const row=await client.query<{id:string}>(
      `SELECT id FROM whatsapp_messages WHERE direction='inbound' AND status='queued' AND attempts<5 AND next_attempt_at<=now()
       ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`);
    if(!row.rows[0])return undefined;
    const claimed=await client.query<QueueRow>(
      `UPDATE whatsapp_messages m SET status='processing',attempts=attempts+1
       FROM conversations c JOIN businesses b ON b.id=c.business_id LEFT JOIN conversation_states cs ON cs.conversation_id=c.id
       WHERE m.id=$1 AND c.id=m.conversation_id
       RETURNING m.id,m.business_id,m.conversation_id,m.provider_message_id,m.message_type,m.sender,m.text_body,m.media_id,m.attempts,c.preferred_language,b.default_payment_type,cs.pending_intent,cs.last_question`,[row.rows[0].id]);
    return claimed.rows[0];
  });
}

export async function processQueueOnce():Promise<boolean>{
  const row=await claimMessage();
  if(!row)return false;
  try{await processClaim(row);}
  catch(error){await retry(row,error);}
  return true;
}

async function processClaim(row:QueueRow):Promise<void>{
  const recipient=decryptSender(row.sender);
  let text=row.text_body??'';
  let detected=normalizeLanguage(row.preferred_language);
  if(row.message_type==='audio'){
    try{
      if(!row.media_id)throw new Error('Audio message has no media identifier.');
      const media=await whatsapp.downloadAudio(row.media_id);
      if(media.bytes.byteLength>audioLimit)throw new Error('Audio is larger than the configured limit.');
      const speechHint=detected==='skr'||detected==='bal'?detected:'unknown';
      const speechResult=await speech.transcribe(media.bytes,media.mimeType,speechHint);
      const failure=speechResultFailure(speechResult);
      if(failure){
        const fallback=failure==='low-confidence'?'I am not confident I heard that correctly. Please repeat the voice note slowly or send a text message. No entry was made.':'I could not understand that voice note. Please repeat it slowly or send a text message. No entry was made.';
        await sendReply(row,recipient,fallback,detected);
        await markProcessed(row.id); return;
      }
      text=speechResult.text; detected=speechResult.language;
      await db().query('UPDATE whatsapp_messages SET text_body=$1 WHERE id=$2',[text,row.id]);
    }catch(error){
      if(error instanceof Error&&/no verified coverage|without verified coverage|not reliably|supported coverage/i.test(error.message)){
        const fallback=detected==='skr'||detected==='bal'?'This speech provider does not reliably support Saraiki or Balochi yet. Please send this message in Urdu, Roman Urdu, Hindi, or text.':'I could not process that voice note. Please try again or send a short text message.';
        await sendReply(row,recipient,fallback,detected);
        await markProcessed(row.id);
        return;
      }
      throw error;
    }
  }
  if(!text.trim()){
    await sendReply(row,recipient,'I could not hear a clear instruction. Please send a short voice message again.',detected);
    await markProcessed(row.id); return;
  }

  if(row.message_type==='text')detected=detectTextLanguage(text,row.preferred_language);
  const languageCommand=parseLanguageCommand(text);
  if(languageCommand){
    await db().query('UPDATE conversations SET preferred_language=$1,last_message_at=now() WHERE id=$2',[languageCommand,row.conversation_id]);
    await savePending(row.conversation_id,null,null);
    const reply=languageCommand==='ur-Latn'?'Theek hai. Ab main Roman Urdu mein jawab dunga.':languageCommand==='ur'?'ٹھیک ہے، اب اردو میں جواب دوں گا۔':`Language preference saved: ${languageCommand}.`;
    await sendReply(row,recipient,reply,languageCommand); await markProcessed(row.id); return;
  }
  const preferred=normalizeLanguage(row.preferred_language);
  const replyLanguage=preferred==='unknown'?detected:preferred;
  const pending=row.pending_intent??undefined;
  let intent:IntentOutput;
  let approvedFromFollowup=false;
  if(pending?.confirmationType==='reversal'&&pending.transactionId){
    if(isAffirmative(text)){
      try{
        await reverseTransaction(row.business_id,pending.transactionId,'Voice reversal confirmed by shopkeeper','whatsapp');
        await savePending(row.conversation_id,null,null);
        await sendReply(row,recipient,replyLanguage==='ur-Latn'?'Theek hai. Aakhri entry reverse ho gayi hai aur stock aur khata durust kar diye gaye hain.':replyLanguage==='ur'?'آخری اندراج واپس کر دیا گیا ہے، اسٹاک اور حساب درست کر دیے گئے ہیں۔':'The last entry has been reversed. Its stock and account effects were corrected.',replyLanguage);
      }catch(error){
        if(!(error instanceof UserClarification))throw error;
        await savePending(row.conversation_id,null,null); await sendReply(row,recipient,error.message,replyLanguage);
      }
    }else if(isNegative(text)){
      await savePending(row.conversation_id,null,null);
      await sendReply(row,recipient,replyLanguage==='ur-Latn'?'Theek hai, koi entry change nahi ki.':replyLanguage==='ur'?'ٹھیک ہے، کوئی اندراج تبدیل نہیں کیا۔':'Okay. No entry was changed.',replyLanguage);
    }else{
      await sendReply(row,recipient,reversalPrompt(replyLanguage,pending),replyLanguage);
    }
    await markProcessed(row.id); return;
  }
  if(pending?.confirmationType==='high_value_sale'||pending?.confirmationType==='low_confidence'){
    if(isNegative(text)){
      await savePending(row.conversation_id,null,null);
      await sendReply(row,recipient,replyLanguage==='ur-Latn'?'Theek hai, koi entry record nahi ki.':replyLanguage==='ur'?'ٹھیک ہے، کوئی اندراج درج نہیں کیا گیا۔':'Okay. No entry was recorded.',replyLanguage);
      await markProcessed(row.id); return;
    }
    if(!isAffirmative(text)){
      await sendReply(row,recipient,confirmationPrompt(replyLanguage,pending),replyLanguage);
      await markProcessed(row.id); return;
    }
    intent={...pending,language:replyLanguage,confirmationApproved:true,confirmationType:undefined,confidence:Math.max(pending.confidence??0,.9),missingFields:[],requiresConfirmation:false,reason:undefined} as IntentOutput;
    approvedFromFollowup=true;
  }else try{intent=await interpreter.interpret(text,replyLanguage,pending,row.default_payment_type);}
  catch(error){
    if(error instanceof Error&&/temporarily unavailable/.test(error.message)){
      await sendReply(row,recipient,'I cannot understand this safely right now. No business record was changed. Please try again shortly.',replyLanguage);
      await markProcessed(row.id); return;
    }
    throw error;
  }
  intent.language=replyLanguage;
  intent.confirmationApproved=approvedFromFollowup;
  intent.confirmationType=undefined;
  try{
    if(intent.intent==='REVERSE_LAST_TRANSACTION'){
      const latest=await findLatestReversibleTransaction(row.business_id);
      if(!latest){await savePending(row.conversation_id,null,null);await sendReply(row,recipient,'There is no posted entry to reverse.',replyLanguage);await markProcessed(row.id);return;}
      const reversalIntent:IntentOutput={...intent,transactionId:latest.id,amount:Number(latest.amount),description:latest.transaction_type,confidence:1,missingFields:[],requiresConfirmation:true,confirmationApproved:false,confirmationType:'reversal'};
      await savePending(row.conversation_id,reversalIntent,reversalPrompt(replyLanguage,reversalIntent));
      await sendReply(row,recipient,reversalPrompt(replyLanguage,reversalIntent),replyLanguage);
      await markProcessed(row.id);return;
    }
    const result=await executeIntent(intent,row.business_id,`whatsapp:${row.provider_message_id}`);
    await savePending(row.conversation_id,null,null);
    const reply=await renderResponse(result,replyLanguage);
    await sendReply(row,recipient,reply,replyLanguage);
  }catch(error){
    if(!(error instanceof UserClarification))throw error;
    let nextPending=Object.keys(error.pending).length?error.pending:intent;
    let reply=row.message_type==='audio'&&(intent.intent==='UNKNOWN_INTENT'||intent.intent==='CLARIFICATION_REQUIRED'||error.code==='INTENT_CLARIFICATION')
      ? audioRepeatPrompt(replyLanguage)
      : await renderClarification(error,replyLanguage,intent);
    if(error.code==='HIGH_VALUE_CONFIRMATION'){
      nextPending=error.pending; reply=confirmationPrompt(replyLanguage,nextPending);
    }else if(error.code==='LOW_CONFIDENCE'&&intent.confidence<0.8&&!intent.missingFields.length&&!['UNKNOWN_INTENT','CLARIFICATION_REQUIRED'].includes(intent.intent)){
      nextPending={...intent,confirmationType:'low_confidence',confirmationApproved:false,requiresConfirmation:true};
      reply=confirmationPrompt(replyLanguage,nextPending);
    }
    await savePending(row.conversation_id,nextPending,reply);
    await sendReply(row,recipient,reply,replyLanguage);
  }
  await markProcessed(row.id);
}

function isAffirmative(text:string):boolean{return /\b(?:yes|y|yeah|yep|haan|han|haanji|ji|okay|ok|confirm|confirmed|do it|kar do)\b|ہاں|جی|ٹھیک ہے|ہاں جی|ہاں کر دیں|ਹਾਂ|ਹਾਂਜੀ|ਹਾਂ ਜੀ|هو|هوکړه|ها/iu.test(text.trim());}
function isNegative(text:string):boolean{return /\b(?:no|n|nope|nahin|nahi|cancel|stop|mat karo)\b|نہیں|نہ|مت کریں|نہیں کرنا|ਨਹੀਂ|ਨਾ|نه|نه کوه/iu.test(text.trim());}
function audioRepeatPrompt(language:Language):string{
  if(language==='ur-Latn')return 'Main voice note samajh nahi saka. Meherbani karke aahista dobara bolen ya text bhejen. Koi entry record nahi hui.';
  if(language==='ur')return 'میں وائس نوٹ سمجھ نہیں سکا۔ براہِ کرم آہستہ دوبارہ بولیں یا ٹیکسٹ بھیجیں۔ کوئی اندراج درج نہیں ہوا۔';
  return 'I could not understand that voice note. Please repeat it slowly or send a text message. No entry was recorded.';
}
function confirmationPrompt(language:Language,pending:Partial<IntentOutput>):string{
  const amount=pending.reason?.match(/PKR\s+([\d,.]+)/i)?.[1]??saleTotal(pending)??String(pending.amount??'');
  const operation=pending.intent==='RECORD_SALE'
    ? `${pending.quantity??''} ${pending.unit??''} ${pending.productName??pending.lines?.map(line=>`${line.quantity} ${line.unit??''} ${line.productName}`).join(', ')??'product'} sale${pending.unitPrice?` at PKR ${pending.unitPrice} per ${pending.unit??'unit'}`:''}`
    : pending.intent==='RECORD_EXPENSE'?`${pending.description??pending.category??'business'} expense`
    : pending.intent==='RECORD_PURCHASE'?`${pending.quantity??''} ${pending.unit??''} ${pending.productName??'product'} purchase`
    : pending.intent?.replaceAll('_',' ').toLowerCase()??'business entry';
  if(language==='ur-Latn')return `Aap ${operation} kul PKR ${amount} mein record karna chahte hain? Tasdeeq ke liye haan, cancel ke liye nahi kahen.`;
  if(language==='ur')return `کیا آپ ${operation} کل ${amount} پاکستانی روپے میں درج کرنا چاہتے ہیں؟ تصدیق کے لیے ہاں، منسوخی کے لیے نہیں کہیں۔`;
  return `Please confirm: ${operation}, PKR ${amount}. Reply yes to record it or no to cancel.`;
}
function saleTotal(intent:Partial<IntentOutput>):string|undefined{
  if(intent.intent!=='RECORD_SALE')return undefined;
  const lines=intent.lines?.length?intent.lines:(intent.productName&&intent.quantity?[{productName:intent.productName,quantity:intent.quantity,unit:intent.unit,unitPrice:intent.unitPrice}]:[]);
  if(!lines.length||lines.some(line=>line.unitPrice===undefined))return undefined;
  const subtotal=lines.reduce((sum,line)=>sum+lineTotalPaisa(moneyToPaisa(line.unitPrice!),quantityToMilli(line.quantity)),0n);
  const discount=intent.discount===undefined?0n:moneyToPaisa(intent.discount);
  if(discount>=subtotal)return undefined;
  return paisaToMoney(subtotal-discount);
}
function reversalPrompt(language:Language,pending:Partial<IntentOutput>):string{
  const kind=(pending.description??'business').replaceAll('_',' ');const amount=String(pending.amount??'0');
  if(language==='ur-Latn')return `Aakhri ${kind} entry PKR ${amount} ki hai. Isay reverse karna hai? Haan ya nahi kahen.`;
  if(language==='ur')return `آخری ${kind} اندراج ${amount} پاکستانی روپے کا ہے۔ کیا اسے واپس کرنا ہے؟ ہاں یا نہیں کہیں۔`;
  return `The latest ${kind} entry is PKR ${amount}. Reverse it? Reply yes or no.`;
}

async function sendReply(row:QueueRow,to:string,text:string,language:Language):Promise<void>{
  let audio:Uint8Array|undefined;
  try{audio=await tts.speak(text,language);}catch(error){
    console.error(JSON.stringify({level:'warn',event:'tts_failed',messageId:row.provider_message_id,errorType:error instanceof Error?error.name:'UnknownError'}));
  }
  const sent=await whatsapp.send({to,text,audio,audioMimeType:audio?'audio/mpeg':undefined,language});
  await db().query(
    `INSERT INTO whatsapp_messages(id,business_id,conversation_id,provider_message_id,direction,message_type,text_body,status,processed_at)
     VALUES($1,$2,$3,$4,'outbound',$5,$6,'sent',now()) ON CONFLICT(business_id,provider_message_id) DO NOTHING`,
    [randomUUID(),row.business_id,row.conversation_id,sent.providerMessageId,audio?'audio':'text',text]);
}

async function markProcessed(messageId:string):Promise<void>{
  await db().query("UPDATE whatsapp_messages SET status='processed',processed_at=now(),error_code=NULL WHERE id=$1",[messageId]);
}

async function savePending(conversationId:string,pending:Partial<IntentOutput>|null,question:string|null):Promise<void>{
  await db().query(
    `INSERT INTO conversation_states(conversation_id,pending_intent,last_question,updated_at) VALUES($1,$2::jsonb,$3,now())
     ON CONFLICT(conversation_id) DO UPDATE SET pending_intent=EXCLUDED.pending_intent,last_question=EXCLUDED.last_question,updated_at=now()`,
    [conversationId,pending?JSON.stringify(pending):null,question]);
}

async function retry(row:QueueRow,error:unknown):Promise<void>{
  console.error(JSON.stringify({level:'error',event:'message_processing_failed',messageId:row.provider_message_id,attempt:row.attempts,errorType:error instanceof Error?error.name:'UnknownError'}));
  const exhausted=row.attempts>=5;
  const backoff=Math.min(15*2**Math.max(0,row.attempts-1),600);
  await db().query(
    `UPDATE whatsapp_messages SET status=$1,error_code=$2,next_attempt_at=now()+($3||' seconds')::interval WHERE id=$4`,
    [exhausted?'failed':'queued','PROCESSING_ERROR',String(backoff),row.id]);
}

export function startWorker(intervalMs=700):()=>void{
  const timer=setInterval(async()=>{
    if(busy)return;
    busy=true;
    try{for(let i=0;i<10;i++){if(!await processQueueOnce())break;}}
    catch(error){console.error(JSON.stringify({level:'error',event:'worker_failed',errorType:error instanceof Error?error.name:'UnknownError'}));}
    finally{busy=false;}
  },intervalMs);
  timer.unref();
  return ()=>clearInterval(timer);
}

function parseLanguageCommand(text:string):Language|undefined{
  const match=text.match(/(?:zuban|zabaan|language)\s+(?:set\s+to\s+|to\s+|kar\s+do\s+)?(roman\s+urdu|urdu|punjabi|pashto|sindhi|saraiki|balochi|hindi|english)\b/i);
  if(!match?.[1])return undefined;
  const value=normalizeLanguage(match[1]); return value==='unknown'?undefined:value;
}

export async function processStatusWebhook(payload:unknown,businessId:string):Promise<void>{
  const entries=(payload as {entry?:unknown[]})?.entry??[];
  for(const entry of entries){
    for(const change of ((entry as {changes?:unknown[]})?.changes??[])){
      const statuses=((change as {value?:{statuses?:Array<{id?:string;status?:string}>}})?.value?.statuses??[]);
      for(const status of statuses){
        if(!status.id||!['sent','delivered','read','failed'].includes(status.status??''))continue;
        await db().query('UPDATE whatsapp_messages SET status=$1 WHERE business_id=$2 AND provider_message_id=$3 AND direction=$4',[status.status==='failed'?'failed':status.status,businessId,status.id,'outbound']);
      }
    }
  }
}

