import { json, canSeeOwn, getSettings } from '../../_lib/enrichment.js';
import { ownState } from '../../_lib/enrichment-record.js';

// GET → the signed-in person's own enrichment record, the rules text, and who
// to contact. Only records with this login's own email(s) are ever read.
export async function onRequestGet({ env, data }) {
  const email = data.user?.email;
  if (!email || !env.DB) return json({ error: 'Unauthorized' }, 401);
  if (!(await canSeeOwn(email, env))) return json({ error: 'Not found' }, 404);
  const own = await ownState(email, env.DB);
  if (!own) return json({ error: 'Not found' }, 404);
  const { rules, contactEmail, guideToAll } = await getSettings(env);
  return json({ ...own, rules, contactEmail, guideToAll });
}
