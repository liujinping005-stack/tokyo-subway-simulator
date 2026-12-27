import { json, fail, now, randomHex, clean, safeUrl, getSetting, setSetting } from './util.js';
import { LANGS, translate, writeArticle } from './ai.js';
import { getCategories, saveCategories } from './categories.js';
import { DEFAULT_SOURCES, getOptions, runStep, MAX_PER_CATEGORY, insertArticle, fetchFeed } from './ingest.js';
import { DEFAULT_SYMBOLS } from './market.js';
import { getBanner, saveBanner } from './banner.js';
import { getNotice, saveNotice } from './notice.js';
import { weeklyStatus, saveWeekly, runWeeklyNow } from './weekly.js';
import { getAbout, saveAbout } from './about.js';
import { cleanFigures, getFigures, INLINE_POS } from './layout.js';
import { listSubmissions, reviewSubmission, deleteSubmission } from './submit.js';

const publishAt = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= now() || n > now() + 366 * 864e5) fail(400, 'bad_time');
  return n;
};
function articleInput(b, ids) {
  const i18n = {};
  for (const l of LANGS) {
    const title = clean(b.i18n?.[l]?.title, 200);
    const body = clean(b.i18n?.[l]?.body, 20000);
    if (title) i18n[l] = { title, body };
  }
  if (!Object.keys(i18n).length) fail(400, 'bad_input');
  return {
    i18n,
    category: b.category === 'weekly' || ids.includes(b.category) ? b.category : 'other',
    status: ['draft', 'hidden', 'scheduled'].includes(b.status) ? b.status : 'published',
    // 定时发布：发布时间就是新闻的时间
    publishAt: b.status === 'scheduled' ? publishAt(b.publish_at) : 0,
    source_name: clean(b.source_name, 300),
    url: safeUrl(clean(b.source_url, 500)),
    keep: !!b.keep,
    pinned: !!b.pinned,
  };
}

// 只有管理员手动上传的照片；AI 抓取不会添加
async function savePhotos(env, articleId, photos, images) {
  if (!Array.isArray(photos)) return;
  const figures = Array.isArray(images) ? cleanFigures(images) : await getFigures(env, articleId);
  const ids = photos.filter((p) => /^[a-f0-9]{32}$/.test(p) && !figures.some((f) => f.photo === p)).slice(0, 6);
  const assign = (p, pos) => env.DB.prepare('UPDATE photos SET article_id=?, pos=? WHERE id=?').bind(articleId, pos, p);
  await env.DB.batch([
    env.DB.prepare('UPDATE photos SET article_id=NULL WHERE article_id=?').bind(articleId),
    ...ids.map((p, i) => assign(p, i)),
    ...figures.map((f, i) => assign(f.photo, INLINE_POS + i)),
    env.DB.prepare('DELETE FROM photos WHERE article_id IS NULL AND created_at<?').bind(now() - 864e5),
    env.DB.prepare('DELETE FROM layouts WHERE article_id=?').bind(articleId),
    ...(figures.length ? [env.DB.prepare('INSERT INTO layouts(article_id,data) VALUES(?,?)').bind(articleId, JSON.stringify(figures))] : []),
  ]);
}

const SPANS = { day: 864e5, week: 7 * 864e5, month: 30 * 864e5 };

async function storage(env) {
  const size = await env.DB.prepare('SELECT 1').run();
  const row = await env.DB.prepare(
    'SELECT (SELECT COUNT(*) FROM articles) articles, (SELECT COUNT(*) FROM articles WHERE keep=1) kept, (SELECT COALESCE(SUM(LENGTH(data)),0) FROM photos) photoBytes, (SELECT MIN(created_at) FROM articles) oldest, (SELECT MAX(created_at) FROM articles) newest').first();
  return { bytes: size.meta?.size_after || 0, ...row };
}

// 从最旧的一条往后数 1 天 / 1 周 / 30 天；勾了「永久保存」的不算在内
async function purgePlan(env, range) {
  if (!Object.hasOwn(SPANS, range)) fail(400, 'bad_input');
  const first = (await env.DB.prepare('SELECT created_at t FROM articles WHERE keep=0 ORDER BY created_at LIMIT 1').first())?.t;
  if (first == null) return { count: 0 };
  const before = first + SPANS[range];
  const { n, last } = await env.DB.prepare('SELECT COUNT(*) n, MAX(created_at) last FROM articles WHERE created_at<? AND keep=0').bind(before).first();
  return { count: n, from: first, to: last, before };
}

async function purge(env, before) {
  if (!Number.isFinite(before) || before <= 0) fail(400, 'bad_input');
  const ids = 'SELECT id FROM articles WHERE created_at<?1 AND keep=0';
  const res = await env.DB.batch([
    env.DB.prepare(`DELETE FROM remarks WHERE article_id IN (${ids})`).bind(before),
    env.DB.prepare(`DELETE FROM likes WHERE article_id IN (${ids})`).bind(before),
    env.DB.prepare(`DELETE FROM photos WHERE article_id IN (${ids})`).bind(before),
    env.DB.prepare(`DELETE FROM layouts WHERE article_id IN (${ids})`).bind(before),
    env.DB.prepare('DELETE FROM articles WHERE created_at<?1 AND keep=0').bind(before),
  ]);
  return { deleted: res.at(-1).meta.changes };
}

export async function adminRoutes(req, env, path, body, url) {
  const m = req.method;
  const id = Number(path.split('/')[4]) || 0;
  const categories = await getCategories(env);
  const ids = categories.map((c) => c.id);

  if (path === '/api/admin/categories' && m === 'GET') return json(categories);
  if (path === '/api/admin/categories' && m === 'PUT') return json(await saveCategories(env, body));

  if (path === '/api/admin/status') {
    return json({
      config: {
        x: !!env.X_BEARER_TOKEN, ai: env.ANTHROPIC_API_KEY ? 'Claude API' : env.AI ? 'Workers AI' : null,
      },
      lastRun: await getSetting(env, 'last_run', null),
      sources: (await getSetting(env, 'sources', DEFAULT_SOURCES)).filter((s) => ids.includes(s.category)),
      symbols: await getSetting(env, 'symbols', DEFAULT_SYMBOLS),
      counts: await env.DB.prepare("SELECT (SELECT COUNT(*) FROM articles WHERE status='published') published, (SELECT COUNT(*) FROM articles WHERE status='draft') drafts, (SELECT COUNT(*) FROM remarks) comments").first(),
      options: await getOptions(env),
      storage: await storage(env),
    });
  }
  if (path === '/api/admin/submissions' && m === 'GET') return json(await listSubmissions(env));
  if (path.startsWith('/api/admin/submissions/') && id) {
    if (m === 'PUT') return json(await reviewSubmission(env, id, body));
    if (m === 'DELETE') return json(await deleteSubmission(env, id));
  }
  if (path === '/api/admin/about' && m === 'GET') return json(await getAbout(env));
  if (path === '/api/admin/about' && m === 'PUT') return json(await saveAbout(env, body));
  if (path === '/api/admin/weekly' && m === 'GET') return json(await weeklyStatus(env));
  if (path === '/api/admin/weekly' && m === 'PUT') return json(await saveWeekly(env, body));
  if (path === '/api/admin/weekly/run' && m === 'POST') return json(await runWeeklyNow(env));
  if (path === '/api/admin/notice' && m === 'GET') return json(await getNotice(env));
  if (path === '/api/admin/notice' && m === 'PUT') return json(await saveNotice(env, body));
  if (path === '/api/admin/banner' && m === 'GET') return json(await getBanner(env));
  if (path === '/api/admin/banner' && m === 'PUT') return json(await saveBanner(env, body));
  if (path === '/api/admin/purge' && m === 'GET') return json(await purgePlan(env, url.searchParams.get('range')));
  if (path === '/api/admin/purge' && m === 'POST') return json(await purge(env, Number(body.before)));
  if (path === '/api/admin/settings' && m === 'PUT') {
    if (Array.isArray(body.sources)) {
      await setSetting(env, 'sources', body.sources.slice(0, 30)
        .map((s) => ({ category: ids.includes(s.category) ? s.category : 'other', name: clean(s.name, 60), url: safeUrl(clean(s.url, 500)) }))
        .filter((s) => s.url));
    }
    if (body.symbols) {
      const out = {};
      for (const k of ['us', 'jp', 'tw', 'cn']) out[k] = (body.symbols[k] || []).slice(0, 12).map(([s, n]) => [clean(s, 20), clean(n, 30)]).filter(([s]) => s);
      await setSetting(env, 'symbols', out);
    }
    if (body.options) {
      const o = body.options;
      const next = await getOptions(env); // 只改传来的项，其他保持原样
      if ('dailyCap' in o) next.dailyCap = Math.min(2000, Math.max(0, Number(o.dailyCap) || 0));
      if (o.counts) for (const c of ids) if (c in o.counts) next.counts[c] = Math.min(MAX_PER_CATEGORY, Math.max(0, Math.round(Number(o.counts[c])) || 0));
      for (const k of ['autoPublish', 'rssEnabled', 'xEnabled']) if (k in o) next[k] = !!o[k];
      await setSetting(env, 'options', next);
    }
    return json({ ok: true });
  }
  if (path === '/api/admin/test-source' && m === 'POST') {
    try {
      const items = await fetchFeed(safeUrl(body.url) || fail(400, 'bad_input'));
      return json({ count: items.length, first: items[0]?.title || '' });
    } catch (e) { return json({ count: 0, first: e.message }); }
  }
  if (path === '/api/admin/photos' && m === 'POST') {
    const p = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || ''));
    if (!p || p[2].length > 700000) fail(400, 'bad_input');
    const pid = randomHex(16);
    await env.DB.prepare('INSERT INTO photos(id,mime,data,created_at) VALUES(?,?,?,?)').bind(pid, p[1], p[2], now()).run();
    return json({ id: pid });
  }
  if (path === '/api/admin/run' && m === 'POST') return json(await runStep(env, String(body.step || '')));

  if (path === '/api/admin/translate' && m === 'POST') {
    const from = LANGS.includes(body.from) ? body.from : 'ja';
    const title = clean(body.title, 200);
    if (!title) fail(400, 'bad_input');
    try { return json({ i18n: await translate(env, from, title, clean(body.body, 8000) || title) }); }
    catch (e) { console.log(e.message); fail(502, 'ai_failed'); }
  }
  // 手动导入：粘贴 X 帖子链接或任意文字
  if (path === '/api/admin/import' && m === 'POST') {
    let text = clean(body.text, 4000);
    let link = safeUrl(clean(body.url, 500));
    let source = clean(body.source_name, 100);
    if (link && /^https:\/\/(x|twitter)\.com\/\w+\/status\/\d+/.test(link)) {
      const res = await fetch(`https://publish.twitter.com/oembed?omit_script=1&url=${encodeURIComponent(link)}`);
      if (res.ok) {
        const o = await res.json();
        const p = /<p[^>]*>([\s\S]*?)<\/p>/.exec(o.html || '');
        if (!text && p) text = p[1].replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
        source = source || `X ${o.author_name || ''}`.trim();
      }
    }
    if (!text) fail(400, 'no_text');
    let art;
    try { art = await writeArticle(env, { title: '', body: text, source_name: source || link, category: ids.includes(body.category) ? body.category : '' }, categories.filter((c) => !c.manual)); }
    catch (e) { console.log(e.message); fail(502, 'ai_failed'); }
    if (ids.includes(body.category)) art.category = body.category; // 自己指定的栏目优先
    const row = await insertArticle(env, { ...art, origin: 'x', source_name: source, url: link, status: 'draft' });
    return json({ id: row.id });
  }

  if (path === '/api/admin/articles' && m === 'GET') {
    const { results } = await env.DB.prepare('SELECT id,category,origin,i18n,status,keep,pinned,created_at FROM articles ORDER BY created_at DESC LIMIT 60 OFFSET ?')
      .bind(Math.max(0, Number(url.searchParams.get('offset')) || 0)).all();
    return json(results.map((r) => ({ ...r, i18n: JSON.parse(r.i18n) })));
  }
  if (path === '/api/admin/articles' && m === 'POST') {
    const a = articleInput(body, ids);
    const row = await insertArticle(env, { ...a, origin: 'admin', created_at: a.publishAt });
    await savePhotos(env, row.id, body.photos, body.images);
    return json({ id: row.id });
  }
  if (path.startsWith('/api/admin/articles/') && id) {
    if (m === 'GET') {
      const r = await env.DB.prepare('SELECT * FROM articles WHERE id=?').bind(id).first();
      if (!r) fail(404, 'not_found');
      const { results } = await env.DB.prepare('SELECT id,pos FROM photos WHERE article_id=? ORDER BY pos').bind(id).all();
      return json({ ...r, i18n: JSON.parse(r.i18n), photos: results.filter((p) => p.pos < INLINE_POS).map((p) => p.id), images: (await getFigures(env, id)).filter((f) => results.some((p) => p.id === f.photo)) });
    }
    if (m === 'PUT') {
      const a = articleInput(body, ids);
      // 改定时间；取消定时直接发布时，时间改为现在
      const old = await env.DB.prepare('SELECT status,created_at FROM articles WHERE id=?').bind(id).first();
      const time = a.publishAt || (old?.status === 'scheduled' ? now() : old?.created_at);
      await env.DB.prepare('UPDATE articles SET category=?,i18n=?,source_name=?,source_url=?,status=?,keep=?,pinned=?,created_at=? WHERE id=?')
        .bind(a.category, JSON.stringify(a.i18n), a.source_name, a.url, a.status, a.keep ? 1 : 0, a.pinned ? 1 : 0, time, id).run();
      await savePhotos(env, id, body.photos, body.images);
      return json({ id });
    }
    if (m === 'DELETE') {
      await env.DB.batch(['DELETE FROM remarks WHERE article_id=?', 'DELETE FROM likes WHERE article_id=?', 'DELETE FROM photos WHERE article_id=?', 'DELETE FROM layouts WHERE article_id=?', 'DELETE FROM articles WHERE id=?'].map((s) => env.DB.prepare(s).bind(id)));
      return json({ ok: true });
    }
  }
  if (path === '/api/admin/comments' && m === 'GET') {
    const { results } = await env.DB.prepare('SELECT r.id,r.article_id,r.name,r.body,r.is_admin,r.created_at,a.i18n FROM remarks r JOIN articles a ON a.id=r.article_id ORDER BY r.created_at DESC LIMIT 200').all();
    return json(results.map(({ i18n, ...r }) => { const t = JSON.parse(i18n); return { ...r, title: (t['zh-Hans'] || t.ja || Object.values(t)[0]).title }; }));
  }
  fail(404, 'not_found');
}
