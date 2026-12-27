// Civic action cards. Event details come from Mobilize's public API, which needs no account or key.
import { json } from './http.js';
const API = 'https://api.mobilize.us/v1/events', HOUR = 36e5;
const link = u => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : ''; } catch { return ''; } };
const onMobilize = u => /^https:\/\/(www\.)?mobilize\.us\//.test(link(u)) ? link(u) : '';
export const plain = (md, words = 60) => { const t = String(md || '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|`)/g, '').replace(/(^|[\s(])[*_](\S(?:[^*_\n]*\S)?)[*_](?=$|[\s).,!?:;])/gm, '$1$2').replace(/^\s*(#+|[*>-])\s+/gm, '').replace(/\s+/g, ' ').trim().split(' ');
  return t.length > words ? t.slice(0, words).join(' ') + '…' : t.join(' '); };
const label = t => { const s = String(t || '').replace(/_/g, ' ').toLowerCase().trim(); return !s || s === 'other' ? 'Event' : s[0].toUpperCase() + s.slice(1); };

export function toCard(e) {
  if (!e?.id || !e.title || e.visibility === 'PRIVATE') return null;
  const l = e.location || {}, hidden = e.address_visibility === 'PRIVATE', city = [l.locality, l.region].filter(Boolean).join(', ');
  const place = [...new Set([...(hidden ? [] : [l.venue, ...(l.address_lines || [])]), city])].map(s => (s || '').trim()).filter(Boolean).join(', ');
  return { id: String(e.id), title: e.title, text: plain(e.summary || e.description), type: label(e.event_type), url: onMobilize(e.browser_url), image: link(e.featured_image_url),
    org: e.sponsor?.name || '', orgUrl: onMobilize(e.sponsor?.event_feed_url), place: place + (hidden && place ? ' (sign up for the address)' : ''), online: !!e.is_virtual, zone: e.timezone || 'UTC',
    times: (e.timeslots || []).map(t => [t.start_date * 1000, (t.end_date || t.start_date) * 1000]).sort((a, b) => a[0] - b[0]) };
}
// A weekly event can have hundreds of dates. Send only the next one, or the last if it is over.
export function forReader({ times, ...c }, now = Date.now()) {
  const next = times.find(t => t[1] > now), t = next || times.at(-1);
  return { ...c, start: t ? new Date(t[0]).toISOString() : null, more: times.filter(x => x[0] > (next?.[0] ?? Infinity)).length, past: times.length > 0 && !next };
}

export function actions({ db, fetchFn = fetch, now = Date.now }) {
  db.run('CREATE TABLE IF NOT EXISTS cards(id TEXT PRIMARY KEY, v TEXT, at INTEGER NOT NULL)');
  const busy = new Map(); let calls = [], recent = new Map();
  // Visitors can ask for any event number, so calls to Mobilize are capped for the whole blog.
  const ask = url => { calls = calls.filter(t => t > now() - 6e4); if (calls.length >= 60) throw new Error('busy'); calls.push(now()); return json(url, { signal: AbortSignal.timeout(8000) }, fetchFn); };
  const keep = (id, card) => { db.run('INSERT INTO cards VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET v=excluded.v, at=excluded.at', id, card && JSON.stringify(card), now());
    db.run('DELETE FROM cards WHERE id NOT IN (SELECT id FROM cards ORDER BY at DESC LIMIT 2000)'); return card; };
  async function load(id, old) {
    try { return keep(id, toCard((await ask(`${API}/${id}`)).data)); }
    catch (e) {
      if (old?.v) { db.run('UPDATE cards SET at=? WHERE id=?', now() - HOUR + 6e4, id); return JSON.parse(old.v); } // removed or unreachable: keep showing what we have
      if (e.status === 404) return keep(id, null);
      throw e;
    }
  }
  return {
    async card(id) {
      const old = db.get('SELECT v, at FROM cards WHERE id=?', id);
      let c = old && old.at > now() - HOUR ? old.v && JSON.parse(old.v) : undefined;
      if (c === undefined) { if (!busy.has(id)) busy.set(id, load(id, old).finally(() => busy.delete(id))); c = await busy.get(id); }
      return c ? forReader(c, now()) : null;
    },
    async near(zip) {
      const had = recent.get(zip); if (had && had.at > now() - HOUR / 4) return had.list;
      const d = await ask(`${API}?${new URLSearchParams({ per_page: 24, timeslot_start: 'gte_now', zipcode: zip, max_dist: 50 })}`);
      const list = (d.data || []).map(toCard).filter(c => c?.url).map(c => forReader(c, now()));
      if (recent.size > 200) recent = new Map(); recent.set(zip, { at: now(), list }); return list;
    }
  };
}
