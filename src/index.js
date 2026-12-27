import { json, fail, HttpError, now, clean } from './util.js';
import { ensureSchema } from './schema.js';
import { isAdmin, login, logout, limit, ipHash } from './auth.js';
import { adminRoutes } from './admin.js';
import { tick } from './ingest.js';
import { market } from './market.js';
import { heatmap } from './heatmap.js';
import { publicBanner } from './banner.js';
import { publicNotice } from './notice.js';
import { getAbout } from './about.js';
import { LANGS } from './ai.js';
import { getCategories } from './categories.js';
import { getFigures, INLINE_POS } from './layout.js';
import { submit, submitPhoto } from './submit.js';

const pick = (i18n, lang) => i18n[lang] || i18n.ja || Object.values(i18n)[0];
const card = (r, lang) => {
  const t = pick(JSON.parse(r.i18n), lang);
  return { id: r.id, category: r.category, origin: r.origin, title: t.title, excerpt: t.body.slice(0, 160), source_name: r.source_name, created_at: r.created_at, comments: r.comments || 0, pinned: r.pinned, photo: r.photo };
};
const SELECT = `SELECT a.*, (SELECT COUNT(*) FROM remarks c WHERE c.article_id=a.id) comments,
  (SELECT id FROM photos p WHERE p.article_id=a.id ORDER BY pos LIMIT 1) photo FROM articles a`;

async function api(req, env, ctx, url) {
  const path = url.pathname;
  const method = req.method;
  let body = {};
  if (method !== 'GET' && method !== 'HEAD') {
    // 防跨站请求
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) fail(403, 'forbidden');
    if (!(req.headers.get('content-type') || '').startsWith('application/json')) fail(415, 'bad_input');
    const raw = await req.text();
    if (raw.length > (path === '/api/admin/photos' || path === '/api/submit/photo' ? 800000 : 200000)) fail(413, 'too_large');
    try { body = JSON.parse(raw || '{}') || {}; } catch { fail(400, 'bad_input'); }
  }
  await ensureSchema(env);

  if (path === '/api/login' && method === 'POST') return login(req, env, body);
  if (path === '/api/logout' && method === 'POST') return logout(req, env);

  const ph = /^\/api\/photos\/([a-f0-9]{32})$/.exec(path);
  if (ph && method === 'GET') {
    const p = await env.DB.prepare('SELECT mime,data FROM photos WHERE id=?').bind(ph[1]).first();
    if (!p) fail(404, 'not_found');
    const bin = atob(p.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Response(bytes, { headers: { 'content-type': p.mime, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' } });
  }

  if (path === '/api/submit/photo' && method === 'POST') return json(await submitPhoto(req, env, body));
  if (path === '/api/submit' && method === 'POST') return json(await submit(req, env, body));

  const admin = await isAdmin(req, env);
  const lang = LANGS.includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : 'ja';

  if (path === '/api/me') return json({ admin });
  if (path === '/api/banner' && method === 'GET') return json(await publicBanner(env));
  if (path === '/api/categories' && method === 'GET') return json((await getCategories(env)).map(({ id, names, hidden }) => ({ id, names, hidden })));
  if (path === '/api/notice' && method === 'GET') return json(await publicNotice(env, lang));
  if (path === '/api/about' && method === 'GET') return json(await getAbout(env));
  if (path.startsWith('/api/admin/')) { if (!admin) fail(401, 'login_required'); return adminRoutes(req, env, path, body, url); }

  if (path === '/api/heatmap') return json(await heatmap(env, ctx, url.searchParams.get('m') || 'nasdaq'));
  if (path === '/api/market') return json(await market(env, ctx, url.searchParams.get('tab') || 'us'));

  if (path === '/api/articles' && method === 'GET') {
    const cat = url.searchParams.get('cat');
    const q = clean(url.searchParams.get('q'), 50);
    const where = ["a.status='published'"];
    const args = [];
    if (/^[a-z0-9]{2,12}$/.test(cat || '')) { where.push('a.category=?'); args.push(cat); }
    else if (!q && !url.searchParams.has('ids')) where.push("a.category<>'weekly'"); // 周刊在自己的页面
    if (q) { where.push("a.i18n LIKE ? ESCAPE '\\'"); args.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`); }
    const ids = (url.searchParams.get('ids') || '').split(',').map(Number).filter((n) => n > 0).slice(0, 90);
    if (url.searchParams.has('ids')) { where.push(`a.id IN (${ids.map(() => '?').join(',') || 'NULL'})`); args.push(...ids); }
    const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
    const { results } = await env.DB.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY a.pinned DESC, a.created_at DESC LIMIT ${ids.length ? 90 : 30} OFFSET ?`).bind(...args, offset).all();
    return json(results.map((r) => card(r, lang)));
  }

  let m = /^\/api\/articles\/(\d+)$/.exec(path);
  if (m && method === 'GET') {
    const r = await env.DB.prepare('SELECT * FROM articles WHERE id=?').bind(m[1]).first();
    if (!r || (r.status !== 'published' && !admin)) fail(404, 'not_found');
    ctx.waitUntil(env.DB.prepare('UPDATE articles SET views=views+1 WHERE id=?').bind(r.id).run());
    const [comments, likes, photos] = await env.DB.batch([
      env.DB.prepare('SELECT id,parent_id,name,body,is_admin,created_at FROM remarks WHERE article_id=? ORDER BY created_at, id LIMIT 500').bind(r.id),
      env.DB.prepare('SELECT COUNT(*) likes, COALESCE(SUM(ip_hash=?2),0) liked FROM likes WHERE article_id=?1').bind(r.id, await ipHash(req, env)),
      env.DB.prepare('SELECT id,pos FROM photos WHERE article_id=? ORDER BY pos').bind(r.id),
    ]);
    const t = pick(JSON.parse(r.i18n), lang);
    return json({ id: r.id, category: r.category, origin: r.origin, status: r.status, title: t.title, body: t.body, source_name: r.source_name, source_url: r.source_url, created_at: r.created_at, views: r.views + 1, ...likes.results[0], comments: comments.results, photos: photos.results.filter((p) => p.pos < INLINE_POS).map((p) => p.id), images: (await getFigures(env, r.id)).filter((f) => photos.results.some((p) => p.id === f.photo)) });
  }

  m = /^\/api\/articles\/(\d+)\/(comments|like)$/.exec(path);
  if (m && method === 'POST') {
    const [, aid, kind] = m;
    if (!(await env.DB.prepare("SELECT 1 FROM articles WHERE id=? AND status='published'").bind(aid).first())) fail(404, 'not_found');
    const who = await ipHash(req, env);
    if (kind === 'like') {
      const del = await env.DB.prepare('DELETE FROM likes WHERE article_id=? AND ip_hash=?').bind(aid, who).run();
      if (!del.meta.changes) await env.DB.prepare('INSERT INTO likes(article_id,ip_hash) VALUES(?,?)').bind(aid, who).run();
      return json({ ok: true });
    }
    // 宽松规则：填个名字就能发；只做基本防刷屏
    if (body.website) return json({ ok: true }); // 机器人陷阱字段
    const name = clean(body.name, 30);
    const text = clean(body.body, 1000);
    if (!name || !text) fail(400, 'bad_input');
    if (!admin) await limit(env, `cm:${who}`, 10, 60e3);
    let parent = null;
    if (body.parent_id) {
      const p = await env.DB.prepare('SELECT id,parent_id FROM remarks WHERE id=? AND article_id=?').bind(Number(body.parent_id), aid).first();
      parent = p ? p.parent_id || p.id : null;
    }
    await env.DB.prepare('INSERT INTO remarks(article_id,name,parent_id,body,is_admin,ip_hash,created_at) VALUES(?,?,?,?,?,?,?)').bind(aid, name, parent, text, admin ? 1 : 0, who, now()).run();
    return json({ ok: true });
  }

  m = /^\/api\/comments\/(\d+)$/.exec(path);
  if (m && method === 'DELETE') {
    if (!admin) fail(401, 'login_required');
    await env.DB.prepare('DELETE FROM remarks WHERE id=? OR parent_id=?').bind(m[1], m[1]).run();
    return json({ ok: true });
  }
  fail(404, 'not_found');
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await api(req, env, ctx, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code }, e.status);
      console.log(e.stack || e.message);
      return json({ error: 'server_error' }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    await ensureSchema(env);
    ctx.waitUntil(tick(env, event.scheduledTime));
  },
};
