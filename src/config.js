// All settings come from the environment. See .env.example.
export function loadConfig(env = process.env) {
  const need = k => { if (!env[k]) throw new Error(`Missing setting: ${k}`); return env[k]; };
  const site = new URL(need('SITE_URL'));
  if (site.protocol !== 'https:' || site.pathname !== '/') throw new Error('SITE_URL must be the https root of the blog');
  const key = need('GHOST_ADMIN_KEY');
  if (!/^[0-9a-f]{24}:[0-9a-f]{64}$/.test(key)) throw new Error('GHOST_ADMIN_KEY is not a Ghost Admin API key');
  const secret = Buffer.from(need('SIDECAR_SECRET'), 'hex');
  if (secret.length !== 32) throw new Error('SIDECAR_SECRET must be 64 hex characters');
  const int = (k, d) => { const n = Number(env[k] ?? d); if (!Number.isFinite(n) || n < 0) throw new Error(`${k} must be a number`); return n; };
  return {
    site: site.origin, host: site.host, base: site.origin + '/bluesky',
    adminKey: key, secret,
    clientName: env.CLIENT_NAME || site.host,
    blogHandle: need('BLOG_HANDLE'), blogPassword: need('BLOG_APP_PASSWORD'),
    port: int('PORT', 2380), dbPath: env.DB_PATH || 'data/sidecar.db',
    proxyHops: int('PROXY_HOPS', 1),
    pollMs: int('POLL_SECONDS', 20) * 1000,
    askMs: int('ASK_SECONDS', 180) * 1000, // how long a comment waits for "post as me" before the blog posts it
    blogPerHour: int('BLOG_POSTS_PER_HOUR', 10), memberPerHour: int('MEMBER_POSTS_PER_HOUR', 4)
  };
}
