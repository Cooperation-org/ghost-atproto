import { createHmac } from 'node:crypto';
import { json } from './http.js';

// Talks to Ghost only through its Admin API, so Ghost itself stays stock and can be updated freely.
export function ghostApi({ site, adminKey }, fetchFn) {
  const [kid, secret] = adminKey.split(':'), b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = () => { const t = Math.floor(Date.now() / 1000), h = b64({ alg: 'HS256', typ: 'JWT', kid }) + '.' + b64({ iat: t, exp: t + 240, aud: '/admin/' });
    return h + '.' + createHmac('sha256', Buffer.from(secret, 'hex')).update(h).digest('base64url'); };
  const call = (method, path, body) => json(`${site}/ghost/api/admin${path}`, { method, headers: { Authorization: 'Ghost ' + token(), 'Accept-Version': 'v6.0', ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }, fetchFn);
  const orNull = p => p.catch(e => { if (e.status === 404) return null; throw e; });
  const id = v => { if (!/^[0-9a-f]{24}$/.test(v)) throw new Error('bad id'); return v; };
  return {
    member: async i => (await orNull(call('GET', `/members/${id(i)}/`)))?.members[0] ?? null,
    memberByEmail: async e => (await call('GET', `/members/?filter=${encodeURIComponent(`email:'${e.replace(/[^\w@.:-]/g, '')}'`)}`)).members[0] ?? null,
    addMember: async m => (await call('POST', '/members/', { members: [m] })).members[0],
    editMember: async (i, m) => (await call('PUT', `/members/${id(i)}/`, { members: [m] })).members[0],
    signinUrl: async i => (await call('GET', `/members/${id(i)}/signin_urls/`)).member_signin_urls[0].url,
    recentComments: async page => call('GET', `/comments/?limit=50&page=${page}&order=${encodeURIComponent('created_at desc')}`),
    comment: async i => (await orNull(call('GET', `/comments/${id(i)}/`)))?.comments[0] ?? null,
    addComment: async c => (await call('POST', '/comments/', { comments: [c] })).comments[0],
    hideComment: i => call('PUT', `/comments/${id(i)}/`, { comments: [{ id: i, status: 'hidden' }] }),
    // Ghost keeps add-ons out of the admin list, but publishes the same one for readers, with a public key that is on every page.
    async recommendations() {
      const r = await (fetchFn || fetch)(site + '/', { signal: AbortSignal.timeout(20000) }), key = /data-key="([0-9a-f]{20,40})"/.exec(await r.text())?.[1];
      return key ? (await json(`${site}/ghost/api/content/recommendations/?key=${key}&limit=100`, {}, fetchFn)).recommendations : [];
    },
    site: async () => (await call('GET', '/site/')).site,
    posts: async (page, filter = 'status:published+visibility:public', limit = 50) => call('GET', `/posts/?limit=${limit}&page=${page}&include=tags&formats=plaintext&order=${encodeURIComponent('published_at desc')}&filter=${encodeURIComponent(filter)}`),
    tagPost: async (p, head) => call('PUT', `/posts/${id(p.id)}/`, { posts: [{ codeinjection_head: head, updated_at: p.updated_at }] }),
    postBySlug: async s => (await orNull(call('GET', `/posts/slug/${encodeURIComponent(s)}/?fields=id,slug,url,status`)))?.posts[0] ?? null
  };
}
