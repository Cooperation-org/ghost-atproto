import { createHash } from 'node:crypto';
import { clip, parseUri } from './bsky.js';

const PUB = 'site.standard.publication', DOC = 'site.standard.document', MIN = 60000, DAY = 864e5, MAX_REMOVE = 5;
const B32 = '234567abcdefghijklmnopqrstuvwxyz', sha = s => createHash('sha256').update(s).digest();
const stableKey = (date, id) => { let n = (BigInt(Date.parse(date)) * 1000n << 10n) | BigInt(sha(id).readUInt16BE(0) & 1023), s = ''; for (let i = 0; i < 13; i++) { s = B32[Number(n & 31n)] + s; n >>= 5n; } return s; };
const plain = s => String(s).replace(/&amp;/g, '&'); // Ghost stores "&" escaped in names
const ramble = p => (p.tags || []).some(t => t.slug === 'hash-ramble'); // the internal tag #ramble keeps a post off the network

// Optional features: publish every post as a standard.site record, and announce new ones on Bluesky.
export function publisher({ cfg, db, ghost, bsky, log = console, fetchFn = fetch }) {
  const has = f => cfg.features.has(f), pubUri = () => cfg.publication || db.kv('publication') || '';
  const pathOf = p => { const u = new URL(p.url); return u.pathname.startsWith(cfg.root + '/') ? u.pathname.slice(cfg.root.length) : null; };
  async function image(url) { // only images from this blog, and small enough for Bluesky
    if (!url?.startsWith(cfg.site + '/content/images/')) return;
    for (const w of ['w800', 'w400']) { const r = await fetchFn(url.replace('/content/images/', `/content/images/size/${w}/`), { signal: AbortSignal.timeout(20000) }), type = r.headers.get('content-type') || ''; if (!r.ok || !/^image\/(png|jpeg|webp|gif)/.test(type)) return; const b = Buffer.from(await r.arrayBuffer()); if (b.length < 950000) return bsky.upload(b, type); }
  }
  function toDoc(p) {
    const text = (p.plaintext || '').trim(), tags = (p.tags || []).filter(t => t.visibility === 'public').map(t => clip(plain(t.name), 128));
    const description = clip((p.custom_excerpt || text.replace(/^Originally published on [^\n]*\n+/, '')).replace(/\s+/g, ' '), 300);
    return { $type: DOC, title: clip(plain(p.title), 500), path: pathOf(p), publishedAt: new Date(p.published_at).toISOString(), ...(description && { description }), ...(text && { textContent: text }), ...(tags.length && { tags }) };
  }
  const KEYS = ['title', 'path', 'publishedAt', 'textContent', 'tags'], hashOf = (d, cover) => sha(JSON.stringify([KEYS.map(k => d[k] ?? null), cover || null])).toString('hex');

  async function publish({ dry = false } = {}) {
    const posts = []; for (let page = 1; page;) { const r = await ghost.posts(page); posts.push(...r.posts); page = r.meta.pagination.next; }
    const site = await ghost.site(), name = clip(site.title || cfg.host, 500);
    // Pick up records that already exist (an earlier install, another tool) instead of making copies.
    if (!db.kv('adopted')) {
      const pub = (await bsky.blogRecords(PUB)).find(r => r.value.url?.replace(/\/$/, '') === cfg.site);
      if (pub) { const byPath = new Map((await bsky.blogRecords(DOC)).filter(r => r.value.site === pub.uri).map(r => [r.value.path, r]));
        for (const p of posts) { const r = byPath.get(pathOf(p)); if (r) { const d = toDoc(p), same = hashOf(d) === hashOf(r.value) && !!r.value.coverImage === !!p.feature_image?.startsWith(cfg.site + '/content/images/'); db.run('INSERT OR IGNORE INTO docs VALUES(?,?,?,?,?,?)', p.id, parseUri(r.uri).rkey, d.path, r.uri, r.cid, same ? hashOf(d, p.feature_image) : ''); } }
        db.kv('publication', pub.uri); db.kv('pubhash', JSON.stringify([pub.value.name, pub.value.description ?? null])); }
      if (!dry) db.kv('adopted', '1');
    }
    const want = posts.filter(p => !ramble(p) && pathOf(p)).map(p => { const d = toDoc(p); return { p, d, hash: hashOf(d, p.feature_image), old: db.get('SELECT * FROM docs WHERE post_id=?', p.id) }; });
    const todo = want.filter(x => x.old?.hash !== x.hash), ids = new Set(want.map(x => x.p.id)), gone = db.all('SELECT * FROM docs').filter(r => !ids.has(r.post_id));
    if (dry) return { posts: want.length, send: todo.length, remove: gone.length, publication: db.kv('publication') };
    if (gone.length > MAX_REMOVE) throw new Error(`${gone.length} posts vanished at once, so nothing was changed`);
    const { did } = await bsky.blog(), put = (collection, rkey, record) => bsky.asBlog('com.atproto.repo.putRecord', { repo: did, collection, rkey, record });
    const about = JSON.stringify([name, site.description || null]);
    if (!db.kv('publication') || db.kv('pubhash') !== about) {
      const old = db.kv('publication'), prev = old ? (await bsky.record(old)).value : {}, icon = site.icon ? await image(site.icon).catch(() => null) : null;
      const r = await put(PUB, old ? parseUri(old).rkey : stableKey(new Date().toISOString(), cfg.site), { ...prev, $type: PUB, url: cfg.site, name, ...(site.description && { description: clip(site.description, 3000) }), ...(icon && { icon }) });
      db.kv('publication', r.uri); db.kv('pubhash', about); }
    const publication = db.kv('publication');
    for (const { p, d, hash, old } of todo) {
      const rkey = old?.rkey || stableKey(p.published_at, p.id), cover = await image(p.feature_image).catch(() => null);
      const r = await put(DOC, rkey, { ...d, site: publication, ...(old?.hash && { updatedAt: new Date(p.updated_at).toISOString() }), ...(cover && { coverImage: cover }) });
      db.run('INSERT INTO docs VALUES(?,?,?,?,?,?) ON CONFLICT(post_id) DO UPDATE SET path=excluded.path,uri=excluded.uri,cid=excluded.cid,hash=excluded.hash', p.id, rkey, d.path, r.uri, r.cid, hash);
    }
    for (const g of gone) { await bsky.asBlog('com.atproto.repo.deleteRecord', { repo: did, collection: DOC, rkey: g.rkey }); db.run('DELETE FROM docs WHERE post_id=?', g.post_id); }
    if (todo.length || gone.length) log.info(`standard.site: sent ${todo.length}, removed ${gone.length}`);
    if (cfg.tagPosts) for (const { p } of want) { // lets Bluesky recognise the article when anyone shares its link
      const row = db.get('SELECT uri FROM docs WHERE post_id=?', p.id), head = p.codeinjection_head || ''; if (!row || head.includes(row.uri)) continue;
      const clean = head.replace(/\n?<link rel="site\.standard\.(document|publication)"[^>]*>/g, '');
      await ghost.tagPost(p, `${clean}\n<link rel="site.standard.document" href="${row.uri}"><link rel="site.standard.publication" href="${publication}">`.trim());
    }
  }

  async function announce() {
    const since = Number(db.kv('announce_since') ?? (db.kv('announce_since', String(Date.now())), db.kv('announce_since')));
    const { posts } = await ghost.posts(1, undefined, 5);
    for (const p of posts) {
      const at = Date.parse(p.published_at), age = Date.now() - at;
      // New posts only. The short wait leaves time to share it yourself, or to unpublish a mistake.
      if (at < since || age > DAY || age < 10 * MIN || ramble(p) || db.kv('announced:' + p.id) || db.get('SELECT 1 FROM threads WHERE post_id=?', p.id)) continue;
      const pub = pubUri(); let doc = db.get('SELECT uri,cid FROM docs WHERE post_id=?', p.id);
      if (pub && !doc) { const r = (await bsky.blogRecords(DOC)).find(r => r.value.site === pub && r.value.path === pathOf(p)); if (r) doc = r; else if (age < 30 * MIN) continue; }
      const refs = pub && doc ? [doc, await bsky.record(pub)].map(r => ({ $type: 'com.atproto.repo.strongRef', uri: r.uri, cid: r.cid })) : null;
      const d = toDoc(p), thumb = await image(p.feature_image).catch(() => null), key = 'announcing:' + p.id, rkey = db.kv(key) || (db.kv(key, stableKey(new Date().toISOString(), p.id)), db.kv(key));
      const r = await bsky.postAsBlog(rkey, { $type: 'app.bsky.feed.post', text: clip(p.custom_excerpt || plain(p.title), 300), createdAt: new Date().toISOString(), embed: { $type: 'app.bsky.embed.external', external: { uri: p.url, title: d.title, description: d.description || '', ...(thumb && { thumb }), ...(refs && { associatedRefs: refs }) } } });
      db.kv('announced:' + p.id, r.uri); db.run('INSERT OR IGNORE INTO threads(uri,cid,post_id,created,active) VALUES(?,?,?,?,?)', r.uri, r.cid, p.id, Date.now(), Date.now()); log.info('announced ' + p.slug);
    }
  }

  // Blogs you recommend in Ghost (Settings > Recommendations) that readers can subscribe to in the same step.
  let recs = { at: 0, list: [] };
  async function resolve(r) {
    const u = new URL(r.url), path = u.pathname.replace(/\/+$/, '');
    if (u.protocol !== 'https:' || u.port || !/\.[a-z]{2,}$/i.test(u.hostname) || /\.(local|internal|localhost|lan|home)$/i.test(u.hostname)) return;
    const w = await fetchFn(`${u.origin}/.well-known/site.standard.publication${path}`, { signal: AbortSignal.timeout(8000), redirect: 'error' }); if (!w.ok) return;
    const uri = (await w.text()).slice(0, 300).trim(), at = parseUri(uri); if (at?.collection !== PUB || uri === pubUri()) return;
    const v = (await bsky.record(uri))?.value; if (v?.url?.replace(/\/$/, '') !== u.origin + path) return; // the blog and the record must name each other
    return { uri, url: v.url, name: clip(String(v.name || u.hostname), 100), why: clip(String(r.description || r.excerpt || v.description || ''), 160) };
  }
  async function recommended() {
    if (!has('recommend')) return [];
    if (Date.now() - recs.at > 6 * 60 * MIN) { recs.at = Date.now(); try { recs.list = (await Promise.all((await ghost.recommendations()).slice(0, 12).map(r => resolve(r).catch(() => null)))).filter(Boolean).slice(0, 6); } catch (e) { log.warn('recommendations', e.message); } }
    return recs.list;
  }
  return { publish, announce, recommended, pubUri, jobs: [...(has('publish') ? [['publish', 5 * MIN, publish]] : []), ...(has('announce') ? [['announce', MIN, announce]] : [])] };
}
