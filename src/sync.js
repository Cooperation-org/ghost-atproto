import { clip, newRkey, parseUri } from './bsky.js';

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// Never republish: flagged posts, and people who asked not to be shown to logged-out visitors.
const NO = new Set(['!hide', '!takedown', '!suspend', '!warn', '!no-unauthenticated', 'spam', 'porn', 'sexual', 'nudity', 'graphic-media', 'gore']);
export const blocked = p => [...(p.labels || []), ...(p.author?.labels || [])].some(l => !l.neg && NO.has(l.val));
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const toHtml = (post, uri) => {
  const text = (post.record?.text || '').slice(0, 3000).trim() || '[no text, see Bluesky]', { did, rkey } = parseUri(uri);
  return text.split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('') + `<p><a href="https://bsky.app/profile/${did}/post/${rkey}">View on Bluesky</a></p>`;
};
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'", nbsp: ' ' };
export const toText = h => (h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|blockquote)>/gi, '\n\n').replace(/<[^>]*>/g, '')
  .replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/g, (_, e) => ENT[e]).replace(/\n{3,}/g, '\n\n').trim();

export function sync({ cfg, db, ghost, bsky, users, oauth, extra = [], log = console }) {
  const since = Number(db.kv('since') ?? (db.kv('since', String(Date.now())), db.kv('since')));
  const slugs = new Map();

  // 1. A blog post's thread is any post by the blog's account that links to it.
  function linksIn(rec) {
    const out = [rec.embed?.external?.uri, rec.embed?.media?.external?.uri, ...((rec.text || '').match(/https:\/\/[^\s<>"')]+/g) || [])];
    for (const f of rec.facets || []) for (const x of f.features || []) out.push(x.uri);
    return out.filter(Boolean).flatMap(u => { try { const x = new URL(u); const p = x.host === cfg.host && x.pathname.startsWith(cfg.root + '/') ? x.pathname.slice(cfg.root.length) : ''; return /^\/[^/]+\/?$/.test(p) ? [decodeURIComponent(p.replace(/\//g, ''))] : []; } catch { return []; } });
  }
  async function discover() {
    const full = !db.kv('scanned'); let cursor;
    for (let n = 0; n < (full ? 200 : 1); n++) {
      const page = await bsky.blogPosts(cursor);
      for (const r of page.records) {
        if (r.value.reply || db.get('SELECT 1 FROM threads WHERE uri=?', r.uri)) continue;
        for (const slug of new Set(linksIn(r.value))) {
          if (!slugs.has(slug) || !full) slugs.set(slug, await ghost.postBySlug(slug));
          const p = slugs.get(slug);
          if (p?.status === 'published') { db.run('INSERT OR IGNORE INTO threads(uri,cid,post_id,created,active) VALUES(?,?,?,?,?)', r.uri, r.cid, p.id, Date.parse(r.value.createdAt) || Date.now(), Date.now()); break; }
        }
      }
      cursor = page.cursor; if (!cursor || !page.records.length) break;
    }
    db.kv('scanned', '1');
  }

  // 2. Bluesky replies become blog comments.
  async function pullThread(t) {
    const { thread, threadgate } = await bsky.thread(t.uri), hidden = new Set(threadgate?.record?.hiddenReplies || []);
    if (!thread?.post) return;
    const seen = new Set(); let added = 0;
    async function walk(replies, top, direct) {
      for (const r of [...(replies || [])].sort((a, b) => (a.post?.record?.createdAt || '') < (b.post?.record?.createdAt || '') ? -1 : 1)) {
        const uri = r.post?.uri; if (!uri || !parseUri(uri)) continue; seen.add(uri);
        let l = db.get('SELECT * FROM links WHERE uri=?', uri);
        if (!l) {
          if (hidden.has(uri) || blocked(r.post) || db.get('SELECT 1 FROM skipped WHERE uri=?', uri)) continue;
          if (added >= 50) return;
          const u = await users.ensure(r.post.author);
          if (u.banned) { db.run('INSERT OR IGNORE INTO skipped VALUES(?)', uri); continue; }
          const at = Date.parse(r.post.record.createdAt), body = { post_id: t.post_id, member_id: u.member_id, html: toHtml(r.post, uri), created_at: new Date(at <= Date.now() ? at : Date.now()).toISOString() };
          if (top) { body.parent_id = top; if (direct !== top) body.in_reply_to_id = direct; }
          let c; try { c = await ghost.addComment(body); } catch (e) {
            if (e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) { db.run('INSERT OR IGNORE INTO skipped VALUES(?)', uri); log.warn('reply not imported', e.message); continue; } throw e; }
          db.run('INSERT INTO links(comment_id,uri,cid,thread,top_id,dir,by_did,member_id,state,at) VALUES(?,?,?,?,?,?,?,?,?,?)', c.id, uri, r.post.cid, t.uri, top || c.id, 'in', u.did, u.member_id, 'done', Date.now());
          l = { comment_id: c.id, top_id: top || c.id }; added++;
        }
        await walk(r.replies, l.top_id, l.comment_id);
      }
    }
    await walk(thread.replies, null, null);
    if (added) db.run('UPDATE threads SET active=? WHERE uri=?', Date.now(), t.uri);
    // Deleted on Bluesky: hide it here too. Confirm with a second lookup, so a partial answer hides nothing.
    const gone = db.all("SELECT * FROM links WHERE thread=? AND dir='in' AND state='done'", t.uri).filter(l => !seen.has(l.uri)).slice(0, 24);
    if (gone.length) {
      const have = await bsky.exists([t.uri, ...gone.map(l => l.uri)]);
      if (have.has(t.uri)) for (const l of gone) if (!have.has(l.uri)) { await ghost.hideComment(l.comment_id).catch(e => { if (e.status !== 404) throw e; }); db.run("UPDATE links SET state='gone' WHERE comment_id=?", l.comment_id); }
    }
  }
  async function pull() {
    const now = Date.now();
    for (const t of db.all('SELECT * FROM threads ORDER BY polled')) {
      const age = now - Math.max(t.created, t.active);
      if (now - t.polled < (age < 14 * DAY ? 2 * MIN : HOUR)) continue;
      db.run('UPDATE threads SET polled=? WHERE uri=?', now, t.uri);
      await pullThread(t).catch(e => log.error('thread', t.uri, e.message));
    }
  }

  // 3. New blog comments go to Bluesky.
  async function collect() {
    for (let page = 1; page <= 10; page++) {
      const { comments, meta } = await ghost.recentComments(page); let old = false;
      for (const c of comments) {
        const at = Date.parse(c.created_at); if (at < Math.max(since, Date.now() - DAY)) { old = true; continue; }
        if (c.status !== 'published' || !c.member || !c.post || db.get('SELECT 1 FROM links WHERE comment_id=?', c.id)) continue;
        const u = db.get('SELECT * FROM users WHERE member_id=?', c.member.id);
        // A reply we imported just before a crash: reconnect it instead of echoing it back.
        const m = u && /href="https:\/\/bsky\.app\/profile\/(did:[^"/]+)\/post\/([a-z0-9]+)"[^>]*>View on Bluesky<\/a><\/p>$/.exec(c.html);
        if (m && m[1] === u.did) { const uri = `at://${m[1]}/app.bsky.feed.post/${m[2]}`; if (!db.get('SELECT 1 FROM links WHERE uri=?', uri)) { db.run("INSERT INTO links(comment_id,uri,top_id,dir,by_did,member_id,state,at) VALUES(?,?,?,'in',?,?,'done',?)", c.id, uri, c.parent_id || c.id, u.did, c.member.id, Date.now()); continue; } }
        db.run("INSERT INTO links(comment_id,post_id,top_id,dir,by_did,member_id,state,rkey,at) VALUES(?,?,?,'out',?,?,'wait',?,?)", c.id, c.post?.id ?? null, c.parent_id || c.id, u?.did ?? null, c.member.id, newRkey(), at);
      }
      if (old || !meta?.pagination?.next) break;
    }
  }
  async function push() {
    const now = Date.now(), me = (await bsky.blog()).did;
    for (const l of db.all("SELECT * FROM links WHERE dir='out' AND state='wait' AND next<=? ORDER BY at", now)) try {
      const u = l.by_did && db.get('SELECT * FROM users WHERE did=?', l.by_did);
      const asUser = !!u?.can_post, own = l.by_did === me;
      if (!asUser && !own && now - l.at < cfg.askMs) continue; // still time to choose "post as me"
      const c = await ghost.comment(l.comment_id);
      if (!c || c.status !== 'published') { db.run("UPDATE links SET state='dropped' WHERE comment_id=?", l.comment_id); continue; }
      const up = c.in_reply_to_id || c.parent_id, parent = up && db.get('SELECT * FROM links WHERE comment_id=?', up);
      if (parent?.dir === 'out' && parent.state === 'wait') continue; // keep the conversation in order
      const t = (parent?.uri && parent.cid && db.get('SELECT * FROM threads WHERE uri=?', parent.thread)) || db.get('SELECT * FROM threads WHERE post_id=? ORDER BY created DESC LIMIT 1', l.post_id);
      if (!t) { db.run("UPDATE links SET state='nothread' WHERE comment_id=?", l.comment_id); continue; }
      const text = toText(c.html); if (!text) { db.run("UPDATE links SET state='dropped' WHERE comment_id=?", l.comment_id); continue; }
      const root = { uri: t.uri, cid: t.cid }, reply = { root, parent: parent?.uri && parent.cid && parent.thread === t.uri ? { uri: parent.uri, cid: parent.cid } : root };
      const rec = s => ({ $type: 'app.bsky.feed.post', text: clip(s, 300), createdAt: new Date().toISOString(), reply });
      let r, by = 'blog';
      if (asUser) {
        let session; try { session = await oauth.restore(l.by_did); } catch (e) { log.warn('session', e.message); if (!/invalid|revoked|expired|deleted|not found|refresh/i.test(`${e.name} ${e.message}`)) throw e; }
        try { if (session) { r = await bsky.postAsUser(session, l.rkey, rec(text)); by = 'user'; } }
        catch (e) { if (e.status !== 401 && e.status !== 403) throw e; log.warn('no longer allowed to post as user'); }
        if (!r) { // access withdrawn: ask them again rather than silently speaking for them
          db.run('UPDATE users SET can_post=0 WHERE did=?', l.by_did); await db.sessionStore.del(l.by_did);
          db.run('UPDATE links SET at=? WHERE comment_id=?', now, l.comment_id); continue;
        }
      } else {
        const n = w => db.get(`SELECT count(*) n FROM links WHERE dir='out' AND state='done' AND tries>=0 AND next=-1 AND at>? ${w}`, now - HOUR).n;
        if (!own && (n('') >= cfg.blogPerHour || n(`AND member_id='${l.member_id.replace(/\W/g, '')}'`) >= cfg.memberPerHour)) continue; // slow a flood down
        const name = clip((c.member?.name || u?.name || 'A reader').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim(), 80);
        r = await bsky.postAsBlog(l.rkey, rec(own ? text : `${name} commented: ${text}`));
      }
      // next=-1 marks a post the blog's account made, which we may also remove
      db.run("UPDATE links SET uri=?,cid=?,thread=?,state='done',next=?,at=? WHERE comment_id=?", r.uri, r.cid, t.uri, by === 'blog' ? -1 : 0, now, l.comment_id);
      db.run('UPDATE threads SET active=? WHERE uri=?', now, t.uri); log.info(`comment ${l.comment_id} sent as ${by}`);
    } catch (e) {
      const tries = l.tries + 1; log.error('comment', l.comment_id, e.message);
      db.run('UPDATE links SET tries=?,next=?,state=? WHERE comment_id=?', tries, now + MIN * 2 ** tries, tries >= 8 ? 'failed' : 'wait', l.comment_id);
    }
  }
  // 4. Removed or hidden here: remove the copy the blog's account posted.
  async function tidy() {
    for (const l of db.all("SELECT * FROM links WHERE dir='out' AND state='done' AND next=-1 AND at>?", Date.now() - 7 * DAY)) {
      const c = await ghost.comment(l.comment_id);
      if (!c || c.status !== 'published') { await bsky.deleteAsBlog(l.rkey); db.run("UPDATE links SET state='gone' WHERE comment_id=?", l.comment_id); }
    }
  }
  const due = {}; const every = async (k, ms, fn) => { if (Date.now() - (due[k] || 0) < ms) return; due[k] = Date.now(); await fn(); };
  let running;
  const tick = () => running ||= (async () => {
    for (const [k, ms, fn] of [['discover', 2 * MIN, discover], ['collect', 0, collect], ['push', 0, push], ['pull', 0, pull], ['tidy', 5 * MIN, tidy]].filter(() => cfg.features.has('comments')).concat(extra))
      try { await every(k, ms, fn); } catch (e) { log.error(k, e.message); }
  })().finally(() => { running = null; });
  return { tick, discover, collect, push, pull, pullThread, tidy };
}
