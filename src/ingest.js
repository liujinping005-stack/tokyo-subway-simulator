import { now, clean, safeUrl, getSetting, setSetting } from './util.js';
import { writeArticle } from './ai.js';
import { publishDue, weeklyStep } from './weekly.js';
import { getCategories, activeCategories, keywordSource } from './categories.js';

export const DEFAULT_SOURCES = [
  { category: 'tech', name: 'ITmedia', url: 'https://rss.itmedia.co.jp/rss/2.0/news_bursts.xml' },
  { category: 'uspol', name: 'NPR Politics', url: 'https://feeds.npr.org/1014/rss.xml' },
  { category: 'jppol', name: 'NHK 政治', url: 'https://news.web.nhk/n-data/conf/na/rss/cat4.xml' },
  { category: 'twcn', name: '中央社 兩岸', url: 'https://feeds.feedburner.com/rsscna/mainland' },
  { category: 'tech', name: 'BBC Technology', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml' },
  { category: 'uspol', name: 'BBC US & Canada', url: 'https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml' },
  { category: 'jppol', name: 'Google News 日本政治', url: 'https://news.google.com/rss/search?q=%E5%9B%BD%E4%BC%9A+OR+%E9%A6%96%E7%9B%B8+when:1d&hl=ja&gl=JP&ceid=JP:ja' },
  { category: 'twcn', name: '中央社 財經', url: 'https://feeds.feedburner.com/rsscna/finance' },
  { category: 'tech', name: 'Google News 科技', url: 'https://news.google.com/rss/search?q=AI%20OR%20%E5%8D%8A%E5%B0%8E%E4%BD%93+when:1d&hl=ja&gl=JP&ceid=JP:ja' },
  { category: 'uspol', name: 'Google News US Politics', url: 'https://news.google.com/rss/search?q=Congress%20OR%20%22White%20House%22+when:1d&hl=en-US&gl=US&ceid=US:en' },
  { category: 'twcn', name: 'Google News 兩岸', url: 'https://news.google.com/rss/search?q=%E5%85%A9%E5%B2%B8%20OR%20%E5%8F%B0%E6%B5%B7+when:1d&hl=zh-TW&gl=TW&ceid=TW:zh-Hant' },
  { category: 'other', name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { category: 'other', name: 'Google News 国際', url: 'https://news.google.com/rss/search?q=%E5%9B%BD%E9%9A%9B+when:1d&hl=ja&gl=JP&ceid=JP:ja' },
];
export const MAX_PER_CATEGORY = 15; // 每 2 分钟写 3 篇，一小时最多写得完 90 篇
export const DEFAULT_OPTIONS = { dailyCap: 700, autoPublish: true, rssEnabled: true, xEnabled: true };
export async function getOptions(env) {
  const saved = await getSetting(env, 'options', {});
  if (!('counts' in saved) && !('perCategory' in saved)) delete saved.dailyCap; // 旧版保存的每日 40 篇上限不再沿用
  const each = saved.perCategory ?? 5;
  const counts = { ...Object.fromEntries((await getCategories(env)).map((c) => [c.id, each])), ...saved.counts };
  delete saved.perRun;
  delete saved.perCategory;
  return { ...DEFAULT_OPTIONS, ...saved, counts };
}

const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => { const c = parseInt(n, x ? 16 : 10); return c <= 0x10ffff ? String.fromCodePoint(c) : ''; })
  .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export function parseFeed(xml, max = 5) {
  const items = [];
  const re = /<(item|entry)[\s>]([\s\S]*?)<\/\1>/g;
  let m;
  while ((m = re.exec(xml)) && items.length < max) {
    const b = m[2];
    const tag = (n) => (new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`).exec(b) || [])[1];
    const url = safeUrl(decode(tag('link')) || (/<link[^>]*href="([^"]+)"/.exec(b) || [])[1]);
    const title = clean(decode(tag('title')), 300);
    if (url && title) items.push({ url, title, date: Date.parse(decode(tag('pubDate') || tag('dc:date') || tag('published') || tag('updated'))) || 0, body: clean(decode(tag('description') || tag('summary') || tag('content')), 1500) });
  }
  return items;
}

// 原网页的正文段落（周刊扩写用），读不到就返回空
export async function fetchFeedText(url) {
  if (!safeUrl(url) || /(^https:\/\/(news\.google|x|twitter)\.com)/.test(url)) return '';
  try {
    const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; HuaWorldPress/1.0)' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok || !/html/.test(res.headers.get('content-type') || '')) return '';
    const html = (await res.text()).slice(0, 200000);
    return [...html.matchAll(/<p[\s>][\s\S]*?<\/p>/g)].slice(0, 60).map((m) => decode(m[0])).filter((x) => x.length > 30).join('\n').slice(0, 4000);
  } catch { return ''; }
}

export async function fetchFeed(url, max = 5) {
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; HuaWorldPress/1.0)' }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseFeed((await res.text()).slice(0, 600000), max);
}

async function enqueue(env, rows) {
  for (let i = 0; i < rows.length; i += 12) {
    const part = rows.slice(i, i + 12);
    await env.DB.prepare(`INSERT OR IGNORE INTO queue(key,origin,category,title,body,source_name,url,created_at) VALUES ${part.map(() => '(?,?,?,?,?,?,?,?)').join(',')}`)
      .bind(...part.flatMap((r) => [r.key, r.origin, r.category, r.title, r.body, r.source_name, r.url, now()])).run();
  }
}

async function xApi(env, path) {
  const res = await fetch(`https://api.x.com/2/${path}`, { headers: { authorization: `Bearer ${env.X_BEARER_TOKEN}` }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`X API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

export async function collectReposts(env) {
  let userId = await getSetting(env, 'x_user_id', null);
  if (!userId) {
    userId = (await xApi(env, `users/by/username/${encodeURIComponent(env.X_USERNAME)}`)).data?.id;
    if (!userId) throw new Error('X user not found');
    await setSetting(env, 'x_user_id', userId);
  }
  const since = await getSetting(env, 'x_since_id', null);
  const q = new URLSearchParams({
    max_results: since ? '20' : '5',
    'tweet.fields': 'created_at,referenced_tweets,note_tweet',
    expansions: 'referenced_tweets.id',
  });
  if (since) q.set('since_id', since);
  const data = await xApi(env, `users/${userId}/tweets?${q}`);
  const refs = new Map((data.includes?.tweets || []).map((t) => [t.id, t]));
  const rows = [];
  for (const t of data.data || []) {
    const ref = t.referenced_tweets?.find((r) => r.type === 'retweeted' || r.type === 'quoted');
    if (!ref) continue; // 只处理转发/引用
    const orig = refs.get(ref.id);
    const handle = (/^RT @(\w+):/.exec(t.text) || [])[1];
    const text = orig?.note_tweet?.text || orig?.text || t.text;
    rows.push({
      key: `x:${ref.id}`, origin: 'x', category: '', title: '', body: clean(text, 3000),
      source_name: handle ? `X @${handle}` : 'X',
      url: `https://x.com/${handle || 'i'}/status/${ref.id}`,
    });
  }
  await enqueue(env, rows.slice(0, 12));
  if (data.meta?.newest_id) await setSetting(env, 'x_since_id', data.meta.newest_id);
  return rows.length;
}

// 标题指纹：去掉末尾的媒体名和标点后，按两个字一组比较
export function fingerprint(title) {
  const t = String(title || '').replace(/\s[-|｜–—]\s[^-|｜–—]{1,40}$/, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const set = new Set();
  for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
  return set;
}
export function similar(a, b, threshold = 0.6) {
  if (!a.size || !b.size) return false;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  const score = n / (a.size + b.size - n);
  return Math.min(a.size, b.size) < 6 ? score === 1 : score >= threshold;
}

// 一个栏目的所有新闻源轮流挑，最多挑设定条数的、没抓过的新内容
export async function collectCategory(env, category, opts) {
  const want = opts.counts[category] ?? 0;
  if (!want) return `${category}: 不抓`;
  const sources = (await getSetting(env, 'sources', DEFAULT_SOURCES)).filter((s) => s.category === category);
  const extra = (await getCategories(env)).find((c) => c.id === category);
  if (extra?.keyword) sources.push(keywordSource(extra));
  if (!sources.length) return `${category}: 没有新闻源`;
  const failed = [];
  const lists = await Promise.all(sources.map(async (s) => {
    try {
      return (await fetchFeed(s.url, 30)).map((it) => ({ ...it, source: s.name }));
    } catch (e) {
      failed.push(`${s.name}: ${e.message}`);
      return [];
    }
  }));
  const candidates = [];
  for (let i = 0; i < 30; i++) for (const list of lists) if (list[i] && (!list[i].date || list[i].date > now() - 2 * 864e5)) candidates.push(list[i]);

  const known = new Set();
  for (let i = 0; i < candidates.length; i += 90) {
    const urls = candidates.slice(i, i + 90).map((c) => c.url);
    const { results } = await env.DB.prepare(`SELECT key FROM queue WHERE key IN (${urls.map(() => '?').join(',')})`).bind(...urls).all();
    for (const r of results) known.add(r.key);
  }
  const { results: recent } = await env.DB.prepare('SELECT title FROM queue WHERE created_at>? AND category=?').bind(now() - 2 * 864e5, category).all();
  const prints = recent.map((r) => fingerprint(r.title));

  const picked = [];
  for (const c of candidates) {
    if (picked.length >= want) break;
    if (known.has(c.url)) continue;
    const fp = fingerprint(c.title);
    if (prints.some((p) => similar(p, fp))) continue;
    known.add(c.url);
    prints.push(fp);
    picked.push({ key: c.url, origin: 'ai', category, title: c.title, body: c.body, source_name: c.source, url: c.url });
  }
  await enqueue(env, picked);
  return [`${category}: 新 ${picked.length} 条`, ...failed].join('，');
}

export async function insertArticle(env, a) {
  return env.DB.prepare('INSERT INTO articles(category,origin,i18n,source_name,source_url,status,keep,pinned,created_at) VALUES(?,?,?,?,?,?,?,?,?) RETURNING id')
    .bind(a.category, a.origin, JSON.stringify(a.i18n), a.source_name || '', a.url || '', a.status || 'published', a.keep ? 1 : 0, a.pinned ? 1 : 0, a.created_at || now()).first();
}

const QUOTA = /4006|neurons|daily free allocation/i;

export async function processQueue(env, max, opts) {
  const dayStart = Math.floor(now() / 864e5) * 864e5;
  const used = (await env.DB.prepare("SELECT COUNT(*) n FROM articles WHERE created_at>=? AND origin NOT IN ('admin','user','weekly')").bind(dayStart).first()).n;
  const room = Math.min(max, opts.dailyCap - used);
  if (room <= 0) return { made: 0, errors: ['已达到每日上限'] };
  // 中途中断的条目 10 分钟后放回队列
  await env.DB.prepare("UPDATE queue SET state='new' WHERE state>'w' AND state<?").bind(`w${now() - 10 * 60e3}`).run();
  // 先占住再处理，避免两次定时任务写出同一条新闻
  const { results } = await env.DB.prepare(
    `UPDATE queue SET state=?1 WHERE key IN (SELECT key FROM queue WHERE state='new' AND tries<3 ORDER BY (origin='x') DESC, created_at, key LIMIT ?2) RETURNING *`)
    .bind(`w${now()}`, room).all();
  const categories = (await getCategories(env)).filter((c) => !c.manual); // AI 不往“只有我投稿”的栏目里放
  const written = await Promise.all(results.map(async (item) => {
    try { return { item, art: await writeArticle(env, item, categories) }; } catch (e) { return { item, error: e.message }; }
  }));
  let made = 0;
  const errors = [];
  for (const { item, art, error } of written) {
    try {
      if (error) throw new Error(error);
      if (item.origin === 'ai') art.category = item.category; // 保证每个栏目的篇数
      // 不同媒体报道同一件事：再用日文标题比一次
      const fp = fingerprint(art.i18n.ja.title);
      const { results: recent } = await env.DB.prepare("SELECT json_extract(i18n,'$.ja.title') t FROM articles WHERE created_at>? ORDER BY created_at DESC LIMIT 300").bind(now() - 2 * 864e5).all();
      if (recent.some((r) => similar(fingerprint(r.t), fp, 0.55))) {
        await env.DB.prepare("UPDATE queue SET state='dup', body='' WHERE key=?").bind(item.key).run();
        continue;
      }
      await insertArticle(env, { ...art, origin: item.origin, source_name: item.source_name, url: item.url, status: opts.autoPublish ? 'published' : 'draft' });
      await env.DB.prepare("UPDATE queue SET state='done', body='' WHERE key=?").bind(item.key).run();
      made++;
    } catch (e) {
      errors.push(e.message.slice(0, 160));
      // AI 额度用完不算这条新闻失败
      await env.DB.prepare("UPDATE queue SET state='new', tries=tries+? WHERE key=?").bind(QUOTA.test(e.message) ? 0 : 1, item.key).run();
    }
  }
  return { made, errors };
}

// 只清理临时数据。新闻不会自动删除；queue 保留下来用于去重
export async function cleanup(env) {
  const t = now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM photos WHERE article_id IS NULL AND created_at<?').bind(t - 864e5),
    env.DB.prepare("UPDATE queue SET state='old', body='' WHERE state='new' AND created_at<?").bind(t - 864e5),
    env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at<?').bind(t),
    env.DB.prepare('DELETE FROM rate WHERE reset_at<?').bind(t),
  ]);
}

const PER_TICK = 3;
const newReport = () => ({ at: now(), x: '', rss: '', ai: { made: 0, errors: [] } });

async function runX(env, opts) {
  if (!opts.xEnabled) return 'off';
  if (!env.X_BEARER_TOKEN) return 'X_BEARER_TOKEN not set';
  try { return `${await collectReposts(env)} reposts`; } catch (e) { return e.message; }
}
async function runCategory(env, category, opts, report) {
  if (!opts.rssEnabled) return;
  let line;
  try { line = await collectCategory(env, category, opts); } catch (e) { line = `${category}: ${e.message}`; }
  report.rss = report.rss ? `${report.rss} / ${line}` : line;
}
async function runWrite(env, opts, report) {
  let r;
  try { r = await processQueue(env, PER_TICK, opts); } catch (e) { r = { made: 0, errors: [e.message] }; }
  report.ai.made += r.made;
  report.ai.errors = [...new Set([...report.ai.errors, ...r.errors])].slice(-5);
  return r;
}

// 每 2 分钟触发一次：整点清理和查 X，之后几次各抓一个栏目，每次写几篇
export async function tick(env, time) {
  const slot = Math.floor(new Date(time).getUTCMinutes() / 2);
  const opts = await getOptions(env);
  const saved = await getSetting(env, 'last_run', null);
  const report = slot === 0 || !saved?.ai ? newReport() : saved;
  const before = JSON.stringify(report);
  await publishDue(env);
  if (slot === 0) {
    try { await cleanup(env); } catch (e) { report.cleanup = e.message; }
    report.x = await runX(env, opts);
  } else {
    const category = (await activeCategories(env))[slot - 1];
    if (category) await runCategory(env, category.id, opts, report);
  }
  // 轮到做周刊时，这次就不写普通新闻，避免超出单次上限
  if (slot === 0 || !(await weeklyStep(env))) await runWrite(env, opts, report);
  if (JSON.stringify(report) !== before) await setSetting(env, 'last_run', report);
}

// 后台「立即抓取」：浏览器按栏目分几次调用，避免单次请求超时
export async function runStep(env, step) {
  const opts = await getOptions(env);
  const saved = await getSetting(env, 'last_run', null);
  const report = step === 'x' || !saved?.ai ? newReport() : saved;
  if (step === 'x') report.x = await runX(env, opts);
  else if ((await activeCategories(env)).some((c) => c.id === step)) await runCategory(env, step, opts, report);
  else await runWrite(env, opts, report);
  await setSetting(env, 'last_run', report);
  return report;
}
