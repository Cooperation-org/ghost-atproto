import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { canWrite, canSubscribe, SUBSCRIBE, FOLLOW } from './oauth.js';

const SCRIPT = readFileSync(new URL('../public/comments.js', import.meta.url));
const YEAR = 365 * 864e5;
const cleanHandle = v => { const h = (v || '').replace(/[\p{Cc}\p{Cf}\s]/gu, '').replace(/^@/, '').toLowerCase(); return h.includes('.') ? h : h + '.bsky.social'; };
export const validHandle = h => /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/.test(h) && !/\.(local|localhost|internal|invalid|test|example|arpa|onion|alt)$/.test(h);
// Always a path inside this blog.
export const safeReturn = (p, site) => { const { origin, pathname } = new URL(site), root = pathname.replace(/\/+$/, ''), home = root + '/'; try { if (typeof p !== 'string' || !/^\/(?![/\\])/.test(p) || p.length > 500) return home; const u = new URL(p, origin); return u.origin === origin && u.pathname.startsWith(home) && !/^\/(ghost|members|bluesky)(\/|$)/.test(u.pathname.slice(root.length)) ? u.pathname + u.search : home; } catch { return home; } };
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function web({ cfg, db, ghost, bsky, users, oauth, pub = { pubUri: () => '', recommended: async () => [] }, log = console, kick = () => {} }) {
  const hits = new Map(); let sweep = 0;
  function limited(k, max, ms) { const t = Date.now(); if (t > sweep) { sweep = t + 6e4; for (const [i, h] of hits) if (h.end < t) hits.delete(i); }
    let h = hits.get(k); if (!h || h.end < t) { if (hits.size > 20000) return true; hits.set(k, h = { n: 0, end: t + ms }); } return ++h.n > max; }
  const ipOf = q => { const x = String(q.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean); return x.at(-cfg.proxyHops) || x[0] || q.socket.remoteAddress; };
  const cookies = q => Object.fromEntries((q.headers.cookie || '').split(';').map(c => c.trim().split(/=(.*)/s)).filter(c => c[1] !== undefined).map(c => [c[0], c[1]]));
  // __Secure- needs https; the path keeps these cookies away from Ghost
  const cookie = (n, v, ms) => `__Secure-${n}=${v}; Path=${cfg.root}/bluesky/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(ms / 1000)}`;
  const send = (s, code, body, type = 'text/html; charset=utf-8', h = {}) => { s.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'", ...h }); s.end(body); };
  const go = (s, to, set = []) => send(s, 303, '', 'text/plain', { Location: to, 'Set-Cookie': set });
  const page = (s, code, msg, set = []) => send(s, code, `<!doctype html><meta name=viewport content="width=device-width"><title>Bluesky</title><body style="font:17px/1.5 sans-serif;max-width:26em;margin:4em auto;padding:0 1em">${msg}`, undefined, { 'Set-Cookie': set });
  const js = (s, o) => send(s, 200, JSON.stringify(o), 'application/json');
  const form = q => new Promise((ok, no) => { let b = ''; q.on('data', d => { b += d; if (b.length > 4096) { no(new Error('too large')); q.destroy(); } }); q.on('end', () => ok(new URLSearchParams(b))); q.on('error', no); });
  const me = q => { const did = db.web(cookies(q)['__Secure-zs']); return did && db.get('SELECT * FROM users WHERE did=?', did); };

  const has = f => cfg.features.has(f), canSub = () => has('subscribe') && !!pub.pubUri();
  async function begin(q, s, handle, upgrade, ret, sub) {
    // Someone who already posts as themselves keeps that when signing in on another device.
    const write = upgrade || !!db.get('SELECT can_post FROM users WHERE handle=?', handle)?.can_post;
    const nonce = randomBytes(24).toString('base64url');
    const url = await oauth.start(handle, write, JSON.stringify({ n: nonce, r: ret, w: upgrade === true, s: sub }), sub ? [SUBSCRIBE, ...(sub.f ? [FOLLOW] : [])] : []);
    if (new URL(url).protocol !== 'https:') throw new Error('unsafe authorization address');
    go(s, url, [cookie('zn', nonce, 6e5)]);
  }
  async function callback(q, s, url) {
    const drop = cookie('zn', '', 0); let r;
    try { r = await oauth.finish(url.searchParams); } catch (e) { log.warn('callback', e.message); return page(s, 400, `<p>Bluesky sign-in was cancelled or did not finish. You can close this window, or <a href="${cfg.root}/">return to the blog</a>.`, [drop]); }
    let st = {}; try { st = JSON.parse(r.state); } catch {}
    // The person finishing must be the person who started, in the same browser.
    if (!same(st.n, cookies(q)['__Secure-zn'])) { await oauth.revoke(r.did); return page(s, 400, '<p>This sign-in was started in another browser. Please try again from the blog.', [drop]); }
    const write = canWrite(r.scope);
    if (st.w) {
      const cur = me(q);
      if (cur?.did !== r.did) { if (!db.get('SELECT can_post FROM users WHERE did=?', r.did)?.can_post) await oauth.revoke(r.did); return page(s, 400, '<p>That is a different Bluesky account from the one you signed in with here. Nothing was changed.', [drop]); }
      if (!write) await oauth.revoke(r.did);
      db.run('UPDATE users SET can_post=? WHERE did=?', write ? 1 : 0, r.did); kick();
      return page(s, 200, write ? `<p>Done. Your comments now post to Bluesky as <b>@${cur.handle}</b>.<p>You can close this window and finish your comment.` : '<p>Bluesky did not give permission to post, so nothing changed. You can close this window.', [drop]);
    }
    let subbed = false;
    if (st.s) {
      if (!canSubscribe(r.scope)) { if (!write) await oauth.revoke(r.did); return page(s, 200, '<p>Bluesky did not give permission, so nothing changed.', [drop]); }
      try { await bsky.setSubscriptions(r.session, st.s.p, !st.s.u); } catch (e) { if (!write) await oauth.revoke(r.did); throw e; }
      if (st.s.f && !st.s.u) await bsky.follow(r.session, (await bsky.blog()).did).catch(e => log.warn('follow', e.message));
      if (st.s.u) { if (!write) { await oauth.revoke(r.did); db.run('UPDATE users SET can_post=0 WHERE did=?', r.did); } return page(s, 200, `<p>You are unsubscribed. <a href="${esc(cfg.origin + safeReturn(st.r, cfg.site))}">Back to the blog</a>`, [drop]); }
      subbed = true;
    }
    const u = await users.fromDid(r.did);
    // Identity is all we needed: keep no access unless they already chose to post as themselves.
    if (!write) { await oauth.revoke(r.did); }
    db.run('UPDATE users SET can_post=? WHERE did=?', write ? 1 : 0, r.did);
    const link = new URL(await ghost.signinUrl(u.member_id));
    if (link.origin !== cfg.origin) throw new Error('unexpected sign-in address');
    link.searchParams.set('r', cfg.origin + safeReturn(st.r, cfg.site) + (subbed ? '' : '#ghost-comments'));
    db.endWeb(cookies(q)['__Secure-zs']);
    const set = [drop, cookie('zs', db.newWeb(r.did, YEAR / 2), YEAR / 2)];
    if (subbed) { const tell = 'https://bsky.app/intent/compose?text=' + encodeURIComponent(`I just subscribed to ${cfg.clientName}: ${cfg.site}/`);
      return page(s, 200, `<h1 style="font-size:1.4em">You are subscribed</h1><p>The blog is on your subscription list, and any app that reads standard.site can show it.<p><a href="${esc(tell)}">Tell your followers on Bluesky</a><p><a href="${esc(link.href)}">Continue reading</a>`, set); }
    go(s, link.href, set);
  }

  async function handle(q, s) {
    const url = new URL(q.url, cfg.origin), path = url.pathname.startsWith(cfg.root + '/') ? url.pathname.slice(cfg.root.length) : '', get = q.method === 'GET' || q.method === 'HEAD';
    if (get && path === '/bluesky/client-metadata.json') return send(s, 200, JSON.stringify(oauth.metadata), 'application/json', { 'Cache-Control': 'public, max-age=600' });
    if (get && path === '/bluesky/jwks.json') return send(s, 200, JSON.stringify(oauth.jwks), 'application/json', { 'Cache-Control': 'public, max-age=600' });
    if (get && path === '/bluesky/comments.js') return send(s, 200, SCRIPT, 'text/javascript; charset=utf-8', { 'Cache-Control': 'public, max-age=300' });
    if (get && path === '/bluesky/publication') return pub.pubUri() ? send(s, 200, pub.pubUri(), 'text/plain') : send(s, 404, 'Not found', 'text/plain');
    if (get && path === '/bluesky/health') return send(s, 200, 'ok', 'text/plain');
    if (limited('a' + ipOf(q), 120, 6e4)) return send(s, 429, 'Too many requests', 'text/plain');
    if (get && path === '/bluesky/callback') return callback(q, s, url);
    if (get && path === '/bluesky/subscribe' && canSub()) {
      const u = me(q), ret = safeReturn(url.searchParams.get('return'), cfg.site), un = url.searchParams.has('stop'), list = un ? [] : await pub.recommended(), box = 'style="display:block;margin:.6em 0"';
      return send(s, 200, `<!doctype html><meta name=viewport content="width=device-width"><title>Subscribe</title><body style="font:17px/1.5 sans-serif;max-width:28em;margin:3em auto;padding:0 1em"><h1 style="font-size:1.4em">${un ? 'Unsubscribe from' : 'Subscribe to'} ${esc(cfg.clientName)}</h1><form method=post action="${cfg.root}/bluesky/subscribe"><input type=hidden name=return value="${esc(ret)}">${un ? '<input type=hidden name=stop value=1>' : ''}`
        + (u ? `<p>As <b>@${esc(u.handle)}</b>` : `<label>Your Bluesky handle<br><input name=handle required placeholder="yourname.bsky.social" autocapitalize=none spellcheck=false style="font:inherit;padding:6px 9px;width:100%;box-sizing:border-box"></label>`)
        + (un ? '' : `<label ${box}><input type=checkbox name=follow value=1 checked> Follow @${esc(cfg.blogHandle)} on Bluesky, so new posts reach your feed</label>`)
        + (list.length ? `<p style="margin-bottom:0">${esc(cfg.clientName)} also recommends:</p>` + list.map((r, i) => `<label ${box}><input type=checkbox name=also value="${i}"> <b>${esc(r.name)}</b> ${esc(r.why)}</label>`).join('') : '')
        + `<p><button style="font:inherit;padding:8px 16px">${un ? 'Unsubscribe' : 'Subscribe with Bluesky'}</button><p style="font-size:.85em;color:#555">Bluesky will ask you to allow this. The access is used once for this and given back.${un ? '' : ` <a href="?stop&amp;return=${esc(encodeURIComponent(ret))}">Unsubscribe</a>`}</form>`, undefined, { 'Referrer-Policy': 'same-origin' });
    }
    if (get && path === '/bluesky/me') {
      const u = me(q), id = url.searchParams.get('post') || '', t = /^[0-9a-f]{24}$/.test(id) && db.get('SELECT uri FROM threads WHERE post_id=? ORDER BY created DESC LIMIT 1', id);
      return js(s, { blog: cfg.blogHandle, comments: has('comments'), subscribe: canSub(), share: has('share'), thread: t ? t.uri.replace(/^at:\/\/([^/]+)\/[^/]+\//, 'https://bsky.app/profile/$1/post/') : null, ...(u && { handle: u.handle, email: u.email, canPost: !!u.can_post }) });
    }
    if (q.method === 'POST') {
      // Browsers always send Origin on a POST, so another site can't press these buttons for a reader.
      if (q.headers.origin !== cfg.origin) return send(s, 403, 'Forbidden', 'text/plain');
      if (path === '/bluesky/login' || path === '/bluesky/post-as-me') {
        if (limited('l' + ipOf(q), 10, 6e5) || limited('all', 300, 6e5)) return page(s, 429, '<p>Too many sign-in attempts. Please wait a few minutes.');
        const f = await form(q); let handle, write = path.endsWith('me');
        if (write) { const u = me(q); if (!u) return page(s, 401, '<p>Please sign in with Bluesky first.'); handle = u.did; }
        else {
          handle = cleanHandle(f.get('handle'));
          if (!validHandle(handle)) return page(s, 400, '<p>That does not look like a Bluesky handle. It should be like <b>name.bsky.social</b>. Go back and try again.');
          write = false;
        }
        try { return await begin(q, s, handle, write, safeReturn(f.get('return'), cfg.site)); }
        catch (e) { log.warn('login', e.message); return page(s, 400, '<p>Bluesky could not find that handle or did not answer. Go back and check the spelling.'); }
      }
      if (path === '/bluesky/subscribe' && canSub()) {
        if (limited('l' + ipOf(q), 10, 6e5) || limited('all', 300, 6e5)) return page(s, 429, '<p>Too many attempts. Please wait a few minutes.');
        const f = await form(q), u = me(q), handle = u ? u.did : cleanHandle(f.get('handle')), un = f.has('stop'), list = un ? [] : await pub.recommended();
        if (!u && !validHandle(handle)) return page(s, 400, '<p>That does not look like a Bluesky handle. It should be like <b>name.bsky.social</b>. Go back and try again.');
        const pubs = [pub.pubUri(), ...f.getAll('also').map(i => /^\d$/.test(i) && list[i]?.uri).filter(Boolean)];
        try { return await begin(q, s, handle, !!u?.can_post && 'keep', safeReturn(f.get('return'), cfg.site), { p: [...new Set(pubs)], f: f.has('follow') && !un, u: un }); }
        catch (e) { log.warn('subscribe', e.message); return page(s, 400, '<p>Bluesky could not find that handle, or its server does not support subscriptions yet.'); }
      }
      if (path === '/bluesky/stop') { const u = me(q); if (u) { db.run('UPDATE users SET can_post=0 WHERE did=?', u.did); await oauth.revoke(u.did); } return js(s, { ok: true }); }
      if (path === '/bluesky/forget') { db.endWeb(cookies(q)['__Secure-zs']); return send(s, 200, '{}', 'application/json', { 'Set-Cookie': cookie('zs', '', 0) }); }
    }
    return send(s, 404, 'Not found', 'text/plain');
  }
  const server = http.createServer((q, s) => handle(q, s).catch(e => { log.error('web', e.message); if (!s.headersSent) page(s, 500, '<p>Something went wrong. Please try again.'); else s.destroy(); }));
  server.requestTimeout = 15000; server.headersTimeout = 10000; server.maxConnections = 200;
  return server;
}
