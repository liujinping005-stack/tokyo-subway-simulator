// 读者投稿页面
const SUB_MAX = 5;
const blankSub = () => ({ realName: '', nameMode: '', penName: '', title: '', body: '', photos: [], source: '', email: '', note: '', category: '', newCategory: '', website: '' });
let sub = blankSub(); // 切换语言或翻页时保留已填内容

function viewSubmit() {
  const req = `<em class="req">${t('sub_required')}</em>`;
  const opt = `<em class="opt">${t('sub_optional')}</em>`;
  const input = (k, extra = '') => `<input name="${k}" value="${esc(sub[k])}" ${extra}>`;
  const area = (k, extra = '') => `<textarea name="${k}" ${extra}>${esc(sub[k])}</textarea>`;
  const radio = (v, label) => `<label class="inline"><input type="radio" name="nameMode" value="${v}" ${sub.nameMode === v ? 'checked' : ''} required>${label}</label>`;
  const cats = allCats.filter((c) => !c.hidden);
  main().innerHTML = `<div class="article submit"><h1>俺も投稿したい！</h1><p class="note">${t('sub_intro')}</p>
  <form id="sform">
    <h3>1. ${t('sub_name')} ${req}</h3>${input('realName', 'maxlength="50" required autocomplete="name"')}
    <p>${radio('real', t('sub_showreal'))} ${radio('pen', t('sub_usepen'))}</p>
    <div id="penbox"><label>${t('sub_pen')} ${req}</label>${input('penName', 'maxlength="50"')}</div>
    <h3>2. ${t('sub_title')} ${req}</h3>${input('title', 'maxlength="100" required')}
    <h3>3. ${t('sub_body')} ${req}</h3>${area('body', 'rows="10" maxlength="3000" required')}
    <label>${t('sub_photos')}</label><input type="file" id="sphoto" accept="image/*" multiple><div id="sthumbs" class="thumbs"></div>
    <h3>4. ${t('sub_source')} ${opt}</h3>${input('source', 'maxlength="200"')}
    <h3>5. ${t('sub_email')} ${req}</h3>${input('email', 'type="email" maxlength="100" required autocomplete="email"')}<p class="meta">${t('sub_emailnote')}</p>
    <h3>6. ${t('sub_note')} ${opt}</h3>${area('note', 'rows="3" maxlength="1000"')}<p class="meta">${t('sub_notenote')}</p>
    <h3>7. ${t('sub_category')} ${req}</h3>
    <select name="category" required><option value="">${t('sub_choose')}</option>${cats.map((c) => `<option value="${c.id}" ${sub.category === c.id ? 'selected' : ''}>${esc(t(c.id))}</option>`).join('')}<option value="new" ${sub.category === 'new' ? 'selected' : ''}>${t('sub_newcat')}</option></select>
    <div id="newbox"><label>${t('sub_newname')} ${req}</label>${input('newCategory', 'maxlength="30"')}</div>
    <input name="website" class="trap" tabindex="-1" autocomplete="off">
    <p><button class="primary full" id="ssend">${t('sub_send')}</button></p>
  </form></div>`;

  const f = $('#sform');
  const toggle = () => {
    $('#penbox').hidden = sub.nameMode !== 'pen';
    f.penName.required = sub.nameMode === 'pen';
    $('#newbox').hidden = sub.category !== 'new';
    f.newCategory.required = sub.category === 'new';
  };
  const thumbs = () => { $('#sthumbs').innerHTML = sub.photos.map((p, i) => `<figure><img src="${p.data}" alt=""><button type="button" data-drop="${i}">${t('delete')}</button></figure>`).join(''); };
  toggle(); thumbs();
  f.addEventListener('input', (e) => { if (e.target.name) { sub[e.target.name] = e.target.value; toggle(); } });
  $('#sthumbs').addEventListener('click', (e) => { const i = e.target.dataset.drop; if (i !== undefined) { sub.photos.splice(Number(i), 1); thumbs(); } });
  let reading = 0;
  $('#sphoto').addEventListener('change', guard(async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    const room = SUB_MAX - sub.photos.length;
    if (files.length > room) toast(t('sub_maxphotos'));
    reading++;
    try {
      for (const file of files.slice(0, Math.max(0, room))) {
        let data;
        try { data = await shrinkPhoto(file, 1600, 600000); } catch { throw new Error(t('sub_badphoto')); }
        if (sub.photos.length < SUB_MAX) sub.photos.push({ data, id: '' });
        thumbs();
      }
    } finally { reading--; }
  }));
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    if (reading) return toast(t('sub_wait'));
    const b = $('#ssend');
    b.disabled = true; b.textContent = t('sub_sending');
    guard(async () => {
      try {
        for (const p of sub.photos) if (!p.id) p.id = (await api('/submit/photo', 'POST', { data: p.data })).id;
        await api('/submit', 'POST', { ...sub, photos: sub.photos.map((p) => p.id), lang: S.lang });
      } finally { b.disabled = false; b.textContent = t('sub_send'); }
      sub = blankSub();
      if (location.hash !== '#/submit') return toast(t('sub_done'));
      main().innerHTML = `<div class="article submit done"><h1>✅ ${t('sub_done')}</h1><p>${t('sub_donenote')}</p><p><a href="#/"><button class="primary">${t('home')}</button></a></p></div>`;
      scrollTo(0, 0);
    })();
  });
}
