import { json, getSettings, putSetting, SETTING_KEYS, DEFAULT_RULES } from '../../../_lib/enrichment.js';

// GET → rules text, contact email, and who sees what.
// PUT → { rules?, contactEmail? } (any Treasury user)
//       { visibleToAll?, guideToAll? } (owners only): show everyone their own
//       balance, and the "How it works" flow chart on that page
//       rules: null resets to the built-in draft wording.
export async function onRequestGet({ env }) {
  return json({ ...await getSettings(env), defaultRules: DEFAULT_RULES });
}

export async function onRequestPut({ request, env, data }) {
  const body = await request.json().catch(() => ({}));
  const by = data.user.email;
  if (('visibleToAll' in body || 'guideToAll' in body) && data.treasuryRole !== 'owner') {
    return json({ error: 'Only the Treasury owner can change what pastors see' }, 403);
  }
  if ('rules' in body) {
    if (body.rules === null) await env.DB.prepare('DELETE FROM app_settings WHERE key = ?').bind(SETTING_KEYS.rules).run();
    else await putSetting(env, SETTING_KEYS.rules, String(body.rules).slice(0, 10000), by);
  }
  if ('contactEmail' in body) {
    const e = String(body.contactEmail ?? '').trim().toLowerCase();
    if (e && !e.includes('@')) return json({ error: 'Contact email is not valid' }, 400);
    await putSetting(env, SETTING_KEYS.contact, e, by);
  }
  if ('visibleToAll' in body) await putSetting(env, SETTING_KEYS.visible, body.visibleToAll === true ? '1' : '0', by);
  if ('guideToAll' in body) await putSetting(env, SETTING_KEYS.guide, body.guideToAll === true ? '1' : '0', by);
  return json({ ok: true, settings: await getSettings(env) });
}
