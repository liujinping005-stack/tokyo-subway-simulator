// 公告弹窗（访客看到的）和后台的公告编辑

async function showNotice() {
  let n;
  try { n = await api(`/notice?lang=${S.lang}`); } catch { return; }
  if (!n.body || /^#\/(admin|edit)/.test(location.hash)) return;
  const el = document.createElement('div');
  el.className = 'notice';
  el.innerHTML = `<div class="notice-box" role="dialog" aria-modal="true"><button type="button" class="notice-x" aria-label="close">✕</button>${n.title ? `<h2>${esc(n.title)}</h2>` : ''}<p>${esc(n.body)}</p></div>`;
  const close = () => { el.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('.notice-x')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(el);
}

async function mountNotice() {
  const box = $('#noticeEditor');
  let n;
  try { n = await api('/admin/notice'); } catch (e) { box.textContent = e.message; return; }
  const src = n.i18n[n.lang] || { title: '', body: '' };
  box.innerHTML = `<p class="note">${tr('打开网站时会弹出这个公告框，访客点右上角的 ✕ 关闭。只写一种语言，保存时自动翻译成其他三种。')}</p>
    <form>
      <p><label class="inline"><input type="checkbox" name="on" ${n.on ? 'checked' : ''}>${tr('显示公告')}</label></p>
      <label>${tr('你写的语言')}</label><select name="lang">${LANGS.map(([k, name]) => `<option value="${k}" ${n.lang === k ? 'selected' : ''}>${name}</option>`).join('')}</select>
      <label>${tr('标题（可空）')}</label><input name="title" maxlength="100" value="${esc(src.title)}">
      <label>${tr('公告内容')}</label><textarea name="body" rows="6" maxlength="1500">${esc(src.body)}</textarea>
      <p><button class="primary">${tr('保存公告')}</button></p>
    </form>`;
  const f = box.querySelector('form');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = { on: f.elements.on.checked, lang: f.elements.lang.value, title: f.elements.title.value, body: f.elements.body.value };
    if (data.on && !data.body.trim()) return toast(tr('请先写公告内容'));
    const b = f.querySelector('button');
    b.disabled = true; b.textContent = tr('保存中…');
    try {
      const r = await api('/admin/notice', 'PUT', data);
      toast(r.failed.length ? tr('已保存，但有语言没翻译成功，再点一次保存可重试') : tr('已保存'));
    } catch (err) { toast(err.message); }
    b.disabled = false; b.textContent = tr('保存公告');
  });
}

async function mountWeekly() {
  const box = $('#weeklyAdmin');
  let w;
  try { w = await api('/admin/weekly'); } catch (e) { box.textContent = e.message; return; }
  const j = w.job;
  const state = !j ? tr('还没有生成过') : !j.done ? tr('正在制作：{i}/{total}（每 2 分钟做一步，约需 25 分钟）', { i: j.i, total: j.total }) : tr('上次生成了 {n} 篇', { n: j.made });
  box.innerHTML = `<p class="note">${tr('每周二从上一周（周一到周日）AI 抓取的新闻里选 10 条，以政治、经济、AI 科技为主，扩写后发表。发表前 3 小时开始制作。')}</p>
    <form>
      <p><label class="inline"><input type="checkbox" name="on" ${w.on ? 'checked' : ''}>${tr('每周自动制作')}</label><label class="inline"><input type="checkbox" name="auto" ${w.auto ? 'checked' : ''}>${tr('到时间自动发表（取消则存为草稿，你看过再发）')}</label></p>
      <label>${tr('周二几点发表（东京时间）')}</label><select name="hour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${w.hour === h ? 'selected' : ''}>${h}:00</option>`).join('')}</select>
      <p><button class="primary">${tr('保存')}</button> <button type="button" id="wrun">${tr('立即生成一期')}</button></p>
    </form>
    <div class="note">${tr('下次发表 {d}', { d: date(w.next) })}<br>${state}${j?.error ? `<br>${esc(j.error)}` : ''}</div>
    <p class="note">${tr('生成的文章在“新闻管理”里，可以修改、加图或删除。AI 扩写可能出错，重要内容请核对来源。')}</p>`;
  const f = box.querySelector('form');
  f.addEventListener('submit', guard(async (e) => {
    e.preventDefault();
    await api('/admin/weekly', 'PUT', { on: f.elements.on.checked, auto: f.elements.auto.checked, hour: Number(f.elements.hour.value) });
    toast(tr('已保存'));
    await mountWeekly();
  }));
  $('#wrun').addEventListener('click', guard(async () => {
    if (!confirm(tr('用最近 7 天的新闻马上做一期？做好后按上面的设置发表。'))) return;
    await api('/admin/weekly/run', 'POST');
    toast(tr('已开始制作'));
    await mountWeekly();
  }));
}
