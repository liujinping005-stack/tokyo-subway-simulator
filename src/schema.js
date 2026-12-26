const SQL = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rate (k TEXT PRIMARY KEY, n INTEGER NOT NULL, reset_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS articles (id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT NOT NULL, origin TEXT NOT NULL, i18n TEXT NOT NULL, source_name TEXT DEFAULT '', source_url TEXT DEFAULT '', status TEXT DEFAULT 'published', keep INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0, views INTEGER DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_articles ON articles(status, category, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_articles_feed ON articles(status, pinned, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_articles_cat ON articles(status, category, pinned, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_articles_time ON articles(created_at)`,
  `CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, article_id INTEGER, pos INTEGER DEFAULT 0, mime TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_photos ON photos(article_id, pos)`,
  `CREATE TABLE IF NOT EXISTS queue (key TEXT PRIMARY KEY, origin TEXT, category TEXT, title TEXT, body TEXT, source_name TEXT, url TEXT, state TEXT DEFAULT 'new', tries INTEGER DEFAULT 0, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_queue_state ON queue(state, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_queue_time ON queue(created_at)`,
  `CREATE TABLE IF NOT EXISTS remarks (id INTEGER PRIMARY KEY AUTOINCREMENT, article_id INTEGER NOT NULL, name TEXT NOT NULL, parent_id INTEGER, body TEXT NOT NULL, is_admin INTEGER DEFAULT 0, ip_hash TEXT, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_remarks ON remarks(article_id)`,
  `CREATE TABLE IF NOT EXISTS likes (article_id INTEGER NOT NULL, ip_hash TEXT NOT NULL, PRIMARY KEY(article_id,ip_hash))`,
  `CREATE TABLE IF NOT EXISTS submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, real_name TEXT NOT NULL, show_real INTEGER NOT NULL, pen_name TEXT DEFAULT '', title TEXT NOT NULL, body TEXT NOT NULL, source TEXT DEFAULT '', email TEXT NOT NULL, note TEXT DEFAULT '', category TEXT NOT NULL, new_category TEXT DEFAULT '', photos TEXT DEFAULT '[]', lang TEXT DEFAULT 'ja', status TEXT DEFAULT 'pending', article_id INTEGER, ip_hash TEXT, created_at INTEGER NOT NULL, reviewed_at INTEGER)`,
  `CREATE INDEX IF NOT EXISTS idx_submissions ON submissions(status, created_at)`,
  `CREATE TABLE IF NOT EXISTS quotes (symbol TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
];
let ready = false;
export async function ensureSchema(env) {
  if (ready) return;
  const t = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_submissions'").first();
  if (!t) await env.DB.batch(SQL.map((s) => env.DB.prepare(s)));
  ready = true;
}
