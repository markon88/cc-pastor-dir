import { json, ownerEmails } from '../../../_lib/enrichment.js';

// Treasury access list.
//   GET    → owners (from ENRICHMENT_OWNER_EMAILS) + granted users (any Treasury user)
//   POST   → { email } grant          (owners only)
//   DELETE → ?email= revoke           (owners only)
// App admins can't grant this; only the treasurer manages it.
// Non-@carolinasda.org people also need an Email Access entry to sign in.
export async function onRequestGet({ env }) {
  const { results } = await env.DB.prepare(
    'SELECT email, granted_by, granted_at FROM enrichment_treasury_users WHERE revoked_at IS NULL ORDER BY granted_at DESC'
  ).all();
  return json({ owners: ownerEmails(env), users: results });
}

export async function onRequestPost({ request, env, data }) {
  if (data.treasuryRole !== 'owner') return json({ error: 'Only the Treasury owner can add people' }, 403);
  const { email } = await request.json().catch(() => ({}));
  const e = String(email ?? '').trim().toLowerCase();
  if (!e.includes('@')) return json({ error: 'A valid email is required' }, 400);
  await env.DB.prepare(`
    INSERT INTO enrichment_treasury_users (email, granted_by) VALUES (?, ?)
    ON CONFLICT(email) DO UPDATE SET granted_by = excluded.granted_by, granted_at = datetime('now'), revoked_at = NULL
  `).bind(e, data.user.email).run();
  return json({ ok: true });
}

export async function onRequestDelete({ request, env, data }) {
  if (data.treasuryRole !== 'owner') return json({ error: 'Only the Treasury owner can remove people' }, 403);
  const e = new URL(request.url).searchParams.get('email');
  if (!e) return json({ error: 'email is required' }, 400);
  await env.DB.prepare(
    "UPDATE enrichment_treasury_users SET revoked_at = datetime('now') WHERE email = ?"
  ).bind(e.toLowerCase()).run();
  return json({ ok: true });
}
