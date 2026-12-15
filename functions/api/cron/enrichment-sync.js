import { runEnrichmentSync, getSettings, lastSuccessfulSync } from '../../_lib/enrichment.js';

// POST → called hourly by the sync worker. Pulls the Sheet only when the
// Treasury-set interval has passed since the last good sync, so the interval
// is a setting, not a cron change.
export async function onRequestPost({ request, env }) {
  if (!env.CRON_SECRET || request.headers.get('Authorization') !== `Bearer ${env.CRON_SECRET}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  const { intervalHours } = await getSettings(env);
  const last = await lastSuccessfulSync(env.DB);
  if (last) {
    const ageHours = (Date.now() - Date.parse(last.started_at.replace(' ', 'T') + 'Z')) / 3_600_000;
    // 5-minute slack so an hourly cron doesn't skip a run by seconds.
    if (ageHours < intervalHours - 1 / 12) return new Response(`Skipped: last sync ${ageHours.toFixed(1)}h ago`);
  }
  // Don't log a failed run every hour while the Sheet isn't connected yet.
  if (!env.ENRICHMENT_USE_SAMPLE && !(env.ENRICHMENT_SHEET_ID && env.ENRICHMENT_SHEET_SA_KEY)) {
    return new Response('Skipped: Sheet not configured');
  }
  const result = await runEnrichmentSync(env, { trigger: 'cron' });
  return new Response(JSON.stringify(result), { status: result.ok ? 200 : 502 });
}
