import { json, normalizeName, runEnrichmentSync } from '../../../_lib/enrichment.js';

// Treasury ties a sheet name to a person's email by hand: staff who aren't in
// the pastor directory, two pastors with the same name, spelling differences.
//   POST   → { name, email }   link (then re-sync so it takes effect)
//   DELETE → ?name_key=        unlink
// An EMAIL column on the Sheet, once Treasury adds one, takes priority.
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

export async function onRequestPost({ request, env, data }) {
  const { name, email } = await request.json().catch(() => ({}));
  const key = normalizeName(name);
  const e = String(email ?? '').trim().toLowerCase();
  if (!key) return json({ error: 'A name is required' }, 400);
  if (!EMAIL_RE.test(e)) return json({ error: 'A valid email is required' }, 400);
  await env.DB.prepare(`
    INSERT INTO enrichment_links (name_key, email, linked_by, linked_at) VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(name_key) DO UPDATE SET email = excluded.email, linked_by = excluded.linked_by, linked_at = excluded.linked_at
  `).bind(key, e, data.user.email).run();
  const sync = await runEnrichmentSync(env, { trigger: 'manual', by: data.user.email });
  return json({ ok: true, sync });
}

export async function onRequestDelete({ request, env, data }) {
  const key = new URL(request.url).searchParams.get('name_key');
  if (!key) return json({ error: 'name_key is required' }, 400);
  await env.DB.prepare('DELETE FROM enrichment_links WHERE name_key = ?').bind(key).run();
  const sync = await runEnrichmentSync(env, { trigger: 'manual', by: data.user.email });
  return json({ ok: true, sync });
}
