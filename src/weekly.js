// 周刊：每周二从上一周 AI 抓取的新闻里选 10 条重大新闻，扩写后定时发表。
// 免费版每次定时任务能做的事有限，所以一次只做一步（选稿一步，之后每步扩写一条）
import { fail, now, clean, getSetting, setSetting } from './util.js';
import { pickWeekly, expandArticle, translateOne, LANGS } from './ai.js';
import { insertArticle, fetchFeedText, fingerprint, similar } from './ingest.js';

export const WEEKLY_COUNT = 10;
const DAY = 864e5;
const JST = 9 * 36e5;
const EMPTY = { on: true, auto: true, hour: 12 };
const QUOTA = /4006|neurons|daily free allocation/i;

export const getWeeklySettings = async (env) => ({ ...EMPTY, ...(await getSetting(env, 'weekly', {})) });

// 某时刻所在那一周的周一 0 点（东京时间）
export function mondayOf(ms) {
  const day = Math.floor((ms + JST) / DAY);
  return (day - ((new Date(day * DAY).getUTCDay() + 6) % 7)) * DAY - JST;
}
const publishTime = (ms, hour) => mondayOf(ms) + DAY + hour * 36e5; // 那一周的周二

export function nextPublish(t, hour) {
  const p = publishTime(t, hour);
  return t < p ? p : publishTime(t + 7 * DAY, hour);
}

const newJob = (p) => ({ ...p, started: now(), picks: null, i: 0, ids: [], tries: 0, fails: 0, error: '', done: false, busy: 0 });

// 到时间发布「定时发布」的新闻（自己写的和周刊都走这里）
export const publishDue = (env) => env.DB.prepare("UPDATE articles SET status='published' WHERE status='scheduled' AND created_at<=?").bind(now()).run();

async function candidates(env, job) {
  const { results } = await env.DB.prepare(
    `SELECT id,category,t FROM (SELECT id,category,json_extract(i18n,'$.ja.title') t,
       ROW_NUMBER() OVER (PARTITION BY category,(created_at+${JST})/${DAY} ORDER BY views DESC, created_at DESC) n
       FROM articles WHERE origin='ai' AND status='published' AND created_at>=? AND created_at<?) WHERE n<=8 LIMIT 300`)
    .bind(job.from, job.to).all();
  return results.filter((r) => r.t);
}

async function select(env, job) {
  const list = await candidates(env, job);
  if (!list.length) { job.done = true; job.error = '这段时间没有 AI 抓取的新闻'; return; }
  const chosen = await pickWeekly(env, list, WEEKLY_COUNT + 4);
  const byId = new Map(list.map((r) => [r.id, r]));
  const picks = [];
  const prints = [];
  const add = (r) => {
    const fp = fingerprint(r.t);
    if (picks.length >= WEEKLY_COUNT || picks.includes(r.id) || prints.some((p) => similar(p, fp, 0.45))) return;
    picks.push(r.id);
    prints.push(fp);
  };
  for (const id of chosen) if (byId.has(id)) add(byId.get(id));
  for (const r of list) add(r); // AI 给得不够时按热度补齐
  job.picks = picks;
}

async function expand(env, job) {
  const a = await env.DB.prepare('SELECT * FROM articles WHERE id=?').bind(job.picks[job.i]).first();
  if (!a) return; // 期间被删掉了
  const main = JSON.parse(a.i18n).ja;
  // 素材：这条新闻、同一周的相关报道、原网页正文
  const fp = fingerprint(main.title);
  const related = (await candidates(env, job)).filter((r) => r.id !== a.id && similar(fingerprint(r.t), fp, 0.25)).slice(0, 3);
  let material = `${main.title}\n${main.body}`;
  if (related.length) {
    const { results } = await env.DB.prepare(`SELECT i18n FROM articles WHERE id IN (${related.map(() => '?').join(',')})`).bind(...related.map((r) => r.id)).all();
    for (const r of results) { const x = JSON.parse(r.i18n).ja; material += `\n\n【関連報道】${x.title}\n${x.body}`; }
  }
  const page = await fetchFeedText(a.source_url);
  if (page) material += `\n\n【出典ページの本文】\n${page}`;
  const ja = await expandArticle(env, material);
  const i18n = { ja };
  await Promise.all(LANGS.filter((l) => l !== 'ja').map(async (l) => { i18n[l] = await translateOne(env, 'ja', l, ja.title, ja.body); }));
  const row = await insertArticle(env, { category: 'weekly', origin: 'weekly', i18n, source_name: a.source_name, url: a.source_url, status: 'draft', created_at: job.publishAt - job.i * 1000 });
  job.ids.push(row.id);
}

// 返回 true 表示这次定时任务已经用来做周刊了
export async function weeklyStep(env) {
  const s = await getWeeklySettings(env);
  let job = await getSetting(env, 'weekly_job', null);
  const t = now();
  if (!job || job.done) {
    if (!s.on) return false;
    const publishAt = publishTime(t, s.hour);
    const to = mondayOf(publishAt);
    // 发表时间前 3 小时开始制作；部署晚了的话，一天内补做
    if (t < publishAt - 3 * 36e5 || t >= publishAt + DAY || job?.key === to) return false;
    job = newJob({ key: to, from: to - 7 * DAY, to, publishAt });
  } else if (!s.on && !job.manual) return false;
  if (job.busy > t - 5 * 60e3) return false;
  job.busy = t;
  await setSetting(env, 'weekly_job', job);
  let worked = true;
  try {
    if (!job.picks) await select(env, job);
    else if (job.i < job.picks.length) { await expand(env, job); job.i++; job.tries = 0; }
    if (job.picks && job.i >= job.picks.length) {
      if (s.auto && job.ids.length) await env.DB.prepare(`UPDATE articles SET status='scheduled' WHERE status='draft' AND id IN (${job.ids.map(() => '?').join(',')})`).bind(...job.ids).run();
      job.done = true;
    }
    if (!job.done) job.error = '';
  } catch (e) {
    console.log(`weekly: ${e.message}`);
    worked = false;
    job.error = e.message.slice(0, 200);
    job.fails++;
    // AI 额度用完就等着；其他错误同一条失败 3 次则跳过
    if (!QUOTA.test(e.message) && job.picks && ++job.tries >= 3) { job.i++; job.tries = 0; }
    if (job.fails >= 200 || now() > job.started + 2 * DAY) job.done = true;
  }
  job.busy = 0;
  await setSetting(env, 'weekly_job', job);
  return worked;
}

export async function weeklyStatus(env) {
  const s = await getWeeklySettings(env);
  const job = await getSetting(env, 'weekly_job', null);
  return { ...s, next: nextPublish(now(), s.hour), job: job && { done: job.done, i: job.i, total: job.picks?.length ?? WEEKLY_COUNT, made: job.ids.length, error: clean(job.error, 200), started: job.started } };
}

export async function saveWeekly(env, body) {
  const hour = Math.min(23, Math.max(0, Math.round(Number(body.hour))));
  await setSetting(env, 'weekly', { on: !!body.on, auto: !!body.auto, hour: Number.isFinite(hour) ? hour : EMPTY.hour });
  return { ok: true };
}

// 后台「立即生成一期」：用最近 7 天的新闻，做好马上发表
export async function runWeeklyNow(env) {
  const job = await getSetting(env, 'weekly_job', null);
  if (job && !job.done) fail(409, 'weekly_busy');
  const t = now();
  await setSetting(env, 'weekly_job', newJob({ key: null, from: t - 7 * DAY, to: t, publishAt: t, manual: true }));
  return { ok: true };
}
