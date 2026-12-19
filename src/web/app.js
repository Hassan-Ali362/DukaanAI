const byId=(id)=>document.getElementById(id);
const tokenKey='dukaanai_dashboard_token';
const state={token:sessionStorage.getItem(tokenKey)||'',busy:false,timezone:'Asia/Karachi'};
const money=(value)=>{
  const text=String(value??'0').trim();if(!/^-?\d+(?:\.\d{1,2})?$/.test(text))return '—';
  const negative=text.startsWith('-');const unsigned=negative?text.slice(1):text;const [whole,fraction='']=unsigned.split('.');
  return `PKR ${negative?'-':''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')}.${fraction.padEnd(2,'0')}`;
};
const dateTime=(value)=>{
  const date=new Date(value);return Number.isNaN(date.valueOf())?'—':new Intl.DateTimeFormat('en-PK',{timeZone:state.timezone,day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}).format(date);
};
const escapeStatus=(value)=>String(value||'').toLowerCase().replace(/[^a-z]/g,'');

async function api(path,options={}){
  const response=await fetch(path,{...options,headers:{'Content-Type':'application/json','Authorization':`Bearer ${state.token}`,...(options.headers||{})}});
  let data={};try{data=await response.json();}catch{}
  if(response.status===401){state.token='';sessionStorage.removeItem(tokenKey);showLogin('Your token was not accepted. Please enter it again.');throw new Error('Authentication required.');}
  if(!response.ok)throw new Error(data.error||`Request failed (${response.status}).`);
  return data;
}
function toast(message,error=false){const el=byId('toast');el.textContent=message;el.classList.toggle('error',error);el.classList.remove('hidden');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.add('hidden'),3800);}
function notice(id,message,error=false){const el=byId(id);el.textContent=message;el.classList.toggle('error',error);el.classList.remove('hidden');}
function cell(row,text,className){const td=document.createElement('td');td.textContent=text??'';if(className)td.className=className;row.append(td);return td;}
function statusPill(value){const span=document.createElement('span');span.className=`status-pill ${escapeStatus(value)}`;span.textContent=value||'unknown';return span;}
function toggleEmpty(id,empty){byId(id).classList.toggle('hidden',!empty);}

async function loadOverview(){
  const data=await api('/api/overview');const summary=data.summary||{};
  state.timezone=data.businessTimezone||'Asia/Karachi';
  byId('todayDate').textContent=new Intl.DateTimeFormat('en-PK',{timeZone:state.timezone,weekday:'short',day:'numeric',month:'short',year:'numeric'}).format(new Date());
  document.querySelector('.crumb span').textContent=data.businessName||'My shop';
  byId('preferredLanguage').value=data.preferredLanguage||'auto';
  byId('allowNegativeStock').checked=Boolean(data.allowNegativeStock);
  byId('defaultPaymentType').value=data.defaultPaymentType||'cash';
  byId('salesToday').textContent=money(summary.sales);
  byId('grossProfit').textContent=money(summary.grossProfit);
  byId('expensesToday').textContent=money(summary.expenses);
  byId('customerDues').textContent=money(data.customerDues);
  byId('profitNote').textContent=summary.profitComplete?'After known product costs':'Some item costs are missing';
  const stockRows=byId('lowStockRows');stockRows.replaceChildren();
  for(const item of data.lowStock||[]){const row=document.createElement('tr');cell(row,item.name);cell(row,`${item.quantity} ${item.unit}`);cell(row,`${item.minimum_stock} ${item.unit}`);const td=document.createElement('td');td.append(statusPill('Low'));row.append(td);stockRows.append(row);}
  toggleEmpty('lowStockEmpty',!(data.lowStock||[]).length);
  const recent=byId('recentRows');recent.replaceChildren();
  for(const item of data.recentTransactions||[]){const row=document.createElement('tr');cell(row,item.transaction_type.replaceAll('_',' '));cell(row,item.party||'—');cell(row,dateTime(item.created_at));const status=document.createElement('td');status.append(statusPill(item.status));row.append(status);cell(row,money(item.amount),'align-right');recent.append(row);}
  toggleEmpty('recentEmpty',!(data.recentTransactions||[]).length);
}

async function loadInventory(){
  const products=await api('/api/products');byId('productCount').textContent=String(products.length);
  const rows=byId('productRows');rows.replaceChildren();
  for(const p of products){const row=document.createElement('tr');cell(row,p.name);cell(row,(p.aliases||[]).join(', ')||'—');cell(row,`${p.stock} ${p.unit}`);cell(row,`${p.minimum_stock} ${p.unit}`);cell(row,p.sell_price?money(p.sell_price):'—');cell(row,p.cost_price?money(p.cost_price):'—');const status=document.createElement('td');status.textContent=Number(p.stock)<=Number(p.minimum_stock)?'Low stock':'In stock';status.className=Number(p.stock)<=Number(p.minimum_stock)?'state-cell low':'state-cell';row.append(status);rows.append(row);}
  toggleEmpty('productsEmpty',!products.length);
}

async function loadTransactions(){
  const items=await api('/api/transactions');
  for(const [target,empty] of [['transactionRows','transactionsEmpty'],['recentRows','recentEmpty']]){
    const rows=byId(target);rows.replaceChildren();
    const subset=target==='recentRows'?items.slice(0,8):items;
    for(const item of subset){const row=document.createElement('tr');cell(row,item.transaction_type.replaceAll('_',' '));cell(row,item.party||'—');cell(row,dateTime(item.created_at));const status=document.createElement('td');status.append(statusPill(item.status));row.append(status);cell(row,money(item.amount),'align-right');
      if(target==='transactionRows'){const td=document.createElement('td');if(item.status==='posted'){const button=document.createElement('button');button.className='text-button';button.textContent='Reverse';button.addEventListener('click',()=>reverse(item.id));td.append(button);}row.append(td);}
      rows.append(row);
    }
    toggleEmpty(empty,!subset.length);
  }
}

async function loadAudit(){
  const items=await api('/api/audit');const rows=byId('auditRows');rows.replaceChildren();
  for(const item of items){const row=document.createElement('tr');cell(row,dateTime(item.created_at));cell(row,item.actor_type);cell(row,String(item.action||'').replaceAll('.',' '));cell(row,`${item.entity_type}${item.entity_id?` · ${item.entity_id}`:''}`);cell(row,JSON.stringify(item.details||{}));rows.append(row);}
  toggleEmpty('auditEmpty',!items.length);
}

async function loadHealth(){
  const data=await api('/api/integrations/health');const root=byId('integrationGrid');root.replaceChildren();
  const items=[
    {name:'Database',value:data.database,ok:data.database==='ready'},
    {name:'WhatsApp',value:`${data.whatsapp.provider} · ${data.whatsapp.status}`,ok:data.whatsapp.status==='ready'},
    {name:'Intent AI',value:data.llm==='mock'?'Demo mock':data.llm,ok:true},
    {name:'Speech to text',value:data.stt==='mock'?'Demo mock':data.stt,ok:true},
    {name:'Text to speech',value:data.tts==='mock'?'Demo mock':data.tts,ok:true}
  ];
  for(const item of items){const card=document.createElement('div');card.className='integration-item';const name=document.createElement('span');name.textContent=item.name;const status=document.createElement('strong');status.textContent=item.value;status.className=item.ok?'healthy':'unhealthy';card.append(name,status);root.append(card);}
  const allReady=items.every((item)=>item.ok);byId('serviceStatus').classList.toggle('degraded',!allReady);byId('serviceStatus').querySelector('span').textContent=allReady?'Services available':'Check services';
}

async function reverse(id){
  const reason=window.prompt('Why are you reversing this transaction? The original record will stay in history.');
  if(!reason)return;
  try{await api(`/api/transactions/${encodeURIComponent(id)}/reverse`,{method:'POST',body:JSON.stringify({reason})});toast('Transaction reversed.');await refreshAll();}catch(error){toast(error.message,true);}
}

async function loadParties(kind){
  const rows=byId(kind==='customers'?'customerRows':'supplierRows');const empty=byId(kind==='customers'?'customersEmpty':'suppliersEmpty');
  const data=await api(`/api/${kind}`);rows.replaceChildren();
  for(const person of data){const row=document.createElement('tr');cell(row,person.name);cell(row,money(person.balance),'align-right');rows.append(row);}
  toggleEmpty(empty,!data.length);
}

async function loadConversations(){
  const messages=await api('/api/conversations');const root=byId('conversationList');root.replaceChildren();
  for(const item of messages){const row=document.createElement('div');row.className='conversation-row';
    const time=document.createElement('small');time.textContent=dateTime(item.created_at);row.append(time);
    const direction=document.createElement('small');direction.textContent=item.direction==='inbound'?'Shopkeeper':'Assistant';row.append(direction);
    const text=document.createElement('p');text.textContent=item.text_body||`[${item.message_type} message]`;row.append(text);
    row.append(statusPill(item.status));root.append(row);
  }
  toggleEmpty('conversationsEmpty',!messages.length);
}

async function loadReport(){
  const report=await api(`/api/reports?period=${encodeURIComponent(byId('reportPeriod').value)}`);const grid=byId('reportGrid');grid.replaceChildren();
  const fields=[['Sales',report.sales],['Purchases',report.purchases],['Expenses',report.expenses],['Other income',report.otherIncome],['Collections',report.collections],['Customer dues',report.customerDues],['Supplier dues',report.supplierDues],['Gross profit',report.grossProfit],['Net profit',report.netProfit]];
  for(const [label,value] of fields){const card=document.createElement('div');card.className='report-item';const name=document.createElement('span');name.textContent=label;const amount=document.createElement('strong');amount.textContent=money(value);card.append(name,amount);grid.append(card);}
  byId('reportFootnote').textContent=report.profitComplete?'Gross profit is sales less known product costs. Net profit also subtracts expenses and adds other income.':'Gross and net profit are incomplete because one or more sold products have no recorded cost. Sales revenue is not shown as profit.';
}

async function refreshAll(){
  if(!state.token||state.busy)return;state.busy=true;byId('refreshButton').disabled=true;
  try{await loadOverview();await Promise.all([loadInventory(),loadTransactions(),loadParties('customers'),loadParties('suppliers'),loadConversations(),loadReport(),loadHealth()]);}
  catch(error){if(error.message!=='Authentication required.')toast(error.message,true);}
  finally{state.busy=false;byId('refreshButton').disabled=false;}
}

function showLogin(error=''){
  byId('loginError').textContent=error;byId('loginError').classList.toggle('hidden',!error);
  const dialog=byId('loginDialog');if(!dialog.open)dialog.showModal();
}
async function login(token){
  state.token=token;sessionStorage.setItem(tokenKey,token);
  try{await api('/api/integrations/health');byId('loginDialog').close();await refreshAll();}
  catch(error){sessionStorage.removeItem(tokenKey);state.token='';showLogin('The token was not accepted or the API is unavailable.');}
}

function showView(name){
  document.querySelectorAll('.view').forEach((view)=>view.classList.toggle('active',view.id===`view-${name}`));
  document.querySelectorAll('.nav-item').forEach((button)=>button.classList.toggle('active',button.dataset.view===name));
  const names={overview:'Overview',inventory:'Inventory',transactions:'Transactions',audit:'Audit history',customers:'Customers',suppliers:'Suppliers',conversations:'WhatsApp log',reports:'Reports'};
  byId('pageTitle').textContent=names[name]||'Overview';
  if(name==='reports')void loadReport();if(name==='conversations')void loadConversations();if(name==='audit')void loadAudit();
}

document.querySelectorAll('.nav-item').forEach((button)=>button.addEventListener('click',()=>showView(button.dataset.view)));
document.querySelectorAll('[data-open-view]').forEach((button)=>button.addEventListener('click',()=>{showView(button.dataset.openView);if(button.dataset.openView==='inventory'){byId('productForm').classList.remove('hidden');byId('productForm').querySelector('input[name="name"]').focus();}}));
document.querySelectorAll('[data-example]').forEach((button)=>button.addEventListener('click',()=>{byId('demoText').value=button.dataset.example;byId('demoType').value='audio';byId('demoText').focus();}));
byId('refreshButton').addEventListener('click',()=>void refreshAll());
byId('refreshHealth').addEventListener('click',()=>void loadHealth().catch((error)=>toast(error.message,true)));
byId('signOut').addEventListener('click',()=>{sessionStorage.removeItem(tokenKey);state.token='';showLogin();});
byId('loginForm').addEventListener('submit',(event)=>{event.preventDefault();void login(byId('apiToken').value);});
byId('demoMessageForm').addEventListener('submit',async(event)=>{
  event.preventDefault();const button=event.submitter;button.disabled=true;
  try{await api('/api/demo/messages',{method:'POST',body:JSON.stringify({text:byId('demoText').value,type:byId('demoType').value})});notice('demoNotice','Message received. Checking the processing queue…');
    for(let i=0;i<5;i++){await new Promise((resolve)=>setTimeout(resolve,800));await Promise.all([loadOverview(),loadTransactions(),loadInventory(),loadConversations()]);}
  }catch(error){notice('demoNotice',error.message,true);}finally{button.disabled=false;}
});
byId('showProductForm').addEventListener('click',()=>{byId('productForm').classList.remove('hidden');byId('productForm').querySelector('input[name="name"]').focus();});
byId('hideProductForm').addEventListener('click',()=>byId('productForm').classList.add('hidden'));
byId('cancelProduct').addEventListener('click',()=>byId('productForm').classList.add('hidden'));
byId('productForm').addEventListener('submit',async(event)=>{
  event.preventDefault();const form=event.currentTarget;const data=Object.fromEntries(new FormData(form));
  const payload={name:data.name,unit:data.unit,minimumStock:Number(data.minimumStock||0),aliases:String(data.aliases||'').split(',').map((x)=>x.trim()).filter(Boolean)};
  if(data.sellPrice)payload.sellPrice=Number(data.sellPrice);if(data.costPrice)payload.costPrice=Number(data.costPrice);
  const button=form.querySelector('button[type="submit"]');button.disabled=true;
  try{await api('/api/products',{method:'POST',body:JSON.stringify(payload)});notice('productNotice','Product saved.');form.reset();form.elements.minimumStock.value='0';await Promise.all([loadInventory(),loadOverview()]);toast('Product added.');}
  catch(error){notice('productNotice',error.message,true);}finally{button.disabled=false;}
});
byId('reportPeriod').addEventListener('change',()=>void loadReport().catch((error)=>toast(error.message,true)));
byId('preferredLanguage').addEventListener('change',async(event)=>{
  try{await api('/api/settings',{method:'PATCH',body:JSON.stringify({preferredLanguage:event.target.value})});toast('Reply language saved.');}
  catch(error){toast(error.message,true);}
});
byId('allowNegativeStock').addEventListener('change',async(event)=>{
  try{await api('/api/settings',{method:'PATCH',body:JSON.stringify({allowNegativeStock:event.target.checked})});toast('Stock policy saved.');}
  catch(error){event.target.checked=!event.target.checked;toast(error.message,true);}
});
byId('defaultPaymentType').addEventListener('change',async(event)=>{
  try{await api('/api/settings',{method:'PATCH',body:JSON.stringify({defaultPaymentType:event.target.value})});toast('Default sale type saved.');}
  catch(error){event.target.value=event.target.value==='cash'?'credit':'cash';toast(error.message,true);}
});
byId('todayDate').textContent=new Intl.DateTimeFormat('en-PK',{timeZone:state.timezone,weekday:'short',day:'numeric',month:'short',year:'numeric'}).format(new Date());

if(state.token)void refreshAll();else showLogin();
