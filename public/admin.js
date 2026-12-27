// 管理后台（仅管理员可见；接口权限在服务器端校验）。界面文字的日语、英语对照在 admin-i18n.js
const allIds = () => allCats.map((c) => c.id);
const catOptions = (sel) => [...allIds(), ...(sel === 'weekly' ? ['weekly'] : [])].map((c) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${esc(t(c))}</option>`).join('');
const STATUS = { published: '已发布', scheduled: '定时发布', draft: '草稿', hidden: '隐藏' };
const ORIGIN = { ai: 'AI抓取', x: 'X', admin: '手动', user: '投稿' };

const ADMIN_TABS = [['overview', '📊 概览'], ['subs', '📮 投稿审核'], ['cats', '🗂 栏目管理'], ['banner', '🖼 顶部轮播'], ['notice', '📢 公告'], ['weekly', '📅 周刊'], ['about', '👤 創立者について'], ['news', '📰 新闻管理'], ['comments', '💬 评论管理'], ['import', '🔗 贴链接'], ['settings', '⚙️ 设置']];

function viewLogin() {
  main().innerHTML = `<div class="panel"><h2>${tr('管理员登录')}</h2><form id="login">${field('password', tr('管理员密码'), 'password', 'required autocomplete="current-password"')}<button class="primary full">${tr('进入管理界面')}</button></form></div>`;
  onSubmit('#login', async (d) => { await api('/login', 'POST', d); S.admin = true; chrome(); await viewAdmin(); });
}

async function viewAdmin(tab = location.hash.split('/')[2] || 'overview') {
  if (!S.admin) return viewLogin();
  const [st, arts, comments, bn, about, cats, subs] = await Promise.all([api('/admin/status'), api('/admin/articles'), api('/admin/comments'), api('/admin/banner'), api('/admin/about'), api('/admin/categories'), api('/admin/submissions')]);
  const waiting = subs.filter((x) => x.status === 'pending').length;
  allCats = cats;
  const aiIds = cats.filter((x) => !x.manual).map((x) => x.id);
  const activeIds = cats.filter((x) => !x.hidden && !x.manual).map((x) => x.id);
  const c = st.config, o = st.options;
  const ok = (v) => (v ? `✅ ${v === true ? tr('已设置') : esc(v)}` : tr('❌ 未设置'));
  const symbolText = Object.entries(st.symbols).map(([k, list]) => `[${k}]\n${list.map((x) => x.join(', ')).join('\n')}`).join('\n\n');
  const sourceText = st.sources.map((s) => `${s.category} | ${s.name} | ${s.url}`).join('\n');
  const check = (k, label) => `<label class="inline"><input type="checkbox" name="${k}" ${o[k] ? 'checked' : ''}>${label}</label>`;
  main().innerHTML = `<div class="admin"><aside>${ADMIN_TABS.map(([k, n]) => `<a href="#/admin/${k}" class="${k === tab ? 'on' : ''}">${tr(n)}${k === 'subs' && waiting ? ` <b class="count">${waiting}</b>` : ''}</a>`).join('')}<a href="#/edit/0">${tr('✏️ 写新闻')}</a><button id="logout">${tr('退出登录')}</button></aside><div>
  <div class="panel wide" data-pane="overview"><h2>${tr('概览')}</h2>
    <div class="stats"><span><b>${st.counts.published}</b>${tr('已发布')}</span><span><b>${st.counts.drafts}</b>${tr('草稿')}</span><span><b>${st.counts.comments}</b>${tr('评论')}</span><span><b>${waiting}</b>${tr('待审核投稿')}</span></div>
    <p>${tr('X接口：')}${ok(c.x)}　${tr('AI：')}${ok(c.ai)}</p>
    <div class="note">${st.lastRun ? `${tr('上次运行 {d}', { d: date(st.lastRun.at) })}<br>${tr('X：')}${esc(runMsg(st.lastRun.x || '-'))}<br>${tr('RSS：')}${esc(runMsg(st.lastRun.rss || '-'))}<br>${tr('生成：{n} 篇', { n: st.lastRun.ai?.made ?? 0 })} ${esc(runMsg((st.lastRun.ai?.errors || []).join('; ')))}` : tr('还没有运行过。每小时整点起自动抓取。')}</div>
    <h3>${tr('抓取数量')}</h3><p class="meta">${tr('每个栏目每次抓几篇（0 = 不抓，最多 15）。每小时自动抓取也按这个数量，点下面任一按钮都会保存。')}</p>
    <form id="counts"><div class="counts">${aiIds.map((k) => `<div>${field(`n_${k}`, esc(t(k)), 'number', `value="${o.counts[k]}" min="0" max="15" required`)}</div>`).join('')}</div>
    ${field('dailyCap', tr('每天最多生成篇数（控制 AI 费用）'), 'number', `value="${o.dailyCap}" min="0" max="2000" required`)}<p class="meta" id="estimate"></p>
    <div class="actions"><button>${tr('保存数量')}</button><button type="button" id="run" class="primary">${tr('立即抓取一次')}</button></div></form>
    ${storageBlock(st.storage)}</div>
  <div class="panel wide" data-pane="subs"><h2>${tr('投稿审核')}</h2><div id="subs"></div></div>
  <div class="panel wide" data-pane="cats"><h2>${tr('栏目管理')}</h2><div id="cats"></div></div>
  <div class="panel wide" data-pane="weekly"><h2>${tr('周刊')}</h2><div id="weeklyAdmin"></div></div>
  <div class="panel wide" data-pane="notice"><h2>${tr('公告')}</h2><div id="noticeEditor"></div></div>
  <div class="panel wide" data-pane="banner"><h2>${tr('顶部轮播')}</h2><div id="banner"></div></div>
  <div class="panel wide" data-pane="about"><h2>${tr('創立者について')}</h2><div id="aboutEditor"></div></div>
  <div class="panel wide" data-pane="import"><h2>${tr('贴链接生成新闻')}</h2><p class="meta">${tr('把 X 帖子链接贴进来（或直接贴文字），AI 写成四种语言的草稿。不需要付费的 X 接口。')}</p>
    <form id="import">${field('url', tr('链接'))}<label>${tr('文字（链接抓不到时填写）')}</label><textarea name="text" rows="3"></textarea><label>${tr('栏目')}</label><select name="category"><option value="">${tr('让 AI 判断')}</option>${catOptions('')}</select><p><button class="primary">${tr('生成草稿')}</button></p></form></div>
  <div class="panel wide" data-pane="news"><h2>${tr('新闻管理')}</h2><div class="scroll"><table>${arts.map((a) => `<tr><td>${date(a.created_at)}</td><td>${tr(ORIGIN[a.origin] || '')}</td><td><a href="#/a/${a.id}">${esc((a.i18n[S.lang] || a.i18n.ja || Object.values(a.i18n)[0]).title)}</a></td><td>${tr(STATUS[a.status])}${a.pinned ? ' 📌' : ''}</td><td><a href="#/edit/${a.id}"><button>${tr('编辑')}</button></a></td></tr>`).join('') || `<tr><td>${tr('暂无')}</td></tr>`}</table></div></div>
  <div class="panel wide" data-pane="settings"><h2>${tr('设置')}</h2><form id="settings">
    ${check('xEnabled', tr('抓取我的 X 转发'))}${check('rssEnabled', tr('AI 自动抓新闻'))}${check('autoPublish', tr('自动上架（取消则先存草稿）'))}
    <label>${tr('新闻源（每行：栏目代码 | 名称 | RSS网址；代码')} ${cats.map((x) => `${x.id}=${esc(t(x.id))}`).join('　')}${tr('）')}</label><textarea name="sources" rows="9" wrap="off">${esc(sourceText)}</textarea>
    <p class="row"><input id="testurl" placeholder="${tr('测试一个 RSS 网址')}"><button type="button" id="test">${tr('测试')}</button></p>
    <label>${tr('行情列表（代码用 Yahoo Finance 写法，每组最多12个）')}</label><textarea name="symbols" rows="12">${esc(symbolText)}</textarea>
    <p><button class="primary">${tr('保存设置')}</button></p></form></div>
  <div class="panel wide" data-pane="comments"><h2>${tr('评论管理')}</h2><div class="scroll"><table>${comments.map((m) => `<tr><td>${date(m.created_at)}</td><td>${esc(m.name)}${m.is_admin ? ' ★' : ''}</td><td>${esc(m.body)}<br><a class="meta" href="#/a/${m.article_id}">↳ ${esc(m.title)}</a></td><td><button class="danger" data-rm="${m.id}">${tr('删除')}</button></td></tr>`).join('') || `<tr><td>${tr('暂无评论')}</td></tr>`}</table></div></div></div></div>`;

  $('#main').querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
  $('#logout').addEventListener('click', guard(async () => { await api('/logout', 'POST'); S.admin = false; location.hash = '#/'; }));
  const form = $('#counts');
  const readCounts = () => ({ counts: Object.fromEntries(aiIds.map((k) => [k, Number(form[`n_${k}`].value) || 0])), dailyCap: Number(form.dailyCap.value) || 0 });
  const estimate = () => {
    const { counts, dailyCap } = readCounts();
    const hour = activeIds.reduce((a, k) => a + (counts[k] || 0), 0);
    const day = Math.min(hour * 24, dailyCap);
    $('#estimate').textContent = `${tr('每小时最多 {hour} 篇，每天最多 {day} 篇。', { hour, day })} ${day > 280 ? tr('超过 Workers AI 免费额度（估计每天约 280 篇），需要付费版。') : tr('估计在 Workers AI 免费额度内。')}`;
  };
  estimate();
  form.addEventListener('input', estimate);
  const saveCounts = async () => {
    if (!form.reportValidity()) return false;
    await api('/admin/settings', 'PUT', { options: readCounts() });
    return true;
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); guard(async () => { if (await saveCounts()) toast(t('saved')); })(); });
  mountCats(cats);
  mountSubs(subs);
  mountBanner(bn);
  mountNotice();
  mountWeekly();
  mountAbout(about);
  $('#run').addEventListener('click', guard(async (e) => {
    const b = e.target;
    if (!(await saveCounts())) return;
    b.disabled = true;
    const steps = ['x', ...activeIds, 'write'];
    try {
      for (let i = 0; i < steps.length; i++) {
        b.textContent = `${tr('抓取中…')} ${i + 1}/${steps.length}`;
        await api('/admin/run', 'POST', { step: steps[i] });
      }
      toast(tr('抓取完成，剩下的稿件会在后台陆续写好'));
    } finally { await viewAdmin(); }
  }));
  $('#main').querySelectorAll('[data-purge]').forEach((btn) => btn.addEventListener('click', guard(async () => {
    const plan = await api(`/admin/purge?range=${btn.dataset.purge}`);
    if (!plan.count) return toast(tr('没有可删除的新闻'));
    if (!confirm(tr('将删除最旧的 {n} 条新闻（{from} ～ {to}），评论和照片一起删除，无法恢复。确定吗？', { n: plan.count, from: date(plan.from), to: date(plan.to) }))) return;
    const r = await api('/admin/purge', 'POST', { before: plan.before });
    await viewAdmin('overview');
    toast(tr('已删除 {n} 条', { n: r.deleted }));
  })));
  $('#test').addEventListener('click', guard(async () => { const r = await api('/admin/test-source', 'POST', { url: $('#testurl').value }); toast(tr('读到 {n} 条：{first}', { n: r.count, first: r.first })); }));
  onSubmit('#import', async (d, f) => {
    const b = $('button', f); b.disabled = true;
    try { location.hash = `#/edit/${(await api('/admin/import', 'POST', d)).id}`; } finally { b.disabled = false; }
  });
  onSubmit('#settings', async (d) => {
    const sources = d.sources.split('\n').map((l) => l.split(' | ')).filter((p) => p.length >= 3).map(([category, name, ...u]) => ({ category: category.trim(), name: name.trim(), url: u.join(' | ').trim() }));
    const symbols = {}; let key = null;
    for (const line of d.symbols.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const h = /^\[(\w+)\]$/.exec(line);
      if (h) symbols[(key = h[1])] = [];
      else if (key) { const [s, ...n] = line.split(','); symbols[key].push([s.trim(), n.join(',').trim() || s.trim()]); }
    }
    await api('/admin/settings', 'PUT', { sources, symbols, options: { ...d, xEnabled: !!d.xEnabled, rssEnabled: !!d.rssEnabled, autoPublish: !!d.autoPublish } });
    toast(t('saved'));
  });
  $('#main').querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', guard(async () => { if (!confirm(t('confirm'))) return; await api(`/comments/${b.dataset.rm}`, 'DELETE'); await viewAdmin('comments'); })));
}

const REGION_NAMES = { ja: '日本（日语新闻）', 'zh-TW': '台湾（繁体新闻）', 'zh-CN': '中国大陆（简体新闻）', en: '美国（英语新闻）' };

function mountCats(saved) {
  const box = $('#cats');
  const list = saved.map((c) => ({ ...c, names: { ...c.names } }));
  const card = (c, i) => `<div class="ab-card" data-i="${i}"><div class="ab-head"><b>${esc(c.names[S.lang] || c.names.ja || tr('新栏目'))}</b><span>
    <button type="button" data-move="-1" ${i ? '' : 'disabled'}>${tr('↑ 上移')}</button><button type="button" data-move="1" ${i < list.length - 1 ? '' : 'disabled'}>${tr('↓ 下移')}</button>${c.id === 'other' ? '' : `<button type="button" class="danger" data-drop>${tr('删除')}</button>`}</span></div>
    <label>${tr('栏目名（日语）')}</label><input data-name="ja" maxlength="30" value="${esc(c.names.ja)}" placeholder="${tr('例：スポーツ')}">
    <details><summary class="meta">${tr('其他语言的名称（空着会自动翻译）')}</summary>${LANGS.filter(([k]) => k !== 'ja').map(([k, n]) => `<label>${n}</label><input data-name="${k}" maxlength="30" value="${esc(c.names[k])}">`).join('')}</details>
    <label>${tr('投稿方式')}</label><select data-k="manual"><option value="" ${c.manual ? '' : 'selected'}>${tr('AI 投稿 + 我自己投稿')}</option><option value="1" ${c.manual ? 'selected' : ''}>${tr('只有我自己投稿')}</option></select>
    <div data-ai ${c.manual ? 'hidden' : ''}><label>${tr('自动抓取的关键词（可空，新栏目空着就抓不到）')}</label><input data-k="keyword" maxlength="100" value="${esc(c.keyword)}" placeholder="${tr('例如：野球 OR サッカー')}">
    <label>${tr('去哪里搜')}</label><select data-k="region">${Object.entries(REGION_NAMES).map(([k, n]) => `<option value="${k}" ${c.region === k ? 'selected' : ''}>${tr(n)}</option>`).join('')}</select></div>
    ${c.id === 'other' ? '' : `<p><label class="inline"><input type="checkbox" data-hidden ${c.hidden ? 'checked' : ''}>${tr('隐藏（导航和首页不显示，也不抓取）')}</label></p>`}</div>`;
  const draw = () => {
    box.innerHTML = `<p class="note">${tr('添加、改名、排序后，点下面的“保存栏目”才生效。选“只有我自己投稿”的栏目，AI 不会往里面放任何新闻。AI 投稿的篇数在“概览 → 抓取数量”里设；新栏目要填关键词 AI 才能抓到内容，关键词的语言要和“去哪里搜”一致。')}</p>
      ${list.map(card).join('')}<div class="actions"><button type="button" data-add>${tr('＋ 添加栏目')}</button><button type="button" class="primary" data-save>${tr('保存栏目')}</button></div>`;
  };
  draw();
  const at = (el) => list[Number(el.closest('[data-i]').dataset.i)];
  box.oninput = (e) => {
    const el = e.target;
    if (el.dataset.name) {
      const c = at(el);
      // 改了日语名，其他语言重新自动翻译
      if (el.dataset.name === 'ja') el.closest('[data-i]').querySelectorAll('details input').forEach((x) => { x.value = ''; c.names[x.dataset.name] = ''; });
      c.names[el.dataset.name] = el.value;
    }
    if (el.dataset.k === 'manual') { at(el).manual = !!el.value; el.closest('[data-i]').querySelector('[data-ai]').hidden = !!el.value; }
    else if (el.dataset.k) at(el)[el.dataset.k] = el.value;
    if ('hidden' in el.dataset) at(el).hidden = el.checked;
  };
  box.onclick = guard(async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('add' in b.dataset) {
      if (list.length >= 20) return toast(tr('最多 20 个栏目'));
      list.splice(list.findIndex((c) => c.id === 'other'), 0, { id: '', names: { ja: '', 'zh-Hant': '', 'zh-Hans': '', en: '' }, keyword: '', region: 'ja', hidden: false, manual: false });
      draw();
      box.querySelectorAll('[data-name="ja"]')[list.findIndex((c) => c.id === 'other') - 1].focus();
    } else if ('drop' in b.dataset) {
      const c = at(b);
      if (c.id && !confirm(tr('删除栏目“{name}”？里面的新闻会移到“其他”，点“保存栏目”后生效。', { name: c.names[S.lang] || c.names.ja }))) return;
      list.splice(list.indexOf(c), 1); draw();
    } else if (b.dataset.move) {
      const i = list.indexOf(at(b)), j = i + Number(b.dataset.move);
      [list[i], list[j]] = [list[j], list[i]]; draw();
    } else if ('save' in b.dataset) {
      if (list.some((c) => !Object.values(c.names).some((n) => n.trim()))) return toast(tr('有栏目还没填名称'));
      b.disabled = true; b.textContent = tr('保存中…');
      try { await api('/admin/categories', 'PUT', { list }); } catch (err) { b.disabled = false; b.textContent = tr('保存栏目'); throw err; }
      await loadCats(); chrome(); await viewAdmin('cats');
      toast(t('saved'));
    }
  });
}

const SUB_STATUS = { pending: '⏳ 待审核', working: '处理中', approved: '✅ 已发布', rejected: '❌ 未通过' };
const MAIL = {
  ja: ['【華洋通信社】投稿の審査結果', (n, ti, url) => `${n} 様\n\nご投稿「${ti}」は審査を通過し、掲載されました。\n${url}\n\nご投稿ありがとうございました。\n華洋通信社`, (n, ti) => `${n} 様\n\nご投稿「${ti}」は審査の結果、今回は掲載を見送らせていただきます。\n\nご投稿ありがとうございました。\n華洋通信社`],
  'zh-Hans': ['【華洋通信社】投稿审核结果', (n, ti, url) => `${n} 您好：\n\n您的投稿《${ti}》已通过审核并发布。\n${url}\n\n感谢您的投稿。\n華洋通信社`, (n, ti) => `${n} 您好：\n\n您的投稿《${ti}》这次未能通过审核。\n\n感谢您的投稿。\n華洋通信社`],
  'zh-Hant': ['【華洋通信社】投稿審核結果', (n, ti, url) => `${n} 您好：\n\n您的投稿《${ti}》已通過審核並發布。\n${url}\n\n感謝您的投稿。\n華洋通信社`, (n, ti) => `${n} 您好：\n\n您的投稿《${ti}》這次未能通過審核。\n\n感謝您的投稿。\n華洋通信社`],
  en: ['[HUA WORLD PRESS] Your submission', (n, ti, url) => `Dear ${n},\n\nYour submission "${ti}" has been accepted and published.\n${url}\n\nThank you.\nHUA WORLD PRESS`, (n, ti) => `Dear ${n},\n\nWe are sorry that we will not be publishing your submission "${ti}".\n\nThank you.\nHUA WORLD PRESS`],
};
const writtenIn = (s) => (/[\u3040-\u30ff]/.test(s.title + s.body) ? 'ja' : /[\u4e00-\u9fff]/.test(s.title + s.body) ? (s.lang.startsWith('zh') ? s.lang : 'zh-Hans') : 'en');

function notify(s) {
  const [subject, yes, no] = MAIL[s.lang] || MAIL.ja;
  const text = s.status === 'approved' ? yes(s.real_name, s.title, `${location.origin}/#/a/${s.article_id}`) : no(s.real_name, s.title);
  const enc = encodeURIComponent;
  const to = enc(s.email).replace('%40', '@');
  return `<p class="meta">${tr('通知投稿者（打开写好的邮件，确认后自己点发送）')}</p><div class="actions">
    <a href="${esc(`mailto:${to}?subject=${enc(subject)}&body=${enc(text)}`)}"><button type="button">${tr('✉️ 用邮件软件')}</button></a>
    <a href="${esc(`https://mail.google.com/mail/?view=cm&to=${to}&su=${enc(subject)}&body=${enc(text)}`)}" target="_blank" rel="noopener noreferrer"><button type="button">${tr('用 Gmail 网页版')}</button></a></div>`;
}

function mountSubs(list) {
  const box = $('#subs');
  const card = (s) => {
    const open = s.status !== 'approved';
    const known = allCats.some((c) => c.id === s.category);
    const pics = s.photos.map((p) => `<figure data-photo="${esc(p)}">${img(p, '')}${open ? `<button type="button" data-unpic>${tr('不用这张')}</button>` : ''}</figure>`).join('');
    return `<div class="ab-card" data-sid="${s.id}"><div class="ab-head"><b>${esc(s.title)}</b><span class="meta">${tr(SUB_STATUS[s.status])} · ${date(s.created_at)}</span></div>
      <p class="meta">${tr('本名：')}${esc(s.real_name)}<br>${tr('发布署名：')}${esc(s.show_real ? tr('{name}（本名）', { name: s.real_name }) : tr('{name}（笔名）', { name: s.pen_name }))}<br>${tr('邮箱：')}${esc(s.email)}<br>${tr('栏目：')}${s.category === 'new' ? `<b>${tr('申请新增“{name}”', { name: esc(s.new_category) })}</b>` : esc(t(s.category))}</p>
      ${s.note ? `<div class="note sub-note">${tr('给审核员的话（不公开）：')}\n${esc(s.note)}</div>` : ''}
      ${open ? `<label>${tr('标题')}</label><input data-f="title" maxlength="200" value="${esc(s.title)}">
      <label>${tr('内容')}</label><textarea data-f="body" rows="8" maxlength="6000">${esc(s.body)}</textarea>
      <div class="thumbs">${pics}</div>
      <label>${tr('来源')}</label><input data-f="source" maxlength="200" value="${esc(s.source)}">
      <label>${tr('发布到哪个栏目')}</label><select data-f="category">${s.category === 'new' ? `<option value="new">${tr('＋ 新建栏目“{name}”（只有我投稿）', { name: esc(s.new_category) })}</option>` : ''}${catOptions(s.category === 'new' ? '' : known ? s.category : 'other')}</select>
      <label>${tr('原文语言（其他三种语言会自动翻译）')}</label><select data-f="lang">${LANGS.map(([k, n]) => `<option value="${k}" ${k === writtenIn(s) ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <div class="actions"><button type="button" class="primary" data-ok>${tr('通过并发布')}</button>${s.status === 'pending' ? `<button type="button" data-no>${tr('不通过')}</button>` : ''}<button type="button" class="danger" data-kill>${tr('删除这条投稿')}</button></div>`
    : `<div class="actions"><a href="#/a/${s.article_id}"><button type="button">${tr('看发布的新闻')}</button></a><button type="button" class="danger" data-kill>${tr('删除投稿记录')}</button></div>`}
      ${s.status === 'approved' || s.status === 'rejected' ? notify(s) : ''}</div>`;
  };
  box.innerHTML = `<p class="note">${tr('网页最下面的“俺も投稿したい！”收到的投稿在这里。通过后才会公开；审核结果要你发邮件告诉对方。本名和邮箱只有管理员能看到。')}</p>${list.map(card).join('') || `<p class="empty">${tr('还没有投稿')}</p>`}`;
  box.onclick = guard(async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('unpic' in b.dataset) return b.closest('figure').remove();
    const el = b.closest('[data-sid]');
    if (!el) return;
    const path = `/admin/submissions/${el.dataset.sid}`;
    const done = async (msg) => { await loadCats(); chrome(); await viewAdmin('subs'); toast(msg); };
    if ('ok' in b.dataset) {
      const data = Object.fromEntries([...el.querySelectorAll('[data-f]')].map((x) => [x.dataset.f, x.value]));
      data.photos = [...el.querySelectorAll('[data-photo]')].map((x) => x.dataset.photo);
      b.disabled = true; b.textContent = tr('翻译并发布中…');
      let r;
      try { r = await api(path, 'PUT', { ...data, action: 'approve' }); } catch (err) { b.disabled = false; b.textContent = tr('通过并发布'); throw err; }
      await done(r.untranslated.length ? tr('已发布，但有语言没翻译成功，请到“新闻管理”里编辑') : tr('已发布，别忘了发邮件通知'));
    } else if ('no' in b.dataset) {
      if (!confirm(tr('这条投稿不通过？'))) return;
      await api(path, 'PUT', { action: 'reject' }); await done(tr('已标记为不通过'));
    } else if ('kill' in b.dataset) {
      if (!confirm(tr('删除这条投稿记录（本名、邮箱等）？已发布的新闻不受影响。'))) return;
      await api(path, 'DELETE'); await done(tr('已删除'));
    }
  });
}

const mb = (n) => `${(n / 1048576).toFixed(n < 10485760 ? 2 : 1)} MB`;
function storageBlock(s) {
  const limit = 500 * 1048576; // D1 免费版单库上限；付费版 10GB
  const pct = Math.min(100, (s.bytes / limit) * 100);
  return `<h3>${tr('存储空间')}</h3>
    <p><b>${mb(s.bytes)}</b> / 500 MB ${tr('（已用 {p}%）', { p: pct.toFixed(1) })}</p>
    <div class="meter"><i style="width:${Math.max(pct, 0.5)}%"></i></div>
    <p class="meta">${tr('新闻 {n} 条（永久保存 {kept} 条）· 照片 {size}', { n: s.articles, kept: s.kept, size: mb(s.photoBytes) })}${s.oldest ? `<br>${tr('最旧 {a} · 最新 {b}', { a: date(s.oldest), b: date(s.newest) })}` : ''}<br>${tr('500 MB 是 Cloudflare 免费版的上限，付费版为 10 GB。')}</p>
    <h3>${tr('删除旧新闻')}</h3>
    <p class="meta">${tr('从最旧的一条开始算。勾了「永久保存」的不会删。')}</p>
    <div class="actions"><button class="danger" data-purge="day">${tr('删除最旧 1 天')}</button><button class="danger" data-purge="week">${tr('删除最旧 1 周')}</button><button class="danger" data-purge="month">${tr('删除最旧 1 个月')}</button></div>`;
}

function mountBanner(saved) {
  const box = $('#banner');
  const blank = () => ({ photo: '', title: '', link: '' });
  const slides = saved.slides.map((x) => ({ ...x }));
  let count = saved.count;
  const fill = () => { while (slides.length < count) slides.push(blank()); };
  box.innerHTML = `<p class="note">${tr('显示在首页最上方。比例固定，建议尺寸 1920 × 730。其他比例的照片会完整显示，空出的部分为深色。改完要点“保存轮播”。')}</p>
    <div class="row"><div>${field('count', tr('总张数（1-20）'), 'number', `id="bcount" value="${count}" min="1" max="20"`)}</div><div>${field('seconds', tr('几秒切换一张（2-60）'), 'number', `id="bsec" value="${saved.seconds}" min="2" max="60"`)}</div></div>
    <label>${tr('一次选多张照片（按顺序填进空位）')}</label><input type="file" id="bmany" accept="image/*" multiple>
    <div id="slots"></div><div class="actions"><button type="button" class="primary" id="bsave">${tr('保存轮播')}</button></div>`;
  const draw = () => {
    fill();
    $('#slots').innerHTML = slides.slice(0, count).map((x, i) => `<div class="slot" data-i="${i}"><div class="pic">${x.photo ? `<img src="/api/photos/${esc(x.photo)}" alt="">` : `<div>${tr('第 {n} 张（空）', { n: i + 1 })}</div>`}<input type="file" accept="image/*" data-file></div>
      <div class="info"><input data-k="title" maxlength="120" placeholder="${tr('标题（可空）')}" value="${esc(x.title)}"><input data-k="link" maxlength="500" placeholder="${tr('点击后打开的网址（可空），如 https://… 或 #/a/12')}" value="${esc(x.link)}">
      <div><button type="button" data-move="-1" ${i ? '' : 'disabled'}>${tr('↑ 上移')}</button> <button type="button" data-move="1" ${i < count - 1 ? '' : 'disabled'}>${tr('↓ 下移')}</button> <button type="button" class="danger" data-clear>${tr('清空')}</button></div></div></div>`).join('');
  };
  const busy = (on) => { $('#bsave').disabled = on; $('#bsave').textContent = on ? tr('照片上传中…') : tr('保存轮播'); };
  const upload = async (file) => (await api('/admin/photos', 'POST', { data: await shrinkPhoto(file, 1920, 680000) })).id;
  draw();
  $('#bcount').addEventListener('change', (e) => { count = Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)); e.target.value = count; draw(); });
  $('#bmany').addEventListener('change', guard(async (e) => {
    const files = [...e.target.files];
    busy(true);
    try {
      fill();
      const free = slides.slice(0, count).filter((x) => !x.photo);
      // 空位不够就增加总张数
      while (free.length < files.length && count < 20) { count++; fill(); if (!slides[count - 1].photo) free.push(slides[count - 1]); }
      for (let i = 0; i < Math.min(files.length, free.length); i++) { free[i].photo = await upload(files[i]); draw(); }
      $('#bcount').value = count;
      if (files.length > free.length) toast(tr('最多 20 张，有 {n} 张没放进去', { n: files.length - free.length }));
    } finally { busy(false); e.target.value = ''; }
  }));
  $('#slots').addEventListener('input', (e) => { const k = e.target.dataset.k; if (k) slides[e.target.closest('.slot').dataset.i][k] = e.target.value; });
  $('#slots').addEventListener('change', guard(async (e) => {
    if (!('file' in e.target.dataset) || !e.target.files[0]) return;
    const x = slides[e.target.closest('.slot').dataset.i];
    busy(true);
    try { x.photo = await upload(e.target.files[0]); draw(); } finally { busy(false); }
  }));
  $('#slots').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const i = Number(b.closest('.slot').dataset.i);
    if (b.dataset.move) { const j = i + Number(b.dataset.move); [slides[i], slides[j]] = [slides[j], slides[i]]; }
    if ('clear' in b.dataset) slides[i] = blank();
    draw();
  });
  $('#bsave').addEventListener('click', guard(async () => {
    await api('/admin/banner', 'PUT', { count, seconds: Number($('#bsec').value), slides });
    slider.data = null; // 首页重新读取
    clearInterval(slider.timer);
    toast(t('saved'));
  }));
}

// 上传前在浏览器里缩小照片
function shrinkPhoto(file, maxSize = 1280, maxLength = 400000) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      let size = maxSize, quality = 0.82, out;
      do {
        const k = Math.min(1, size / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(im, 0, 0, c.width, c.height);
        out = c.toDataURL('image/jpeg', quality);
        size *= 0.85; quality -= 0.04;
      } while (out.length > maxLength && size > 400);
      URL.revokeObjectURL(url);
      resolve(out);
    };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error(tr('这张照片读不出来，请换 JPG 或 PNG'))); };
    im.src = url;
  });
}
