// Компанийн мэдээлэл, зээлийн нөхцөлийг /api/settings-ээс авч харуулах
const PRODUCTS = ['car', 'phone', 'realestate'];
const has = (v) => v !== null && v !== undefined && v !== '';
const money = (n) => Math.round(n).toLocaleString('en-US') + ' ₮';
const pctFmt = (n) => (Math.round(n * 100) / 100).toLocaleString('en-US') + '%';
// Сарын хүүгээс жилийн бодит хүү: (1 + r)^12 − 1
const annualOf = (monthly) => (Math.pow(1 + monthly / 100, 12) - 1) * 100;
const range = (a, b, f) => (has(a) && has(b) && a !== b ? `${f(a)} – ${f(b)}` : f(has(b) ? b : a));
function amountShort(n) {
  if (LANG !== 'mn') return money(n);
  if (n >= 1e9) return (n / 1e9).toLocaleString('en-US') + ' тэрбум ₮';
  if (n >= 1e6) return (n / 1e6).toLocaleString('en-US') + ' сая ₮';
  return money(n);
}

let _settings;
function loadSettings() {
  _settings = _settings || fetch('/api/settings').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  return _settings;
}

// Сонгосон хэлний орчуулгыг монгол үндсэн мэдээлэл дээр давхарлана.
// Компанийн талбар орчуулгагүй бол монголоор нь; материал, асуулт хариулт орчуулгагүй бол харуулахгүй.
function localize(s) {
  s = s || {};
  const tr = LANG === 'mn' ? null : ((s.i18n || {})[LANG] || {});
  const company = { ...(s.company || {}) };
  if (tr) for (const [k, v] of Object.entries(tr.company || {})) if (v) company[k] = v;
  const products = {};
  for (const key of PRODUCTS) {
    const p = { ...((s.products || {})[key] || {}) };
    if (tr) p.documents = ((tr.documents || {})[key]) || [];
    products[key] = p;
  }
  return { company, products, faq: tr ? (tr.faq || []) : (s.faq || []) };
}

// Бүтээгдэхүүний нөхцлийн жагсаалт (dl)
function termsHtml(p) {
  p = p || {};
  const row = (label, value) => `<div><dt>${T(label)}</dt>${value ? `<dd>${value}</dd>` : `<dd class="ask">${T('js.t.ask')}</dd>`}</div>`;
  const rate = has(p.rateMin) || has(p.rateMax);
  const upTo = (v) => T('js.t.upTo', { v });
  return row('js.t.rate', rate ? range(p.rateMin, p.rateMax, pctFmt) : '')
    + row('js.t.annual', rate ? range(has(p.rateMin) ? annualOf(p.rateMin) : null, has(p.rateMax) ? annualOf(p.rateMax) : null, pctFmt) : '')
    + row('js.t.term', has(p.termMax) ? upTo(T('js.t.months', { n: p.termMax })) : '')
    + row('js.t.amount', has(p.maxAmount) ? upTo(amountShort(p.maxAmount)) : '')
    + (has(p.ltv) ? row('js.t.ltv', upTo(p.ltv + '%')) : '');
}

// Холбоо барих мэдээлэл: хоосон талбарыг нуух
function contactHtml(c) {
  c = c || {};
  const tel = (c.phone || '').replace(/[^\d+]/g, '');
  const rows = [
    ['js.c.address', esc(c.address)],
    ['js.c.phone', c.phone && `<a href="tel:${esc(tel)}">${esc(c.phone)}</a>`],
    ['js.c.email', c.email && `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`],
    ['js.c.hours', [window.I18N && I18N.sched && esc(I18N.sched.label), esc(c.hours)].filter(Boolean).join('<br>')],
    ['js.c.facebook', c.facebook && `<a href="${esc(c.facebook)}" target="_blank" rel="noopener">${T('js.c.fbLink')}</a>`],
  ].filter(([, v]) => v);
  return rows.map(([k, v]) => `<div><dt>${T(k)}</dt><dd>${v}</dd></div>`).join('');
}

// Хөлийн хэсэгт тусгай зөвшөөрлийн мөр
function licenseLine(c) {
  c = c || {};
  return c.licenseNo
    ? `${esc(T('js.license', { no: c.licenseNo }))} <a href="${BASE}/info">${T('js.info')}</a>`
    : `<a href="${BASE}/info">${T('js.discl')}</a>`;
}

loadSettings().then((s) => {
  const el = document.getElementById('license-line');
  if (el) el.innerHTML = licenseLine(localize(s).company);
  // Хүү оруулаагүй бол бүх хуудсанд тооцоолуурын холбоосыг нуух
  const priced = PRODUCTS.some((k) => has(((s.products || {})[k] || {}).rateMax) || has(((s.products || {})[k] || {}).rateMin));
  document.querySelectorAll('[data-needs-rate]').forEach((a) => { a.parentElement.hidden = !priced; });
});
