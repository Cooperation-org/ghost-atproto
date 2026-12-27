import { NodeOAuthClient, JoseKey } from '@atproto/oauth-client-node';

export const READ = 'atproto';
// Least access first: only "create posts". Servers that don't know it yet get the older, broader scope.
const WRITE = ['atproto repo:app.bsky.feed.post?action=create', 'atproto transition:generic'];
export const SUBSCRIBE = 'repo:site.standard.graph.subscription', FOLLOW = 'repo:app.bsky.graph.follow?action=create';
export const canSubscribe = s => (s || '').split(' ').some(x => x === SUBSCRIBE || x.startsWith(SUBSCRIBE + '?'));
export const canWrite = s => /(^| )(transition:generic|repo:app\.bsky\.feed\.post(\?|$| )|repo\?\S*app\.bsky\.feed\.post)/.test(s || '');

export async function oauth(cfg, db) {
  let jwk = db.secretKv('client_key');
  if (!jwk) { jwk = JSON.stringify((await JoseKey.generate(['ES256'], 'k' + Date.now())).privateJwk); db.secretKv('client_key', jwk); }
  const states = new Map(), locks = new Map();
  const clientMetadata = {
    client_id: cfg.base + '/client-metadata.json', client_name: cfg.clientName, client_uri: cfg.site,
    redirect_uris: [cfg.base + '/callback'], jwks_uri: cfg.base + '/jwks.json',
    scope: ['atproto repo:app.bsky.feed.post?action=create transition:generic', ...(cfg.features.has('subscribe') ? [SUBSCRIBE, FOLLOW] : [])].join(' '),
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], application_type: 'web',
    token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_signing_alg: 'ES256', dpop_bound_access_tokens: true
  };
  const client = new NodeOAuthClient({
    clientMetadata, keyset: [await JoseKey.fromImportable(jwk)], sessionStore: db.sessionStore,
    stateStore: {
      async get(k) { const s = states.get(k); return s && s.exp > Date.now() ? s.v : undefined; },
      async set(k, v) { const t = Date.now(); for (const [i, s] of states) if (s.exp <= t) states.delete(i); if (states.size >= 1000) states.delete(states.keys().next().value); states.set(k, { v, exp: t + 6e5 }); },
      async del(k) { states.delete(k); }
    },
    // One token refresh at a time per account; refresh tokens are single use.
    async requestLock(k, fn) { const prev = locks.get(k) ?? Promise.resolve(), run = prev.then(fn, fn), tail = run.then(() => {}, () => {}); locks.set(k, tail); try { return await run; } finally { if (locks.get(k) === tail) locks.delete(k); } }
  });
  return {
    metadata: client.clientMetadata, jwks: client.jwks,
    async start(handle, write, state, extra = []) {
      if (extra.length) return String(await client.authorize(handle, { scope: [write ? WRITE[0] : READ, ...extra].join(' '), state })); // never falls back to the broad scope
      if (!write) return String(await client.authorize(handle, { scope: READ, state }));
      for (const scope of WRITE) try { return String(await client.authorize(handle, { scope, state })); } catch (e) { if (scope === WRITE.at(-1) || !/scope/i.test(`${e.error} ${e.errorDescription} ${e.message} ${e.cause?.message}`)) throw e; }
    },
    async finish(params) {
      const { session, state } = await client.callback(params);
      const { scope } = await session.getTokenInfo(false); // session.scope is always undefined
      return { did: session.did ?? session.sub, scope, state, session };
    },
    restore: did => client.restore(did),
    async revoke(did) { try { await (await client.restore(did, false)).signOut(); } catch {} await db.sessionStore.del(did); }
  };
}
