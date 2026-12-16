// Мэдээ зурах нийтлэг функцууд
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Зураггүй мэдээнд брэндийн өнгөтэй нүүр (ангиллаар)
function coverPh(n) {
  const c = [...String(n.category || '')].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 3;
  return `<div class="thumb thumb-ph c${c}" aria-hidden="true"><small>${T('js.brand')}</small><span>${esc(n.category || T('js.news.cat'))}</span></div>`;
}
function postCard(n, lead, cover) {
  const media = n.image ? `<img class="thumb" src="${esc(n.image)}" alt="" loading="lazy">` : (lead || cover ? coverPh(n) : '');
  return `<a class="post${lead ? ' post-lead' : ''}" href="${BASE}/news?id=${esc(n.id)}" lang="${esc(n.lang || 'mn')}">
    ${media}
    <div class="meta"><span class="cat">${esc(n.category)}</span><time datetime="${esc(n.date)}">${esc(n.date)}</time></div>
    <h3>${esc(n.title)}</h3>
    ${n.excerpt ? `<p class="excerpt">${esc(n.excerpt)}</p>` : ''}
  </a>`;
}
// Энгийн текстийг догол мөр болгох (HTML-г escape хийнэ)
function bodyToHtml(text) {
  return String(text || '').split(/\n\s*\n/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
}
async function fetchNews(limit, lang) {
  const q = new URLSearchParams({ lang });
  if (limit) q.set('limit', limit);
  const r = await fetch('/api/news?' + q);
  if (!r.ok) throw new Error();
  return r.json();
}
// Сонгосон хэлээр мэдээ байхгүй бол монгол мэдээг тайлбартай харуулна
async function fetchNewsLocalized(limit) {
  let list = await fetchNews(limit, LANG);
  const note = document.getElementById('news-note');
  if (!list.length && LANG !== 'mn') {
    list = await fetchNews(limit, 'mn');
    if (list.length && note) { note.textContent = T('js.news.mnOnly'); note.hidden = false; }
  }
  return list;
}
const newsEmpty = () => `<p class="empty">${T('js.news.empty')}</p>`;
const newsFail = () => `<p class="empty">${T('js.news.fail')}</p>`;

// Нүүр хуудас: зурагтай картуудаар
async function loadNewsHome(el, limit) {
  try {
    const list = await fetchNewsLocalized(limit);
    el.innerHTML = list.length ? list.map((n) => postCard(n, false, true)).join('') : newsEmpty();
  } catch { el.innerHTML = newsFail(); }
}
// Бүх мэдээ
async function loadNewsAll(el) {
  try {
    const list = await fetchNewsLocalized();
    el.innerHTML = list.length ? list.map((n) => postCard(n, false, true)).join('') : newsEmpty();
  } catch { el.innerHTML = newsFail(); }
}
