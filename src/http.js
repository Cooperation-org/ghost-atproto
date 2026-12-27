export class HttpError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
export async function json(url, o = {}, fetchFn = fetch) {
  const r = await fetchFn(url, { signal: AbortSignal.timeout(20000), redirect: 'error', ...o });
  const text = await r.text(); let d; try { d = text ? JSON.parse(text) : {}; } catch { d = {}; }
  if (!r.ok) throw new HttpError(r.status, d.error || d.errors?.[0]?.type, `${r.status} ${new URL(url).pathname}: ${d.message || d.errors?.[0]?.message || ''}`.slice(0, 300));
  return d;
}
