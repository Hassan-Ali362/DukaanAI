import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from './config.ts';
import { dashboardCanWrite,dashboardRoleFromToken } from './auth.ts';
import { dashboardOperationSchema } from './dashboard.ts';
import { securityHeaders,createRateLimiter,decodePathSegment,isJsonContentType } from './security.ts';
import { normalizeLanguage } from './language.ts';
import { initDb,db,closeDb,databaseReady } from './db.ts';
import { executeIntent,generateReport,reverseTransaction } from './business.ts';
import { validateIntent } from './ai/intent.ts';
import { parseMetaWebhook,resolveConfiguredBusiness,verifyMetaSignature,verifyWebhookToken } from './whatsapp.ts';
import { saveIncoming,processStatusWebhook,startWorker } from './worker.ts';
import { createSpeechProvider,createWhatsAppProvider } from './providers.ts';
import { intents } from './types.ts';

const webRoot=resolve('dist/client');
const publicLimiter=createRateLimiter(120,60_000);
const apiLimiter=createRateLimiter(100,60_000);
// Brute-force protection: 10 rejected tokens per minute per client.
const authFailureLimiter=createRateLimiter(10,60_000);
const waProvider=createWhatsAppProvider();
const speechProvider=createSpeechProvider();

const productRequest=z.object({
  name:z.string().trim().min(1).max(120),unit:z.enum(['kg','g','l','ml','piece','packet','carton']),
  sellPrice:z.number().positive().max(10_000_000).optional(),costPrice:z.number().positive().max(10_000_000).optional(),
  minimumStock:z.number().nonnegative().max(1_000_000).optional(),aliases:z.array(z.string().trim().min(1).max(80)).max(20).optional()
}).strict();
const demoMessageRequest=z.object({text:z.string().trim().min(1).max(8_000),type:z.enum(['text','audio']).default('text'),messageId:z.string().max(200).optional()}).strict();
const demoVoiceRequest=z.object({
  audioBase64:z.string().min(4).max(Math.ceil(config.MAX_AUDIO_BYTES*4/3)+16),
  mimeType:z.enum(['audio/webm','audio/webm;codecs=opus','audio/ogg','audio/ogg;codecs=opus','audio/mp4','audio/mpeg','audio/wav','audio/aac'])
}).strict();
const languageRequest=z.object({language:z.enum(['auto','ur','ur-Latn','pa','ps','sd','skr','bal','hi','en'])}).strict();
const settingsRequest=z.object({preferredLanguage:z.enum(['auto','ur','ur-Latn','pa','ps','sd','skr','bal','hi','en']).optional(),allowNegativeStock:z.boolean().optional(),defaultPaymentType:z.enum(['cash','credit']).optional()}).strict().refine((value)=>Object.keys(value).length>0);
const partyRequest=z.object({name:z.string().trim().min(1).max(120)}).strict();
const productPatch=z.object({sellPrice:z.number().positive().optional(),costPrice:z.number().positive().optional(),minimumStock:z.number().nonnegative().optional(),aliases:z.array(z.string().trim().min(1).max(80)).max(20).optional()}).strict();
const reverseRequest=z.object({reason:z.string().trim().min(3).max(240)}).strict();

function json(res:any,status:number,value:unknown):void{
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
}
function equals(provided:string|undefined,expected:string):boolean{
  if(!provided||!expected)return false;const a=Buffer.from(provided,'utf8');const b=Buffer.from(expected,'utf8');return a.length===b.length&&timingSafeEqual(a,b);
}
function clientKey(req:any):string{return req.socket.remoteAddress??'unknown';}
function tooMany(res:any,retryAfter:number):void{res.setHeader('Retry-After',String(retryAfter));json(res,429,{error:'Too many requests.'});}
/** Returns true (and answers 429) when the client is over the limit. */
function limited(req:any,res:any,limiter:ReturnType<typeof createRateLimiter>):boolean{
  const key=clientKey(req);const retryAfter=limiter.blockedFor(key);
  if(retryAfter){tooMany(res,retryAfter);return true;}
  limiter.record(key);return false;
}
async function readBody(req:any,max=1_000_000):Promise<Buffer>{
  const chunks:Buffer[]=[];let size=0;
  for await(const chunk of req){const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=data.length;if(size>max)throw Object.assign(new Error('Request body too large.'),{status:413});chunks.push(data);}
  return Buffer.concat(chunks);
}
function safeParse(raw:Buffer):unknown{try{return JSON.parse(raw.toString('utf8'));}catch{throw Object.assign(new Error('Malformed JSON.'),{status:400});}}
function authorizationRole(req:any):'owner'|'viewer'|undefined{
  const provided=req.headers.authorization?.startsWith('Bearer ')?req.headers.authorization.slice(7):undefined;
  return dashboardRoleFromToken(provided,config.ADMIN_API_TOKEN,config.ADMIN_VIEWER_TOKEN||undefined);
}
function safeFailure(error:unknown):{status:number;message:string}{
  if(error&&typeof error==='object'&&'issues'in error)return {status:400,message:'Request validation failed.'};
  if(error&&typeof error==='object'&&'status'in error)return {status:Number((error as {status:number}).status),message:error instanceof Error?error.message:'Request failed.'};
  if(error instanceof Error&&error.name==='UserClarification')return {status:422,message:error.message};
  return {status:500,message:'The request could not be completed.'};
}

function apiHeaders(res:any):void{
  for(const [name,value] of Object.entries(securityHeaders))res.setHeader(name,value);
}

async function serveStatic(path:string,res:any):Promise<void>{
  let relative:string;
  try{relative=decodeURIComponent(path).replace(/^[/\\]+/,'');}catch{json(res,400,{error:'Invalid path.'});return;}
  const requested=resolve(webRoot,relative||'index.html');
  if(requested!==webRoot&&!requested.startsWith(webRoot+sep)){json(res,404,{error:'Not found.'});return;}
  try{
    const file=await readFile(requested);
    const extension=extname(requested).toLowerCase();
    const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.json':'application/json; charset=utf-8'};
    const immutable=relative.startsWith('assets/');
    res.writeHead(200,{'Content-Type':mime[extension]??'application/octet-stream','Cache-Control':immutable?'public, max-age=31536000, immutable':'no-cache'});res.end(file);
  }catch{
    if(extname(relative)){json(res,404,{error:'Not found.'});return;}
    try{const file=await readFile(resolve(webRoot,'index.html'));res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache'});res.end(file);}catch{json(res,503,{error:'Dashboard assets are unavailable. Run npm run build first.'});}
  }
}

async function overview(businessId:string):Promise<unknown>{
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

async function handle(req:any,res:any):Promise<void>{
  apiHeaders(res);
  const url=new URL(req.url??'/',`http://${req.headers.host??'localhost'}`);const path=url.pathname;
  try{
    if(req.method==='GET'&&path==='/healthz'){
      // Public callers only learn up/down; integration details need a dashboard token.
      const ready=await databaseReady();const status=ready?'ok':'degraded';
      if(!authorizationRole(req)){json(res,ready?200:503,{status});return;}
      const wa=await waProvider.health();json(res,ready?200:503,{status,database:ready?'ready':'unavailable',whatsapp:wa,appMode:config.APP_MODE});return;
    }
    if(req.method==='GET'&&path==='/webhook'){
      const challenge=verifyWebhookToken(url.searchParams.get('hub.mode'),url.searchParams.get('hub.verify_token'),url.searchParams.get('hub.challenge'));
      if(!challenge){res.writeHead(403);res.end('Forbidden');return;}res.writeHead(200,{'Content-Type':'text/plain'});res.end(challenge);return;
    }
    if(req.method==='POST'&&path==='/webhook'){
      if(limited(req,res,publicLimiter))return;
      const raw=await readBody(req,2_000_000);
      if(config.WHATSAPP_PROVIDER==='meta-cloud-api'&&!verifyMetaSignature(raw,req.headers['x-hub-signature-256'])){json(res,401,{error:'Invalid webhook signature.'});return;}
      if(config.WHATSAPP_PROVIDER==='mock'&&!equals(req.headers['x-demo-webhook-token'],config.WHATSAPP_VERIFY_TOKEN)){json(res,401,{error:'Invalid demo webhook token.'});return;}
      const payload=safeParse(raw);
      const messages=parseMetaWebhook(payload,(phoneId)=>resolveConfiguredBusiness(phoneId));
      for(const message of messages)await saveIncoming(message);
      const incomingCount=messages.length;
      if(config.WHATSAPP_PHONE_NUMBER_ID&&resolveConfiguredBusiness(config.WHATSAPP_PHONE_NUMBER_ID)){
        await processStatusWebhook(payload,config.ADMIN_BUSINESS_ID);
      }
      json(res,200,{received:incomingCount});return;
    }
    const isApi=path.startsWith('/api/')||path==='/api-docs';
    if(req.method==='GET'&&!isApi){await serveStatic(path,res);return;}
    if(!isApi){json(res,404,{error:'Not found.'});return;}
    if(limited(req,res,apiLimiter))return;
    const lockedFor=authFailureLimiter.blockedFor(clientKey(req));
    if(lockedFor){tooMany(res,lockedFor);return;}
    const role=authorizationRole(req);
    if(!role){authFailureLimiter.record(clientKey(req));json(res,401,{error:'Authentication required.'});return;}
    if(!dashboardCanWrite(role)&&req.method!=='GET'){json(res,403,{error:'This dashboard token has read-only access.'});return;}
    if((req.method==='POST'||req.method==='PATCH')&&!isJsonContentType(req.headers['content-type'])){json(res,415,{error:'Content-Type must be application/json.'});return;}
    const businessId=config.ADMIN_BUSINESS_ID;

    if(req.method==='GET'&&path==='/api/session'){json(res,200,{role,businessId});return;}
    if(req.method==='GET'&&path==='/api/overview'){json(res,200,await overview(businessId));return;}
    if(req.method==='GET'&&path==='/api/integrations/health'){
      json(res,200,{whatsapp:await waProvider.health(),llm:config.LLM_PROVIDER,stt:config.STT_PROVIDER,tts:config.TTS_PROVIDER,database:await databaseReady()?'ready':'unavailable'});return;
    }
    if(req.method==='GET'&&path==='/api/reports'){
      const period=url.searchParams.get('period')??'today';if(!['today','week','month','all'].includes(period)){json(res,400,{error:'Invalid report period.'});return;}
      json(res,200,(await generateReport(db(),businessId,period as 'today'|'week'|'month'|'all')).facts);return;
    }
    if(req.method==='GET'&&path==='/api/products'){
      const result=await db().query(
        `SELECT p.id,p.name,p.unit,p.sell_price::text,p.cost_price::text,p.minimum_stock::text,i.quantity::text AS stock,
          COALESCE(array_agg(DISTINCT a.alias) FILTER(WHERE a.alias IS NOT NULL),'{}') AS aliases
         FROM products p JOIN inventory i ON i.business_id=p.business_id AND i.product_id=p.id
         LEFT JOIN product_aliases a ON a.business_id=p.business_id AND a.product_id=p.id
         WHERE p.business_id=$1 AND p.active=true GROUP BY p.id,i.quantity ORDER BY p.name`,[businessId]);
      json(res,200,result.rows);return;
    }
    if(req.method==='POST'&&path==='/api/products'){
      const value=productRequest.parse(safeParse(await readBody(req)));
      const intent=validateIntent({intent:'ADD_PRODUCT',language:'en',productName:value.name,unit:value.unit,unitPrice:value.sellPrice,costPrice:value.costPrice,minimumStock:value.minimumStock,aliases:value.aliases,confidence:1,missingFields:[],requiresConfirmation:false});
      const result=await executeIntent(intent,businessId,req.headers['idempotency-key']??randomUUID(),'dashboard');json(res,201,result);return;
    }
    const productUpdateMatch=path.match(/^\/api\/products\/([^/]+)$/);
    if(req.method==='PATCH'&&productUpdateMatch){
      const value=productPatch.parse(safeParse(await readBody(req)));
      const target=await db().query<{name:string}>('SELECT name FROM products WHERE business_id=$1 AND id=$2 AND active=true',[businessId,decodePathSegment(productUpdateMatch[1]!)]);
      if(!target.rows[0]){json(res,404,{error:'Product not found.'});return;}
      const intent=validateIntent({intent:'UPDATE_PRODUCT',language:'en',productName:target.rows[0].name,unitPrice:value.sellPrice,costPrice:value.costPrice,minimumStock:value.minimumStock,aliases:value.aliases,confidence:1,missingFields:[],requiresConfirmation:false});
      const result=await executeIntent(intent,businessId,req.headers['idempotency-key']??randomUUID(),'dashboard');json(res,200,result);return;
    }
    if(req.method==='GET'&&path==='/api/transactions'){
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
      json(res,200,result.rows);return;
    }
    if(req.method==='POST'&&path==='/api/operations'){
      const value=dashboardOperationSchema.parse(safeParse(await readBody(req)));
      const intent=validateIntent({...value,language:'en',confidence:1,missingFields:[],requiresConfirmation:false});
      const result=await executeIntent(intent,businessId,req.headers['idempotency-key']??randomUUID(),'dashboard');
      json(res,201,result);return;
    }
    const reverseMatch=path.match(/^\/api\/transactions\/([^/]+)\/reverse$/);
    if(req.method==='POST'&&reverseMatch){const body=reverseRequest.parse(safeParse(await readBody(req)));json(res,200,await reverseTransaction(businessId,decodePathSegment(reverseMatch[1]!),body.reason));return;}
    if(req.method==='GET'&&path==='/api/audit'){
      const result=await db().query('SELECT id,actor_type,action,entity_type,entity_id,details,created_at FROM audit_logs WHERE business_id=$1 ORDER BY created_at DESC LIMIT 100',[businessId]);json(res,200,result.rows);return;
    }
    if(req.method==='GET'&&path==='/api/conversations'){
      const result=await db().query(
        `SELECT c.id,c.preferred_language,c.last_message_at,m.direction,m.message_type,m.text_body,m.status,m.created_at
         FROM conversations c LEFT JOIN LATERAL (SELECT direction,message_type,text_body,status,created_at FROM whatsapp_messages w
          WHERE w.business_id=c.business_id AND w.conversation_id=c.id ORDER BY created_at DESC LIMIT 30) m ON true
         WHERE c.business_id=$1 ORDER BY c.last_message_at DESC LIMIT 300`,[businessId]);json(res,200,result.rows);return;
    }
    if(req.method==='GET'&&path==='/api/customers'){
      const result=await db().query('SELECT c.id,c.name,COALESCE(l.balance,0)::text AS balance FROM customers c LEFT JOIN customer_ledger l ON l.business_id=c.business_id AND l.customer_id=c.id WHERE c.business_id=$1 ORDER BY c.name',[businessId]);json(res,200,result.rows);return;
    }
    if(req.method==='GET'&&path==='/api/suppliers'){
      const result=await db().query('SELECT s.id,s.name,COALESCE(l.balance,0)::text AS balance FROM suppliers s LEFT JOIN supplier_ledger l ON l.business_id=s.business_id AND l.supplier_id=s.id WHERE s.business_id=$1 ORDER BY s.name',[businessId]);json(res,200,result.rows);return;
    }
    if(req.method==='POST'&&(path==='/api/customers'||path==='/api/suppliers')){
      const value=partyRequest.parse(safeParse(await readBody(req)));const customer=path==='/api/customers';
      const intent=validateIntent({intent:customer?'CREATE_CUSTOMER':'CREATE_SUPPLIER',language:'en',customerName:customer?value.name:undefined,supplierName:customer?undefined:value.name,confidence:1,missingFields:[],requiresConfirmation:false});
      const result=await executeIntent(intent,businessId,req.headers['idempotency-key']??randomUUID(),'dashboard');json(res,201,result);return;
    }
    if(req.method==='GET'&&path==='/api/settings'){
      const result=await db().query('SELECT name,preferred_language,timezone,default_payment_type,allow_negative_stock FROM businesses WHERE id=$1',[businessId]);json(res,200,result.rows[0]??{});return;
    }
    if(req.method==='PATCH'&&path==='/api/settings/language'){
      const body=languageRequest.parse(safeParse(await readBody(req)));await db().query('UPDATE businesses SET preferred_language=$1 WHERE id=$2',[body.language,businessId]);
      await db().query("UPDATE conversations SET preferred_language=$1 WHERE business_id=$2",[body.language,businessId]);json(res,200,{preferredLanguage:body.language});return;
    }
    if(req.method==='PATCH'&&path==='/api/settings'){
      const body=settingsRequest.parse(safeParse(await readBody(req)));
      if(body.preferredLanguage!==undefined){await db().query('UPDATE businesses SET preferred_language=$1 WHERE id=$2',[body.preferredLanguage,businessId]);await db().query('UPDATE conversations SET preferred_language=$1 WHERE business_id=$2',[body.preferredLanguage,businessId]);}
      if(body.allowNegativeStock!==undefined)await db().query('UPDATE businesses SET allow_negative_stock=$1 WHERE id=$2',[body.allowNegativeStock,businessId]);
      if(body.defaultPaymentType!==undefined)await db().query('UPDATE businesses SET default_payment_type=$1 WHERE id=$2',[body.defaultPaymentType,businessId]);
      json(res,200,{updated:true});return;
    }
    if(req.method==='POST'&&path==='/api/demo/messages'){
      if(config.APP_MODE!=='demo'){json(res,403,{error:'The message simulator is available only in demo mode.'});return;}
      const value=demoMessageRequest.parse(safeParse(await readBody(req)));
      if(value.type==='audio'&&config.STT_PROVIDER!=='mock'){json(res,422,{error:'Transcript simulation is available only with mock speech recognition. Use Record voice to transcribe real audio.'});return;}
      const messageId=value.messageId??`demo-${randomUUID()}`;
      const accepted=await saveIncoming({providerMessageId:messageId,businessId,sender:'923000000001',phoneNumberId:config.WHATSAPP_BUSINESS_PHONE_ID,type:value.type,text:value.type==='text'?value.text:undefined,mediaId:value.type==='audio'?`DEMO:${value.text}`:undefined,timestamp:new Date().toISOString()});
      json(res,accepted?202:200,{accepted,providerMessageId:messageId});return;
    }
    if(req.method==='POST'&&path==='/api/demo/voice/transcribe'){
      if(config.APP_MODE!=='demo'){json(res,403,{error:'Browser voice capture is available only in demo mode.'});return;}
      if(config.STT_PROVIDER==='mock'){json(res,422,{error:'The mock speech provider only accepts sample transcripts. Configure a speech-to-text provider to transcribe microphone recordings.'});return;}
      const body=demoVoiceRequest.parse(safeParse(await readBody(req,Math.ceil(config.MAX_AUDIO_BYTES*1.4)+2048)));
      if(body.audioBase64.length%4!==0||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.audioBase64)){
        json(res,400,{error:'Audio data is not valid base64.'});return;
      }
      const audio=Buffer.from(body.audioBase64,'base64');
      if(!audio.byteLength||audio.byteLength>config.MAX_AUDIO_BYTES){json(res,413,{error:'Audio is empty or exceeds the configured size limit.'});return;}
      try{
        const preferences=await db().query<{preferred_language:string}>('SELECT preferred_language FROM businesses WHERE id=$1',[businessId]);
        const preferredLanguage=normalizeLanguage(preferences.rows[0]?.preferred_language);
        const speechHint=preferredLanguage==='skr'||preferredLanguage==='bal'?preferredLanguage:'unknown';
        const result=await speechProvider.transcribe(audio,body.mimeType,speechHint);
        json(res,200,{transcript:result.text,language:result.language,stored:false});
      }catch(error){
        const language=error instanceof Error?error.message.match(/coverage for ([a-z-]+)/i)?.[1]:undefined;
        const name=language==='skr'?'Saraiki':language==='bal'?'Balochi':undefined;
        const message=name?`The configured speech provider has no verified ${name} coverage. Send this instruction as text instead.`
          :'Speech transcription failed. No message was recorded; try again or type the transcript.';
        json(res,422,{error:message});
      }
      return;
    }
    if(req.method==='GET'&&(path==='/api/docs'||path==='/api-docs')){
      const markdown=await readFile(resolve('docs/API.md'),'utf8');res.writeHead(200,{'Content-Type':'text/markdown; charset=utf-8'});res.end(markdown);return;
    }
    json(res,404,{error:'Not found.'});
  }catch(error){
    const failure=safeFailure(error);
    if(failure.status>=500)console.error(JSON.stringify({level:'error',event:'http_request_failed',path,errorType:error instanceof Error?error.name:'UnknownError'}));
    json(res,failure.status,{error:failure.message});
  }
}

await initDb();
const business=await db().query('SELECT id FROM businesses WHERE id=$1',[config.ADMIN_BUSINESS_ID]);
if(!business.rows[0])throw new Error(`Business ${config.ADMIN_BUSINESS_ID} was not found. Run the migrations and demo seed, or create the business first.`);
if(config.WHATSAPP_PROVIDER==='meta-cloud-api'&&config.WHATSAPP_PHONE_NUMBER_ID){
  await db().query(`INSERT INTO whatsapp_integrations(business_id,phone_number_id,provider,active) VALUES($1,$2,'meta-cloud-api',true)
    ON CONFLICT(phone_number_id) DO UPDATE SET business_id=EXCLUDED.business_id,active=true`,[config.ADMIN_BUSINESS_ID,config.WHATSAPP_PHONE_NUMBER_ID]);
}
const stopWorker=startWorker();
const server=createServer((req,res)=>{void handle(req,res);});
server.listen(config.PORT,'0.0.0.0',()=>console.log(JSON.stringify({level:'info',event:'server_started',port:config.PORT,mode:config.APP_MODE,whatsapp:config.WHATSAPP_PROVIDER,stt:config.STT_PROVIDER,tts:config.TTS_PROVIDER})));
const shutdown=()=>{stopWorker();server.close(()=>{void closeDb().finally(()=>process.exit(0));});};
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
