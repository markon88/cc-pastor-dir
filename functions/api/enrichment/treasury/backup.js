import { json, getSettings, putSetting, SETTING_KEYS } from '../../../_lib/enrichment.js';
import { buildBackup, getLock, setLock, recipients, sendBackupNow, treasuryEmails } from '../../../_lib/enrichment-backup.js';

// The encrypted backup of the record. Owners only.
//   GET             → settings and the last few sends
//   GET ?download=1 → the same file the email carries
//   POST            → { action: 'send' }
//                     { action: 'password', lock } (from passwordLock() in the browser)
//                     { action: 'save', on, to: [emails] }
export async function onRequest(context) {
  const { request, env, data } = context;
  if (data.treasuryRole !== 'owner') return json({ error: 'Only the Treasury owner can manage backups' }, 403);
  if (request.method === 'GET') return new URL(request.url).searchParams.has('download') ? download(env) : json(await status(env));
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const body = await request.json().catch(() => ({}));
  const by = data.user.email;
  try {
    switch (body.action) {
      case 'password':
        await setLock(env, body.lock, by);
        return json(await status(env));
      case 'send': return json({ sentTo: await sendBackupNow(env, by), ...await status(env) });
      case 'save': {
        const allowed = await treasuryEmails(env);
        if (!Array.isArray(body.to) || body.to.some(e => !allowed.includes(e))) return json({ error: 'Choose people from the Treasury list' }, 400);
        if (body.on === true && !body.to.length) return json({ error: 'Choose who receives it' }, 400);
        if (body.on === true && !(await getLock(env.DB))) return json({ error: 'Set the backup password first' }, 400);
        await putSetting(env, SETTING_KEYS.backupTo, JSON.stringify(body.to), by);
        await putSetting(env, SETTING_KEYS.backupOn, body.on === true ? '1' : '0', by);
        return json(await status(env));
      }
      default: return json({ error: 'Unknown action' }, 400);
    }
  } catch (err) {
    return json({ error: err.message }, 400);
  }
}

async function status(env) {
  const { results } = await env.DB.prepare('SELECT month, sent_to, status, error, at FROM enrichment_backups ORDER BY at DESC, id DESC LIMIT 6').all();
  return {
    on: (await getSettings(env)).backupOn,
    to: await recipients(env),
    choices: await treasuryEmails(env),
    hasPassword: !!(await getLock(env.DB)),
    history: results,
  };
}

async function download(env) {
  try {
    const { filename, bytes } = await buildBackup(env);
    return new Response(bytes, { headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    } });
  } catch (err) {
    return json({ error: err.message }, 400);
  }
}
