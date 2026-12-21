// Accounts and leaderboard on Cloudflare D1.
// A player signs in with a name and an 8-digit number (a birthday, YYYYMMDD).
// A name that does not exist yet is created on the spot. The number is stored
// only as a salted PBKDF2 hash, five wrong tries lock the name for 15 minutes,
// and scores are accepted only with a session token. One row per player and
// station keeps the best stop score; the board ranks players by their average.
// Scores come from the browser, so this is a friendly leaderboard and not
// tamper-proof: values are range-checked and must be consistent with the
// stopping error, nothing more.
const LINES = new Set(['G', 'M', 'Mb', 'H', 'T', 'C', 'Y', 'Z', 'N', 'F', 'A', 'I', 'S', 'E'])
const MIN_STOPS = 3          // stops needed before a player gets a rank
const MAX_TRIES = 5
const LOCK_SECONDS = 15 * 60
import { DAILY_LINE, DAILY_PASS, dailyLegs, dayKey, legIndex } from './daily.js'

const SESSION_SECONDS = 90 * 24 * 3600
const MAX_SESSIONS = 8
const ITERATIONS = 10000
const SETUP = [
  `CREATE TABLE IF NOT EXISTS scores(
    name TEXT NOT NULL COLLATE NOCASE, line TEXT NOT NULL, stop INTEGER NOT NULL, dir INTEGER NOT NULL,
    score INTEGER NOT NULL, err REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(name, line, stop))`,
  'CREATE INDEX IF NOT EXISTS scores_top ON scores(score DESC, at ASC)',
  'CREATE INDEX IF NOT EXISTS scores_station ON scores(line, stop, score DESC, at ASC)',
  `CREATE TABLE IF NOT EXISTS players(
    name TEXT PRIMARY KEY COLLATE NOCASE, salt TEXT NOT NULL, hash TEXT NOT NULL,
    fails INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions(
    token TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE, at INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS sessions_name ON sessions(name, at)',
  `CREATE TABLE IF NOT EXISTS plays(
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE, start INTEGER NOT NULL, end INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS plays_name ON plays(name, end)',
  `CREATE TABLE IF NOT EXISTS daily(
    name TEXT NOT NULL COLLATE NOCASE, day TEXT NOT NULL, leg INTEGER NOT NULL, score INTEGER NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY(name, day, leg))`,
  'CREATE INDEX IF NOT EXISTS daily_day ON daily(day, name)',
  'CREATE TABLE IF NOT EXISTS ads(slot INTEGER PRIMARY KEY, type TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS admin_sessions(token TEXT PRIMARY KEY, at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS admin_lock(id INTEGER PRIMARY KEY, fails INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0)'
]
const PLAY_GAP = 75          // beats this close together belong to the same stretch of play
const PLAY_KEEP = 35 * 24 * 3600
const ready = new WeakMap()
const encoder = new TextEncoder()

export const cleanName = value =>
  [...String(value ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim()].slice(0, 12).join('')

export function setup(db) {
  if (!ready.has(db)) ready.set(db, db.batch(SETUP.map(sql => db.prepare(sql))).catch(error => { ready.delete(db); throw error }))
  return ready.get(db)
}
export const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')
const fromHex = text => Uint8Array.from(text.match(/../g) ?? [], h => parseInt(h, 16))
export const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 }
async function derive(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(salt), iterations: ITERATIONS }, key, 256))
}
export const digest = async text => hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
export const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)))
export const now = () => Math.floor(Date.now() / 1000)
export const sameOrigin = (request, url) => { const o = request.headers.get('Origin'); return !o || o === url.origin }
export const bearer = request => /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1]

async function sessionName(request, db) {
  const token = bearer(request)
  if (!token) return null
  const row = await db.prepare('SELECT name, at FROM sessions WHERE token = ?').bind(await digest(token)).first()
  return row && row.at > now() - SESSION_SECONDS ? row.name : null
}

/** `reply(data, status)` builds the Response so the caller controls headers. */
export async function handleAccount(request, env, reply) {
  const db = env?.DB
  if (!db) return reply({ error: 'ranking_unavailable' }, 503)
  try {
    await setup(db)
    const url = new URL(request.url)
    if (!sameOrigin(request, url)) return reply({ error: 'forbidden' }, 403)
    if (request.method === 'PATCH') return await rename(request, db, reply)
    if (request.method === 'DELETE') {
      const token = bearer(request)
      if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').bind(await digest(token)).run()
      return reply({ ok: true })
    }
    return await enter(request, db, reply)
  } catch {
    return reply({ error: 'ranking_unavailable' }, 503)
  }
}

/** A signed-in player picks a new name; every record moves with it. */
async function rename(request, db, reply) {
  const current = await sessionName(request, db)
  if (!current) return reply({ error: 'login_required' }, 401)
  const text = await request.text()
  if (text.length > 300) return reply({ error: 'too_large' }, 413)
  let body
  try { body = JSON.parse(text) } catch { return reply({ error: 'bad_request' }, 400) }
  const name = cleanName(body?.name)
  if (!name) return reply({ error: 'name' }, 400)
  if (name.toLowerCase().startsWith('administrato')) return reply({ error: 'reserved' }, 403)
  if (name === current) return reply({ name })
  const clash = await db.prepare('SELECT name FROM players WHERE name = ? AND name <> ?').bind(name, current).first()
  if (clash) return reply({ error: 'taken' }, 409)
  try {
    await db.batch(['players', 'scores', 'sessions', 'plays', 'daily'].map(table =>
      db.prepare(`UPDATE ${table} SET name = ? WHERE name = ?`).bind(name, current)))
  } catch {
    return reply({ error: 'taken' }, 409)
  }
  return reply({ name })
}

async function enter(request, db, reply) {
  const text = await request.text()
  if (text.length > 500) return reply({ error: 'too_large' }, 413)
  let body
  try { body = JSON.parse(text) } catch { return reply({ error: 'bad_request' }, 400) }
  const name = cleanName(body?.name)
  const password = String(body?.password ?? '')
  if (!name) return reply({ error: 'name' }, 400)
  if (name.toLowerCase().startsWith('administrato')) return reply({ error: 'reserved' }, 403)   // the owner signs in at /admin
  if (!/^\d{8}$/.test(password)) return reply({ error: 'password' }, 400)
  const t = now()
  let player = await db.prepare('SELECT name, salt, hash, fails, locked FROM players WHERE name = ?').bind(name).first()
  let created = false
  if (!player) {
    const salt = randomHex(16)
    const inserted = await db.prepare('INSERT OR IGNORE INTO players(name, salt, hash, created) VALUES(?, ?, ?, ?)')
      .bind(name, salt, await derive(password, salt), t).run()
    created = inserted.meta.changes > 0
    player = await db.prepare('SELECT name, salt, hash, fails, locked FROM players WHERE name = ?').bind(name).first()
  }
  if (!created) {
    if (player.locked > t) return reply({ error: 'locked', retry: player.locked - t }, 429)
    if (!same(await derive(password, player.salt), player.hash)) {
      const fails = player.locked && player.locked <= t ? 1 : player.fails + 1
      const lock = fails >= MAX_TRIES
      await db.prepare('UPDATE players SET fails = ?, locked = ? WHERE name = ?').bind(lock ? 0 : fails, lock ? t + LOCK_SECONDS : 0, player.name).run()
      return lock ? reply({ error: 'locked', retry: LOCK_SECONDS }, 429) : reply({ error: 'wrong', left: MAX_TRIES - fails }, 401)
    }
    if (player.fails || player.locked) await db.prepare('UPDATE players SET fails = 0, locked = 0 WHERE name = ?').bind(player.name).run()
  }
  const token = randomHex(32)
  await db.prepare('INSERT INTO sessions(token, name, at) VALUES(?, ?, ?)').bind(await digest(token), player.name, t).run()
  await db.prepare(`DELETE FROM sessions WHERE name = ? AND (at < ? OR token NOT IN
    (SELECT token FROM sessions WHERE name = ? ORDER BY at DESC, rowid DESC LIMIT ?))`).bind(player.name, t - SESSION_SECONDS, player.name, MAX_SESSIONS).run()
  return reply({ name: player.name, token, created })
}

export async function handleScores(request, env, reply) {
  const db = env?.DB
  if (!db) return reply({ error: 'ranking_unavailable' }, 503)
  try {
    await setup(db)
    const url = new URL(request.url)
    if (request.method === 'POST') return await submit(request, url, db, reply)
    const who = url.searchParams.get('player')
    return who ? await detail(cleanName(who), url, db, reply) : await board(url, db, reply)
  } catch {
    return reply({ error: 'ranking_unavailable' }, 503)
  }
}

/** Players ranked by the average of their best score at each station. */
async function board(url, db, reply) {
  const line = url.searchParams.get('line') || ''
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50))
  if (line && !LINES.has(line)) return reply({ error: 'bad_request' }, 400)
  const day = dayKey(), total = dailyLegs(day).length
  const rows = await db.prepare(
    `SELECT p.name AS name, ROUND(AVG(s.score), 1) AS avg, COUNT(*) AS stops, MAX(s.score) AS best, MAX(s.at) AS at,
       (SELECT COUNT(*) FROM daily d WHERE d.name = p.name AND d.day = ?) AS daily
     FROM scores s JOIN players p ON p.name = s.name ${line ? 'WHERE s.line = ?' : ''}
     GROUP BY p.name ORDER BY (COUNT(*) >= ${MIN_STOPS}) DESC, AVG(s.score) DESC, COUNT(*) DESC, p.name LIMIT ?`
  ).bind(...(line ? [day, line, limit] : [day, limit])).all()
  return reply({ min: MIN_STOPS, day, legs: total,
    players: rows.results.map(r => ({ ...r, ranked: r.stops >= MIN_STOPS, assignment: r.daily >= total })) })
}

/** Everything one player has recorded, best score first. */
async function detail(name, url, db, reply) {
  const player = name && await db.prepare('SELECT name FROM players WHERE name = ?').bind(name).first()
  if (!player) return reply({ error: 'not_found' }, 404)
  const rows = await db.prepare(
    'SELECT line, stop, dir, score, err AS error, at FROM scores WHERE name = ? ORDER BY score DESC, at DESC LIMIT 400').bind(player.name).all()
  const total = rows.results.reduce((a, r) => a + r.score, 0)
  return reply({
    name: player.name, min: MIN_STOPS, stops: rows.results.length,
    avg: rows.results.length ? Math.round(total / rows.results.length * 10) / 10 : 0, scores: rows.results,
    today: await playedToday(player.name, Number(url.searchParams.get('since')), db),
    assignment: await assignmentFor(player.name, db)
  })
}

/** Today's assignment and which of its legs this player has done. */
export async function assignmentFor(name, db) {
  const day = dayKey(), legs = dailyLegs(day)
  const done = name
    ? (await db.prepare('SELECT leg FROM daily WHERE name = ? AND day = ? ORDER BY leg').bind(name, day).all()).results.map(r => r.leg)
    : []
  return { day, pass: DAILY_PASS, legs, done, complete: legs.length > 0 && legs.every((_, i) => done.includes(i)) }
}

/** GET /api/daily[?player=NAME]: works without a database, then only the legs are listed. */
export async function handleDaily(request, env, reply) {
  const db = env?.DB
  const who = cleanName(new URL(request.url).searchParams.get('player'))
  if (!db || !who) return reply({ day: dayKey(), pass: DAILY_PASS, legs: dailyLegs(), done: [], complete: false })
  try {
    await setup(db)
    return reply(await assignmentFor(who, db))
  } catch {
    return reply({ day: dayKey(), pass: DAILY_PASS, legs: dailyLegs(), done: [], complete: false })
  }
}

/** Play time since `since` (the viewer's local midnight) and the stretches it was made of. */
async function playedToday(name, since, db) {
  if (!Number.isInteger(since) || since < 1e9 || since > now() + 86400) return null
  const rows = await db.prepare('SELECT start, end FROM plays WHERE name = ? AND end > ? AND start < ? ORDER BY start').bind(name, since, since + 86400).all()
  const windows = rows.results.map(r => ({ from: Math.max(r.start, since), to: Math.min(r.end, since + 86400) })).filter(w => w.to - w.from >= 15)
  return { seconds: windows.reduce((a, w) => a + (w.to - w.from), 0), windows: windows.slice(-24) }
}

/** A beat from a signed-in browser that is actively playing; consecutive beats form one stretch. */
export async function handlePlay(request, env, reply) {
  const db = env?.DB
  if (!db) return reply({ error: 'ranking_unavailable' }, 503)
  try {
    await setup(db)
    if (!sameOrigin(request, new URL(request.url))) return reply({ error: 'forbidden' }, 403)
    const name = await sessionName(request, db)
    if (!name) return reply({ error: 'login_required' }, 401)
    const t = now()
    const last = await db.prepare('SELECT id, end FROM plays WHERE name = ? ORDER BY end DESC LIMIT 1').bind(name).first()
    if (last && t - last.end <= PLAY_GAP) {
      if (t - last.end >= 5) await db.prepare('UPDATE plays SET end = ? WHERE id = ?').bind(t, last.id).run()
    } else {
      await db.prepare('INSERT INTO plays(name, start, end) VALUES(?, ?, ?)').bind(name, t, t).run()
      await db.prepare('DELETE FROM plays WHERE name = ? AND end < ?').bind(name, t - PLAY_KEEP).run()
    }
    return reply({ ok: true })
  } catch {
    return reply({ error: 'ranking_unavailable' }, 503)
  }
}

async function submit(request, url, db, reply) {
  if (!sameOrigin(request, url)) return reply({ error: 'forbidden' }, 403)
  const text = await request.text()
  if (text.length > 2000) return reply({ error: 'too_large' }, 413)
  const name = await sessionName(request, db)
  if (!name) return reply({ error: 'login_required' }, 401)
  let body
  try { body = JSON.parse(text) } catch { return reply({ error: 'bad_request' }, 400) }
  const { line, stop, dir, score, error } = body ?? {}
  const valid = LINES.has(line) && Number.isInteger(stop) && stop >= 0 && stop < 80 && (dir === 1 || dir === -1) &&
    Number.isInteger(score) && score >= 1 && score <= 100 && Number.isFinite(error) && Math.abs(error) <= 3 &&
    score <= Math.round(100 - 35 * Math.abs(error))
  if (!valid) return reply({ error: 'bad_request' }, 400)
  const saved = await db.prepare(
    `INSERT INTO scores(name, line, stop, dir, score, err, at) VALUES(?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(name, line, stop) DO UPDATE SET dir = excluded.dir, score = excluded.score, err = excluded.err, at = excluded.at
     WHERE excluded.score > scores.score`).bind(name, line, stop, dir, score, error, now()).run()
  const best = (await db.prepare('SELECT score FROM scores WHERE name = ? AND line = ? AND stop = ?').bind(name, line, stop).first()).score
  const above = await db.prepare('SELECT COUNT(*) AS n FROM scores WHERE line = ? AND stop = ? AND score > ?').bind(line, stop, best).first()
  const total = await db.prepare('SELECT COUNT(*) AS n FROM scores WHERE line = ? AND stop = ?').bind(line, stop).first()
  const mine = await db.prepare('SELECT ROUND(AVG(score), 1) AS avg, COUNT(*) AS stops FROM scores WHERE name = ?').bind(name).first()
  let assignment = null
  if (line === DAILY_LINE) {
    const day = dayKey(), legs = dailyLegs(day), leg = score >= DAILY_PASS ? legIndex(legs, stop, dir) : -1
    if (leg >= 0) await db.prepare(
      `INSERT INTO daily(name, day, leg, score, at) VALUES(?, ?, ?, ?, ?)
       ON CONFLICT(name, day, leg) DO UPDATE SET score = MAX(score, excluded.score), at = excluded.at`).bind(name, day, leg, score, now()).run()
    const state = await assignmentFor(name, db)
    assignment = { done: state.done.length, total: legs.length, complete: state.complete, leg: leg >= 0 ? leg : null, pass: DAILY_PASS }
  }
  return reply({ name, best, improved: saved.meta.changes > 0, rank: above.n + 1, total: total.n, avg: mine.avg, stops: mine.stops, ...(assignment ? { assignment } : {}) })
}
