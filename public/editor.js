// 新闻正文里的图片，以及后台的新闻编辑器
// 图片的位置记为“第几个段落后面”，四种语言共用同一套版式
const INLINE_MAX = 20;
const FULL = { x: 0, y: 0, w: 1, h: 1 };
const lineCount = (s) => s.split('\n').filter((l) => l.trim()).length;

// 按图片位置把正文切成段：返回 图片数 + 1 段文字
function splitBody(text, images) {
  const lines = String(text || '').split('\n');
  const parts = [];
  let pos = 0, seen = 0;
  for (const im of images) {
    let cut = pos;
    while (cut < lines.length && seen < im.at) { if (lines[cut].trim()) seen++; cut++; }
    parts.push(lines.slice(pos, cut).join('\n'));
    pos = cut;
  }
  parts.push(lines.slice(pos).join('\n'));
  return parts;
}
// 末尾的换行浏览器不显示，多补一个，让空行保持可见
const shown = (s) => (s.endsWith('\n') ? `${s}\n` : s);
// 环绕图片下面紧跟空行时，图片往下让一行，和文字顶部对齐
const gap = (im, next) => (im.align.startsWith('wrap') && next.startsWith('\n') ? 'gap' : '');

function figureHtml(im, inside = '', cls = '') {
  const c = im.crop || FULL;
  return `<figure class="art-fig ${im.align} ${cls}" style="width:${Number(im.w)}%"><span class="art-crop" style="aspect-ratio:${(c.w * im.r) / c.h}"><img src="/api/photos/${esc(im.photo)}" alt="" draggable="false" style="width:${100 / c.w}%;left:${(-100 * c.x) / c.w}%;top:${(-100 * c.y) / c.h}%"></span>${inside}</figure>`;
}
function bodyHtml(text, images) {
  if (!images?.length) return esc(text);
  const parts = splitBody(text, images);
  return parts.map((p, i) => (p ? `<div class="seg">${esc(shown(p))}</div>` : '') + (images[i] ? figureHtml(images[i], '', gap(images[i], parts[i + 1])) : '')).join('');
}

// ---------- 编辑器 ----------
let newsDraft = null; // 切换网站语言或翻页后，未保存的内容还在
let newsSelect = null;
let newsKeys = null;
document.addEventListener('selectionchange', () => newsSelect?.());
addEventListener('keydown', (e) => newsKeys?.(e));
addEventListener('beforeunload', (e) => { if (newsDraft?.dirty) e.preventDefault(); });

// 可编辑区域里的文字（换行可能是字符、<br> 或 <div>）
function textOf(root) {
  let out = '';
  const walk = (n) => {
    if (n.nodeType === 3) out += n.data;
    else if (n.nodeName === 'BR') out += '\n';
    else {
      if ((n.nodeName === 'DIV' || n.nodeName === 'P') && out && !out.endsWith('\n')) out += '\n';
      n.childNodes.forEach(walk);
    }
  };
  root.childNodes.forEach(walk);
  return out;
}
const ratioOf = (src) => new Promise((resolve, reject) => {
  const im = new Image();
  im.onload = () => resolve(im.naturalWidth / im.naturalHeight);
  im.onerror = () => reject(new Error(tr('这张照片读不出来')));
  im.src = src;
});
async function uploadPhoto(file) {
  const data = await shrinkPhoto(file, 1600, 600000);
  const r = await ratioOf(data);
  return { photo: (await api('/admin/photos', 'POST', { data })).id, r };
}

// datetime-local 需要当地时间的文字
const localInput = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 6e4).toISOString().slice(0, 16);

async function loadDraft(id) {
  const a = id ? await api(`/admin/articles/${id}`) : { category: allIds()[0], status: 'published', i18n: {}, photos: [], images: [] };
  const has = (k) => a.i18n[k]?.title;
  return {
    id, dirty: false,
    lang: has(S.lang) || !id ? S.lang : LANGS.map(([k]) => k).find(has) || 'ja',
    titles: Object.fromEntries(LANGS.map(([k]) => [k, a.i18n[k]?.title || ''])),
    bodies: Object.fromEntries(LANGS.map(([k]) => [k, (a.i18n[k]?.body || '').replace(/\r\n?/g, '\n')])),
    images: a.images || [],
    photos: [...a.photos],
    meta: { category: a.category, source_name: a.source_name || '', source_url: a.source_url || '', status: a.status, publish_at: a.status === 'scheduled' ? a.created_at : 0, pinned: !!a.pinned, keep: !!a.keep },
  };
}

async function viewEditor(id) {
  if (!S.admin) return viewLogin();
  let restored = true;
  if (newsDraft?.id !== id || !newsDraft.dirty) { restored = false; const d = await loadDraft(id); if (location.hash !== `#/edit/${id}` && !(id === 0 && location.hash === '#/edit')) return; newsDraft = d; }
  const st = newsDraft;
  const m = st.meta;
  const tool = (act, label, title = '') => `<button type="button" data-act="${act}" title="${title}">${label}</button>`;
  main().innerHTML = `<div class="panel wide editor"><h2>${id ? tr('编辑新闻') : tr('写新闻')}</h2>
  ${restored ? `<p class="note">${tr('这里是上次还没保存的内容。')}<button type="button" class="link" id="discard">${tr('放弃修改，重新载入')}</button></p>` : ''}
  <form id="edit">
    <label>${tr('栏目')}</label><select name="category">${catOptions(m.category)}</select>
    <label>${tr('顶部照片（可不加，最多 6 张，第一张作封面，显示在正文上面）')}</label><input type="file" id="photo" accept="image/*" multiple><div id="thumbs" class="thumbs"></div>
    <p class="note">${tr('写正文：先点一下文字里要放图的位置，再点“插入图片”，图片会放在光标所在段落的下面。点图片可以调大小、位置和裁剪，拖动图片可以换位置。四种语言共用同一套图片版式。')}</p>
    <div class="ed-langs">${LANGS.map(([k, n]) => `<button type="button" data-edlang="${k}">${n}</button>`).join('')}</div>
    <input id="etitle" placeholder="${tr('标题')}" maxlength="200">
    <div class="ed-bar">
      <label class="cv-file">${tr('🖼 插入图片')}<input type="file" id="inline" accept="image/*" multiple></label>
      <span id="imgtools" hidden>
        ${tool('left', tr('靠左'))}${tool('center', tr('居中'))}${tool('right', tr('靠右'))}${tool('wrapL', tr('左图右文'))}${tool('wrapR', tr('右图左文'))}
        <label>${tr('大小')} <input type="range" id="size" min="15" max="100"><output id="sizev"></output></label>
        ${tool('up', '↑', tr('上移一段'))}${tool('down', '↓', tr('下移一段'))}${tool('crop', tr('✂️ 裁剪'))}<button type="button" data-act="remove" class="danger">${tr('删除图片')}</button>
      </span>
    </div>
    <div class="article"><div class="body ed-doc" id="doc"></div></div>
    <button type="button" id="tr"></button>
    ${field('source_name', tr('来源名称（可空）'), 'text', `value="${esc(m.source_name)}"`)}${field('source_url', tr('来源链接（可空）'), 'url', `value="${esc(m.source_url)}"`)}
    <label>${tr('状态')}</label><select name="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${m.status === k ? 'selected' : ''}>${tr(v)}</option>`).join('')}</select>
    <div id="when" ${m.status === 'scheduled' ? '' : 'hidden'}><label>${tr('发布时间（你电脑或手机的当地时间）')}</label><input type="datetime-local" name="publish_local" value="${m.publish_at ? localInput(m.publish_at) : ''}"></div>
    <p><label class="inline"><input type="checkbox" name="pinned" ${m.pinned ? 'checked' : ''}>${tr('置顶')}</label><label class="inline"><input type="checkbox" name="keep" ${m.keep ? 'checked' : ''}>${tr('永久保存（批量删除时保留）')}</label></p>
    <div class="actions"><button class="primary" id="esave">${tr('保存')}</button>${id ? `<button type="button" id="del" class="danger">${tr('删除这条新闻')}</button>` : ''}</div></form></div>`;

  const f = $('#edit');
  const doc = $('#doc');
  let sel = -1; // 选中的图片
  let caret = null; // 光标位置 { seg, offset }
  let touched = false; // 当前语言的画面改过了吗
  let busy = 0;
  const changed = () => { st.dirty = true; touched = true; };
  const segs = () => [...doc.querySelectorAll('.seg')].map((x) => textOf(x).replace(/\n$/, ''));

  // 把画面上的文字和图片位置写回草稿
  function sync() {
    if (!touched) return;
    const parts = segs();
    const text = parts.filter((p) => p !== '').join('\n');
    st.bodies[st.lang] = text;
    if (!text.trim()) return;
    let n = 0;
    st.images.forEach((im, i) => { n += lineCount(parts[i]); im.at = n; });
  }

  function draw() {
    const parts = splitBody(st.bodies[st.lang], st.images);
    doc.innerHTML = '';
    parts.forEach((p, i) => {
      const d = document.createElement('div');
      d.className = 'seg';
      try { d.contentEditable = 'plaintext-only'; } catch { d.contentEditable = 'true'; }
      d.textContent = shown(p);
      doc.append(d);
      const im = st.images[i];
      if (im) doc.insertAdjacentHTML('beforeend', figureHtml(im, `<i class="rs ${['right', 'wrapR'].includes(im.align) ? 'w' : 'e'}"></i>`, `${gap(im, parts[i + 1])}${i === sel ? ' sel' : ''}`));
    });
    tools();
  }
  function tools() {
    const im = st.images[sel];
    $('#imgtools').hidden = !im;
    doc.querySelectorAll('.art-fig').forEach((x, i) => x.classList.toggle('sel', i === sel));
    if (!im) return;
    $('#size').value = im.w;
    $('#sizev').textContent = `${im.w}%`;
    $('#imgtools').querySelectorAll('[data-act]').forEach((b) => b.classList.toggle('on', b.dataset.act === im.align));
  }
  function showLang() {
    touched = false; sel = -1; caret = null;
    f.querySelectorAll('[data-edlang]').forEach((b) => { b.classList.toggle('on', b.dataset.edlang === st.lang); });
    $('#etitle').value = st.titles[st.lang];
    $('#tr').textContent = tr('从{lang}翻译到其他语言', { lang: LANGS.find(([k]) => k === st.lang)[1] });
    draw();
  }
  const thumbs = () => { $('#thumbs').innerHTML = st.photos.map((p, i) => `<figure>${img(p, '')}<button type="button" data-inline="${i}">${tr('放进正文')}</button> <button type="button" data-drop="${i}">${tr('移除')}</button></figure>`).join(''); };

  // 在光标所在段落的下面放图片（选中了图片时，放在它下面）
  function insert(list) {
    sync();
    const parts = segs();
    let i = st.images.length;
    let at = parts.reduce((n, p) => n + lineCount(p), 0);
    if (caret && caret.seg < parts.length) {
      i = caret.seg;
      const s = parts[i];
      let head = '';
      if (caret.offset >= 0) { const end = s.indexOf('\n', caret.offset); head = end < 0 ? s : s.slice(0, end); }
      at = parts.slice(0, i).reduce((n, p) => n + lineCount(p), 0) + lineCount(head);
    }
    at = Math.max(st.images[i - 1]?.at ?? 0, Math.min(at, st.images[i]?.at ?? Infinity));
    st.images.splice(i, 0, ...list.map((p) => ({ photo: p.photo, r: p.r, at, w: 100, align: 'center', crop: { ...FULL } })));
    changed();
    sel = i + list.length - 1;
    draw();
    caret = { seg: sel + 1, offset: -1 };
    doc.querySelectorAll('.art-fig')[sel].scrollIntoView({ block: 'nearest' });
  }
  async function addFiles(files) {
    const room = INLINE_MAX - st.images.length;
    if (files.length > room) toast(tr('正文最多 {n} 张图片', { n: INLINE_MAX }));
    const lang = st.lang;
    const list = [];
    busy++; $('#esave').disabled = true;
    try {
      for (const file of files.slice(0, Math.max(0, room))) list.push(await uploadPhoto(file));
    } finally {
      busy--; $('#esave').disabled = busy > 0;
      if (list.length && doc.isConnected && st.lang === lang) insert(list);
    }
  }
  function move(i, at, index) {
    const [im] = st.images.splice(i, 1);
    im.at = at;
    const lo = st.images.filter((x) => x.at < at).length;
    const hi = st.images.filter((x) => x.at <= at).length;
    sel = Math.min(hi, Math.max(lo, index));
    st.images.splice(sel, 0, im);
    changed(); draw();
  }

  newsSelect = () => {
    const s = getSelection();
    if (!doc.isConnected || !s.focusNode) return;
    const node = s.focusNode.nodeType === 3 ? s.focusNode.parentElement : s.focusNode;
    const seg = node.closest?.('.seg');
    if (!seg || !doc.contains(seg)) return;
    const range = document.createRange();
    range.selectNodeContents(seg);
    range.setEnd(s.focusNode, s.focusOffset);
    caret = { seg: [...doc.querySelectorAll('.seg')].indexOf(seg), offset: textOf(range.cloneContents()).length };
  };
  newsKeys = (e) => {
    if (!doc.isConnected || $('.crop-mask') || sel < 0) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); $('[data-act=remove]').click(); }
  };

  doc.addEventListener('input', changed);
  doc.addEventListener('focusin', () => { if (sel >= 0) { sel = -1; tools(); } });
  doc.addEventListener('paste', guard(async (e) => {
    const files = [...e.clipboardData.files].filter((x) => x.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); return addFiles(files); }
    if (e.target.closest('.seg')?.contentEditable === 'true') { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); }
  }));
  doc.addEventListener('dragover', (e) => e.preventDefault());
  doc.addEventListener('drop', guard(async (e) => {
    e.preventDefault();
    const files = [...e.dataTransfer.files].filter((x) => x.type.startsWith('image/'));
    const p = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (p) { getSelection().removeAllRanges(); getSelection().addRange(p); newsSelect(); }
    if (files.length) await addFiles(files);
  }));

  // 拖小方块改大小；拖图片换位置
  doc.addEventListener('pointerdown', (e) => {
    const fig = e.target.closest('.art-fig');
    if (!fig || e.button) return;
    e.preventDefault();
    sync();
    const i = [...doc.querySelectorAll('.art-fig')].indexOf(fig);
    const resizing = e.target.classList.contains('rs');
    sel = i;
    document.activeElement?.blur?.();
    getSelection().removeAllRanges();
    caret = { seg: i + 1, offset: -1 };
    draw(); // 让每段文字只剩一个文本节点，方便量位置
    const im = st.images[i];
    const el = doc.querySelectorAll('.art-fig')[i];
    const full = doc.clientWidth;
    const from = { x: e.clientX, y: e.clientY, w: el.offsetWidth };
    let line = null, drop = null, moved = false;

    // 每个段落下边缘的位置
    const bounds = () => {
      const top = doc.getBoundingClientRect().top;
      const out = [{ at: 0, y: 0 }];
      let n = 0;
      for (const seg of doc.querySelectorAll('.seg')) {
        const node = seg.firstChild;
        if (!node) continue;
        let start = 0;
        for (const l of node.data.split('\n')) {
          if (l.trim()) {
            const r = document.createRange();
            r.setStart(node, start); r.setEnd(node, start + l.length);
            const rects = r.getClientRects();
            if (rects.length) out.push({ at: ++n, y: rects[rects.length - 1].bottom - top });
          }
          start += l.length + 1;
        }
      }
      return out;
    };
    const onMove = (ev) => {
      const dx = ev.clientX - from.x;
      if (resizing) {
        const k = ['right', 'wrapR'].includes(im.align) ? -1 : im.align === 'center' ? 2 : 1;
        const w = Math.round(Math.min(100, Math.max(15, ((from.w + dx * k) / full) * 100)));
        if (w !== im.w) { im.w = w; el.style.width = `${w}%`; changed(); tools(); }
        return;
      }
      if (!moved && Math.hypot(dx, ev.clientY - from.y) < 8) return;
      moved = true;
      if (ev.clientY < 110) scrollBy(0, -14); else if (ev.clientY > innerHeight - 60) scrollBy(0, 14);
      const box = doc.getBoundingClientRect();
      const y = ev.clientY - box.top;
      const near = bounds().reduce((a, b) => (Math.abs(b.y - y) < Math.abs(a.y - y) ? b : a));
      const third = (ev.clientX - box.left) / box.width;
      const wrap = im.align.startsWith('wrap');
      const align = third < 0.34 ? (wrap ? 'wrapL' : 'left') : third > 0.66 ? (wrap ? 'wrapR' : 'right') : 'center';
      const above = [...doc.querySelectorAll('.art-fig')].filter((x, n) => n !== i && x.getBoundingClientRect().top < ev.clientY).length;
      drop = { at: near.at, align, index: above };
      if (!line) { line = document.createElement('i'); line.className = 'drop-line'; line.contentEditable = 'false'; doc.append(line); }
      line.style.top = `${near.y - 2}px`;
      line.style.width = `${im.w}%`;
      line.style.left = `${align.endsWith('L') || align === 'left' ? 0 : align === 'center' ? (100 - im.w) / 2 : 100 - im.w}%`;
    };
    const onUp = () => {
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      line?.remove();
      if (drop) { im.align = drop.align; move(i, drop.at, drop.index); } else draw();
    };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
  });

  $('.ed-bar', f).addEventListener('click', (e) => {
    const act = e.target.closest('button')?.dataset.act;
    const im = st.images[sel];
    if (!act || !im) return;
    sync();
    const total = segs().reduce((n, p) => n + lineCount(p), 0);
    if (['left', 'center', 'right', 'wrapL', 'wrapR'].includes(act)) {
      im.align = act;
      if (act.startsWith('wrap') && im.w > 60) im.w = 45; // 太宽的话旁边放不下文字
      changed(); draw();
    } else if (act === 'up') {
      if (st.images[sel - 1]?.at === im.at) move(sel, im.at, sel - 1); else if (im.at > 0) move(sel, im.at - 1, st.images.length);
    } else if (act === 'down') {
      if (st.images[sel + 1]?.at === im.at) move(sel, im.at, sel + 1); else if (im.at < total) move(sel, im.at + 1, 0);
    } else if (act === 'remove') {
      st.images.splice(sel, 1); sel = -1; caret = null; changed(); draw();
    } else if (act === 'crop') {
      openCrop(im, (crop) => { im.crop = crop; changed(); draw(); });
    }
  });
  $('#size').addEventListener('input', (e) => {
    const im = st.images[sel];
    if (!im) return;
    im.w = Number(e.target.value);
    $('#sizev').textContent = `${im.w}%`;
    doc.querySelectorAll('.art-fig')[sel].style.width = `${im.w}%`;
    changed();
  });
  $('#inline').addEventListener('change', guard(async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    await addFiles(files);
  }));

  $('#photo').addEventListener('change', guard(async (e) => {
    const files = [...e.target.files].slice(0, 6 - st.photos.length);
    e.target.value = '';
    busy++; $('#esave').disabled = true;
    try {
      for (const file of files) { st.photos.push((await api('/admin/photos', 'POST', { data: await shrinkPhoto(file) })).id); st.dirty = true; thumbs(); }
    } finally { busy--; $('#esave').disabled = busy > 0; }
  }));
  $('#thumbs').addEventListener('click', guard(async (e) => {
    const { drop, inline } = e.target.dataset;
    if (drop !== undefined) { st.photos.splice(Number(drop), 1); st.dirty = true; thumbs(); }
    if (inline !== undefined) {
      if (st.images.length >= INLINE_MAX) return toast(tr('正文最多 {n} 张图片', { n: INLINE_MAX }));
      const photo = st.photos[Number(inline)];
      const r = await ratioOf(`/api/photos/${photo}`);
      st.photos = st.photos.filter((p) => p !== photo);
      thumbs(); insert([{ photo, r }]);
    }
  }));

  f.addEventListener('change', (e) => {
    if (!e.target.name) return;
    m[e.target.name] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (e.target.name === 'status') $('#when').hidden = m.status !== 'scheduled';
    if (e.target.name === 'publish_local') m.publish_at = new Date(e.target.value).getTime() || 0;
    st.dirty = true;
  });
  $('#etitle').addEventListener('input', (e) => { st.titles[st.lang] = e.target.value; st.dirty = true; });
  f.querySelectorAll('[data-edlang]').forEach((b) => b.addEventListener('click', () => { sync(); st.lang = b.dataset.edlang; showLang(); }));
  $('#tr').addEventListener('click', guard(async (e) => {
    sync();
    const from = st.lang, b = e.target, old = b.textContent;
    if (!st.titles[from].trim()) return toast(tr('请先填这种语言的标题'));
    b.disabled = true; b.textContent = tr('翻译中…');
    try {
      const { i18n } = await api('/admin/translate', 'POST', { from, title: st.titles[from], body: st.bodies[from] });
      for (const [k] of LANGS) if (k !== from) { st.titles[k] = i18n[k].title; st.bodies[k] = i18n[k].body; }
      st.dirty = true;
      toast(tr('翻译好了，请切换语言看一眼'));
    } finally { b.disabled = false; b.textContent = old; }
  }));
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    if (busy) return toast(tr('图片还在上传，请稍等'));
    sync();
    if (!Object.values(st.titles).some((x) => x.trim())) return toast(tr('请至少填一种语言的标题'));
    const d = Object.fromEntries(new FormData(f));
    if (d.status === 'scheduled') {
      d.publish_at = new Date(d.publish_local).getTime();
      if (!(d.publish_at > Date.now())) return toast(window.I18N[S.lang].err_bad_time);
    }
    guard(async () => {
      const i18n = Object.fromEntries(LANGS.map(([k]) => [k, { title: st.titles[k], body: st.bodies[k] }]));
      $('#esave').disabled = true;
      let r;
      try { r = await api(id ? `/admin/articles/${id}` : '/admin/articles', id ? 'PUT' : 'POST', { ...d, i18n, photos: st.photos, images: st.images, pinned: !!d.pinned, keep: !!d.keep }); } finally { $('#esave').disabled = false; }
      newsDraft = null;
      toast(t('saved'));
      location.hash = `#/a/${r.id}`;
    })();
  });
  $('#del')?.addEventListener('click', guard(async () => { if (!confirm(t('confirm'))) return; await api(`/admin/articles/${id}`, 'DELETE'); newsDraft = null; location.hash = '#/admin'; }));
  $('#discard')?.addEventListener('click', guard(async () => { newsDraft = null; await viewEditor(id); }));

  thumbs();
  showLang();
}

// ---------- 裁剪 ----------
function openCrop(im, done) {
  let c = { ...(im.crop || FULL) };
  let ratio = 0; // 0 = 自由
  const mask = document.createElement('div');
  mask.className = 'crop-mask';
  mask.innerHTML = `<div class="crop-panel"><div class="crop-stage"><img src="/api/photos/${esc(im.photo)}" alt="" draggable="false"><div class="crop-box">${['nw', 'ne', 'sw', 'se'].map((k) => `<i class="${k}" data-h="${k}"></i>`).join('')}</div></div>
    <div class="actions"><label>${tr('比例')} <select><option value="0">${tr('自由')}</option><option value="${im.r}">${tr('原图')}</option><option value="${16 / 9}">16:9</option><option value="${4 / 3}">4:3</option><option value="1">1:1</option><option value="0.75">3:4</option></select></label>
    <button type="button" class="primary" data-ok>${tr('确定')}</button><button type="button" data-reset>${tr('整张')}</button><button type="button" data-cancel>${tr('取消')}</button></div></div>`;
  document.body.append(mask);
  const stage = $('.crop-stage', mask);
  const box = $('.crop-box', mask);
  const draw = () => Object.assign(box.style, { left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` });
  const close = () => { mask.remove(); removeEventListener('keydown', esc_); removeEventListener('hashchange', close); };
  const esc_ = (e) => { if (e.key === 'Escape') close(); };
  addEventListener('keydown', esc_);
  addEventListener('hashchange', close);
  draw();
  $('select', mask).addEventListener('change', (e) => {
    ratio = Number(e.target.value);
    if (!ratio) return;
    // 取这个比例下最大的框，放在中间
    const w = Math.min(1, ratio / im.r);
    const h = (w * im.r) / ratio;
    c = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
    draw();
  });
  mask.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('reset' in b.dataset) { c = { ...FULL }; ratio = 0; $('select', mask).value = '0'; return draw(); }
    if ('ok' in b.dataset) done(c);
    close();
  });
  stage.addEventListener('pointerdown', (e) => {
    const handle = e.target.dataset.h;
    if (!handle && e.target !== box) return;
    e.preventDefault();
    const r = stage.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, c: { ...c } };
    // 拖角时，对角固定不动
    const ax = handle?.includes('w') ? c.x + c.w : c.x;
    const ay = handle?.includes('n') ? c.y + c.h : c.y;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const onMove = (ev) => {
      if (!handle) {
        c.x = clamp(start.c.x + (ev.clientX - start.x) / r.width, 0, 1 - c.w);
        c.y = clamp(start.c.y + (ev.clientY - start.y) / r.height, 0, 1 - c.h);
      } else {
        const left = handle.includes('w'), top = handle.includes('n');
        const maxW = left ? ax : 1 - ax, maxH = top ? ay : 1 - ay;
        const px = (ev.clientX - r.left) / r.width, py = (ev.clientY - r.top) / r.height;
        let w = clamp(left ? ax - px : px - ax, 0.05, maxW);
        let h = clamp(top ? ay - py : py - ay, 0.05, maxH);
        if (ratio) {
          h = (w * im.r) / ratio;
          if (h > maxH) { h = maxH; w = (h * ratio) / im.r; }
        }
        c = { x: left ? ax - w : ax, y: top ? ay - h : ay, w, h };
      }
      draw();
    };
    const onUp = () => { removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); removeEventListener('pointercancel', onUp); };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
  });
}
