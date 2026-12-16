import { runMonthlyBackup } from '../../_lib/enrichment-backup.js';

// POST → called hourly by the sync worker (the URL is from when it pulled
// Treasury's Sheet). Emails the monthly backup when one is due.
export async function onRequestPost({ request, env }) {
  if (!env.CRON_SECRET || request.headers.get('Authorization') !== `Bearer ${env.CRON_SECRET}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  const { ok, message } = await runMonthlyBackup(env);
  return new Response(message, { status: ok ? 200 : 502 });
}
