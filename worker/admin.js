import {setup, digest, randomHex, same, now, sameOrigin, bearer} from './ranking.js'

// Owner dashboard: in-car advertising images and a few numbers.
// The password is never in the code. It is read from the ADMIN_PASSWORD secret
// of the Worker, so a public repository does not give it away.
const ADMIN = 'administrator'
const SESSION_SECONDS = 12 * 3600
const MAX_TRIES = 5
const LOCK_SECONDS = 15 * 60
const SLOTS = 8                      // the printed sheet is 2 columns by 4 rows
const MAX_IMAGE = 600 * 1024
const TYPES = { 'image/jpeg': [0xff, 0xd8, 0xff], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/webp': [0x52, 0x49, 0x46, 0x46] }

const toBase64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s) }
const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0))

async function isAdmin(request, db) {
  const token = bearer(request)
  if (!token) return false
  const row = await db.prepare('SELECT at FROM admin_sessions WHERE token = ?').bind(await digest(token)).first()
  return !!row && row.at > now() - SESSION_SECONDS
}

/** POST /api/admin/login, POST /api/admin/logout, GET /api/admin/stats */
export async function handleAdmin(request, env, reply) {
  const db = env?.DB
  if (!db) return reply({ error: 'unavailable' }, 503)
  try {
    await setup(db)
    const url = new URL(request.url)
    if (!sameOrigin(request, url)) return reply({ error: 'forbidden' }, 403)
    const action = url.pathname.slice('/api/admin/'.length)
    if (action === 'login' && request.method === 'POST') return await login(request, env, db, reply)
    if (action === 'logout' && request.method === 'POST') {
      const token = bearer(request)
      if (token) await db.prepare('DELETE FROM admin_sessions WHERE token = ?').bind(await digest(token)).run()
      return reply({ ok: true })
    }
    if (!(await isAdmin(request, db))) return reply({ error: 'login_required' }, 401)
    if (action === 'stats' && request.method === 'GET') return await stats(url, db, reply)
    return reply({ error: 'not_found' }, 404)
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
}

async function login(request, env, db, reply) {
  const secret = env.ADMIN_PASSWORD
  if (typeof secret !== 'string' || !secret) return reply({ error: 'not_configured' }, 503)
  const text = await request.text()
  if (text.length > 400) return reply({ error: 'too_large' }, 413)
  let body
  try { body = JSON.parse(text) } catch { return reply({ error: 'bad_request' }, 400) }
  const t = now()
  const lock = await db.prepare('SELECT fails, locked FROM admin_lock WHERE id = 1').first() ?? { fails: 0, locked: 0 }
  if (lock.locked > t) return reply({ error: 'locked', retry: lock.locked - t }, 429)
  const ok = String(body?.name ?? '').trim().toLowerCase() === ADMIN && same(String(body?.password ?? ''), secret)
  if (!ok) {
    const fails = lock.locked && lock.locked <= t ? 1 : lock.fails + 1
    const lockNow = fails >= MAX_TRIES
    await db.prepare('INSERT INTO admin_lock(id, fails, locked) VALUES(1, ?, ?) ON CONFLICT(id) DO UPDATE SET fails = excluded.fails, locked = excluded.locked')
      .bind(lockNow ? 0 : fails, lockNow ? t + LOCK_SECONDS : 0).run()
    return lockNow ? reply({ error: 'locked', retry: LOCK_SECONDS }, 429) : reply({ error: 'wrong', left: MAX_TRIES - fails }, 401)
  }
  await db.prepare('DELETE FROM admin_lock WHERE id = 1').run()
  const token = randomHex(32)
  await db.prepare('DELETE FROM admin_sessions WHERE at < ?').bind(t - SESSION_SECONDS).run()
  await db.prepare('INSERT INTO admin_sessions(token, at) VALUES(?, ?)').bind(await digest(token), t).run()
  return reply({ token })
}

async function stats(url, db, reply) {
  const since = Number(url.searchParams.get('since'))
  const day = Number.isInteger(since) && since > 1e9 ? since : now() - 86400
  const one = async (sql, ...args) => (await db.prepare(sql).bind(...args).first())
  const players = await one('SELECT COUNT(*) AS n FROM players')
  const scores = await one('SELECT COUNT(*) AS n, COUNT(DISTINCT name) AS who FROM scores')
  const today = await one('SELECT COUNT(DISTINCT name) AS who, COALESCE(SUM(MIN(end, ?) - MAX(start, ?)), 0) AS seconds FROM plays WHERE end > ? AND start < ?', day + 86400, day, day, day + 86400)
  const ads = await db.prepare('SELECT slot FROM ads ORDER BY slot').all()
  return reply({ players: players.n, scores: scores.n, scorers: scores.who, today: { players: today.who, seconds: today.seconds }, replaced: ads.results.map(r => r.slot) })
}

/**
 * GET /api/ads          which slots were replaced (public; the game reads this)
 * GET /api/ads/<slot>   the image of a replaced slot (public)
 * PUT /api/ads/<slot>   replace it (owner)   DELETE /api/ads/<slot>   put the original back (owner)
 * `plain(status)` builds an empty Response with the right headers.
 */
export async function handleAds(request, env, reply, plain) {
  const db = env?.DB
  const url = new URL(request.url)
  if (!db) return request.method === 'GET' && url.pathname === '/api/ads' ? reply({ slots: [] }) : reply({ error: 'unavailable' }, 503)
  try {
    await setup(db)
    const slot = /^\/api\/ads\/(\d)$/.exec(url.pathname)?.[1]
    if (request.method === 'GET') {
      if (url.pathname === '/api/ads') {
        const rows = await db.prepare('SELECT slot, updated FROM ads ORDER BY slot').all()
        return reply({ slots: rows.results.map(r => ({ slot: r.slot, v: r.updated })) })
      }
      if (slot === undefined || Number(slot) >= SLOTS) return plain(404)
      const row = await db.prepare('SELECT type, data FROM ads WHERE slot = ?').bind(Number(slot)).first()
      return row ? plain(200, fromBase64(row.data), { 'Content-Type': row.type, 'Cache-Control': 'public, max-age=31536000, immutable' }) : plain(404)
    }
    if (!sameOrigin(request, url)) return reply({ error: 'forbidden' }, 403)
    if (!(await isAdmin(request, db))) return reply({ error: 'login_required' }, 401)
    if (slot === undefined || Number(slot) >= SLOTS) return reply({ error: 'bad_request' }, 400)
    if (request.method === 'DELETE') {
      await db.prepare('DELETE FROM ads WHERE slot = ?').bind(Number(slot)).run()
      return reply({ ok: true })
    }
    if (request.method !== 'PUT') return reply({ error: 'bad_request' }, 400)
    const type = (request.headers.get('Content-Type') ?? '').split(';')[0].trim()
    const bytes = new Uint8Array(await request.arrayBuffer())
    if (bytes.length > MAX_IMAGE) return reply({ error: 'too_large' }, 413)
    const magic = TYPES[type]
    if (!magic || bytes.length < 64 || !magic.every((b, i) => bytes[i] === b)) return reply({ error: 'bad_image' }, 400)
    await db.prepare('INSERT INTO ads(slot, type, data, updated) VALUES(?, ?, ?, ?) ON CONFLICT(slot) DO UPDATE SET type = excluded.type, data = excluded.data, updated = excluded.updated')
      .bind(Number(slot), type, toBase64(bytes), now()).run()
    return reply({ ok: true })
  } catch {
    return reply({ error: 'unavailable' }, 503)
  }
}
