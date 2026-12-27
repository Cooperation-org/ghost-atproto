import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http';
import { openDb } from '../src/db.js'; import { users as mkUsers } from '../src/users.js'; import { sync as mkSync, toText, toHtml, blocked } from '../src/sync.js';
import { web, safeReturn, validHandle } from '../src/web.js'; import { canWrite } from '../src/oauth.js'; import { clip, newRkey } from '../src/bsky.js';
const ME = 'did:plc:' + 'a'.repeat(24), BOB = 'did:plc:' + 'b'.repeat(24), EVE = 'did:plc:' + 'e'.repeat(24), POST = '1'.repeat(24), T = `at://${ME}/app.bsky.feed.post/3aaa`;
const quiet = { info() {}, warn() {}, error() {} };
function world(over = {}) {
  const cfg = { features: new Set(['comments', 'subscribe', 'recommend', 'share']), root: '', origin: 'https://blog.example.com', site: 'https://blog.example.com', host: 'blog.example.com', blogHandle: 'blog.example.com', askMs: 1000, blogPerHour: 10, memberPerHour: 4, proxyHops: 1, secret: Buffer.alloc(32, 1), ...over };
  const db = openDb(':memory:', cfg.secret); let n = 100; const id = () => (n++).toString(16).padStart(24, '0');
  const members = new Map(), comments = new Map(), sent = [], deleted = [], revoked = []; let replies = [], alive = null;
  const nf = () => { const e = new Error('404'); e.status = 404; throw e; };
  const ghost = { member: async i => members.get(i) ?? null, memberByEmail: async e => [...members.values()].find(m => m.email === e) ?? null,
    addMember: async m => { const x = { ...m, id: id(), can_comment: true }; members.set(x.id, x); return x; }, editMember: async (i, m) => Object.assign(members.get(i), m), signinUrl: async i => `https://blog.example.com/members/?token=${i}&action=signin`,
    recentComments: async () => ({ comments: [...comments.values()].map(({ post_id, ...c }) => ({ ...c, post: { id: post_id } })).sort((a, b) => a.created_at < b.created_at ? 1 : -1), meta: {} }), comment: async i => { if (!comments.has(i)) return null; const { post_id, ...c } = comments.get(i); return c; },
    addComment: async c => { const x = { id: id(), status: 'published', member: members.get(c.member_id), parent_id: null, in_reply_to_id: null, ...c }; comments.set(x.id, x); return x; }, hideComment: async i => { (comments.get(i) ?? nf()).status = 'hidden'; },
    postBySlug: async s => s === 'hello' ? { id: POST, status: 'published' } : null };
  const bsky = { blog: async () => ({ did: ME }), profile: async did => ({ did, handle: did === BOB ? 'bob.test.com' : 'eve.test.com', displayName: 'Bob' }),
    thread: async () => ({ thread: { post: { uri: T }, replies } }), exists: async u => new Set(alive ?? u),
    blogPosts: async () => ({ records: [{ uri: T, cid: 'c', value: { createdAt: new Date().toISOString(), embed: { external: { uri: 'https://blog.example.com/hello/' } } } }, { uri: T + 'x', cid: 'c', value: { createdAt: '', embed: { external: { uri: 'https://evil.com/hello/' } } } }] }),
    postAsBlog: async (rkey, r) => { sent.push(['blog', r]); return { uri: `at://${ME}/app.bsky.feed.post/${rkey}`, cid: 'x' }; }, postAsUser: async (s, rkey, r) => { if (s.fail) { const e = new Error('no'); e.status = s.fail; throw e; } sent.push(['user', r]); return { uri: `at://${BOB}/app.bsky.feed.post/${rkey}`, cid: 'y' }; }, deleteAsBlog: async r => { deleted.push(r); } };
  const oauth = { session: {}, metadata: {}, jwks: {}, starts: [], async start(h, w, s, x) { this.starts.push([h, w, s, x]); return 'https://bsky.social/oauth'; }, async finish() { return this.result; }, async restore() { return this.session; }, async revoke(d) { revoked.push(d); } };
  const users = mkUsers(db, ghost, bsky), s = mkSync({ cfg, db, ghost, bsky, users, oauth, log: quiet });
  const say = async (m, html, o = {}) => ghost.addComment({ post_id: POST, member_id: m.id, html, created_at: new Date(Date.now() + 5).toISOString(), ...o });
  const age = () => db.run("UPDATE links SET at=at-5000 WHERE state='wait'");
  return { cfg, db, ghost, bsky, users, oauth, s, say, age, members, comments, sent, deleted, revoked, setReplies: r => { replies = r; }, setAlive: a => { alive = a; } };
}
const reply = (k, text, did = BOB, more = {}) => ({ post: { uri: `at://${did}/app.bsky.feed.post/${k}`, cid: 'c' + k, author: { did, handle: 'bob.test.com', displayName: 'Bob' }, record: { text, createdAt: '2026-01-01T00:00:00Z' }, ...more }, replies: [] });

test('reader comment waits, then the blog posts it with their name', async () => { const w = world(); await w.s.discover(); const m = await w.ghost.addMember({ name: 'Ann', email: 'a@x.y' });
  await w.say(m, '<p>Hi &amp; bye</p>'); await w.s.collect(); await w.s.push(); assert.equal(w.sent.length, 0); w.age(); await w.s.push(); await w.s.push();
  assert.equal(w.sent.length, 1); assert.equal(w.sent[0][0], 'blog'); assert.equal(w.sent[0][1].text, 'Ann commented: Hi & bye'); assert.equal(w.sent[0][1].reply.root.uri, T); });
test('someone who allowed it posts as themselves, at once', async () => { const w = world(); await w.s.discover(); const u = await w.users.fromDid(BOB); w.db.run('UPDATE users SET can_post=1');
  await w.say({ id: u.member_id }, '<p>mine</p>'); await w.s.collect(); await w.s.push(); assert.deepEqual([w.sent[0][0], w.sent[0][1].text], ['user', 'mine']); });
test('withdrawn permission: asks again, never doubles', async () => { const w = world(); await w.s.discover(); const u = await w.users.fromDid(BOB); w.db.run('UPDATE users SET can_post=1'); w.oauth.session = { fail: 403 };
  await w.say({ id: u.member_id }, '<p>mine</p>'); await w.s.collect(); await w.s.push(); assert.equal(w.sent.length, 0); assert.equal(w.db.get('SELECT can_post c FROM users').c, 0); w.age(); await w.s.push(); await w.s.push(); assert.equal(w.sent.length, 1); assert.equal(w.sent[0][0], 'blog'); });
test('network trouble does not fall back to the blog account', async () => { const w = world(); await w.s.discover(); const u = await w.users.fromDid(BOB); w.db.run('UPDATE users SET can_post=1'); w.oauth.session = { fail: 502 };
  await w.say({ id: u.member_id }, '<p>mine</p>'); await w.s.collect(); w.age(); await w.s.push(); assert.equal(w.sent.length, 0); assert.equal(w.db.get('SELECT can_post c FROM users').c, 1); });
test('replies come in once, threaded, and are not echoed back', async () => { const w = world(); await w.s.discover(); const a = reply('3b', '<script>x</script> hi'); a.replies = [reply('3c', 'second')]; a.replies[0].replies = [reply('3d', 'third')]; w.setReplies([a]);
  const t = w.db.get('SELECT * FROM threads'); await w.s.pullThread(t); await w.s.pullThread(t); await w.s.collect(); w.age(); await w.s.push();
  const c = [...w.comments.values()]; assert.equal(c.length, 3); assert.equal(w.sent.length, 0); assert.ok(!c[0].html.includes('<script>')); assert.equal(c[1].parent_id, c[0].id); assert.equal(c[2].parent_id, c[0].id); assert.equal(c[2].in_reply_to_id, c[1].id); assert.equal(c[0].created_at, '2026-01-01T00:00:00.000Z'); });
test('crash between importing and recording does not echo', async () => { const w = world(); await w.s.discover(); const u = await w.users.fromDid(BOB), r = reply('3b', 'hi'); await w.say({ id: u.member_id }, toHtml(r.post, r.post.uri)); w.setReplies([r]); await w.s.collect(); w.age(); await w.s.push(); await w.s.pullThread(w.db.get('SELECT * FROM threads')); assert.equal(w.sent.length, 0); assert.equal(w.comments.size, 1); });
test('blocked, private and banned authors stay out', async () => { const w = world(); await w.s.discover(); w.setReplies([reply('3b', 'x', BOB, { labels: [{ val: 'spam' }] })]); await w.s.pullThread(w.db.get('SELECT * FROM threads')); assert.equal(w.comments.size, 0);
  assert.ok(blocked({ author: { labels: [{ val: '!no-unauthenticated' }] } })); const u = await w.users.fromDid(BOB); w.members.get(u.member_id).can_comment = false; w.setReplies([reply('3z', 'x')]); await w.s.pullThread(w.db.get('SELECT * FROM threads')); assert.equal(w.comments.size, 0); });
test('deleted on Bluesky is hidden here, only when confirmed', async () => { const w = world(); await w.s.discover(); w.setReplies([reply('3b', 'x')]); const t = w.db.get('SELECT * FROM threads'); await w.s.pullThread(t); w.setReplies([]); await w.s.pullThread(t); const c = [...w.comments.values()][0]; assert.equal(c.status, 'published'); w.setAlive([]); await w.s.pullThread(t); assert.equal(c.status, 'published'); w.setAlive([T]); await w.s.pullThread(t); assert.equal(c.status, 'hidden'); });
test('hidden here removes only the copy the blog posted', async () => { const w = world(); await w.s.discover(); const m = await w.ghost.addMember({ name: 'Ann', email: 'a@x.y' }), c = await w.say(m, '<p>x</p>'); await w.s.collect(); w.age(); await w.s.push(); c.status = 'hidden'; await w.s.tidy(); assert.equal(w.deleted.length, 1); });
test('one reader cannot flood the blog account', async () => { const w = world(); await w.s.discover(); const m = await w.ghost.addMember({ name: 'Ann', email: 'a@x.y' }); for (let i = 0; i < 8; i++) await w.say(m, `<p>${i}</p>`); await w.s.collect(); w.age(); await w.s.push(); assert.equal(w.sent.length, 4); });
test('stored tokens are encrypted and bound to their owner', async () => { const w = world(); await w.db.sessionStore.set(BOB, { token: 'SECRET' }); const v = w.db.get('SELECT v FROM oauth').v; assert.ok(!Buffer.from(v, 'base64').includes('SECRET')); assert.equal((await w.db.sessionStore.get(BOB)).token, 'SECRET'); w.db.run('UPDATE oauth SET did=?', EVE); await assert.rejects(w.db.sessionStore.get(EVE)); });
test('small helpers', () => { assert.equal(safeReturn('/hello/', 'https://b.c'), '/hello/'); for (const x of ['//evil.com', 'https://evil.com', '/\\evil.com', '/ghost/', '/\t/evil.com', null]) assert.equal(safeReturn(x, 'https://b.c'), '/');
  assert.ok(validHandle('a.bsky.social')); for (const x of ['localhost', '127.0.0.1', 'a.internal', 'https://x.com', 'did:web:x']) assert.ok(!validHandle(x)); assert.ok(!canWrite('atproto')); assert.ok(canWrite('atproto transition:generic')); assert.ok(canWrite('atproto repo:app.bsky.feed.post?action=create')); assert.equal([...clip('é'.repeat(400), 300)].length, 300); assert.match(newRkey(), /^[2-7a-z]{13}$/); assert.equal(toText('<p>a&amp;lt;</p><p>b</p>'), 'a&lt;\n\nb'); });

async function serve(w) { const srv = web({ ...w, log: quiet }); await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  const call = (method, path, { body, headers = {} } = {}) => new Promise((ok, no) => { const q = http.request({ port, method, path, headers: { origin: w.cfg.site, 'content-type': 'application/x-www-form-urlencoded', ...headers } }, s => { let b = ''; s.on('data', d => b += d); s.on('end', () => ok({ status: s.statusCode, headers: s.headers, body: b })); }); q.on('error', no); q.end(body); });
  return { call, stop: () => srv.close() }; }
const jar = r => (r.headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ');
test('sign-in: minimal scope first, then permission, tied to one browser', async () => { const w = world(), { call, stop } = await serve(w); try {
  assert.equal((await call('POST', '/bluesky/login', { body: 'handle=bob.test.com', headers: { origin: 'https://evil.com' } })).status, 403);
  let r = await call('POST', '/bluesky/login', { body: 'handle=@Bob.test.com&return=/hello/' }); assert.equal(r.status, 303); assert.equal(w.oauth.starts[0][1], false); const nonce = jar(r); let state = w.oauth.starts[0][2];
  w.oauth.result = { did: BOB, scope: 'atproto', state };
  assert.equal((await call('GET', '/bluesky/callback?code=1')).status, 400, 'another browser is refused');
  r = await call('GET', '/bluesky/callback?code=1', { headers: { cookie: nonce } }); assert.equal(r.status, 303); assert.ok(r.headers.location.startsWith('https://blog.example.com/members/?token=')); const zs = jar(r).split('; ').find(c => c.startsWith('__Secure-zs')); assert.ok(r.headers['set-cookie'].every(c => /HttpOnly; Secure; SameSite=Lax/.test(c)));
  assert.equal(JSON.parse((await call('GET', '/bluesky/me', { headers: { cookie: zs } })).body).canPost, false);
  assert.equal((await call('POST', '/bluesky/post-as-me')).status, 401);
  r = await call('POST', '/bluesky/post-as-me', { headers: { cookie: zs } }); assert.deepEqual(w.oauth.starts[1].slice(0, 2), [BOB, true]); const n2 = jar(r); state = w.oauth.starts[1][2];
  w.oauth.result = { did: EVE, scope: 'atproto transition:generic', state }; assert.equal((await call('GET', '/bluesky/callback', { headers: { cookie: zs + '; ' + n2 } })).status, 400, 'a different account is refused');
  w.oauth.result = { did: BOB, scope: 'atproto transition:generic', state }; assert.equal((await call('GET', '/bluesky/callback', { headers: { cookie: zs + '; ' + n2 } })).status, 200);
  assert.equal(JSON.parse((await call('GET', '/bluesky/me', { headers: { cookie: zs } })).body).canPost, true);
  await call('POST', '/bluesky/login', { body: 'handle=bob.test.com' }); assert.equal(w.oauth.starts[2][1], true, 'second device keeps permission');
  await call('POST', '/bluesky/stop', { headers: { cookie: zs } }); assert.equal(JSON.parse((await call('GET', '/bluesky/me', { headers: { cookie: zs } })).body).canPost, false);
} finally { stop(); } });
test('sign-in attempts are limited per visitor', async () => { const w = world(), { call, stop } = await serve(w); try { let last; for (let i = 0; i < 11; i++) last = await call('POST', '/bluesky/login', { body: 'handle=bob.test.com', headers: { 'x-forwarded-for': `9.9.9.${i}, 1.2.3.4` } }); assert.equal(last.status, 429); } finally { stop(); } });
test('a thread is found from a plain-text address too', async () => { const w = world(); w.bsky.blogPosts = async () => ({ records: [{ uri: T, cid: 'c', value: { createdAt: '', text: 'read https://blog.example.com/hello/\nnow' } }] }); await w.s.discover(); assert.equal(w.db.get('SELECT count(*) n FROM threads').n, 1); });
test('sign-in without a handle: Bluesky asks who, and "post as me" is kept', async () => { const w = world(), { call, stop } = await serve(w); try {
  let r = await call('POST', '/bluesky/login', { body: 'handle=&return=/hello/' }); assert.equal(r.status, 303); assert.deepEqual(w.oauth.starts[0].slice(0, 2), ['https://bsky.social', false]);
  w.oauth.result = { did: BOB, scope: 'atproto', state: w.oauth.starts[0][2] }; r = await call('GET', '/bluesky/callback', { headers: { cookie: jar(r) } }); assert.equal(new URL(r.headers.location).searchParams.get('r'), 'https://blog.example.com/hello/');
  w.db.run('UPDATE users SET can_post=1'); r = await call('POST', '/bluesky/login', { body: 'return=/hello/&comments=1' }); w.oauth.result = { did: BOB, scope: 'atproto', state: w.oauth.starts[1][2] };
  r = await call('GET', '/bluesky/callback', { headers: { cookie: jar(r) } }); assert.equal(r.headers.location, 'https://bsky.social/oauth'); assert.deepEqual(w.oauth.starts[2].slice(0, 2), [BOB, 'keep']); assert.equal(w.db.get('SELECT can_post c FROM users').c, 1);
  w.oauth.result = { did: BOB, scope: 'atproto transition:generic', state: w.oauth.starts[2][2] }; r = await call('GET', '/bluesky/callback', { headers: { cookie: jar(r) } }); assert.ok(new URL(r.headers.location).searchParams.get('r').endsWith('/hello/#ghost-comments')); assert.equal(w.db.get('SELECT can_post c FROM users').c, 1);
} finally { stop(); } });
