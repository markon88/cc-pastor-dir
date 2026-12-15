import { json, canSeeOwn, getOwnRows, getSettings, lastSuccessfulSync, shapeRow } from '../../_lib/enrichment.js';

// GET → the signed-in person's own enrichment row(s), the rules text, and who
// to contact. Only rows matched to this login's own email(s) are ever read.
export async function onRequestGet({ env, data }) {
  const email = data.user?.email;
  if (!email || !env.DB) return json({ error: 'Unauthorized' }, 401);
  if (!(await canSeeOwn(email, env))) return json({ error: 'Not found' }, 404);
  const rows = await getOwnRows(email, env.DB);
  if (!rows.length) return json({ error: 'Not found' }, 404);
  const settings = await getSettings(env);
  const last = await lastSuccessfulSync(env.DB);
  return json({
    rows: rows.map(shapeRow).map(r => ({ ...r, matchEmail: undefined, matchMethod: undefined, matchProblem: undefined,
      // Cap hidden until Treasury confirms the rolling 4-year rule.
      maxBalanceCents: undefined, atCap: undefined })),
    rules: settings.rules,
    contactEmail: settings.contactEmail,
    lastSyncedAt: last?.started_at ?? null,
  });
}
