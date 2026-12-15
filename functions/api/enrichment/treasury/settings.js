import { json, getSettings, putSetting, SETTING_KEYS, DEFAULT_RULES } from '../../../_lib/enrichment.js';

// GET → rules text, contact email, sync interval, tab name.
// PUT → { rules?, contactEmail?, intervalHours?, sheetTab? } (any Treasury user)
//       { visibleToAll } (owners only): show everyone their own balance
//       rules: null resets to the built-in draft wording.
export async function onRequestGet({ env }) {
  const s = await getSettings(env);
  return json({ ...s, defaultRules: DEFAULT_RULES });
}

export async function onRequestPut({ request, env, data }) {
  const body = await request.json().catch(() => ({}));
  const by = data.user.email;
  if ('visibleToAll' in body && data.treasuryRole !== 'owner') {
    return json({ error: 'Only the Treasury owner can change who sees balances' }, 403);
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
  if ('intervalHours' in body) {
    const h = Number(body.intervalHours);
    if (!Number.isInteger(h) || h < 1 || h > 24 * 31) return json({ error: 'Sync interval must be 1 to 744 hours' }, 400);
    await putSetting(env, SETTING_KEYS.interval, String(h), by);
  }
  if ('visibleToAll' in body) {
    await putSetting(env, SETTING_KEYS.visible, body.visibleToAll === true ? '1' : '0', by);
  }
  if ('sheetTab' in body) {
    const t = String(body.sheetTab ?? '').trim();
    if (!t) return json({ error: 'Tab name is required' }, 400);
    await putSetting(env, SETTING_KEYS.tab, t.slice(0, 100), by);
  }
  return json({ ok: true, settings: await getSettings(env) });
}
