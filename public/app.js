const LANGS = [['ja', '日本語'], ['zh-Hant', '繁體'], ['zh-Hans', '简体'], ['en', 'English']];
let allCats = []; // 栏目由后台设置
const shownCats = () => allCats.filter((c) => !c.hidden && c.id !== 'other').map((c) => c.id);
async function loadCats() { allCats = await api('/categories'); }
const ZONES = [['beijing', 'Asia/Shanghai'], ['tokyo', 'Asia/Tokyo'], ['london', 'Europe/London'], ['newyork', 'America/New_York'], ['washington', 'America/New_York'], ['california', 'America/Los_Angeles']];
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* 忽略 */ } } };
const guess = () => { const l = (navigator.language || '').toLowerCase(); return /^zh-(tw|hk|mo|hant)/.test(l) ? 'zh-Hant' : l.startsWith('zh') ? 'zh-Hans' : l.startsWith('en') ? 'en' : 'ja'; };
const S = { lang: store.get('lang') || guess(), tab: store.get('tab') || 'us', colors: store.get('colors') || 'red', auto: store.get('auto') !== 'off', admin: false };
const marks = () => { try { return JSON.parse(store.get('marks')) || []; } catch { return []; } };

const $ = (s, el = document) => el.querySelector(s);
const t = (k) => allCats.find((c) => c.id === k)?.names[S.lang] ?? window.I18N[S.lang]?.[k] ?? k;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const main = () => $('#main');
const date = (ms) => new Intl.DateTimeFormat(S.lang, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms);

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove('show'), 3500);
}
async function api(path, method = 'GET', body) {
  const res = await fetch('/api' + path, { method, headers: method === 'GET' ? {} : { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const key = 'err_' + data.error;
    const err = new Error(window.I18N[S.lang][key] || `${t('err_default')} (${data.error || res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

const avatar = (name) => `<span class="avatar">${esc([...(name || '?')][0].toUpperCase())}</span>`;

// 手机上放不下的长地名用缩写
const ZONE_SHORT = { ja: { newyork: 'NY', washington: 'DC', california: 'CA' }, en: { newyork: 'NY', washington: 'DC', california: 'CA' } };
function clocks() {
  const d = new Date();
  const ymd = (timeZone) => Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d));
  const here = ymd(); // 访问者自己所在地的日期
  $('#clocks').innerHTML = ZONES.map(([k, tz]) => {
    const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    const night = time < '06' || time >= '18';
    const diff = Math.round((ymd(tz) - here) / 864e5); // 和本地不是同一天时标 -1 / +1
    const full = t(k);
    const day = new Intl.DateTimeFormat(S.lang, { timeZone: tz, month: 'numeric', day: 'numeric', weekday: 'short' }).format(d);
    return `<span class="${night ? 'night' : ''}" title="${esc(`${full} ${day}`)}"><small><i>${full}</i><u>${ZONE_SHORT[S.lang]?.[k] || full}</u></small><b>${time}${diff ? `<sup>${diff > 0 ? '+' : ''}${diff}</sup>` : ''}</b></span>`;
  }).join('');
}

function chrome() {
  document.documentElement.lang = S.lang;
  document.documentElement.classList.toggle('us-colors', S.colors === 'green');
  $('#langs').innerHTML = LANGS.map(([k, n]) => `<button data-lang="${k}" class="${k === S.lang ? 'on' : ''}">${n}</button>`).join('');
  const route = location.hash || '#/';
  const link = (h, label) => `<a href="${h}" class="${route === h ? 'on' : ''}">${label}</a>`;
  const ownHeat = allCats.some((c) => !c.hidden && isHeatCat(c));
  $('#nav').innerHTML = link('#/', t('home')) + shownCats().map((c) => link(`#/c/${c}`, esc(t(c)))).join('') + link('#/c/other', esc(t('other'))) + link('#/weekly', t('weekly')) + (ownHeat ? '' : link('#/heatmap', ht().nav));
  $('#account').innerHTML = `<a href="#/saved"><button>🔖 ${t('bookmarks')}</button></a>${S.admin ? `<a href="#/admin"><button class="primary">${t('admin')}</button></a>` : ''}`;
  $('#search input').placeholder = t('search');
  $('#search button').textContent = t('search');
  $('#foot').innerHTML = `<p class="foot-about"><a class="foot-submit" href="#/submit">俺も投稿したい！</a> <a href="#/about">${t('about')}</a></p>© ${new Date().getFullYear()} 華洋通信社 HUA WORLD PRESS`;
  clocks();
  quotes();
}

function spark(q) {
  const v = q.line;
  if (!v || v.length < 2) return '<svg></svg>';
  const all = [...v, q.prev].filter((x) => x != null);
  const min = Math.min(...all), max = Math.max(...all), span = max - min || 1;
  const y = (n) => (34 - ((n - min) / span) * 30).toFixed(1);
  const pts = v.map((n, i) => `${((i / (v.length - 1)) * 100).toFixed(1)},${y(n)}`).join(' ');
  return `<svg viewBox="0 0 100 38" preserveAspectRatio="none" aria-hidden="true">${q.prev != null ? `<line x1="0" x2="100" y1="${y(q.prev)}" y2="${y(q.prev)}" stroke="#bbb" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>` : ''}<polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg>`;
}
const num = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const MARKETS = ['us', 'jp', 'tw', 'cn'];
const ROTATE_MS = 4000;
const cache = {}; // 每组行情缓存 5 分钟，轮换时不重复请求
let holdUntil = 0;
let hovering = false;

async function loadMarket(tab) {
  const hit = cache[tab];
  if (hit && Date.now() - hit.at < 5 * 60000) return hit.list;
  const list = await api(`/market?tab=${tab}`);
  cache[tab] = { at: Date.now(), list };
  return list;
}

let quoteSeq = 0;
async function quotes() {
  const seq = ++quoteSeq;
  $('#tabs').innerHTML = MARKETS.map((k) => `<button data-tab="${k}" class="${S.tab === k ? 'on' : ''}">${t(k)}</button>`).join('')
    + `<button class="color" data-auto>${S.auto ? '⏸' : '▶'} 4s</button><button class="color second" data-colors>${t(S.colors === 'red' ? 'colorRed' : 'colorGreen')}</button>`;
  $('#mnote').textContent = t('mnote');
  try {
    const list = await loadMarket(S.tab);
    if (seq !== quoteSeq) return;
    $('#quotes').innerHTML = list.map(({ symbol, name, quote }) => {
      if (!quote || quote.price == null) return `<div class="q"><h4>${esc(name)}</h4><div class="p">—</div><div class="c">${t('nodata')}</div><svg></svg></div>`;
      const d = quote.price - quote.prev;
      const cls = d > 0 ? 'up' : d < 0 ? 'down' : '';
      const sign = d > 0 ? '+' : '';
      return `<a class="q" href="https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}" target="_blank" rel="noopener"><h4>${esc(name)}</h4><div class="${cls}"><div class="p">${num(quote.price)}</div><div class="c">${sign}${num(d)} ${sign}${((d / quote.prev) * 100).toFixed(2)}%</div>${spark(quote)}</div></a>`;
    }).join('');
  } catch (e) { if (seq === quoteSeq) $('#quotes').innerHTML = `<div class="q">${esc(e.message)}</div>`; }
}

// 鼠标停在行情上、页面在后台、或刚手动点过分组时不切换
function rotate() {
  if (!S.auto || hovering || document.hidden || $('#market').hidden || Date.now() < holdUntil) return;
  S.tab = MARKETS[(MARKETS.indexOf(S.tab) + 1) % MARKETS.length];
  quotes();
}

// 首页顶部轮播
const slider = { data: null, at: 0, timer: null, hover: false };
function showSlide(i) {
  const n = slider.data.slides.length;
  slider.at = (i + n) % n;
  // 只加载当前和前后两张
  for (const k of [slider.at - 1, slider.at, slider.at + 1]) {
    const im = $(`#hero img[data-i="${(k + n) % n}"]`);
    if (im && !im.src) im.src = im.dataset.src;
  }
  $('#hero .track').style.transform = `translateX(-${slider.at * 100}%)`;
}
function playSlides() {
  clearInterval(slider.timer);
  if (!slider.data || slider.data.slides.length < 2) return;
  slider.timer = setInterval(() => { if (!slider.hover && !document.hidden && !$('#hero').hidden) showSlide(slider.at + 1); }, slider.data.seconds * 1000);
}
async function banner(home) {
  const el = $('#hero');
  if (!home) return (el.hidden = true);
  if (!slider.data) {
    try { slider.data = await api('/banner'); } catch { return (el.hidden = true); }
    const { slides } = slider.data;
    const many = slides.length > 1;
    el.innerHTML = `<div class="track">${slides.map((s, i) => {
      const inner = `<img data-i="${i}" data-src="/api/photos/${esc(s.photo)}" alt="${esc(s.title)}">${s.title ? `<span class="cap">${esc(s.title)}</span>` : ''}`;
      return s.link ? `<a class="slide" href="${esc(s.link)}"${s.link.startsWith('#') ? '' : ' target="_blank" rel="noopener noreferrer"'}>${inner}</a>` : `<div class="slide">${inner}</div>`;
    }).join('')}</div>${many ? `<button class="arrow prev" data-slide="-1" aria-label="previous">‹</button><button class="arrow next" data-slide="1" aria-label="next">›</button>` : ''}`;
    slider.at = 0;
    if (slides.length) { showSlide(0); playSlides(); }
  }
  el.hidden = !slider.data.slides.length || !['', '#/'].includes(location.hash);
}
function setupSlider() {
  const el = $('#hero');
  let x = null;
  let swiped = false;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) { showSlide(slider.at + Number(b.dataset.slide)); playSlides(); }
    else if (swiped) e.preventDefault(); // 滑动时不要误点链接
  });
  el.addEventListener('pointerenter', (e) => { slider.hover = e.pointerType === 'mouse'; });
  el.addEventListener('pointerleave', () => { slider.hover = false; });
  el.addEventListener('dragstart', (e) => e.preventDefault());
  el.addEventListener('pointerdown', (e) => { x = e.clientX; swiped = false; });
  el.addEventListener('pointerup', (e) => {
    if (x !== null && Math.abs(e.clientX - x) > 40 && slider.data.slides.length > 1) { swiped = true; showSlide(slider.at + (e.clientX < x ? 1 : -1)); playSlides(); }
    x = null;
  });
}

const meta = (a) => `<span class="meta">${date(a.created_at)}${a.source_name ? ' · ' + esc(a.source_name) : ''}${a.comments ? ` · 💬 ${a.comments}` : ''}</span>`;
const item = (a, withExcerpt = true) => `<a class="item" href="#/a/${a.id}">${img(a.photo, 'thumb')}<span class="kicker">${esc(t(a.category))}</span><h3>${esc(a.title)}</h3>${withExcerpt ? `<p>${esc(a.excerpt)}${a.excerpt.length >= 160 ? '…' : ''}</p>` : ''}${meta(a)}</a>`;
const img = (id, cls) => (id ? `<img class="${cls}" src="/api/photos/${esc(id)}" alt="" loading="lazy">` : '');
const empty = () => `<div class="empty">${t('empty')}</div>`;

async function viewHome() {
  const lang = S.lang;
  const cats = shownCats().filter((id) => !isHeatCat(allCats.find((c) => c.id === id)));
  const [latest, weekly, ...byCat] = await Promise.all([api(`/articles?lang=${lang}`), api(`/articles?lang=${lang}&cat=weekly`), ...cats.map((c) => api(`/articles?lang=${lang}&cat=${c}`))]);
  if (!latest.length) return (main().innerHTML = empty());
  const [first, ...rest] = latest;
  main().innerHTML = `<div class="lead"><a href="#/a/${first.id}">${img(first.photo, 'hero')}<span class="kicker">${esc(t(first.category))}</span><h2>${esc(first.title)}</h2><p>${esc(first.excerpt)}</p>${meta(first)}</a>
    <div class="side">${rest.slice(0, 3).map((a) => `<article><a href="#/a/${a.id}"><span class="kicker">${esc(t(a.category))}</span><h3>${esc(a.title)}</h3>${meta(a)}</a></article>`).join('')}</div></div>
    ${weekly.length ? `<section class="sec weekly-home"><h2><a href="#/weekly">${t('weekly')} <small>${day(weekly[0].created_at)}</small></a><a href="#/weekly">${t('more')} ›</a></h2><ol>${issues(weekly)[0].map((a) => `<li><a href="#/a/${a.id}">${esc(a.title)}</a></li>`).join('')}</ol></section>` : ''}
    <div class="cols">${cats.map((c, i) => `<section class="sec"><h2><a href="#/c/${c}">${esc(t(c))}</a><a href="#/c/${c}">${t('more')} ›</a></h2>${byCat[i].slice(0, 5).map((a, j) => item(a, j === 0)).join('') || empty()}</section>`).join('')}</div>`;
}

// 周刊：按发表日期分期
const day = (ms) => new Intl.DateTimeFormat(S.lang, { year: 'numeric', month: 'short', day: 'numeric' }).format(ms);
const issues = (list) => Object.values(list.reduce((o, a) => { (o[day(a.created_at)] ||= []).push(a); return o; }, {}));

async function viewWeekly() {
  const load = (offset) => api(`/articles?lang=${S.lang}&cat=weekly&offset=${offset}`);
  let list = await load(0);
  let more = list.length === 30;
  const draw = () => {
    main().innerHTML = `<div class="article weekly"><h1>${t('weekly')}</h1><p class="note">${t('weekly_note')}</p>${issues(list).map((g) => `<section class="sec"><h2>${day(g[0].created_at)}</h2>${g.map((a, i) => `<a class="item" href="#/a/${a.id}">${img(a.photo, 'thumb')}<span class="kicker">No.${i + 1}</span><h3>${esc(a.title)}</h3><p>${esc(a.excerpt)}${a.excerpt.length >= 160 ? '…' : ''}</p></a>`).join('')}</section>`).join('') || empty()}${more ? `<button id="more" class="full">${t('more')}</button>` : ''}</div>`;
    $('#more')?.addEventListener('click', guard(async () => {
      const next = await load(list.length);
      more = next.length === 30;
      list = list.concat(next);
      draw();
    }));
  };
  draw();
}

async function viewList(query, title) {
  const load = async (offset) => api(`/articles?lang=${S.lang}&offset=${offset}&${query}`);
  const list = await load(0);
  main().innerHTML = `<div class="article"><section class="sec"><h2>${esc(title)}</h2><div id="list">${list.map((a) => item(a)).join('') || empty()}</div></section>${list.length === 30 ? `<button id="more" class="full">${t('more')}</button>` : ''}</div>`;
  let offset = 30;
  $('#more')?.addEventListener('click', guard(async (e) => {
    const next = await load(offset);
    offset += 30;
    $('#list').insertAdjacentHTML('beforeend', next.map((a) => item(a)).join(''));
    if (next.length < 30) e.target.remove();
  }));
}

async function viewArticle(id) {
  const a = await api(`/articles/${id}?lang=${S.lang}`);
  const cm = (c, reply) => `<div class="cm ${reply ? 'reply' : ''}">${avatar(c.name)}<div><b>${esc(c.name)}</b>${c.is_admin ? ` <span class="badge">★ ${t('adminbadge')}</span>` : ''} <span class="meta">${date(c.created_at)}</span><p>${esc(c.body)}</p>
    <button class="link" data-reply="${c.id}" data-name="${esc(c.name)}">${t('reply')}</button>${S.admin ? `<button class="link" data-del="${c.id}">${t('delete')}</button>` : ''}</div></div>`;
  const tops = a.comments.filter((c) => !c.parent_id);
  const saved = marks().includes(a.id);
  main().innerHTML = `<article class="article"><span class="kicker">${esc(t(a.category))}</span><h1>${esc(a.title)}</h1>
    <div class="meta">${date(a.created_at)}${a.source_name ? ' · ' + esc(a.source_name) : ''} · ${a.views} ${t('views')}${a.status !== 'published' ? ` · [${esc(a.status)}]` : ''}</div>
    ${a.photos.map((p) => img(p, 'photo')).join('')}
    <div class="body">${bodyHtml(a.body, a.images)}</div>
    ${a.origin === 'admin' ? '' : `<div class="note">${t(a.origin === 'user' ? 'usernote' : 'ainote')}</div>`}
    ${a.source_url ? `<p><a href="${esc(a.source_url)}" target="_blank" rel="noopener noreferrer"><u>${t('source')} ↗</u></a></p>` : ''}
    <div class="actions"><button data-like class="${a.liked ? 'on' : ''}">👍 ${t('like')} ${a.likes || ''}</button><button data-save class="${saved ? 'on' : ''}">🔖 ${t('bookmark')}</button><button id="share">${t('share')}</button>${S.admin ? `<a href="#/edit/${a.id}"><button>✏️ ${t('admin')}</button></a>` : ''}</div>
    <section class="comments"><h3>${t('comments')} (${a.comments.length})</h3>
    <form id="cform"><div class="meta" id="replying"></div>
      <input name="name" maxlength="30" placeholder="${t('yourname')}" value="${esc(store.get('name') || '')}" required>
      <input name="website" class="trap" tabindex="-1" autocomplete="off">
      <textarea name="body" rows="3" maxlength="1000" placeholder="${t('writecomment')}" required></textarea><p><button class="primary">${t('post')}</button></p></form>
    ${tops.map((c) => cm(c) + a.comments.filter((r) => r.parent_id === c.id).map((r) => cm(r, true)).join('')).join('')}</section></article>`;
  let parent = null;
  $('.article').addEventListener('click', guard(async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('like' in b.dataset) { await api(`/articles/${id}/like`, 'POST'); await viewArticle(id); }
    if ('save' in b.dataset) { const list = marks(); store.set('marks', JSON.stringify(list.includes(a.id) ? list.filter((x) => x !== a.id) : [a.id, ...list].slice(0, 90))); b.classList.toggle('on'); }
    if (b.dataset.reply) { parent = Number(b.dataset.reply); $('#replying').textContent = `↪ ${b.dataset.name}`; $('#cform textarea').focus(); }
    if (b.dataset.del && confirm(t('confirm'))) { await api(`/comments/${b.dataset.del}`, 'DELETE'); await viewArticle(id); }
    if (b.id === 'share') { await navigator.clipboard.writeText(location.href); toast(t('copied')); }
  }));
  $('#cform').addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    guard(async () => { store.set('name', d.name); await api(`/articles/${id}/comments`, 'POST', { ...d, parent_id: parent }); await viewArticle(id); })();
  });
}

const field = (name, label, type = 'text', extra = '') => `<label>${label}</label><input name="${name}" type="${type}" ${extra}>`;
const onSubmit = (sel, fn) => $(sel).addEventListener('submit', (e) => { e.preventDefault(); guard(() => fn(Object.fromEntries(new FormData(e.target)), e.target))(); });

async function viewSaved() {
  const ids = marks();
  const list = ids.length ? await api(`/articles?lang=${S.lang}&ids=${ids.join(',')}`) : [];
  main().innerHTML = `<div class="article"><section class="sec"><h2>${t('bookmarks')}</h2>${list.map((a) => item(a)).join('') || empty()}</section></div>`;
}

async function render() {
  const [, page = '', arg = ''] = (location.hash || '#/').split('/');
  const heat = page === 'heatmap' || (page === 'c' && allCats.some((c) => c.id === arg && isHeatCat(c)));
  $('#market').hidden = heat || !['', 'c'].includes(page);
  banner(page === '');
  chrome();
  try {
    if (heat) await viewHeatmap();
    else if (page === 'c' && allCats.some((c) => c.id === arg)) await viewList(`cat=${arg}`, t(arg));
    else if (page === 's') { const q = decodeURIComponent(arg); await viewList(`q=${encodeURIComponent(q)}`, `${t('search')}: ${q}`); }
    else if (page === 'a') await viewArticle(Number(arg));
    else if (page === 'saved') await viewSaved();
    else if (page === 'weekly') await viewWeekly();
    else if (page === 'about') await viewAbout();
    else if (page === 'submit') viewSubmit();
    else if (page === 'admin') await viewAdmin();
    else if (page === 'edit') await viewEditor(Number(arg) || 0);
    else await viewHome();
  } catch (e) { main().innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

async function start() {
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.lang) { S.lang = b.dataset.lang; store.set('lang', S.lang); render(); }
    if (b.dataset.tab) { S.tab = b.dataset.tab; store.set('tab', S.tab); holdUntil = Date.now() + 20000; quotes(); }
    if ('auto' in b.dataset) { S.auto = !S.auto; holdUntil = 0; store.set('auto', S.auto ? 'on' : 'off'); quotes(); }
    if ('colors' in b.dataset) { S.colors = S.colors === 'red' ? 'green' : 'red'; store.set('colors', S.colors); chrome(); }
  });
  $('#search').addEventListener('submit', (e) => { e.preventDefault(); const q = e.target.q.value.trim(); if (q) location.hash = `#/s/${encodeURIComponent(q)}`; });
  setupSlider();
  try { await loadCats(); } catch (e) { toast(e.message); }
  try { S.admin = (await api('/me')).admin; } catch (e) { toast(e.message); }
  window.addEventListener('hashchange', () => { render(); scrollTo(0, 0); });
  render();
  showNotice();
  $('#quotes').addEventListener('pointerenter', (e) => { hovering = e.pointerType === 'mouse'; });
  $('#quotes').addEventListener('pointerleave', () => { hovering = false; });
  setInterval(rotate, ROTATE_MS);
  setInterval(clocks, 10000);
  setInterval(() => { if (!document.hidden) quotes(); }, 5 * 60000);
}
