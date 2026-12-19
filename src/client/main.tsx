import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, ArrowDownRight, ArrowLeftRight, ArrowRight, ArrowUpRight, BadgeCheck,
  Boxes, BriefcaseBusiness, CalendarDays, ChartNoAxesCombined, Check, ChevronDown, CircleAlert,
  CircleCheck, ClipboardList, Clock3, Eye, EyeOff, FileClock, FileText, Headphones,
  LayoutDashboard, LockKeyhole, LogOut, Menu, MessageCircle, Moon, PackagePlus,
  Mic, Plus, RefreshCw, Settings2, ShieldCheck, Sparkles, Square, Sun, Volume2,
  Truck, UsersRound, Wallet, X
} from 'lucide-react';
import './styles.css';

type View = 'overview' | 'inventory' | 'transactions' | 'audit' | 'customers' | 'suppliers' | 'conversations' | 'reports';
type Product = { id: string; name: string; unit: string; sell_price: string | null; cost_price: string | null; minimum_stock: string; stock: string; aliases: string[] };
type Transaction = { id: string; transaction_type: string; amount: string; status: string; created_at: string; party: string };
type Party = { id: string; name: string; balance: string };
type AuditEntry = { id: string; actor_type: string; action: string; entity_type: string; entity_id: string | null; details: unknown; created_at: string };
type Conversation = { id: string; preferred_language: string; last_message_at: string; direction: string; message_type: string; text_body: string | null; status: string; created_at: string };
type Health = { whatsapp: { provider: string; status: string }; llm: string; stt: string; tts: string; database: string };
type Session = { role: 'owner' | 'viewer'; businessId: string };
type Overview = {
  businessName: string; businessTimezone: string; preferredLanguage: string; allowNegativeStock: boolean;
  defaultPaymentType: 'cash' | 'credit'; summary: Record<string, string | boolean>;
  lowStock: { id: string; name: string; quantity: string; unit: string; minimum_stock: string }[];
  recentTransactions: Transaction[]; customerDues: string; supplierDues: string;
};
type Report = Record<string, string | boolean>;
type ProductForm = { name: string; unit: string; sellPrice: string; costPrice: string; minimumStock: string; aliases: string };

const tokenKey = 'dukaanai_dashboard_token';
const navItems: { id: View; label: string; Icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', Icon: LayoutDashboard },
  { id: 'inventory', label: 'Inventory', Icon: Boxes },
  { id: 'transactions', label: 'Transactions', Icon: ArrowLeftRight },
  { id: 'customers', label: 'Customers', Icon: UsersRound },
  { id: 'suppliers', label: 'Suppliers', Icon: Truck },
  { id: 'conversations', label: 'WhatsApp log', Icon: MessageCircle },
  { id: 'reports', label: 'Reports', Icon: Activity },
  { id: 'audit', label: 'Audit history', Icon: FileClock }
];
const pageNames: Record<View, string> = {
  overview: 'Overview', inventory: 'Inventory', transactions: 'Transactions',
  audit: 'Audit history', customers: 'Customers', suppliers: 'Suppliers',
  conversations: 'WhatsApp log', reports: 'Reports'
};
const languageOptions = [
  ['auto', 'Automatic'], ['ur-Latn', 'Roman Urdu'], ['ur', 'Urdu'], ['pa', 'Punjabi'],
  ['ps', 'Pashto'], ['sd', 'Sindhi'], ['skr', 'Saraiki'], ['bal', 'Balochi'], ['hi', 'Hindi'], ['en', 'English']
];
const demoTranscriptSamples = [
  { id:'ur', label:'Urdu', text:'آج 10 کلو چینی 180 روپے فی کلو کے حساب سے بیچی ہے۔' },
  { id:'ur-Latn', label:'Roman Urdu', text:'Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai.' },
  { id:'pa', label:'Punjabi (Shahmukhi)', text:'اج 10 کلو چینی 180 روپے فی کلو دے حساب نال وِچی اے۔' },
  { id:'ps', label:'Pashto', text:'نن مې 10 کیلو بوره په یو کیلو 180 روپۍ خرڅه کړه.' },
  { id:'sd', label:'Sindhi', text:'اڄ مون 10 ڪلو کنڊ 180 رپيا في ڪلو جي حساب سان وڪڻي.' },
  { id:'skr', label:'Saraiki', text:'اڄ 10 کلو چینی 180 روپئے فی کلو دے حساب نال ویچی۔' },
  { id:'bal', label:'Balochi (Latin)', text:'Man emroz 10 kilo shakk, har kilo 180 rupya, forokht kanag.' },
  { id:'hi', label:'Hindi', text:'आज 10 किलो चीनी 180 रुपये प्रति किलो के हिसाब से बेची है।' }
];
const emptyProductForm: ProductForm = { name: '', unit: 'kg', sellPrice: '', costPrice: '', minimumStock: '0', aliases: '' };

function money(value: unknown): string {
  const text = String(value ?? '0').trim();
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(text)) return '—';
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const parts = unsigned.split('.');
  const whole = parts[0] || '0';
  const fraction = (parts[1] || '').padEnd(2, '0');
  return 'PKR ' + (negative ? '-' : '') + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + fraction;
}

function dateTime(value: string | undefined, timezone = 'Asia/Karachi'): string {
  const date = new Date(value || '');
  if (Number.isNaN(date.valueOf())) return '—';
  return new Intl.DateTimeFormat('en-PK', { timeZone: timezone, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(date);
}

function dateLabel(timezone = 'Asia/Karachi'): string {
  return new Intl.DateTimeFormat('en-PK', { timeZone: timezone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
}

async function request<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(options.headers || {}) }
  });
  let data: { error?: string } & Record<string, unknown> = {};
  try { data = await response.json(); } catch { /* A successful empty response is allowed. */ }
  if (!response.ok) {
    const error = new Error(data.error || 'Request failed (' + response.status + ').') as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return data as T;
}

function StatusPill({ value }: { value: string }) {
  const clean = (value || 'unknown').toLowerCase().replace(/[^a-z]/g, '');
  return <span className={'status-pill status-' + clean}><span className="status-dot" aria-hidden="true" />{value || 'unknown'}</span>;
}

function EmptyState({ title, detail, Icon = ClipboardList }: { title: string; detail: string; Icon?: typeof ClipboardList }) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={20} strokeWidth={1.7} /></span><strong>{title}</strong><p>{detail}</p></div>;
}

function SectionTitle({ eyebrow, title, detail, action }: { eyebrow?: string; title: string; detail?: string; action?: React.ReactNode }) {
  return <div className="section-title"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2>{detail && <p>{detail}</p>}</div>{action}</div>;
}

function LoginScreen({ onLogin, initialError }: { onLogin: (token: string) => Promise<void>; initialError?: string }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState(initialError || '');
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try { await onLogin(value); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not sign in.'); }
    finally { setBusy(false); }
  }
  return <main className="login-screen">
    <section className="login-panel">
      <div className="login-brand"><span className="brand-mark"><BriefcaseBusiness size={21} /></span><span><strong>DukaanAI</strong><small>SHOP MANAGEMENT</small></span></div>
      <div className="login-copy"><span className="eyebrow">YOUR SHOP, IN GOOD ORDER</span><h1>A clearer view of your business.</h1><p>Review your shop’s records, stock and activity in one quiet, easy-to-scan place.</p></div>
      <div className="login-highlights"><span><ShieldCheck size={16} /> Secure business access</span><span><MessageCircle size={16} /> WhatsApp-first workflow</span></div>
    </section>
    <section className="login-form-panel">
      <form className="login-card" onSubmit={submit}>
        <div className="login-icon"><LockKeyhole size={20} /></div>
        <span className="eyebrow">BUSINESS ACCESS</span>
        <h2>Unlock your dashboard</h2>
        <p>Use the owner token to update records, or a viewer token to review them without making changes.</p>
        <label htmlFor="adminToken">Dashboard access token</label>
        <input id="adminToken" type="password" autoComplete="current-password" value={value} onChange={event => setValue(event.target.value)} placeholder="Paste your token" required />
        {error && <div className="form-error" role="alert"><CircleAlert size={16} />{error}</div>}
        <button className="button button-primary button-wide" disabled={busy}>{busy ? <RefreshCw className="spin" size={17} /> : <LockKeyhole size={17} />}{busy ? 'Checking access…' : 'Continue securely'}</button>
        <small className="login-note"><ShieldCheck size={14} /> Your token stays in this browser session.</small>
      </form>
    </section>
  </main>;
}

function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem(tokenKey) || '');
  const [view, setView] = useState<View>('overview');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [customers, setCustomers] = useState<Party[]>([]);
  const [suppliers, setSuppliers] = useState<Party[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [period, setPeriod] = useState('today');
  const [theme, setTheme] = useState(() => localStorage.getItem('dukaanai_theme') || 'light');
  const [busy, setBusy] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [toast, setToast] = useState<{ message: string; error?: boolean } | null>(null);
  const [demoText, setDemoText] = useState('');
  const [demoType, setDemoType] = useState<'audio' | 'text'>('text');
  const [demoSampleLanguage, setDemoSampleLanguage] = useState('ur-Latn');
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoNotice, setDemoNotice] = useState('');
  const [showTranscript, setShowTranscript] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [entryFormOpen, setEntryFormOpen] = useState(false);
  const [productFormOpen, setProductFormOpen] = useState(false);
  const [productForm, setProductForm] = useState<ProductForm>(emptyProductForm);
  const [productToEdit, setProductToEdit] = useState<Product | null>(null);
  const [productSaving, setProductSaving] = useState(false);
  const [partyKind, setPartyKind] = useState<'customers' | 'suppliers' | null>(null);
  const [partyName, setPartyName] = useState('');
  const [partySaving, setPartySaving] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<Transaction | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseBusy, setReverseBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('dukaanai_theme', theme);
  }, [theme]);

  useEffect(() => () => {
    recorderRef.current?.stop();
    streamRef.current?.getTracks().forEach(track => track.stop());
  }, []);

  useEffect(() => {
    if (token) void refreshAll();
  }, [token]);

  useEffect(() => {
    if (!token) return;
    if (view === 'audit') void loadAudit();
    if (view === 'conversations') void loadConversations();
    if (view === 'reports') void loadReport(period);
  }, [view, period, token]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    if (!partyKind && !reverseTarget) return;
    const priorOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function onModalKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setPartyKind(null);
        setReverseTarget(null);
      }
      if (event.key !== 'Tab') return;
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
      const focusable = dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [href]');
      if (!focusable?.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onModalKeyDown);
    return () => {
      document.body.style.overflow = priorOverflow;
      document.removeEventListener('keydown', onModalKeyDown);
    };
  }, [partyKind, reverseTarget]);

  async function onLogin(value: string) {
    const sessionInfo = await request<Session>('/api/session', value);
    await request<Health>('/api/integrations/health', value);
    sessionStorage.setItem(tokenKey, value);
    setToken(value);
    setSession(sessionInfo);
    setErrorMessage('');
  }

  function signOut() {
    sessionStorage.removeItem(tokenKey);
    setToken('');
    setSession(null);
    setOverview(null);
    setToast(null);
  }

  async function refreshAll() {
    if (!token) return;
    setBusy(true);
    try {
      const values = await Promise.all([
        request<Session>('/api/session', token),
        request<Overview>('/api/overview', token),
        request<Product[]>('/api/products', token),
        request<Transaction[]>('/api/transactions', token),
        request<Party[]>('/api/customers', token),
        request<Party[]>('/api/suppliers', token),
        request<Health>('/api/integrations/health', token)
      ]);
      setSession(values[0]); setOverview(values[1]); setProducts(values[2]); setTransactions(values[3]);
      setCustomers(values[4]); setSuppliers(values[5]); setHealth(values[6]);
      setErrorMessage('');
    } catch (reason) { handleError(reason); }
    finally { setBusy(false); }
  }

  async function loadAudit() {
    try { setAudit(await request<AuditEntry[]>('/api/audit', token)); }
    catch (reason) { handleError(reason); }
  }

  async function loadConversations() {
    try { setConversations(await request<Conversation[]>('/api/conversations', token)); }
    catch (reason) { handleError(reason); }
  }

  async function loadReport(selectedPeriod: string) {
    try { setReport(await request<Report>('/api/reports?period=' + encodeURIComponent(selectedPeriod), token)); }
    catch (reason) { handleError(reason); }
  }

  function handleError(reason: unknown) {
    const error = reason as Error & { status?: number };
    if (error.status === 401) {
      sessionStorage.removeItem(tokenKey);
      setToken('');
      setSession(null);
      setErrorMessage('Your token was not accepted. Please sign in again.');
      return;
    }
    setToast({ message: error.message || 'Something went wrong. Please try again.', error: true });
  }

  function goTo(next: View) {
    setView(next);
    setMobileNav(false);
    setProductFormOpen(false);
    setProductToEdit(null);
    setEntryFormOpen(false);
  }

  async function submitDemo(event: React.FormEvent) {
    event.preventDefault();
    setDemoBusy(true); setDemoNotice('');
    try {
      await request('/api/demo/messages', token, { method: 'POST', body: JSON.stringify({ text: demoText, type: demoType }) });
      setDemoNotice('Message received. Waiting for the assistant to process it…');
      for (let attempt = 0; attempt < 6; attempt += 1) {
        await new Promise(resolve => window.setTimeout(resolve, 800));
        await refreshAll();
        await loadConversations();
      }
      setDemoNotice('The demo message has gone through the processing queue. Check the WhatsApp log for its reply.');
    } catch (reason) { setDemoNotice((reason as Error).message || 'Could not send the demo message.'); }
    finally { setDemoBusy(false); }
  }

  function loadDemoSample() {
    const sample=demoTranscriptSamples.find(item=>item.id===demoSampleLanguage) ?? demoTranscriptSamples[0];
    setDemoText(sample.text);
    const simulatedVoice=health?.stt==='mock';
    setDemoType(simulatedVoice?'audio':'text');
    setDemoNotice(simulatedVoice
      ? `${sample.label} sample loaded. It will use the simulated voice transcript path; this is fixed text, not a recording.`
      : `${sample.label} sample loaded as reviewed text. Configure a live speech provider to test actual recordings.`);
  }

  function readAssistantReply(text:string, language:string) {
    if(!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance==='undefined') {
      setToast({message:'This browser does not support on-device speech playback.',error:true});
      return;
    }
    const langPrefix:Record<string,string>={'ur':'ur','ur-Latn':'ur','pa':'pa','ps':'ps','sd':'sd','skr':'skr','bal':'bal','hi':'hi','en':'en'};
    const prefix=langPrefix[language] ?? language.split('-')[0];
    const voices=window.speechSynthesis.getVoices();
    const voice=voices.find(candidate=>candidate.lang.toLowerCase().startsWith(prefix.toLowerCase()))
      ?? (language==='ur-Latn'?voices.find(candidate=>candidate.lang.toLowerCase().startsWith('en')):undefined);
    if(!voice) {
      setToast({message:`No matching speech voice is installed in this browser. The text reply is still available.`});
      return;
    }
    window.speechSynthesis.cancel();
    const utterance=new SpeechSynthesisUtterance(text);
    utterance.voice=voice; utterance.lang=voice.lang;
    utterance.onerror=()=>setToast({message:'The browser could not play this reply. Check its sound settings.',error:true});
    window.speechSynthesis.speak(utterance);
  }

  async function transcribeRecording(blob: Blob) {
    if (blob.size > 25_000_000) { setDemoNotice('That recording is too large. Keep it under 25 MB and try again.'); return; }
    setTranscribing(true); setDemoNotice('Sending the recording securely for transcription…');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read the recording.'));
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read the recording.'));
        reader.readAsDataURL(blob);
      });
      const mimeType = blob.type.split(';')[0] || 'audio/webm';
      const result = await request<{ transcript: string; language: string }>('/api/demo/voice/transcribe', token, {
        method: 'POST', body: JSON.stringify({ audioBase64: dataUrl.slice(dataUrl.indexOf(',') + 1), mimeType })
      });
      setDemoText(result.transcript); setDemoType('text');
      setDemoNotice(`Transcript ready (${result.language}). Review or correct it, then send it to the assistant. No audio file was stored.`);
    } catch (reason) { setDemoNotice((reason as Error).message || 'Could not transcribe this recording.'); }
    finally { setTranscribing(false); }
  }

  async function startVoiceRecording() {
    if (!window.isSecureContext && !['localhost', '127.0.0.1'].includes(window.location.hostname)) {
      setDemoNotice('Microphone access requires HTTPS. Open this dashboard over a secure connection and try again.'); return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setDemoNotice('This browser does not support microphone recording. Type a message or use another browser.'); return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream; audioChunksRef.current = [];
      const preferredType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
      const recorder = preferredType ? new MediaRecorder(stream, { mimeType: preferredType }) : new MediaRecorder(stream);
      recorder.ondataavailable = event => { if (event.data.size) audioChunksRef.current.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        stream.getTracks().forEach(track => track.stop()); streamRef.current = null; recorderRef.current = null;
        setRecording(false);
        if (blob.size) void transcribeRecording(blob); else setDemoNotice('No audio was captured. Please try again.');
      };
      recorderRef.current = recorder; recorder.start(); setRecording(true);
      setDemoNotice('Recording. Speak clearly, then press Stop recording.');
    } catch (reason) {
      setDemoNotice(reason instanceof DOMException && reason.name === 'NotAllowedError'
        ? 'Microphone access was blocked. Allow microphone access for this page and try again.'
        : 'Could not start the microphone. Check that it is connected and not in use.');
    }
  }

  function stopVoiceRecording() {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  }

  async function saveProduct(event: React.FormEvent) {
    event.preventDefault();
    setProductSaving(true);
    const payload: Record<string, unknown> = {
      name: productForm.name.trim(), unit: productForm.unit,
      minimumStock: Number(productForm.minimumStock || '0'),
      aliases: productForm.aliases.split(',').map(value => value.trim()).filter(Boolean)
    };
    if (productForm.sellPrice) payload.sellPrice = Number(productForm.sellPrice);
    if (productForm.costPrice) payload.costPrice = Number(productForm.costPrice);
    try {
      await request('/api/products', token, { method: 'POST', body: JSON.stringify(payload) });
      setProductForm(emptyProductForm); setProductFormOpen(false);
      setToast({ message: 'Product added to your inventory.' });
      await refreshAll();
    } catch (reason) { setToast({ message: (reason as Error).message, error: true }); }
    finally { setProductSaving(false); }
  }

  async function saveParty(event: React.FormEvent) {
    event.preventDefault();
    if (!partyKind) return;
    setPartySaving(true);
    try {
      await request('/api/' + partyKind, token, { method: 'POST', body: JSON.stringify({ name: partyName.trim() }) });
      setPartyName(''); setPartyKind(null);
      setToast({ message: partyKind === 'customers' ? 'Customer added.' : 'Supplier added.' });
      await refreshAll();
    } catch (reason) { setToast({ message: (reason as Error).message, error: true }); }
    finally { setPartySaving(false); }
  }

  async function reverseTransaction(event: React.FormEvent) {
    event.preventDefault();
    if (!reverseTarget) return;
    setReverseBusy(true);
    try {
      await request('/api/transactions/' + encodeURIComponent(reverseTarget.id) + '/reverse', token, {
        method: 'POST', body: JSON.stringify({ reason: reverseReason.trim() })
      });
      setReverseTarget(null); setReverseReason('');
      setToast({ message: 'Transaction reversed. The original record remains in history.' });
      await refreshAll();
    } catch (reason) { setToast({ message: (reason as Error).message, error: true }); }
    finally { setReverseBusy(false); }
  }

  async function saveSetting(key: string, value: unknown) {
    try {
      await request('/api/settings', token, { method: 'PATCH', body: JSON.stringify({ [key]: value }) });
      setToast({ message: 'Business preference saved.' });
      await refreshAll();
    } catch (reason) { handleError(reason); }
  }

  if (!token) return <LoginScreen onLogin={onLogin} initialError={errorMessage} />;

  const timezone = overview?.businessTimezone || 'Asia/Karachi';
  const isOwner = session?.role === 'owner';
  const currentTitle = pageNames[view];
  const summary = overview?.summary || {};
  const lowStock = overview?.lowStock || [];
  const visibleTransactions = transactions;
  const greeting = 'Assalam-o-alaikum';
  const filteredDues = view === 'customers' ? customers : suppliers;

  return <div className={'app-frame' + (mobileNav ? ' nav-open' : '')}>
    <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)} />
    <aside className="sidebar" id="mainNavigation">
      <a className="brand" href="/" aria-label="DukaanAI home" onClick={event => event.preventDefault()}>
        <span className="brand-mark"><BriefcaseBusiness size={19} strokeWidth={2.1} /></span>
        <span className="brand-copy"><strong>DukaanAI</strong><small>SHOP MANAGEMENT</small></span>
      </a>
      <div className="business-switcher"><span className="business-avatar">{(overview?.businessName || 'DS').slice(0, 1).toUpperCase()}</span><span><strong>{overview?.businessName || 'My shop'}</strong><small>{isOwner?'Owner access':'Read-only access'}</small></span><ChevronDown size={15} /></div>
      <span className="nav-label">WORKSPACE</span>
      <nav className="main-nav" aria-label="Main navigation">
        {navItems.map(({ id, label, Icon }) => <button key={id} className={'nav-link' + (view === id ? ' selected' : '')} aria-label={label} aria-current={view === id ? 'page' : undefined} onClick={() => goTo(id)}>
          <Icon size={18} strokeWidth={1.8} /><span>{label}</span>{id === 'inventory' && lowStock.length > 0 && <span className="nav-count">{lowStock.length}</span>}
        </button>)}
      </nav>
      <div className="sidebar-footer">
        <div className={'sidebar-health' + (health?.database !== 'ready' || health?.whatsapp.status !== 'ready' ? ' degraded' : '')}>
          <span className="health-light" />
          <span><strong>{health?.database === 'ready' ? 'System is running' : 'Checking services'}</strong><small>{health?.whatsapp?.status === 'ready' ? 'All connections ready' : 'Demo integrations active'}</small></span>
        </div>
        <div className="sidebar-note"><Sparkles size={15} /><span>WhatsApp stays the easiest way to run your shop.</span></div>
        <button className="sidebar-logout" aria-label="Lock dashboard" onClick={signOut}><LogOut size={16} /> Lock dashboard</button>
      </div>
    </aside>

    <div className="main-column">
      <header className="topbar">
        <div className="topbar-leading">
          <button className="icon-button mobile-menu" aria-label="Open navigation" aria-controls="mainNavigation" aria-expanded={mobileNav} onClick={() => setMobileNav(true)}><Menu size={19} /></button>
          <div className="breadcrumb"><span>{overview?.businessName || 'My shop'}</span><span className="breadcrumb-divider">/</span><strong>{currentTitle}</strong></div>
        </div>
        <div className="topbar-actions">
          <span className="top-date"><CalendarDays size={15} />{dateLabel(timezone)}</span>
          <label className="language-picker"><span>Replies in</span><select value={overview?.preferredLanguage || 'auto'} onChange={event => void saveSetting('preferredLanguage', event.target.value)} aria-label="Preferred reply language" disabled={!isOwner}>
            {languageOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <button className="icon-button" aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'} onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>{theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}</button>
          <button className="icon-button refresh-button" aria-label="Refresh business data" title="Refresh business data" onClick={() => void refreshAll()} disabled={busy}><RefreshCw size={17} className={busy ? 'spin' : ''} /></button>
          <button className="profile-button" aria-label="Lock dashboard" onClick={signOut}><span className="profile-avatar">{(overview?.businessName || 'DS').slice(0, 1).toUpperCase()}</span><ChevronDown size={14} /></button>
        </div>
      </header>

      <main className="page-content">
        {!overview ? <div className="loading-panel"><RefreshCw className="spin" size={20} /><span>Loading your business records…</span></div> : <>
          {view === 'overview' && <section className="page-view">
            <div className="welcome-row">
              <div><div className="welcome-date">{dateLabel(timezone)}</div><h1>{greeting}</h1><p>Here’s what’s happening at <strong>{overview.businessName || 'your shop'}</strong> today.</p></div>
              <div className="welcome-actions"><span className="welcome-status"><span className="health-light" /> Your records are up to date</span>{isOwner&&<button className="button button-primary" onClick={() => { goTo('inventory'); setProductFormOpen(true); }}><Plus size={17} />Add product</button>}</div>
            </div>
            <div className="metric-grid">
              <article className="metric-card"><div className="metric-top"><span>Sales today</span><span className="metric-icon green"><ArrowUpRight size={18} /></span></div><strong>{money(summary.sales)}</strong><small>Recorded sales for today</small><span className="metric-rail rail-green" /></article>
              <article className="metric-card"><div className="metric-top"><span>Gross profit</span><span className="metric-icon blue"><Wallet size={17} /></span></div><strong>{money(summary.grossProfit)}</strong><small>{summary.profitComplete ? 'After known product costs' : 'Some item costs are missing'}</small><span className="metric-rail rail-blue" /></article>
              <article className="metric-card"><div className="metric-top"><span>Expenses</span><span className="metric-icon amber"><ArrowDownRight size={18} /></span></div><strong>{money(summary.expenses)}</strong><small>Business expenses today</small><span className="metric-rail rail-amber" /></article>
              <article className="metric-card"><div className="metric-top"><span>Customer dues</span><span className="metric-icon violet"><UsersRound size={17} /></span></div><strong>{money(overview.customerDues)}</strong><small>Outstanding customer balance</small><span className="metric-rail rail-violet" /></article>
            </div>

            <div className="overview-grid">
              <section className="surface low-stock-surface">
                <SectionTitle eyebrow="STOCK CHECK" title="Needs a restock?" detail="Products at or below their minimum level." action={<button className="text-action" onClick={() => goTo('inventory')}>Full inventory <ArrowRight size={15} /></button>} />
                {lowStock.length ? <div className="table-scroll"><table><thead><tr><th>Product</th><th>On hand</th><th>Minimum</th><th>Status</th></tr></thead><tbody>
                  {lowStock.slice(0, 6).map(item => <tr key={item.id}><td><strong className="table-primary">{item.name}</strong></td><td>{item.quantity} {item.unit}</td><td>{item.minimum_stock} {item.unit}</td><td><StatusPill value="Low stock" /></td></tr>)}
                </tbody></table></div> : <EmptyState title="Stock looks good" detail="No products are below their minimum stock level." Icon={BadgeCheck} />}
              </section>

              <section className="surface demo-surface">
                <div className="demo-heading"><div className="demo-icon"><Headphones size={19} /></div><span className="demo-badge"><span className="demo-dot" />DEMO</span></div>
                <span className="eyebrow">TRY THE ASSISTANT</span><h2>Say it like you normally would.</h2>
                <p className="demo-description">Record a real voice note when speech recognition is configured, or type a message to try the assistant.</p>
                <div className="voice-capture-row">
                  <button className={'button ' + (recording ? 'button-danger' : 'button-quiet')} type="button" onClick={recording ? stopVoiceRecording : () => void startVoiceRecording()} disabled={!isOwner || transcribing || demoBusy}>
                    {recording ? <><Square size={15} />Stop recording</> : transcribing ? <><RefreshCw className="spin" size={15} />Transcribing…</> : <><Mic size={16} />Record voice</>}
                  </button>
                  <span>{health?.stt === 'mock' ? 'Microphone transcription needs a configured STT provider.' : 'Your transcript will be shown for review before sending.'}</span>
                </div>
                <form onSubmit={event => void submitDemo(event)}>
                  <label htmlFor="demoMessage">Review or type your message</label>
                  <textarea id="demoMessage" value={demoText} onChange={event => setDemoText(event.target.value)} placeholder="Aaj 10 kilo cheeni 180 rupay kilo ke hisaab se bechi hai." rows={3} required disabled={!isOwner || recording || transcribing} />
                  <div className="demo-controls"><label className="compact-label" htmlFor="demoType">Message input<select id="demoType" value={demoType} onChange={event => setDemoType(event.target.value as 'audio' | 'text')} disabled={!isOwner || demoBusy}><option value="text">Reviewed transcript / text</option>{health?.stt === 'mock' && <option value="audio">Simulated voice transcript</option>}</select></label>
                    <button className="button button-primary" type="submit" disabled={!isOwner || demoBusy || recording || transcribing}>{demoBusy ? <RefreshCw className="spin" size={16} /> : <ArrowUpRight size={17} />}{demoBusy ? 'Sending…' : 'Send message'}</button></div>
                </form>
                <div className="sample-controls"><label htmlFor="demoSampleLanguage">Scripted language sample<select id="demoSampleLanguage" value={demoSampleLanguage} onChange={event=>setDemoSampleLanguage(event.target.value)} disabled={!isOwner||demoBusy}>{demoTranscriptSamples.map(sample=><option key={sample.id} value={sample.id}>{sample.label}</option>)}</select></label><button className="button button-quiet" type="button" onClick={loadDemoSample} disabled={!isOwner||demoBusy}><MessageCircle size={15}/>Load phrase</button></div>
                <div className="demo-disclaimer"><CircleAlert size={14} />These are fixed transcripts, not recordings or a claim of broad language accuracy. Live microphone audio needs a configured speech provider.</div>
                {demoNotice && <div className="inline-notice" role="status" aria-live="polite">{demoNotice}</div>}
              </section>
            </div>

            <section className="surface recent-surface">
              <SectionTitle eyebrow="LATEST ACTIVITY" title="Recent transactions" detail="The latest records added to your business." action={<button className="text-action" onClick={() => goTo('transactions')}>See all <ArrowRight size={15} /></button>} />
              <TransactionTable items={transactions.slice(0, 6)} timezone={timezone} emptyTitle="No transactions yet" emptyDetail="New sales, purchases and payments will appear here." />
            </section>

            <section className="preferences-surface">
              <div className="preferences-copy"><div className="preferences-icon"><Settings2 size={18} /></div><div><span className="eyebrow">BUSINESS RULES</span><h2>How your shop runs</h2><p>Choose the defaults used by your assistant.</p></div></div>
              <div className="preference-controls">
                <label className="preference-select">Default sale type<select value={overview.defaultPaymentType || 'cash'} onChange={event => void saveSetting('defaultPaymentType', event.target.value)} disabled={!isOwner}><option value="cash">Cash sale</option><option value="credit">Credit sale</option></select></label>
                <label className="switch-row"><input type="checkbox" checked={Boolean(overview.allowNegativeStock)} onChange={event => void saveSetting('allowNegativeStock', event.target.checked)} disabled={!isOwner} /><span className="switch-track" aria-hidden="true" /><span><strong>Allow negative stock</strong><small>Let sales continue when stock is low</small></span></label>
              </div>
            </section>

            <section className="surface health-surface">
              <SectionTitle eyebrow="CONNECTIONS" title="Integration health" detail="Services connected to your assistant." action={<button className="text-action" onClick={() => void refreshAll()}><RefreshCw size={14} />Refresh</button>} />
              <HealthGrid health={health} />
            </section>
          </section>}

          {view === 'inventory' && <section className="page-view">
            <PageHeader eyebrow="YOUR CATALOG" title="Inventory" detail="Keep product names, prices and stock in one place." action={isOwner && <button className="button button-primary" onClick={() => setProductFormOpen(!productFormOpen)}><Plus size={17} />Add product</button>} />
            <div className="inventory-summary"><div><span>Products</span><strong>{products.length}</strong></div><div><span>Need attention</span><strong className={lowStock.length ? 'text-warning' : ''}>{lowStock.length}</strong></div><div><span>Stock policy</span><strong>{overview.allowNegativeStock ? 'Negative allowed' : 'Stock protected'}</strong></div></div>
            {productFormOpen && <section className="surface form-surface"><div className="form-heading"><div><span className="eyebrow">NEW ITEM</span><h2>Add a product</h2><p>Prices are optional if you do not have them yet.</p></div><button className="icon-button" aria-label="Close product form" onClick={() => setProductFormOpen(false)}><X size={18} /></button></div>
              <form className="product-form" onSubmit={event => void saveProduct(event)}>
                <label>Product name<input value={productForm.name} onChange={event => setProductForm({ ...productForm, name: event.target.value })} placeholder="e.g. Cheeni" required maxLength={120} /></label>
                <label>Unit<select value={productForm.unit} onChange={event => setProductForm({ ...productForm, unit: event.target.value })}><option value="kg">Kilogram (kg)</option><option value="g">Gram (g)</option><option value="l">Litre (l)</option><option value="ml">Millilitre (ml)</option><option value="piece">Piece</option><option value="packet">Packet</option><option value="carton">Carton</option></select></label>
                <label>Sell price <span className="field-hint">PKR per unit</span><input type="number" min="0.01" step="0.01" value={productForm.sellPrice} onChange={event => setProductForm({ ...productForm, sellPrice: event.target.value })} placeholder="Optional" /></label>
                <label>Cost price <span className="field-hint">PKR per unit</span><input type="number" min="0.01" step="0.01" value={productForm.costPrice} onChange={event => setProductForm({ ...productForm, costPrice: event.target.value })} placeholder="Optional" /></label>
                <label>Minimum stock<input type="number" min="0" step="0.001" value={productForm.minimumStock} onChange={event => setProductForm({ ...productForm, minimumStock: event.target.value })} /></label>
                <label>Other names <span className="field-hint">Separate with commas</span><input value={productForm.aliases} onChange={event => setProductForm({ ...productForm, aliases: event.target.value })} placeholder="Sugar, cheeni" /></label>
                <div className="form-actions"><button type="button" className="button button-quiet" onClick={() => setProductFormOpen(false)}>Cancel</button><button className="button button-primary" disabled={productSaving}>{productSaving ? 'Saving…' : <><Check size={16} />Save product</>}</button></div>
              </form>
            </section>}
            {productToEdit && isOwner && <EditProductForm product={productToEdit} token={token} onCancel={() => setProductToEdit(null)} onSaved={async () => { setProductToEdit(null); setToast({ message: 'Product details updated.' }); await refreshAll(); }} />}
            <section className="surface data-surface"><SectionTitle title="All products" detail="Stock and prices from your live inventory." action={<div className="data-count">{products.length} products</div>} />
              {products.length ? <div className="table-scroll"><table><thead><tr><th>Product</th><th>Also known as</th><th>Available stock</th><th>Minimum</th><th>Sell price</th><th>Cost</th><th>Status</th>{isOwner && <th>Action</th>}</tr></thead><tbody>
                {products.map(item => <tr key={item.id}><td><strong className="table-primary">{item.name}</strong></td><td className="muted-cell">{item.aliases?.length ? item.aliases.join(', ') : '—'}</td><td>{item.stock} {item.unit}</td><td>{item.minimum_stock} {item.unit}</td><td>{item.sell_price ? money(item.sell_price) : '—'}</td><td>{item.cost_price ? money(item.cost_price) : '—'}</td><td><StatusPill value={Number(item.stock) <= Number(item.minimum_stock) ? 'Low stock' : 'In stock'} /></td>{isOwner && <td><button className="text-action" onClick={() => setProductToEdit(item)}>Edit details</button></td>}</tr>)}
              </tbody></table></div> : <EmptyState title="Your catalog is ready for its first product" detail="Add a product to start tracking stock and prices." Icon={PackagePlus} />}
            </section>
          </section>}

          {view === 'transactions' && <section className="page-view"><PageHeader eyebrow="BUSINESS LEDGER" title="Transactions" detail="Sales, purchases, expenses and payments in one timeline." action={<div className="header-actions">{isOwner && <button className="button button-primary" onClick={() => setEntryFormOpen(!entryFormOpen)}><Plus size={16} />Record entry</button>}<button className="button button-quiet" onClick={() => void refreshAll()}><RefreshCw size={16} className={busy ? 'spin' : ''} />Refresh list</button></div>} />
            <div className="ledger-callout"><ShieldCheck size={18} /><span>Financial records are preserved. Corrections create an audited reversal so the original entry remains available.</span></div>
            {entryFormOpen && isOwner && <RecordEntryForm products={products} customers={customers} suppliers={suppliers} token={token} onCancel={() => setEntryFormOpen(false)} onSaved={async () => { setEntryFormOpen(false); setToast({ message: 'Entry recorded in the business ledger.' }); await refreshAll(); }} />}
            <section className="surface data-surface"><TransactionTable items={visibleTransactions} timezone={timezone} emptyTitle="No transactions recorded" emptyDetail="Business activity will appear here when a sale, purchase, expense or payment is recorded." onReverse={isOwner ? setReverseTarget : undefined} showActions={isOwner} /></section>
          </section>}

          {(view === 'customers' || view === 'suppliers') && <section className="page-view"><PageHeader eyebrow={view === 'customers' ? 'CUSTOMER ACCOUNTS' : 'SUPPLIER ACCOUNTS'} title={view === 'customers' ? 'Customers' : 'Suppliers'} detail={view === 'customers' ? 'Keep customer balances easy to find.' : 'Track supplier balances and outstanding amounts.'} action={isOwner && <button className="button button-primary" onClick={() => { setPartyName(''); setPartyKind(view); }}><Plus size={17} />Add {view === 'customers' ? 'customer' : 'supplier'}</button>} />
            <div className="ledger-total"><div className="ledger-total-icon">{view === 'customers' ? <UsersRound size={20} /> : <Truck size={20} />}</div><div><span>Total outstanding</span><strong>{money(view === 'customers' ? overview.customerDues : overview.supplierDues)}</strong></div><span className="ledger-total-caption">{filteredDues.length} {view === 'customers' ? 'customers' : 'suppliers'}</span></div>
            <section className="surface data-surface"><SectionTitle title={view === 'customers' ? 'Customer balances' : 'Supplier balances'} detail={view === 'customers' ? 'Outstanding amounts customers owe your shop.' : 'Amounts your shop owes suppliers.'} />
              {filteredDues.length ? <div className="table-scroll"><table><thead><tr><th>Name</th><th>Account balance</th><th>Account status</th></tr></thead><tbody>{filteredDues.map(person => <tr key={person.id}><td><div className="person-cell"><span className="person-avatar">{person.name.slice(0, 1).toUpperCase()}</span><strong className="table-primary">{person.name}</strong></div></td><td className="amount-cell">{money(person.balance)}</td><td><StatusPill value={Number(person.balance) > 0 ? 'Outstanding' : 'Settled'} /></td></tr>)}</tbody></table></div> : <EmptyState title={'No ' + (view === 'customers' ? 'customers' : 'suppliers') + ' yet'} detail="Add a name to start keeping track of this account." Icon={view === 'customers' ? UsersRound : Truck} />}
            </section>
          </section>}

          {view === 'reports' && <section className="page-view"><PageHeader eyebrow="BUSINESS SUMMARY" title="Reports" detail="A clear view of what came in, went out and remains due." action={<label className="period-picker"><span>Period</span><select value={period} onChange={event => setPeriod(event.target.value)}><option value="today">Today</option><option value="week">This week</option><option value="month">This month</option><option value="all">All time</option></select></label>} />
            <div className="report-banner"><div className="report-banner-icon"><ChartNoAxesCombined size={22} /></div><div><span>BUSINESS REPORT</span><strong>{period === 'today' ? 'Today’s summary' : period === 'week' ? 'This week’s summary' : period === 'month' ? 'This month’s summary' : 'All-time summary'}</strong></div><div className="report-banner-meta"><Clock3 size={15} /> Updated from your records</div></div>
            <section className="surface report-surface"><div className="report-group-heading"><span>Money in</span><small>Sales and other income</small></div><div className="report-grid">
              <ReportCard label="Sales" value={report?.sales} Icon={ArrowUpRight} tone="green" /><ReportCard label="Other income" value={report?.otherIncome} Icon={Wallet} tone="blue" /><ReportCard label="Collections" value={report?.collections} Icon={CircleCheck} tone="green" />
            </div><div className="report-group-heading"><span>Money out and balances</span><small>Costs, expenses and outstanding accounts</small></div><div className="report-grid">
              <ReportCard label="Purchases" value={report?.purchases} Icon={PackagePlus} tone="blue" /><ReportCard label="Expenses" value={report?.expenses} Icon={ArrowDownRight} tone="amber" /><ReportCard label="Customer dues" value={report?.customerDues} Icon={UsersRound} tone="violet" /><ReportCard label="Supplier dues" value={report?.supplierDues} Icon={Truck} tone="violet" />
            </div><div className="profit-grid"><ReportCard label="Gross profit" value={report?.grossProfit} Icon={Activity} tone="green" prominent /><ReportCard label="Net profit" value={report?.netProfit} Icon={Wallet} tone="green" prominent /></div>
              <div className="report-footnote"><CircleAlert size={16} /><span>{report?.profitComplete ? 'Gross profit is sales less known product costs. Net profit also subtracts expenses and adds other income.' : 'Profit is incomplete because one or more sold products have no recorded cost. Sales revenue is not shown as profit.'}</span></div>
            </section>
          </section>}

          {view === 'audit' && <section className="page-view"><PageHeader eyebrow="RECORD HISTORY" title="Audit history" detail="A trace of important business changes and corrections." action={<button className="button button-quiet" onClick={() => void loadAudit()}><RefreshCw size={16} />Refresh</button>} />
            <div className="ledger-callout"><ShieldCheck size={18} /><span>Audit entries are kept with their original transaction history to help you review what changed and when.</span></div>
            <section className="surface data-surface"><SectionTitle title="Recent changes" detail="The latest 100 recorded business actions." />
              {audit.length ? <div className="table-scroll"><table><thead><tr><th>When</th><th>By</th><th>Action</th><th>Record</th><th>Details</th></tr></thead><tbody>{audit.map(item => <tr key={item.id}><td>{dateTime(item.created_at, timezone)}</td><td><StatusPill value={item.actor_type} /></td><td className="table-primary">{String(item.action || '').replaceAll('.', ' ')}</td><td>{item.entity_type}{item.entity_id ? ' · ' + item.entity_id : ''}</td><td className="audit-details">{JSON.stringify(item.details || {})}</td></tr>)}</tbody></table></div> : <EmptyState title="No audit entries yet" detail="When business records change, the history will appear here." Icon={FileClock} />}
            </section>
          </section>}

          {view === 'conversations' && <section className="page-view"><PageHeader eyebrow="ASSISTANT ACTIVITY" title="WhatsApp log" detail="Review incoming messages and assistant replies." action={<button className="button button-quiet" onClick={() => void loadConversations()}><RefreshCw size={16} />Refresh log</button>} />
            <div className="privacy-callout"><ShieldCheck size={17} /><span>Conversation text is sensitive. Hide it when you are reviewing the log with someone else.</span><button className="text-action" onClick={() => setShowTranscript(!showTranscript)}>{showTranscript ? <><EyeOff size={15} />Hide messages</> : <><Eye size={15} />Show messages</>}</button></div>
            <section className="surface data-surface"><SectionTitle title="Recent messages" detail="Latest messages for this business." action={<span className="data-count">{conversations.length} messages</span>} />
              {conversations.length ? <div className="conversation-list">{conversations.map((item, index) => <article className="conversation-item" key={item.id + '-' + index}><span className={'conversation-avatar ' + (item.direction === 'inbound' ? 'inbound' : 'outbound')}>{item.direction === 'inbound' ? <UsersRound size={16} /> : <Sparkles size={16} />}</span><div className="conversation-main"><div className="conversation-meta"><strong>{item.direction === 'inbound' ? 'Shopkeeper' : 'Assistant'}</strong><span>{item.message_type}</span><time>{dateTime(item.created_at, timezone)}</time></div><p>{showTranscript ? (item.text_body || '[' + item.message_type + ' message]') : 'Message hidden for privacy'}</p>{showTranscript&&item.direction!=='inbound'&&item.text_body&&<button className="local-speech-button" type="button" onClick={()=>readAssistantReply(item.text_body!,item.preferred_language)}><Volume2 size={15}/>Read aloud on this device</button>}</div><StatusPill value={item.status} /></article>)}</div> : <EmptyState title="No messages yet" detail="Messages received through WhatsApp will appear here." Icon={MessageCircle} />}
            </section>
          </section>}
        </>}
      </main>
    </div>

    {toast && <div className={'toast-message' + (toast.error ? ' is-error' : '')} role="status"><span className="toast-icon">{toast.error ? <CircleAlert size={17} /> : <CircleCheck size={17} />}</span><span>{toast.message}</span><button aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={16} /></button></div>}
    {partyKind && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setPartyKind(null); }}><form className="modal-card" role="dialog" aria-modal="true" aria-labelledby="partyTitle" onSubmit={event => void saveParty(event)}>
      <div className="modal-icon"><UsersRound size={20} /></div><button type="button" className="modal-close" aria-label="Close" onClick={() => setPartyKind(null)}><X size={18} /></button>
      <span className="eyebrow">NEW ACCOUNT</span><h2 id="partyTitle">Add {partyKind === 'customers' ? 'customer' : 'supplier'}</h2><p>Use the name you will say in a WhatsApp message.</p>
      <label htmlFor="partyName">Full name</label><input id="partyName" autoFocus value={partyName} onChange={event => setPartyName(event.target.value)} placeholder="e.g. Ali Khan" required maxLength={120} />
      <div className="form-actions"><button type="button" className="button button-quiet" onClick={() => setPartyKind(null)}>Cancel</button><button className="button button-primary" disabled={partySaving}>{partySaving ? 'Saving…' : <><Check size={16} />Save account</>}</button></div>
    </form></div>}
    {reverseTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setReverseTarget(null); }}><form className="modal-card" role="dialog" aria-modal="true" aria-labelledby="reverseTitle" onSubmit={event => void reverseTransaction(event)}>
      <div className="modal-icon warning"><CircleAlert size={20} /></div><button type="button" className="modal-close" aria-label="Close" onClick={() => setReverseTarget(null)}><X size={18} /></button>
      <span className="eyebrow">AUDITED CORRECTION</span><h2 id="reverseTitle">Reverse this transaction?</h2><p>The original record stays in your history. A reversal will create a new entry and restore the linked stock or balance.</p>
      <div className="reverse-summary"><span>{reverseTarget.transaction_type.replaceAll('_', ' ')}</span><strong>{money(reverseTarget.amount)}</strong></div>
      <label htmlFor="reverseReason">Reason for correction</label><textarea id="reverseReason" autoFocus value={reverseReason} onChange={event => setReverseReason(event.target.value)} placeholder="Explain what needs correcting" minLength={3} maxLength={240} required rows={3} />
      <div className="form-actions"><button type="button" className="button button-quiet" onClick={() => setReverseTarget(null)}>Keep transaction</button><button className="button button-danger" disabled={reverseBusy}>{reverseBusy ? 'Reversing…' : 'Reverse transaction'}</button></div>
    </form></div>}
  </div>;
}

function PageHeader({ eyebrow, title, detail, action }: { eyebrow: string; title: string; detail: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{detail}</p></div>{action}</div>;
}

function TransactionTable({ items, timezone, emptyTitle, emptyDetail, onReverse, showActions = false }: { items: Transaction[]; timezone: string; emptyTitle: string; emptyDetail: string; onReverse?: (item: Transaction) => void; showActions?: boolean }) {
  if (!items.length) return <EmptyState title={emptyTitle} detail={emptyDetail} Icon={FileText} />;
  return <div className="table-scroll"><table><thead><tr><th>Type</th><th>Person or category</th><th>Date</th><th>Status</th><th className="align-right">Amount</th>{showActions && <th><span className="sr-only">Actions</span></th>}</tr></thead><tbody>{items.map(item => <tr key={item.id}><td><span className="transaction-type"><span className="type-mark"><Wallet size={14} /></span>{item.transaction_type.replaceAll('_', ' ')}</span></td><td>{item.party || '—'}</td><td>{dateTime(item.created_at, timezone)}</td><td><StatusPill value={item.status} /></td><td className="align-right amount-cell">{money(item.amount)}</td>{showActions && <td className="action-cell">{item.status === 'posted' && onReverse && <button className="text-action reverse-action" onClick={() => onReverse(item)}>Reverse</button>}</td>}</tr>)}</tbody></table></div>;
}

function EditProductForm({product,token,onCancel,onSaved}:{product:Product;token:string;onCancel:()=>void;onSaved:()=>Promise<void>}){
  const [sellPrice,setSellPrice]=useState(product.sell_price??'');const [costPrice,setCostPrice]=useState(product.cost_price??'');
  const [minimumStock,setMinimumStock]=useState(product.minimum_stock);const [aliases,setAliases]=useState(product.aliases.join(', '));
    const [saving,setSaving]=useState(false);const [error,setError]=useState('');const idempotencyKey=useRef(globalThis.crypto.randomUUID());
  async function submit(event:React.FormEvent){
    event.preventDefault();setSaving(true);setError('');
    const payload:Record<string,unknown>={minimumStock:Number(minimumStock),aliases:aliases.split(',').map(value=>value.trim()).filter(Boolean)};
    if(sellPrice.trim())payload.sellPrice=Number(sellPrice);
    if(costPrice.trim())payload.costPrice=Number(costPrice);
    try{
      await request('/api/products/'+encodeURIComponent(product.id),token,{method:'PATCH',headers:{'Idempotency-Key':idempotencyKey.current},body:JSON.stringify(payload)});
      await onSaved();
    }catch(reason){setError((reason as Error).message||'Could not update this product.');}
    finally{setSaving(false);}
  }
  return <section className="surface form-surface"><div className="form-heading"><div><span className="eyebrow">EDIT CATALOG ITEM</span><h2>{product.name}</h2><p>Product unit: {product.unit}. Leave a price blank to keep its current value.</p></div><button className="icon-button" aria-label="Close product editor" onClick={onCancel}><X size={18}/></button></div>
    <form className="product-form operation-form" onSubmit={event=>void submit(event)}>
      <label>Sell price <span className="field-hint">PKR per {product.unit}</span><input type="number" min="0.01" step="0.01" value={sellPrice} onChange={event=>setSellPrice(event.target.value)} /></label>
      <label>Cost price <span className="field-hint">PKR per {product.unit}</span><input type="number" min="0.01" step="0.01" value={costPrice} onChange={event=>setCostPrice(event.target.value)} /></label>
      <label>Minimum stock ({product.unit})<input type="number" min="0" step="0.001" value={minimumStock} onChange={event=>setMinimumStock(event.target.value)} required /></label>
      <label className="wide-field">Add product aliases <span className="field-hint">Separate with commas; existing aliases stay</span><input value={aliases} onChange={event=>setAliases(event.target.value)} maxLength={1600} /></label>
      {error&&<div className="form-error operation-error" role="alert"><CircleAlert size={15}/>{error}</div>}
      <div className="form-actions"><button type="button" className="button button-quiet" onClick={onCancel}>Cancel</button><button className="button button-primary" disabled={saving}>{saving?<><RefreshCw className="spin" size={15}/>Saving…</>:<><Check size={16}/>Save changes</>}</button></div>
    </form>
  </section>;
}

type EntryKind = 'RECORD_SALE'|'RECORD_PURCHASE'|'RECORD_EXPENSE'|'RECORD_INCOME'|'RECORD_CUSTOMER_PAYMENT'|'RECORD_SUPPLIER_PAYMENT'|'ADD_STOCK'|'REMOVE_STOCK';
function RecordEntryForm({products,customers,suppliers,token,onCancel,onSaved}:{products:Product[];customers:Party[];suppliers:Party[];token:string;onCancel:()=>void;onSaved:()=>Promise<void>}){
  const [kind,setKind]=useState<EntryKind>('RECORD_SALE');
  const [productName,setProductName]=useState('');const [quantity,setQuantity]=useState('');const [unitPrice,setUnitPrice]=useState('');
  const [paymentType,setPaymentType]=useState<'cash'|'credit'>('cash');const [customerName,setCustomerName]=useState('');const [supplierName,setSupplierName]=useState('');
  const [amount,setAmount]=useState('');const [category,setCategory]=useState('');const [description,setDescription]=useState('');
  const [saving,setSaving]=useState(false);const [error,setError]=useState('');const idempotencyKey=useRef(globalThis.crypto.randomUUID());
  const inventoryKinds=['RECORD_SALE','RECORD_PURCHASE','ADD_STOCK','REMOVE_STOCK'].includes(kind);
  const paymentKind=kind==='RECORD_CUSTOMER_PAYMENT'||kind==='RECORD_SUPPLIER_PAYMENT';
  const selectedProduct=products.find(product=>product.name===productName);
  async function submit(event:React.FormEvent){
    event.preventDefault();setSaving(true);setError('');
    const payload:Record<string,unknown>={intent:kind};
    if(inventoryKinds){payload.productName=productName;payload.quantity=Number(quantity);payload.unit=selectedProduct?.unit;}
    if(kind==='RECORD_SALE'||kind==='RECORD_PURCHASE'){
      payload.unitPrice=Number(unitPrice);
      if(kind==='RECORD_SALE'){payload.paymentType=paymentType;if(paymentType==='credit')payload.customerName=customerName;}
      if(kind==='RECORD_PURCHASE'){payload.paymentType=paymentType;if(paymentType==='credit')payload.supplierName=supplierName;}
    }
    if(kind==='RECORD_EXPENSE'||kind==='RECORD_INCOME'){payload.amount=Number(amount);payload.category=category.trim();payload.description=description.trim();}
    if(paymentKind){payload.amount=Number(amount);if(kind==='RECORD_CUSTOMER_PAYMENT')payload.customerName=customerName;else payload.supplierName=supplierName;}
    try{
      await request('/api/operations',token,{method:'POST',headers:{'Idempotency-Key':idempotencyKey.current},body:JSON.stringify(payload)});
      await onSaved();
    }catch(reason){setError((reason as Error).message||'Could not record this entry.');}
    finally{setSaving(false);}
  }
  return <section className="surface form-surface"><div className="form-heading"><div><span className="eyebrow">NEW BUSINESS ENTRY</span><h2>Record an entry</h2><p>Totals, stock movements and balances are calculated by the business ledger.</p></div><button className="icon-button" aria-label="Close entry form" onClick={onCancel}><X size={18}/></button></div>
    <form className="product-form operation-form" onSubmit={event=>void submit(event)}>
      <label>Entry type<select value={kind} onChange={event=>{setKind(event.target.value as EntryKind);setError('');}}><option value="RECORD_SALE">Sale</option><option value="RECORD_PURCHASE">Purchase</option><option value="ADD_STOCK">Add stock</option><option value="REMOVE_STOCK">Remove stock</option><option value="RECORD_EXPENSE">Expense</option><option value="RECORD_INCOME">Other income</option><option value="RECORD_CUSTOMER_PAYMENT">Customer payment</option><option value="RECORD_SUPPLIER_PAYMENT">Supplier payment</option></select></label>
      {inventoryKinds&&<>
        <label>Product<select value={productName} onChange={event=>setProductName(event.target.value)} required><option value="">Choose a product</option>{products.map(item=><option key={item.id} value={item.name}>{item.name} · {item.stock} {item.unit} available</option>)}</select></label>
        <label>Quantity ({selectedProduct?.unit||'unit'})<input type="number" min="0.001" step="0.001" value={quantity} onChange={event=>setQuantity(event.target.value)} required /></label>
      </>}
      {(kind==='RECORD_SALE'||kind==='RECORD_PURCHASE')&&<>
        <label>{kind==='RECORD_SALE'?'Sale rate':'Purchase rate'} <span className="field-hint">PKR per {selectedProduct?.unit||'unit'}</span><input type="number" min="0.01" step="0.01" value={unitPrice} onChange={event=>setUnitPrice(event.target.value)} required /></label>
        <label>Payment type<select value={paymentType} onChange={event=>setPaymentType(event.target.value as 'cash'|'credit')}><option value="cash">Paid now</option><option value="credit">On credit</option></select></label>
        {kind==='RECORD_SALE'&&paymentType==='credit'&&<label>Customer<select value={customerName} onChange={event=>setCustomerName(event.target.value)} required><option value="">Choose a customer</option>{customers.map(person=><option key={person.id} value={person.name}>{person.name}</option>)}</select></label>}
        {kind==='RECORD_PURCHASE'&&paymentType==='credit'&&<label>Supplier<select value={supplierName} onChange={event=>setSupplierName(event.target.value)} required><option value="">Choose a supplier</option>{suppliers.map(person=><option key={person.id} value={person.name}>{person.name}</option>)}</select></label>}
      </>}
      {paymentKind&&<>
        <label>{kind==='RECORD_CUSTOMER_PAYMENT'?'Customer':'Supplier'}<select value={kind==='RECORD_CUSTOMER_PAYMENT'?customerName:supplierName} onChange={event=>kind==='RECORD_CUSTOMER_PAYMENT'?setCustomerName(event.target.value):setSupplierName(event.target.value)} required><option value="">Choose an account</option>{(kind==='RECORD_CUSTOMER_PAYMENT'?customers:suppliers).map(person=><option key={person.id} value={person.name}>{person.name} · {money(person.balance)}</option>)}</select></label>
        <label>Amount received / paid <span className="field-hint">PKR</span><input type="number" min="0.01" step="0.01" value={amount} onChange={event=>setAmount(event.target.value)} required /></label>
      </>}
      {(kind==='RECORD_EXPENSE'||kind==='RECORD_INCOME')&&<>
        <label>Amount <span className="field-hint">PKR</span><input type="number" min="0.01" step="0.01" value={amount} onChange={event=>setAmount(event.target.value)} required /></label>
        <label>Category<input value={category} onChange={event=>setCategory(event.target.value)} placeholder={kind==='RECORD_EXPENSE'?'Utilities, rent, salary…':'Other income'} required maxLength={80} /></label>
        <label>Description<input value={description} onChange={event=>setDescription(event.target.value)} maxLength={240} /></label>
      </>}
      {error&&<div className="form-error operation-error" role="alert"><CircleAlert size={15}/>{error}</div>}
      <div className="form-actions"><button type="button" className="button button-quiet" onClick={onCancel}>Cancel</button><button className="button button-primary" disabled={saving}>{saving?<><RefreshCw className="spin" size={15}/>Saving…</>:<><Check size={16}/>Save entry</>}</button></div>
    </form>
  </section>;
}

function HealthGrid({ health }: { health: Health | null }) {
  const cards = [
    { label: 'Database', value: health?.database || 'Checking', ready: health?.database === 'ready', configured: false, Icon: BriefcaseBusiness },
    { label: 'WhatsApp', value: health?.whatsapp ? health.whatsapp.provider + ' · ' + health.whatsapp.status : 'Checking', ready: health?.whatsapp?.status === 'ready', configured: false, Icon: MessageCircle },
    { label: 'Intent assistant', value: health?.llm === 'mock' ? 'Mock provider' : health?.llm || 'Checking', ready: false, configured: Boolean(health?.llm), Icon: Sparkles },
    { label: 'Speech recognition', value: health?.stt === 'mock' ? 'Mock provider' : health?.stt || 'Checking', ready: false, configured: Boolean(health?.stt), Icon: Headphones },
    { label: 'Voice replies', value: health?.tts === 'mock' ? 'Mock provider' : health?.tts || 'Checking', ready: false, configured: Boolean(health?.tts), Icon: MessageCircle }
  ];
  return <div className="health-grid">{cards.map(item => <article className="health-card" key={item.label}><span className="health-card-icon"><item.Icon size={17} /></span><div><small>{item.label}</small><strong className={item.ready ? 'healthy' : item.configured ? 'configured' : 'unhealthy'}>{item.value}</strong></div><span className={'health-check' + (item.ready ? ' ready' : item.configured ? ' configured' : '')}>{item.ready ? <Check size={13} /> : item.configured ? <Settings2 size={13} /> : <CircleAlert size={13} />}</span></article>)}</div>;
}

function ReportCard({ label, value, Icon, tone, prominent = false }: { label: string; value?: unknown; Icon: typeof Wallet; tone: string; prominent?: boolean }) {
  return <article className={'report-card' + (prominent ? ' report-prominent' : '')}><span className={'report-icon ' + tone}><Icon size={17} /></span><span className="report-label">{label}</span><strong>{money(value)}</strong></article>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
