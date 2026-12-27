import { json, HttpError } from './http.js';
import { randomInt } from 'node:crypto';

const APP = 'https://public.api.bsky.app/xrpc/', POST = 'app.bsky.feed.post';
const B32 = '234567abcdefghijklmnopqrstuvwxyz';
export const newRkey = (ms = Date.now()) => { let n = (BigInt(ms) * 1000n << 10n) | BigInt(randomInt(1024)), s = ''; for (let i = 0; i < 13; i++) { s = B32[Number(n & 31n)] + s; n >>= 5n; } return s; };
export const parseUri = u => { const m = /^at:\/\/(did:[a-z]+:[\w.:%-]+)\/([\w.]+)\/([\w.~:-]+)$/.exec(u); return m && { did: m[1], collection: m[2], rkey: m[3] }; };
const seg = new Intl.Segmenter('en', { granularity: 'grapheme' });
export const clip = (s, n) => { const g = [...seg.segment(s)]; return g.length <= n ? s : g.slice(0, n - 1).map(x => x.segment).join('').trimEnd() + '…'; };

export function bsky(cfg, fetchFn) {
  const pub = (m, p) => json(APP + m + '?' + new URLSearchParams(p), {}, fetchFn);
  let me, auth;
  async function blog() {
    if (me) return me;
    const { did } = await pub('com.atproto.identity.resolveHandle', { handle: cfg.blogHandle });
    const doc = await json(did.startsWith('did:web:') ? `https://${did.slice(8)}/.well-known/did.json` : `https://plc.directory/${did}`, {}, fetchFn);
    const pds = doc.service.find(s => s.id.endsWith('#atproto_pds')).serviceEndpoint;
    return me = { did, pds };
  }
  async function asBlog(method, body, type = 'application/json') {
    const { did, pds } = await blog();
    for (let again = false; ; again = true) {
      auth ||= (await json(pds + '/xrpc/com.atproto.server.createSession', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: did, password: cfg.blogPassword }) }, fetchFn)).accessJwt;
      try { return await json(pds + '/xrpc/' + method, { method: 'POST', headers: { 'Content-Type': type, Authorization: 'Bearer ' + auth }, body: type === 'application/json' ? JSON.stringify(body) : body }, fetchFn); }
      catch (e) { if (again || !(e.status === 401 || e.code === 'ExpiredToken')) throw e; auth = null; }
    }
  }
  const recPath = (did, rkey) => '/xrpc/com.atproto.repo.getRecord?' + new URLSearchParams({ repo: did, collection: POST, rkey });
  const denied = e => e.status === 401 || e.status === 403;
  const asUser = async (session, method, body) => { const r = await session.fetchHandler('/xrpc/' + method, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new HttpError(r.status, d.error, `${r.status} ${method}: ${d.message || ''}`.slice(0, 200)); return d; };
  const pdsOf = async did => { const doc = await json(did.startsWith('did:web:') ? `https://${did.slice(8)}/.well-known/did.json` : `https://plc.directory/${did}`, {}, fetchFn); return doc.service.find(s => s.id.endsWith('#atproto_pds')).serviceEndpoint; };
  return {
    blog, asBlog,
    async record(uri) { const u = parseUri(uri); if (!u) return null; const pds = await pdsOf(u.did); if (!pds.startsWith('https://')) return null; return json(`${pds}/xrpc/com.atproto.repo.getRecord?` + new URLSearchParams({ repo: u.did, collection: u.collection, rkey: u.rkey }), {}, fetchFn); },
    async blogRecords(collection) { const { did, pds } = await blog(), out = []; let cursor; do { const r = await json(`${pds}/xrpc/com.atproto.repo.listRecords?` + new URLSearchParams({ repo: did, collection, limit: '100', ...(cursor && { cursor }) }), {}, fetchFn); out.push(...r.records); cursor = r.records.length ? r.cursor : null; } while (cursor); return out; },
    upload: async (bytes, type) => (await asBlog('com.atproto.repo.uploadBlob', bytes, type)).blob,
    // A reader's own list of subscriptions: add or remove, never twice.
    async setSubscriptions(session, pubs, on) {
      const did = session.did ?? session.sub, C = 'site.standard.graph.subscription', have = new Map(); let cursor;
      do { const r = await session.fetchHandler('/xrpc/com.atproto.repo.listRecords?' + new URLSearchParams({ repo: did, collection: C, limit: '100', ...(cursor && { cursor }) }), { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('could not read subscriptions'); const d = await r.json(); for (const x of d.records) have.set(x.value.publication, [...(have.get(x.value.publication) || []), x.uri.split('/').pop()]); cursor = d.records.length ? d.cursor : null; } while (cursor);
      for (const p of pubs) if (on && !have.has(p)) await asUser(session, 'com.atproto.repo.createRecord', { repo: did, collection: C, record: { $type: C, publication: p, createdAt: new Date().toISOString() } });
        else if (!on) for (const rkey of have.get(p) || []) await asUser(session, 'com.atproto.repo.deleteRecord', { repo: did, collection: C, rkey });
    },
    async follow(session, subject) { const did = session.did ?? session.sub; if (did === subject) return; const r = await pub('app.bsky.graph.getRelationships', { actor: did, others: subject }); if (r.relationships?.[0]?.following) return;
      await asUser(session, 'com.atproto.repo.createRecord', { repo: did, collection: 'app.bsky.graph.follow', record: { $type: 'app.bsky.graph.follow', subject, createdAt: new Date().toISOString() } }); },
    profile: did => pub('app.bsky.actor.getProfile', { actor: did }),
    thread: uri => pub('app.bsky.feed.getPostThread', { uri, depth: '20', parentHeight: '0' }),
    exists: async uris => new Set((await json(APP + 'app.bsky.feed.getPosts?' + uris.map(u => 'uris=' + encodeURIComponent(u)).join('&'), {}, fetchFn)).posts.map(p => p.uri)),
    async blogPosts(cursor) { const { did, pds } = await blog(); return json(`${pds}/xrpc/com.atproto.repo.listRecords?` + new URLSearchParams({ repo: did, collection: POST, limit: '100', ...(cursor && { cursor }) }), {}, fetchFn); },
    // The record key is chosen beforehand and saved, so a retry after a crash can't post twice.
    async postAsBlog(rkey, record) { const { did } = await blog();
      try { return await asBlog('com.atproto.repo.createRecord', { repo: did, collection: POST, rkey, record }); } catch (e) { const f = denied(e) ? null : await json((await blog()).pds + recPath(did, rkey), {}, fetchFn).catch(() => null); if (f?.cid) return { uri: f.uri, cid: f.cid }; throw e; } },
    async postAsUser(session, rkey, record) {
      const did = session.did ?? session.sub;
      const f = await session.fetchHandler(recPath(did, rkey), { signal: AbortSignal.timeout(20000) }); // already sent by an earlier try?
      if (f.ok) { const d = await f.json(); return { uri: d.uri, cid: d.cid }; }
      const r = await session.fetchHandler('/xrpc/com.atproto.repo.createRecord', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo: did, collection: POST, rkey, record }), signal: AbortSignal.timeout(20000) });
      const d = await r.json().catch(() => ({})); if (r.ok) return { uri: d.uri, cid: d.cid };
      throw new HttpError(r.status, d.error, `${r.status} createRecord: ${d.message || ''}`.slice(0, 200)); },
    deleteAsBlog: async rkey => asBlog('com.atproto.repo.deleteRecord', { repo: (await blog()).did, collection: POST, rkey })
  };
}
