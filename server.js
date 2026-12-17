// Адууч Бродерс — мэдээ мэдээллийн сервер (нэмэлт сангүй, Node.js 18+)
// Ажиллуулах:  ADMIN_PASSWORD='нууц-үг' node server.js
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
// Өгөгдөл (data/, uploads/) хадгалах хавтас. Render зэрэг хостинг дээр байнгын дискний замыг
// STORAGE_DIR-ээр өгнө (ж: /var/data). Өгөөгүй бол кодын хавтсанд хадгална.
const STORAGE = process.env.STORAGE_DIR ? path.resolve(process.env.STORAGE_DIR) : ROOT;
const DATA_DIR = path.join(STORAGE, 'data');
const DATA_FILE = path.join(DATA_DIR, 'news.json');
const UPLOAD_DIR = path.join(STORAGE, 'uploads');
const MAX_JSON = 14 * 1024 * 1024; // файл base64-ээр ирдэг: ~10MB PDF / зураг
const SESSION_TTL = 12 * 60 * 60 * 1000;
const LANG_CODES = ['mn', 'en', 'ko', 'ja', 'zh'];

if (!ADMIN_PASSWORD) {
  console.error('ADMIN_PASSWORD орчны хувьсагчийг тохируулна уу. Жишээ: ADMIN_PASSWORD=\'...\' node server.js');
  process.exit(1);
}

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Шинэ (хоосон) дискэнд repo-д байгаа анхны мэдээ, тохиргоо, зургийг хуулна. Байгаа файлыг дарахгүй.
if (STORAGE !== ROOT) {
  const seed = (from, to) => {
    let names = [];
    try { names = fs.readdirSync(from); } catch { return; }
    for (const n of names) {
      if (n === 'requests.json' || n.endsWith('.tmp')) continue;
      const dst = path.join(to, n);
      if (!fs.existsSync(dst) && fs.statSync(path.join(from, n)).isFile()) fs.copyFileSync(path.join(from, n), dst);
    }
  };
  seed(path.join(ROOT, 'data'), DATA_DIR);
  seed(path.join(ROOT, 'uploads'), UPLOAD_DIR);
}

// ---------- Мэдээний сан (JSON файл) ----------
let news = [];
try { news = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { news = []; }

let writing = Promise.resolve();
function save() {
  const tmp = DATA_FILE + '.tmp';
  writing = writing.then(async () => {
    await fsp.writeFile(tmp, JSON.stringify(news, null, 2));
    await fsp.rename(tmp, DATA_FILE);
  });
  return writing;
}

const sorted = () => [...news].sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
const summary = (n) => ({ id: n.id, title: n.title, category: n.category, date: n.date, image: n.image, excerpt: n.excerpt, lang: n.lang || 'mn' });

function clean(input) {
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const out = {
    title: str(input.title, 200),
    category: str(input.category, 60) || 'Мэдээ',
    date: str(input.date, 10),
    excerpt: str(input.excerpt, 400),
    body: str(input.body, 50000),
    image: str(input.image, 300),
    published: input.published !== false,
    lang: LANG_CODES.includes(input.lang) ? input.lang : 'mn',
  };
  if (!out.title) throw new HttpError(400, 'Гарчиг оруулна уу');
  if (!out.body) throw new HttpError(400, 'Агуулга оруулна уу');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(out.date)) out.date = new Date().toISOString().slice(0, 10);
  if (out.image && !/^\/uploads\/[a-f0-9]{24}\.(jpg|png|webp|gif)$/.test(out.image) && !/^img\/[\w.-]+$/.test(out.image)) out.image = '';
  return out;
}

// ---------- Компанийн мэдээлэл, зээлийн нөхцөл (JSON файл) ----------
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const PRODUCT_KEYS = ['car', 'phone', 'realestate'];
let settings = {};
try { settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch { settings = {}; }

let writingSettings = Promise.resolve();
function saveSettings() {
  const tmp = SETTINGS_FILE + '.tmp';
  writingSettings = writingSettings.then(async () => {
    await fsp.writeFile(tmp, JSON.stringify(settings, null, 2));
    await fsp.rename(tmp, SETTINGS_FILE);
  });
  return writingSettings;
}

// ---------- Ажлын цаг ----------
// days: JS-ийн гарагийн дугаар (0 = Ням, 1 = Даваа ... 6 = Бямба)
const DEFAULT_SCHEDULE = { open: '08:00', close: '17:00', days: [1, 2, 3, 4, 5, 6, 0] };
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
function cleanSchedule(v, fallback) {
  v = v || {};
  const t = (x) => (typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x) ? x : null);
  const open = t(v.open), close = t(v.close);
  const days = [...new Set((Array.isArray(v.days) ? v.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
  // Буруу утга ирвэл анхны утгаа хадгална: хаах цаг нээх цагаас хамгийн багадаа 1 цагийн дараа байх ёстой
  if (!open || !close || toMin(close) - toMin(open) < 60 || !days.length) return fallback ? cleanSchedule(fallback) : { ...DEFAULT_SCHEDULE };
  return { open, close, days: [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d)) };
}
const scheduleNow = () => cleanSchedule(settings.schedule || DEFAULT_SCHEDULE);

// Сайтын солих боломжтой зургууд. Хоосон бол анхны зургийг харуулна.
const IMAGE_SLOTS = ['slideCar', 'slidePhone', 'slideHome', 'car', 'phone', 'realestate', 'about', 'band'];
const DEFAULT_IMAGES = { slideCar: '/img/banner-car.jpg', slidePhone: '/img/banner-ab.jpg', slideHome: '/img/ub-skyline.jpg', car: '/img/s1.jpg', phone: '', realestate: '/img/ub-apartments.jpg', about: '/img/hero.jpg', band: '/img/ub-street.jpg' };
// Wikimedia Commons зургийн зохиогчийн нэрийг заавал дурдана (CC BY). Тухайн зураг ашиглагдаж байвал л харуулна.
const IMAGE_CREDITS = {
  slideHome: '<a href="https://commons.wikimedia.org/wiki/File:New_Ulaanbaatar_skyline_(7341288738).jpg" target="_blank" rel="noopener">Francisco Anzola</a> (CC BY 2.0)',
  realestate: '<a href="https://commons.wikimedia.org/wiki/File:Ulaanbaatar_aerial_view_(Khan-Uul_District).jpg" target="_blank" rel="noopener">Quintin Soloviev</a> (CC BY 4.0)',
  band: '<a href="https://commons.wikimedia.org/wiki/File:2024-10-18_Ulaanbaatar_1.jpg" target="_blank" rel="noopener">Alexkom000</a> (CC BY 4.0)',
};

// ---------- Telegram мэдэгдэл ----------
// TELEGRAM_BOT_TOKEN болон TELEGRAM_CHAT_ID орчны хувьсагчаар тохируулна (нууц тул settings.json-д хадгалахгүй)
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || '';
const TG_API = (process.env.TELEGRAM_API || 'https://api.telegram.org').replace(/\/$/, '');
const tgEnabled = () => Boolean(TG_TOKEN && TG_CHAT);
const KIND_MN = { loan: 'Зээлийн хүсэлт', message: 'Зурвас' };
const COLLATERAL_MN = { car: 'Авто машин', phone: 'Утасны дугаар', realestate: 'Үл хөдлөх хөрөнгө' };
async function tgSend(text) {
  const r = await fetch(`${TG_API}/bot${TG_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: TG_CHAT, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j.description || 'HTTP ' + r.status);
  }
}
async function notifyTelegram(r) {
  if (!tgEnabled()) return;
  const lines = [`🔔 ${KIND_MN[r.kind] || r.kind}`, `Нэр: ${r.name}`, `Утас: ${r.phone}`];
  if (r.collateral) lines.push(`Барьцаа: ${COLLATERAL_MN[r.collateral] || r.collateral}`);
  if (r.amount) lines.push(`Дүн: ${Number(r.amount).toLocaleString('en-US')} ₮`);
  if (r.message) lines.push('', r.message.slice(0, 1500));
  if (r.lang && r.lang !== 'mn') lines.push(`Хэл: ${r.lang}`);
  lines.push('', `Цаг: ${new Date(r.createdAt).toLocaleString('sv-SE', { timeZone: 'Asia/Ulaanbaatar' }).slice(0, 16)}`);
  if (SITE_URL) lines.push(`${SITE_URL}/admin`);
  await tgSend(lines.join('\n'));
}

function cleanSettings(input) {
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const num = (v, max) => { const n = Number(v); return v === '' || v == null || !Number.isFinite(n) || n < 0 ? null : Math.min(n, max); };
  const arr = (v) => (Array.isArray(v) ? v : []);
  const c = input.company || {};
  const products = {};
  for (const key of PRODUCT_KEYS) {
    const p = (input.products || {})[key] || {};
    products[key] = {
      rateMin: num(p.rateMin, 100), rateMax: num(p.rateMax, 100),
      termMax: num(p.termMax, 600), maxAmount: num(p.maxAmount, 1e13), ltv: num(p.ltv, 100),
      documents: arr(p.documents).map((d) => str(d, 200)).filter(Boolean).slice(0, 30),
    };
  }
  return {
    company: {
      name: str(c.name, 120), regNo: str(c.regNo, 40), licenseNo: str(c.licenseNo, 60), licenseDate: str(c.licenseDate, 40),
      activities: str(c.activities, 600), address: str(c.address, 300), phone: str(c.phone, 60), email: str(c.email, 120),
      hours: str(c.hours, 80), facebook: /^https:\/\/[\w.-]+\//.test(str(c.facebook, 300)) ? str(c.facebook, 300) : '',
    },
    products,
    complaintDays: num(input.complaintDays, 365),
    faq: arr(input.faq).map((f) => ({ q: str(f && f.q, 300), a: str(f && f.a, 3000) })).filter((f) => f.q && f.a).slice(0, 50),
    i18n: Object.fromEntries(LANG_CODES.filter((l) => l !== 'mn').map((l) => {
      const t = (input.i18n || {})[l] || {}, tc = t.company || {}, td = t.documents || {};
      return [l, {
        company: { name: str(tc.name, 120), address: str(tc.address, 300), hours: str(tc.hours, 80), activities: str(tc.activities, 600) },
        documents: Object.fromEntries(PRODUCT_KEYS.map((k) => [k, arr(td[k]).map((d) => str(d, 200)).filter(Boolean).slice(0, 30)])),
        faq: arr(t.faq).map((f) => ({ q: str(f && f.q, 300), a: str(f && f.a, 3000) })).filter((f) => f.q && f.a).slice(0, 50),
      }];
    })),
    schedule: cleanSchedule(input.schedule, settings.schedule),
    images: Object.fromEntries(IMAGE_SLOTS.map((k) => {
      const u = str((input.images || {})[k], 100);
      return [k, /^\/uploads\/[a-f0-9]{24}\.(jpg|png|webp|gif)$/.test(u) ? u : ''];
    })),
    reports: arr(input.reports).map((r) => ({ title: str(r && r.title, 200), url: str(r && r.url, 100) }))
      .filter((r) => r.title && /^\/uploads\/[a-f0-9]{24}\.pdf$/.test(r.url)).slice(0, 100),
    updatedAt: Date.now(),
  };
}

// ---------- Зээлийн хүсэлт, зурвас (харилцагчийн хувийн мэдээлэл — зөвхөн админд) ----------
const REQ_FILE = path.join(DATA_DIR, 'requests.json');
const REQ_STATUSES = ['new', 'contacted', 'closed'];
let requests = [];
try { requests = JSON.parse(fs.readFileSync(REQ_FILE, 'utf8')); } catch { requests = []; }
let writingReq = Promise.resolve();
function saveRequests() {
  const tmp = REQ_FILE + '.tmp';
  writingReq = writingReq.then(async () => {
    await fsp.writeFile(tmp, JSON.stringify(requests, null, 2), { mode: 0o600 });
    await fsp.rename(tmp, REQ_FILE);
  });
  return writingReq;
}
// Нэг IP-ээс 10 минутад 5-аас олон хүсэлт хүлээж авахгүй
const RATE_WINDOW = 10 * 60 * 1000, RATE_MAX = 5;
const hits = new Map();
function clientIp(req) {
  if (process.env.TRUST_PROXY) return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
  return req.socket.remoteAddress;
}
function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW);
  if (list.length >= RATE_MAX) { hits.set(ip, list); return true; }
  list.push(now); hits.set(ip, list);
  if (hits.size > 10000) for (const [k, v] of hits) if (!v.some((t) => now - t < RATE_WINDOW)) hits.delete(k);
  return false;
}
function cleanRequest(input) {
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const kind = input.kind === 'message' ? 'message' : 'loan';
  const name = str(input.name, 100);
  const phone = str(input.phone, 30);
  const digits = phone.replace(/\D/g, '');
  if (!name) throw new HttpError(400, 'name');
  if (digits.length < 8 || digits.length > 15 || /[^\d\s+()-]/.test(phone)) throw new HttpError(400, 'phone');
  const out = { kind, name, phone, lang: LANG_CODES.includes(input.lang) ? input.lang : 'mn' };
  if (kind === 'loan') {
    out.collateral = PRODUCT_KEYS.includes(input.collateral) ? input.collateral : '';
    const a = String(input.amount ?? '').replace(/\D/g, '').slice(0, 13);
    out.amount = a ? Number(a) : null;
  } else {
    out.message = str(input.message, 2000);
  }
  return out;
}

// ---------- Нэвтрэлт ----------
const sessions = new Map();
const hash = (s) => crypto.createHash('sha256').update(s).digest();
const PASS_HASH = hash(ADMIN_PASSWORD);
let failedLogins = 0;

function getCookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? m[1] : null;
}
function isAdmin(req) {
  const t = getCookie(req, 'sid');
  const exp = t && sessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(t); return false; }
  return true;
}

// ---------- Туслах ----------
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

function send(res, code, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, { 'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readJson(req, max = MAX_JSON) {
  return new Promise((resolve, reject) => {
    if (!(req.headers['content-type'] || '').startsWith('application/json')) return reject(new HttpError(415, 'JSON шаардлагатай'));
    let size = 0, tooBig = false; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      // Холболтыг таслахгүй: үлдсэн өгөгдлийг хаяж, 413 хариу өгнө
      if (size > max) { chunks.length = 0; if (!tooBig) { tooBig = true; reject(new HttpError(413, 'Файл хэт том байна')); } return; }
      chunks.push(c);
    });
    req.on('end', () => { if (tooBig) return; try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new HttpError(400, 'Буруу JSON')); } });
    req.on('error', reject);
  });
}

function sniffImage(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (buf.slice(0, 4).toString() === 'GIF8') return 'gif';
  if (buf.slice(0, 5).toString() === '%PDF-') return 'pdf';
  return null;
}

// ---------- API ----------
async function api(req, res, url) {
  const p = url.pathname;
  const m = req.method;
  const idMatch = p.match(/^\/api\/news\/([a-z0-9]+)$/);
  const reqMatch = p.match(/^\/api\/requests\/([a-z0-9]+)$/);

  if (p === '/api/news' && m === 'GET') {
    const admin = isAdmin(req) && url.searchParams.get('all') === '1';
    const lang = url.searchParams.get('lang');
    let list = sorted().filter((n) => (admin || n.published) && (!lang || (n.lang || 'mn') === lang));
    const limit = Number(url.searchParams.get('limit'));
    if (limit > 0) list = list.slice(0, limit);
    return send(res, 200, admin ? list : list.map(summary));
  }
  if (idMatch && m === 'GET') {
    const n = news.find((x) => x.id === idMatch[1]);
    if (!n || (!n.published && !isAdmin(req))) throw new HttpError(404, 'Мэдээ олдсонгүй');
    return send(res, 200, n);
  }

  if (p === '/api/settings' && m === 'GET') return send(res, 200, settings);

  // Олон нийтэд нээлттэй: сайтын маягтаас хүсэлт хүлээн авах
  if (p === '/api/requests' && m === 'POST') {
    const input = await readJson(req, 16 * 1024);
    if (input.website) return send(res, 201, { ok: true }); // далд талбарыг бөглөсөн бол робот — хадгалахгүй
    let item;
    try { item = cleanRequest(input); } catch (e) { return send(res, 400, { error: 'invalid', code: e.message }); }
    if (rateLimited(clientIp(req))) return send(res, 429, { error: 'too_many' });
    requests.push({ id: crypto.randomBytes(6).toString('hex'), ...item, status: 'new', note: '', createdAt: Date.now() });
    if (requests.length > 20000) requests.splice(0, requests.length - 20000);
    await saveRequests();
    notifyTelegram(requests[requests.length - 1]).catch((e) => console.error('Telegram:', e.message));
    return send(res, 201, { ok: true });
  }

  if (p === '/api/login' && m === 'POST') {
    const { password } = await readJson(req);
    if (typeof password !== 'string' || !crypto.timingSafeEqual(hash(password), PASS_HASH)) {
      failedLogins++;
      await new Promise((r) => setTimeout(r, Math.min(5000, 500 * failedLogins)));
      throw new HttpError(401, 'Нууц үг буруу');
    }
    failedLogins = 0;
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, Date.now() + SESSION_TTL);
    return send(res, 200, { ok: true }, { 'Set-Cookie': `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL / 1000}` });
  }
  if (p === '/api/logout' && m === 'POST') {
    sessions.delete(getCookie(req, 'sid'));
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
  }
  if (p === '/api/me' && m === 'GET') return send(res, 200, { admin: isAdmin(req) });

  // Доорх бүх үйлдэл админ эрх шаардана
  if (!isAdmin(req)) throw new HttpError(401, 'Нэвтэрнэ үү');

  if (p === '/api/news' && m === 'POST') {
    const item = { id: crypto.randomBytes(6).toString('hex'), ...clean(await readJson(req)), createdAt: Date.now() };
    news.push(item); await save();
    return send(res, 201, item);
  }
  if (idMatch && m === 'PUT') {
    const i = news.findIndex((x) => x.id === idMatch[1]);
    if (i < 0) throw new HttpError(404, 'Мэдээ олдсонгүй');
    news[i] = { ...news[i], ...clean(await readJson(req)), updatedAt: Date.now() };
    await save();
    return send(res, 200, news[i]);
  }
  if (idMatch && m === 'DELETE') {
    const i = news.findIndex((x) => x.id === idMatch[1]);
    if (i < 0) throw new HttpError(404, 'Мэдээ олдсонгүй');
    news.splice(i, 1); await save();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/requests' && m === 'GET') {
    const st = url.searchParams.get('status');
    const list = requests.filter((r) => !st || r.status === st).sort((a, b) => b.createdAt - a.createdAt);
    return send(res, 200, { items: list, counts: Object.fromEntries(REQ_STATUSES.map((x) => [x, requests.filter((r) => r.status === x).length])) });
  }
  if (reqMatch && m === 'PATCH') {
    const r = requests.find((x) => x.id === reqMatch[1]);
    if (!r) throw new HttpError(404, 'Хүсэлт олдсонгүй');
    const input = await readJson(req, 16 * 1024);
    if (REQ_STATUSES.includes(input.status)) r.status = input.status;
    if (typeof input.note === 'string') r.note = input.note.trim().slice(0, 1000);
    r.updatedAt = Date.now();
    await saveRequests();
    return send(res, 200, r);
  }
  if (reqMatch && m === 'DELETE') {
    const i = requests.findIndex((x) => x.id === reqMatch[1]);
    if (i < 0) throw new HttpError(404, 'Хүсэлт олдсонгүй');
    requests.splice(i, 1); await saveRequests();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/notify' && m === 'GET') return send(res, 200, { telegram: tgEnabled() });
  if (p === '/api/notify/test' && m === 'POST') {
    if (!tgEnabled()) throw new HttpError(400, 'Telegram тохируулаагүй байна (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID)');
    try { await tgSend('✅ Адууч Бродерс сайтын туршилтын мэдэгдэл. Шинэ хүсэлт ирэхэд энд мэдэгдэнэ.'); }
    catch (e) { throw new HttpError(502, 'Telegram алдаа: ' + e.message); }
    return send(res, 200, { ok: true });
  }
  if (p === '/api/settings' && m === 'PUT') {
    settings = cleanSettings(await readJson(req));
    await saveSettings();
    return send(res, 200, settings);
  }
  if (p === '/api/upload' && m === 'POST') {
    const { data } = await readJson(req);
    const buf = Buffer.from(String(data || '').replace(/^data:[^,]*,/, ''), 'base64');
    const ext = sniffImage(buf);
    if (!ext) throw new HttpError(400, 'Зөвхөн JPG, PNG, WEBP, GIF зураг эсвэл PDF файл');
    const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
    await fsp.writeFile(path.join(UPLOAD_DIR, name), buf);
    return send(res, 201, { url: '/uploads/' + name });
  }
  throw new HttpError(404, 'Олдсонгүй');
}

// ---------- Олон хэлний хуудас (сервер талд орчуулна) ----------
const LANGS = {
  mn: { flag: 'mn', html: 'mn', label: 'Монгол', short: 'МН', font: '' },
  en: { flag: 'gb', html: 'en', label: 'English', short: 'EN', font: '' },
  ko: { flag: 'kr', html: 'ko', label: '한국어', short: 'KO', font: 'Noto+Sans+KR:wght@400;500;700;800' },
  ja: { flag: 'jp', html: 'ja', label: '日本語', short: 'JA', font: 'Noto+Sans+JP:wght@400;500;700;800' },
  zh: { flag: 'cn', html: 'zh-Hans', label: '中文', short: 'ZH', font: 'Noto+Sans+SC:wght@400;500;700;800' },
};
// Хэлний сонголтын далбаа (англи хэлэнд Их Британийн далбаа). alt хоосон: хэлний нэр хажууд нь бичигдсэн
const flagImg = (l) => `<img class="flag flag-${LANGS[l].flag}" src="/img/flags/${LANGS[l].flag}.svg" alt="" width="24" height="16">`;
// Толгойн цэсэнд байнга харагдах утас (админы "Компанийн мэдээлэл" → Утас). 8 оронтой бол 8501-7062 хэлбэрээр.
// Гадаад хэлний хувилбарт Монголын улсын код (+976)-ыг нэмж харуулна (гадаадаас залгахад хэрэгтэй).
function headPhone(dict, lang) {
  const raw = String((settings.company && settings.company.phone) || '').trim();
  let tel = raw.replace(/[^\d+]/g, '');
  if (!tel) return '';
  let shown = /^\d{8}$/.test(raw) ? raw.slice(0, 4) + '-' + raw.slice(4) : raw;
  if (lang !== 'mn' && /^\d{8}$/.test(tel)) { tel = '+976' + tel; shown = '+976 ' + shown; }
  return `<a class="head-phone" href="tel:${attr(tel)}" aria-label="${attr(dict['js.c.phone'] + ': ' + shown)}">`
    // Ярьж буй утасны дүрс (Material Icons "phone_in_talk", Apache 2.0)
    + '<svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor" aria-hidden="true"><path d="M20 15.5c-1.25 0-2.45-.2-3.57-.57-.35-.11-.74-.03-1.02.24l-2.2 2.2c-2.83-1.44-5.15-3.75-6.59-6.59l2.2-2.21c.28-.26.36-.65.25-1A11.36 11.36 0 0 1 8.5 4c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1 0 9.39 7.61 17 17 17 .55 0 1-.45 1-1v-3.5c0-.55-.45-1-1-1zM19 12h2c0-4.97-4.03-9-9-9v2c3.87 0 7 3.13 7 7zm-4 0h2c0-2.76-2.24-5-5-5v2c1.66 0 3 1.34 3 3z"/></svg>'
    + `<span>${attr(shown)}</span></a>`;
}
const PAGE_ROUTES = { '/': 'home', '/index.html': 'home', '/news': 'news', '/news.html': 'news', '/info': 'info', '/info.html': 'info' };
const PAGE_FILES = { home: 'index.html', news: 'news.html', info: 'info.html' };
const PAGE_PATHS = { home: '/', news: '/news', info: '/info' };
const I18N_DIR = path.join(ROOT, 'i18n');
const PARTIALS_DIR = path.join(ROOT, 'partials');
const SITE_URL = (process.env.SITE_URL || '').replace(/\/$/, ''); // ж: https://aduuch.mn (hreflang-д)

const readText = (f) => fsp.readFile(f, 'utf8');
async function dictFor(lang) {
  const mn = JSON.parse(await readText(path.join(I18N_DIR, 'mn.json')));
  if (lang === 'mn') return mn;
  const own = JSON.parse(await readText(path.join(I18N_DIR, lang + '.json')));
  for (const k of Object.keys(own)) if (own[k] === '' && k !== 'js.news.mnOnly') delete own[k];
  return { ...mn, ...own };
}
const baseOf = (lang) => (lang === 'mn' ? '' : '/' + lang);
const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// Ажлын цагийг тухайн хэлээр бичих: "Да–Ба 08:00–17:00"
function scheduleText(sch, lang, dict) {
  const fmt = new Intl.DateTimeFormat(LANGS[lang].html, { weekday: 'short', timeZone: 'UTC' });
  const name = (d) => fmt.format(new Date(Date.UTC(2024, 0, 7 + d))); // 2024-01-07 бол Ням гараг
  const order = [1, 2, 3, 4, 5, 6, 0];
  let days;
  if (sch.days.length === 7) days = dict['sched.everyday'];
  else {
    const runs = [];
    for (const d of order) {
      const last = runs[runs.length - 1];
      if (sch.days.includes(d)) { if (last && last.end === order[order.indexOf(d) - 1]) last.end = d; else runs.push({ start: d, end: d }); }
    }
    days = runs.map((r) => {
      const len = order.indexOf(r.end) - order.indexOf(r.start) + 1;
      if (len === 1) return name(r.start);
      if (len === 2) return name(r.start) + ', ' + name(r.end);
      return name(r.start) + '–' + name(r.end);
    }).join(', ');
  }
  return { days, range: `${sch.open}–${sch.close}`, label: `${days} ${sch.open}–${sch.close}` };
}
function timelineTicks(sch) {
  const o = toMin(sch.open), c = toMin(sch.close), step = c - o > 12 * 60 ? 2 : 1;
  const out = [];
  for (let h = Math.ceil(o / 60); h * 60 <= c; h += step) {
    out.push(`<span style="left:${(((h * 60 - o) / (c - o)) * 100).toFixed(2)}%">${String(h).padStart(2, '0')}</span>`);
  }
  return out.join('');
}

const PHOTO_SLIDES = new Set(['/img/ub-skyline.jpg', '/img/ub-street.jpg']);
function slideVars(imgs, phoneArt) {
  const out = {}; let banners = 0;
  [['car', 'slideCar'], ['phone', 'slidePhone'], ['home', 'slideHome']].forEach(([k, slot], i) => {
    const src = imgs[slot];
    const banner = !!src && !PHOTO_SLIDES.has(src);
    if (banner) banners++;
    out[`slide.${k}.cls`] = banner ? ' is-banner' : '';
    out[`slide.${k}.media`] = src
      ? `<img class="slide-img" src="${attr(src)}" alt=""${i === 0 ? ' fetchpriority="high"' : ' loading="lazy"'}>`
      : '<div class="slide-art">' + phoneArt + '</div>';
  });
  out['slider.cls'] = banners ? ' has-banner' : '';
  return out;
}

async function renderPage(page, lang, search) {
  const dict = await dictFor(lang);
  const sch = scheduleNow(), st = scheduleText(sch, lang, dict);
  const imgs = { ...DEFAULT_IMAGES };
  for (const k of IMAGE_SLOTS) if ((settings.images || {})[k]) imgs[k] = settings.images[k];
  const isDefault = (k) => imgs[k] === DEFAULT_IMAGES[k];
  const credits = [...new Set(Object.keys(IMAGE_CREDITS).filter(isDefault).map((k) => IMAGE_CREDITS[k]))];
  let html = await readText(path.join(ROOT, PAGE_FILES[page]));
  html = await replaceAsync(html, /<!--#include (\w+)-->/g, (m, name) => readText(path.join(PARTIALS_DIR, name + '.html')));
  const qs = page === 'news' && search ? search : '';
  const hrefFor = (l) => baseOf(l) + PAGE_PATHS[page];
  const vars = {
    htmlLang: LANGS[lang].html,
    base: baseOf(lang),
    'cur.news': page === 'news' ? ' aria-current="page"' : '',
    'sched.short': /:00$/.test(sch.open) && /:00$/.test(sch.close) ? `${sch.open.slice(0, 2)}–${sch.close.slice(0, 2)}` : st.range,
    'sched.range': st.range,
    'sched.label': attr(st.label),
    'sched.ticks': timelineTicks(sch),
    // Hero картад тайлбарын эхний өгүүлбэр л орно (бүтэн тайлбар зээлийн нөхцөл хэсэгт бий)
    ...Object.fromEntries(['car', 'phone', 'home'].map((k) => [`hero.${k}`, (String(dict[`loans.${k}.desc`] || '').match(/^[^.。]*[.。]/) || [dict[`loans.${k}.desc`] || ''])[0]])),
    'img.car': attr(imgs.car), 'img.realestate': attr(imgs.realestate), 'img.about': attr(imgs.about),
    // Slider-ийн зураг. Текстгүй гэрэл зураг дээр сайт өөрөө текст бичнэ;
    // бусад (банннер) зургийг бүтнээр нь харуулж, текстийг гар утсан дээр л зургийн доор гаргана.
    ...slideVars(imgs, await readText(path.join(PARTIALS_DIR, 'phone-art.html'))),
    'style.band': isDefault('band') ? '' : ` style="background-image:url('${attr(imgs.band)}')"`,
    'media.phone': imgs.phone ? `<img src="${attr(imgs.phone)}" alt="{{loans.phone.alt}}" loading="lazy">` : await readText(path.join(PARTIALS_DIR, 'phone-art.html')),
    credits: credits.length ? ' {{footer.photos}}: ' + credits.join(', ') + ' — Wikimedia Commons.' : '',
    'cur.info': page === 'info' ? ' aria-current="page"' : '',
    fontLink: '<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400..800'
      + (LANGS[lang].font ? '&family=' + LANGS[lang].font : '') + '&display=swap" rel="stylesheet">',
    alternates: Object.keys(LANGS).map((l) => `<link rel="alternate" hreflang="${LANGS[l].html}" href="${SITE_URL}${hrefFor(l)}${attr(qs)}">`).join('\n')
      + `\n<link rel="alternate" hreflang="x-default" href="${SITE_URL}${hrefFor('mn')}${attr(qs)}">`,
    i18nScript: '<script>window.I18N=' + JSON.stringify({
      lang, base: baseOf(lang),
      sched: {
        open: sch.open, close: sch.close, days: sch.days, label: st.label,
        // Хөтөч бүр монгол гарагийн нэрийг мэддэггүй тул серверээс өгнө (0 = Ням)
        dayNames: [0, 1, 2, 3, 4, 5, 6].map((d) => new Intl.DateTimeFormat(LANGS[lang].html, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + d)))),
      },
      t: Object.fromEntries(Object.entries(dict).filter(([k]) => k.startsWith('js.'))),
    }).replace(/</g, '\\u003c') + '</script>',
    headPhone: headPhone(dict, lang),
    langSwitch: `<details class="lang-switch"><summary aria-label="${attr(dict['lang.label'])}">${flagImg(lang)}${LANGS[lang].short}</summary><ul>`
      + Object.keys(LANGS).map((l) => `<li><a href="${hrefFor(l)}" hreflang="${LANGS[l].html}" lang="${LANGS[l].html}" data-lang="${l}"${l === lang ? ' aria-current="true"' : ''}>${flagImg(l)}${LANGS[l].label}</a></li>`).join('')
      + '</ul></details>',
  };
  // Хоёр удаа орлуулна: орчуулгын текст дотор {{base}} байж болно
  for (let i = 0; i < 2; i++) {
    html = html.replace(/\{\{([\w.]+)\}\}/g, (m, k) => (k in vars ? vars[k] : k in dict ? dict[k] : m));
  }
  return html;
}
async function replaceAsync(str, re, fn) {
  const parts = await Promise.all([...str.matchAll(re)].map((m) => fn(...m)));
  let i = 0;
  return str.replace(re, () => parts[i++]);
}

// Хэлний угтвартай замыг задлах: /en/news → { lang: 'en', page: 'news' }
function routePage(pathname) {
  const m = pathname.match(/^\/(en|ko|ja|zh)(\/.*)?$/);
  if (m && !m[2]) return { redirect: '/' + m[1] + '/' };
  const lang = m ? m[1] : 'mn';
  const page = PAGE_ROUTES[m ? m[2] : pathname];
  return page ? { lang, page } : null;
}

// ---------- Статик файл ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.pdf': 'application/pdf' };
const PAGES = { '/admin': 'admin.html', '/admin.html': 'admin.html' };
const PUBLIC_DIRS = ['img', 'css', 'js', 'uploads'];

async function serveStatic(req, res, url) {
  let rel = PAGES[url.pathname];
  if (!rel) {
    let decoded;
    try { decoded = decodeURIComponent(url.pathname).replace(/^\/+/, ''); } catch { throw new HttpError(404, 'Олдсонгүй'); }
    if (!PUBLIC_DIRS.includes(decoded.split('/')[0])) throw new HttpError(404, 'Олдсонгүй');
    rel = decoded;
  }
  // uploads/ нь өгөгдлийн хавтсанд (STORAGE) байдаг, бусад нь кодын хавтсанд
  const base = rel.startsWith('uploads/') ? STORAGE : ROOT;
  const file = path.resolve(base, rel);
  if (!file.startsWith(base + path.sep)) throw new HttpError(404, 'Олдсонгүй');
  let stat;
  try { stat = await fsp.stat(file); } catch { throw new HttpError(404, 'Олдсонгүй'); }
  if (!stat.isFile()) throw new HttpError(404, 'Олдсонгүй');
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    // CSS/JS байнга өөрчлөгддөг тул хөтөч хуучныг нь хэрэглэхгүй байх ёстой
    'Cache-Control': ['.html', '.css', '.js'].includes(ext) ? 'no-cache' : 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  // "//..." мэт замыг протоколгүй хаяг гэж ойлгож URL() алдаа шиддэг тул хост-оо урд нь нэмж задлана
  let url;
  try { url = new URL('http://localhost' + (String(req.url).startsWith('/') ? req.url : '/' + req.url)); }
  catch { res.writeHead(400); res.end(); return; }
  try {
    const route = (req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/') ? routePage(url.pathname) : null;
    if (route && route.redirect) {
      res.writeHead(301, { Location: route.redirect + url.search }); res.end();
    } else if (route) {
      // Нүүр хуудсанд өмнө нь сонгосон хэл рүү шилжүүлнэ (cookie)
      const saved = getCookie(req, 'lang');
      if (url.pathname === '/' && saved && saved !== 'mn' && LANGS[saved]) {
        res.writeHead(302, { Location: '/' + saved + '/', 'Cache-Control': 'no-store' }); res.end(); return;
      }
      const html = await renderPage(route.page, route.lang, url.search);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Language': LANGS[route.lang].html, Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : html);
    } else if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') await serveStatic(req, res, url);
    else throw new HttpError(405, 'Method not allowed');
  } catch (e) {
    const code = e.code && Number.isInteger(e.code) ? e.code : 500;
    if (code === 500) console.error(e);
    if (!res.headersSent) send(res, code, { error: code === 500 ? 'Серверийн алдаа' : e.message });
  }
}).listen(PORT, () => console.log(`Сайт ажиллаж байна: http://localhost:${PORT}  (админ: /admin)`));
