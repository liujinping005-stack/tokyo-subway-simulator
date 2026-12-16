// Leaderboard API on Cloudflare D1. One row per player and station, keeping the
// best stop score. Scores come from the browser, so this is a friendly
// leaderboard and not tamper-proof: values are range-checked and must be
// consistent with the stopping error, nothing more.
const LINES = new Set(['G', 'M', 'Mb', 'H', 'T', 'C', 'Y', 'Z', 'N', 'F', 'A', 'I', 'S', 'E'])
const SETUP = [
  `CREATE TABLE IF NOT EXISTS scores(
    name TEXT NOT NULL COLLATE NOCASE, line TEXT NOT NULL, stop INTEGER NOT NULL, dir INTEGER NOT NULL,
    score INTEGER NOT NULL, err REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(name, line, stop))`,
  'CREATE INDEX IF NOT EXISTS scores_top ON scores(score DESC, at ASC)',
  'CREATE INDEX IF NOT EXISTS scores_station ON scores(line, stop, score DESC, at ASC)'
]
const ready = new WeakMap()

export const cleanName = value =>
  [...String(value ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim()].slice(0, 12).join('')

function setup(db) {
  if (!ready.has(db)) ready.set(db, db.batch(SETUP.map(sql => db.prepare(sql))).catch(error => { ready.delete(db); throw error }))
  return ready.get(db)
}

/** `reply(data, status)` builds the Response so the caller controls headers. */
export async function handleScores(request, env, reply) {
  const db = env?.DB
  if (!db) return reply({ error: 'ranking_unavailable' }, 503)
  try {
    await setup(db)
    const url = new URL(request.url)
    if (request.method === 'POST') return await submit(request, url, db, reply)
    return await board(url, db, reply)
  } catch {
    return reply({ error: 'ranking_unavailable' }, 503)
  }
}

async function board(url, db, reply) {
  const line = url.searchParams.get('line') || ''
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 30))
  if (line && !LINES.has(line)) return reply({ error: 'bad_request' }, 400)
  const rows = await (line
    ? db.prepare('SELECT name, line, stop, dir, score, err AS error, at FROM scores WHERE line = ? ORDER BY score DESC, at ASC LIMIT ?').bind(line, limit)
    : db.prepare('SELECT name, line, stop, dir, score, err AS error, at FROM scores ORDER BY score DESC, at ASC LIMIT ?').bind(limit)
  ).all()
  return reply({ scores: rows.results })
}

async function submit(request, url, db, reply) {
  const origin = request.headers.get('Origin')
  if (origin && origin !== url.origin) return reply({ error: 'forbidden' }, 403)
  const text = await request.text()
  if (text.length > 2000) return reply({ error: 'too_large' }, 413)
  let body
  try { body = JSON.parse(text) } catch { return reply({ error: 'bad_request' }, 400) }
  const name = cleanName(body?.name)
  const { line, stop, dir, score, error } = body ?? {}
  const valid = name && LINES.has(line) && Number.isInteger(stop) && stop >= 0 && stop < 80 && (dir === 1 || dir === -1) &&
    Number.isInteger(score) && score >= 1 && score <= 100 && Number.isFinite(error) && Math.abs(error) <= 3 &&
    score <= Math.round(100 - 35 * Math.abs(error))
  if (!valid) return reply({ error: 'bad_request' }, 400)
  const now = Math.floor(Date.now() / 1000)
  const saved = await db.prepare(
    `INSERT INTO scores(name, line, stop, dir, score, err, at) VALUES(?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(name, line, stop) DO UPDATE SET dir = excluded.dir, score = excluded.score, err = excluded.err, at = excluded.at
     WHERE excluded.score > scores.score`).bind(name, line, stop, dir, score, error, now).run()
  const best = (await db.prepare('SELECT score FROM scores WHERE name = ? AND line = ? AND stop = ?').bind(name, line, stop).first()).score
  const above = await db.prepare('SELECT COUNT(*) AS n FROM scores WHERE line = ? AND stop = ? AND score > ?').bind(line, stop, best).first()
  const total = await db.prepare('SELECT COUNT(*) AS n FROM scores WHERE line = ? AND stop = ?').bind(line, stop).first()
  return reply({ name, best, improved: saved.meta.changes > 0, rank: above.n + 1, total: total.n })
}
