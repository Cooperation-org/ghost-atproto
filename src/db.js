import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

// Kept apart from Ghost's database on purpose: a hole in Ghost must not expose readers' Bluesky access.
export function openDb(path, secret) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users(did TEXT PRIMARY KEY, handle TEXT, name TEXT, member_id TEXT UNIQUE, email TEXT, can_post INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS oauth(did TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS web(id TEXT PRIMARY KEY, did TEXT NOT NULL, exp INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS threads(uri TEXT PRIMARY KEY, cid TEXT NOT NULL, post_id TEXT NOT NULL, created INTEGER NOT NULL, polled INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS links(comment_id TEXT PRIMARY KEY, uri TEXT UNIQUE, cid TEXT, thread TEXT, top_id TEXT,
      dir TEXT NOT NULL, by_did TEXT, member_id TEXT, state TEXT NOT NULL, rkey TEXT, tries INTEGER NOT NULL DEFAULT 0, next INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, post_id TEXT);
    CREATE TABLE IF NOT EXISTS docs(post_id TEXT PRIMARY KEY, rkey TEXT UNIQUE, path TEXT, uri TEXT, cid TEXT, hash TEXT);
    CREATE TABLE IF NOT EXISTS skipped(uri TEXT PRIMARY KEY);`);
  if (!db.prepare('PRAGMA table_info(links)').all().some(c => c.name === 'post_id')) db.exec('ALTER TABLE links ADD COLUMN post_id TEXT');
  const cache = new Map();
  const q = sql => { let s = cache.get(sql); if (!s) cache.set(sql, s = db.prepare(sql)); return s; };
  const get = (sql, ...a) => q(sql).get(...a), all = (sql, ...a) => q(sql).all(...a), run = (sql, ...a) => q(sql).run(...a);
  // AES-256-GCM, bound to its owner so values can't be swapped between rows
  const seal = (text, owner) => { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', secret, iv); c.setAAD(Buffer.from(owner));
    const b = Buffer.concat([c.update(text, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); };
  const unseal = (v, owner) => { const b = Buffer.from(v, 'base64'), d = createDecipheriv('aes-256-gcm', secret, b.subarray(0, 12)); d.setAAD(Buffer.from(owner)); d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
  const hash = t => createHash('sha256').update(t).digest('hex');
  return {
    get, all, run, close: () => db.close(),
    kv: (k, v) => v === undefined ? get('SELECT v FROM kv WHERE k=?', k)?.v : run('INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v),
    secretKv: (k, v) => { if (v !== undefined) return run('INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, seal(v, k)); const r = get('SELECT v FROM kv WHERE k=?', k); return r && unseal(r.v, k); },
    sessionStore: {
      async get(did) { const r = get('SELECT v FROM oauth WHERE did=?', did); return r ? JSON.parse(unseal(r.v, did)) : undefined; },
      async set(did, v) { run('INSERT INTO oauth VALUES(?,?) ON CONFLICT(did) DO UPDATE SET v=excluded.v', did, seal(JSON.stringify(v), did)); },
      async del(did) { run('DELETE FROM oauth WHERE did=?', did); }
    },
    // Browser sessions: only a hash is stored, so the database can't be used to sign in as anyone
    newWeb(did, ms) { const t = randomBytes(32).toString('base64url'); run('DELETE FROM web WHERE exp<?', Date.now()); run('INSERT INTO web VALUES(?,?,?)', hash(t), did, Date.now() + ms); return t; },
    web(t) { return t && get('SELECT did FROM web WHERE id=? AND exp>?', hash(t), Date.now())?.did; },
    endWeb(t) { if (t) run('DELETE FROM web WHERE id=?', hash(t)); }
  };
}
