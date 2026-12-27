// Links a Bluesky account (always by DID, never by handle or email) to a Ghost member.
export function users(db, ghost, bsky) {
  const clean = s => (s || '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  async function ensure({ did, handle, displayName }) {
    if (!/^did:(plc:[a-z2-7]{24}|web:[a-z0-9.-]+)$/.test(did)) throw new Error('unsupported DID');
    const shown = clean(displayName).slice(0, 80), name = (shown && shown !== handle ? `${shown} (@${handle})` : `@${handle}`).slice(0, 190); // the handle tells real people from look-alikes
    const u = db.get('SELECT * FROM users WHERE did=?', did);
    let m = u && await ghost.member(u.member_id);
    if (!m) {
      const email = did.slice(4).replace(':', '-').toLowerCase() + '@bsky.invalid'; // .invalid can never receive mail or be registered
      m = await ghost.memberByEmail(email) ?? await ghost.addMember({ email, name, newsletters: [], labels: [{ name: 'Bluesky' }], note: `Bluesky ${did}` });
      if (m.name !== name) await ghost.editMember(m.id, { name });
      db.run('INSERT INTO users(did,handle,name,member_id,email) VALUES(?,?,?,?,?) ON CONFLICT(did) DO UPDATE SET handle=excluded.handle,name=excluded.name,member_id=excluded.member_id,email=excluded.email', did, handle, name, m.id, m.email);
    } else if (u.handle !== handle || u.name !== name) {
      await ghost.editMember(m.id, { name });
      db.run('UPDATE users SET handle=?,name=? WHERE did=?', handle, name, did);
    }
    return { ...db.get('SELECT * FROM users WHERE did=?', did), banned: m.can_comment === false };
  }
  return { ensure, async fromDid(did) { const p = await bsky.profile(did); return ensure({ did, handle: p.handle, displayName: p.displayName }); } };
}
