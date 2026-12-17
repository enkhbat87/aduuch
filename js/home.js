// Нүүр хуудас: мэдээ, цагийн шугам, хүсэлтийн маягт, зээлийн нөхцөл, тооцоолуур, асуулт хариулт
loadNewsHome(document.getElementById('news-list'), 3);

// ---------- Ажлын өдрийн цагийн шугам (Улаанбаатарын цагаар, админаас тохируулна) ----------
const SCHED = (window.I18N && I18N.sched) || { open: '08:00', close: '17:00', days: [1, 2, 3, 4, 5, 6, 0] };
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const OPEN = toMin(SCHED.open), CLOSE = toMin(SCHED.close);
const hhmm = (m) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const pct = (m) => ((Math.min(Math.max(m, OPEN), CLOSE) - OPEN) / (CLOSE - OPEN)) * 100 + '%';
const UB_LOCALE = { mn: 'mn', en: 'en', ko: 'ko', ja: 'ja', zh: 'zh-Hans' }[LANG] || 'mn';
let answerAt = '';
// Дараагийн ажлын өдөр хэд хоногийн дараа вэ (1 = маргааш)
function nextWorkday(weekday) {
  for (let i = 1; i <= 7; i++) if (SCHED.days.includes((weekday + i) % 7)) return { inDays: i, weekday: (weekday + i) % 7 };
  return { inDays: 1, weekday: (weekday + 1) % 7 };
}
function dayWord(n) {
  if (n.inDays === 1) return T('js.clock.tomorrow');
  const name = (SCHED.dayNames && SCHED.dayNames[n.weekday])
    || new Intl.DateTimeFormat(UB_LOCALE, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + n.weekday)));
  return T('js.clock.onDay', { day: name });
}
function updateClock() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ulaanbaatar', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
    .formatToParts(new Date()).map((p) => [p.type, p.value]));
  const now = Number(parts.hour) * 60 + Number(parts.minute);
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  const workday = SCHED.days.includes(weekday);
  const text = document.getElementById('clock-text'), win = document.getElementById('day-window'), mark = document.getElementById('day-now');
  let from = now;
  const firstAnswer = hhmm(OPEN + 60);
  if (workday && now >= OPEN && now < CLOSE) {
    answerAt = hhmm(now + 60);
    text.innerHTML = T('js.clock.open', { now: hhmm(now), at: answerAt });
    mark.hidden = false; mark.style.left = pct(now);
  } else {
    from = OPEN;
    mark.hidden = true;
    if (workday && now < OPEN) {
      answerAt = firstAnswer;
      text.innerHTML = T('js.clock.before', { open: SCHED.open, at: answerAt });
    } else {
      const day = dayWord(nextWorkday(weekday));
      answerAt = `${day} ${firstAnswer}`;
      text.innerHTML = T(workday ? 'js.clock.after' : 'js.clock.off', { day, at: firstAnswer });
    }
  }
  win.style.left = pct(from);
  win.style.width = `calc(${pct(Math.min(from + 60, CLOSE))} - ${pct(from)})`;
}
updateClock();
setInterval(updateClock, 30000);

// Зээлийн төрөл эсвэл слайдаас "Хүсэлт илгээх" дарахад маягтын барьцааг сонгоно
document.querySelectorAll('a[data-type]').forEach((a) => a.addEventListener('click', () => {
  document.getElementById(a.dataset.type).checked = true;
}));

// Мөнгөн дүнг мянгатын таслалтай харуулах
const amountInput = document.getElementById('a-amount');
amountInput.addEventListener('input', () => {
  const digits = amountInput.value.replace(/\D/g, '').slice(0, 12);
  amountInput.value = digits ? Number(digits).toLocaleString('en-US') : '';
});

// ---------- Маягт илгээх: /api/requests ----------
function wireForm(form, kind, okText) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]'), ok = form.querySelector('.form-ok'), err = form.querySelector('.form-err');
    const fd = new FormData(form);
    const body = { kind, name: fd.get('name'), phone: fd.get('phone'), website: fd.get('website'), lang: LANG };
    if (kind === 'loan') { body.collateral = fd.get('type'); body.amount = String(fd.get('amount') || '').replace(/\D/g, ''); }
    else body.message = fd.get('message');
    err.hidden = true;
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = T('js.form.sending');
    try {
      const r = await fetch('/api/requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status === 429) throw new Error(T('js.form.tooMany'));
      if (r.status === 400) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d.code === 'phone' ? T('js.form.phone') : d.code === 'name' ? T('js.form.name') : T('js.form.err'));
      }
      if (!r.ok) throw new Error(T('js.form.err'));
      if (okText) ok.textContent = okText();
      ok.style.display = 'block';
      form.reset();
      btn.textContent = label; // давхар илгээхгүйн тулд товч идэвхгүй хэвээр
    } catch (ex) {
      err.textContent = ex instanceof TypeError ? T('js.form.err') : ex.message;
      err.hidden = false;
      btn.disabled = false; btn.textContent = label;
    }
  });
}
wireForm(document.getElementById('apply-form'), 'loan', () => T('js.apply.ok', { at: answerAt }));
wireForm(document.getElementById('contact-form'), 'message');

// ---------- Админаас удирддаг мэдээлэл ----------
loadSettings().then((raw) => {
  const s = localize(raw), products = s.products;

  // Зээлийн нөхцөл ба бүрдүүлэх материал
  document.querySelectorAll('[data-terms]').forEach((el) => { el.innerHTML = termsHtml(products[el.dataset.terms]); });
  document.querySelectorAll('[data-docs]').forEach((el) => {
    const docs = (products[el.dataset.docs] || {}).documents || [];
    const details = el.closest('details');
    if (!docs.length) { details.hidden = true; return; }
    el.innerHTML = docs.map((d) => `<li>${esc(d)}</li>`).join('');
  });

  // Холбоо барих
  document.getElementById('contact-dl').innerHTML = contactHtml(s.company);

  // Түгээмэл асуулт
  if (s.faq.length) {
    document.getElementById('faq-list').innerHTML = s.faq.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('');
    document.getElementById('faq').hidden = false;
  }

  // Тооцоолуур: зөвхөн хүү нь тодорхой бүтээгдэхүүнүүдэд
  const priced = PRODUCTS.filter((k) => has(products[k].rateMax) || has(products[k].rateMin));
  document.querySelectorAll('[data-needs-rate]').forEach((a) => { a.parentElement.hidden = !priced.length; });
  if (!priced.length) return;
  document.getElementById('calc').hidden = false;

  const $ = (id) => document.getElementById(id);
  $('calc-seg').innerHTML = priced.map((k, i) =>
    `<input type="radio" name="calc-type" id="c-${k}" value="${k}"${i ? '' : ' checked'}><label for="c-${k}">${T('js.p.' + k)}</label>`).join('');
  $('calc-seg').style.gridTemplateColumns = `repeat(${priced.length},1fr)`;

  function setup() {
    const p = products[document.querySelector('[name=calc-type]:checked').value];
    const lo = has(p.rateMin) ? p.rateMin : p.rateMax, hi = has(p.rateMax) ? p.rateMax : p.rateMin;
    const rate = $('calc-rate');
    rate.min = lo; rate.max = hi; rate.value = hi; // хамгийн их хүүгээр урьдчилан тооцно
    rate.closest('div').hidden = lo === hi;
    const amount = $('calc-amount');
    const maxA = has(p.maxAmount) ? p.maxAmount : 100000000;
    amount.max = maxA; amount.step = maxA > 100000000 ? 1000000 : 500000;
    if (+amount.value > maxA) amount.value = maxA;
    const term = $('calc-term');
    term.max = has(p.termMax) ? p.termMax : 24;
    if (+term.value > +term.max) term.value = term.max;
    calc();
  }
  function calc() {
    const P = +$('calc-amount').value, n = +$('calc-term').value, rPct = +$('calc-rate').value, r = rPct / 100;
    const pay = r ? (P * r) / (1 - Math.pow(1 + r, -n)) : P / n;
    $('calc-amount-out').textContent = money(P);
    $('calc-term-out').textContent = T('js.t.months', { n });
    $('calc-rate-out').textContent = pctFmt(rPct);
    $('calc-monthly').textContent = money(pay);
    $('calc-total').textContent = money(pay * n);
    $('calc-interest').textContent = money(pay * n - P);
    $('calc-annual').textContent = pctFmt(annualOf(rPct));
  }
  $('calc-seg').addEventListener('change', setup);
  ['calc-amount', 'calc-term', 'calc-rate'].forEach((id) => $(id).addEventListener('input', calc));
  setup();
});

// ---------- Нүүрний slider ----------
(function () {
  const slider = document.getElementById('slider');
  if (!slider) return;
  const hero = slider.closest('.hero');
  const slides = [...slider.querySelectorAll('.slide')];
  const tabs = [...hero.querySelectorAll('.stab')];
  let cur = 0;
  function show(i, focus) {
    cur = (i + slides.length) % slides.length;
    slides.forEach((s, k) => { s.classList.toggle('is-active', k === cur); s.setAttribute('aria-hidden', String(k !== cur)); });
    tabs.forEach((t, k) => {
      const on = k === cur;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      // Явцын зураасыг дахин эхлүүлнэ
      const bar = t.querySelector('.stab-bar');
      if (on) { bar.style.display = 'none'; void bar.offsetWidth; bar.style.display = ''; }
    });
    if (focus) tabs[cur].focus();
  }
  tabs.forEach((t, k) => {
    t.addEventListener('click', () => show(k));
    t.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); show(cur + (e.key === 'ArrowRight' ? 1 : -1), true); }
    });
    // Явцын зураас дүүрэхэд дараагийн слайд руу шилжинэ (хөдөлгөөн багасгасан үед автоматаар солигдохгүй)
    t.querySelector('.stab-bar').addEventListener('animationend', () => { if (k === cur) show(cur + 1); });
  });
  // Хулганаар заах, гараар удирдах үед зогсоно
  const pause = (on) => hero.classList.toggle('slider-paused', on);
  hero.addEventListener('mouseenter', () => pause(true));
  hero.addEventListener('mouseleave', () => pause(hero.contains(document.activeElement)));
  hero.addEventListener('focusin', () => pause(true));
  hero.addEventListener('focusout', (e) => { if (!hero.contains(e.relatedTarget)) pause(false); });
  // Гар утсан дээр хуруугаар гүйлгэх
  let x0 = null;
  slider.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  slider.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 50) show(cur + (dx < 0 ? 1 : -1));
  });
  // #slide-phone гэх мэт холбоосоор тухайн слайдыг шууд нээнэ
  const fromHash = slides.findIndex((s) => '#' + s.id === location.hash);
  if (fromHash > 0) show(fromHash);
  hero.classList.add('slider-auto');
})();

// Слайдын нөхцөл: админаас хүү, хугацаа, дээд хэмжээ оруулсан бол нэмж харуулна
loadSettings().then((s) => {
  const products = localize(s).products;
  document.querySelectorAll('[data-facts]').forEach((ul) => {
    const p = products[ul.dataset.facts] || {};
    const rate = has(p.rateMin) || has(p.rateMax);
    const add = [
      rate && [T('js.t.rate'), range(p.rateMin, p.rateMax, pctFmt)],
      has(p.termMax) && [T('js.t.term'), T('js.t.upTo', { v: T('js.t.months', { n: p.termMax }) })],
      has(p.maxAmount) && [T('js.t.amount'), T('js.t.upTo', { v: amountShort(p.maxAmount) })],
    ].filter(Boolean);
    ul.insertAdjacentHTML('beforeend', add.map(([k, v]) => `<li>${esc(k)} <b>${esc(v)}</b></li>`).join(''));
  });
});
