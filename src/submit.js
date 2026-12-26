// 读者投稿：任何人可以提交，管理员审核通过后才发布。本名和邮箱只有管理员看得到
import { fail, now, clean, safeUrl, randomHex } from './util.js';
import { limit, ipHash } from './auth.js';
import { LANGS, translateOne } from './ai.js';
import { getCategories, saveCategories } from './categories.js';
import { insertArticle } from './ingest.js';

export const MAX_PHOTOS = 5;
const MAX_PENDING = 100; // 待审核太多时暂停接收，防止被刷爆空间
const EMAIL = /^[^\s@<>"',;?&#%]+@[^\s@<>"',;?&#%]+\.[^\s@<>"',;?&#%]+$/;
const PHOTO_ID = /^[a-f0-9]{32}$/;
const photoIds = (v) => [...new Set((Array.isArray(v) ? v : []).filter((p) => PHOTO_ID.test(p)))].slice(0, MAX_PHOTOS);

export async function submitPhoto(req, env, body) {
  const p = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || ''));
  if (!p || p[2].length > 700000) fail(400, 'bad_input');
  await limit(env, `sp:${await ipHash(req, env)}`, 20, 3600e3);
  await limit(env, 'sp:all', 200, 864e5);
  const id = randomHex(16);
  // article_id 为空 = 还没提交，一天后自动清理
  await env.DB.prepare('INSERT INTO photos(id,mime,data,created_at) VALUES(?,?,?,?)').bind(id, p[1], p[2], now()).run();
  return { id };
}

export async function submit(req, env, body) {
  if (body.website) return { ok: true }; // 机器人陷阱字段
  const s = {
    real_name: clean(body.realName, 50),
    show_real: body.nameMode === 'real' ? 1 : 0,
    pen_name: clean(body.penName, 50),
    title: clean(body.title, 100),
    body: clean(body.body, 3000),
    source: clean(body.source, 200),
    email: clean(body.email, 100),
    note: clean(body.note, 1000),
    category: clean(body.category, 12),
    new_category: clean(body.newCategory, 30),
  };
  if (!['real', 'pen'].includes(body.nameMode) || !s.real_name || (!s.show_real && !s.pen_name) || !s.title || !s.body || !EMAIL.test(s.email)) fail(400, 'bad_input');
  if (s.category === 'new') { if (!s.new_category) fail(400, 'bad_input'); } else {
    if (!(await getCategories(env)).some((c) => c.id === s.category && !c.hidden)) fail(400, 'bad_input');
    s.new_category = '';
  }
  if ((await env.DB.prepare("SELECT COUNT(*) n FROM submissions WHERE status='pending'").first()).n >= MAX_PENDING) fail(429, 'busy');
  const who = await ipHash(req, env);
  await limit(env, `sub:${who}`, 5, 3600e3);

  const claimed = [];
  for (const id of photoIds(body.photos)) {
    const r = await env.DB.prepare('UPDATE photos SET article_id=-2, pos=? WHERE id=? AND article_id IS NULL').bind(claimed.length, id).run();
    if (r.meta.changes) claimed.push(id);
  }
  const row = { ...s, photos: JSON.stringify(claimed), lang: LANGS.includes(body.lang) ? body.lang : 'ja', ip_hash: who, created_at: now() };
  const keys = Object.keys(row);
  await env.DB.prepare(`INSERT INTO submissions(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`).bind(...Object.values(row)).run();
  return { ok: true };
}

export async function listSubmissions(env) {
  const { results } = await env.DB.prepare("SELECT * FROM submissions ORDER BY (status='pending') DESC, created_at DESC LIMIT 100").all();
  return results.map(({ ip_hash, ...r }) => ({ ...r, photos: JSON.parse(r.photos) }));
}

async function categoryFor(env, wanted, newName) {
  const list = await getCategories(env);
  if (wanted !== 'new') return list.some((c) => c.id === wanted) ? wanted : 'other';
  if (!newName) fail(400, 'bad_input');
  const same = list.find((c) => Object.values(c.names).includes(newName));
  if (same) return same.id;
  const i = list.findIndex((c) => c.id === 'other');
  const added = { names: { ja: newName }, keyword: '', region: 'ja', manual: true };
  const saved = await saveCategories(env, { list: [...list.slice(0, i), added, ...list.slice(i)] });
  return saved[i].id;
}

export async function reviewSubmission(env, id, body) {
  if (body.action === 'reject') {
    const r = await env.DB.prepare("UPDATE submissions SET status='rejected', reviewed_at=? WHERE id=? AND status='pending'").bind(now(), id).run();
    if (!r.meta.changes) fail(404, 'not_found');
    return { ok: true };
  }
  if (body.action !== 'approve') fail(400, 'bad_input');
  const title = clean(body.title, 200);
  const text = clean(body.body, 6000);
  if (!title || !text) fail(400, 'bad_input');
  // 先占住，避免连点两下发布两次
  const s = await env.DB.prepare("UPDATE submissions SET status='working', reviewed_at=?1 WHERE id=?2 AND (status IN ('pending','rejected') OR (status='working' AND reviewed_at<?3)) RETURNING *")
    .bind(now(), id, now() - 5 * 60e3).first();
  if (!s) fail(404, 'not_found');
  let article = null;
  try {
    const category = await categoryFor(env, String(body.category || ''), clean(s.new_category, 30));
    const from = LANGS.includes(body.lang) ? body.lang : 'ja';
    const i18n = { [from]: { title, body: text } };
    const failed = [];
    await Promise.all(LANGS.filter((l) => l !== from).map(async (to) => {
      try { i18n[to] = await translateOne(env, from, to, title, text); } catch (e) { console.log(e.message); failed.push(to); }
    }));
    const source = clean(body.source, 200);
    const url = safeUrl(source);
    const author = s.show_real ? s.real_name : s.pen_name;
    article = await insertArticle(env, { category, origin: 'user', i18n, source_name: `投稿：${author}${source && !url ? `（出典：${source}）` : ''}`, url, status: 'published' });
    await env.DB.prepare("UPDATE submissions SET status='approved', article_id=? WHERE id=?").bind(article.id, id).run();
    const keep = photoIds(body.photos);
    const mine = JSON.parse(s.photos);
    let pos = 0;
    for (const p of mine) {
      if (keep.includes(p)) await env.DB.prepare('UPDATE photos SET article_id=?, pos=? WHERE id=? AND article_id=-2').bind(article.id, pos++, p).run();
      else await env.DB.prepare('DELETE FROM photos WHERE id=? AND article_id=-2').bind(p).run();
    }
    await env.DB.prepare('UPDATE submissions SET photos=? WHERE id=?').bind(JSON.stringify(mine.filter((p) => keep.includes(p))), id).run();
    return { articleId: article.id, untranslated: failed };
  } catch (e) {
    if (!article) await env.DB.prepare("UPDATE submissions SET status='pending' WHERE id=?").bind(id).run();
    throw e;
  }
}

export async function deleteSubmission(env, id) {
  const s = await env.DB.prepare('SELECT photos FROM submissions WHERE id=?').bind(id).first();
  if (!s) fail(404, 'not_found');
  for (const p of JSON.parse(s.photos)) await env.DB.prepare('DELETE FROM photos WHERE id=? AND article_id=-2').bind(p).run();
  await env.DB.prepare('DELETE FROM submissions WHERE id=?').bind(id).run(); // 已发布的新闻不受影响
  return { ok: true };
}
