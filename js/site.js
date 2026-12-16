// Бүх хуудсанд: орчуулга T(), гар утасны цэс, хэл сонгогч, онын тоо
const I18N = window.I18N || { lang: 'mn', base: '', t: {} };
const LANG = I18N.lang, BASE = I18N.base;
function T(key, vars) {
  let s = I18N.t[key];
  if (s === undefined) s = key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  return s;
}

(function () {
  const menu = document.getElementById('menu');
  const burger = document.querySelector('.burger');
  if (menu && burger) {
    const set = (open) => {
      menu.classList.toggle('open', open);
      burger.setAttribute('aria-expanded', String(open));
      burger.setAttribute('aria-label', T(open ? 'js.menuClose' : 'js.menuOpen'));
    };
    burger.addEventListener('click', () => set(!menu.classList.contains('open')));
    menu.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => set(false)));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
  }
  // Хэл сонгогч: гадуур дарахад эсвэл Escape-ээр хаагдана; сонголтыг санана
  const sw = document.querySelector('.lang-switch');
  if (sw) {
    document.addEventListener('click', (e) => { if (!sw.contains(e.target)) sw.open = false; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') sw.open = false; });
    sw.querySelectorAll('a[hreflang]').forEach((a) => a.addEventListener('click', () => {
      document.cookie = 'lang=' + a.dataset.lang + '; Path=/; Max-Age=31536000; SameSite=Lax';
      a.href += location.search + location.hash;
    }));
  }
  const yr = document.getElementById('yr');
  if (yr) yr.textContent = new Date().getFullYear();
})();
