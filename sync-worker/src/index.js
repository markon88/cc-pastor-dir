import { syncCongregations } from './congregations.js';
import { syncPastors }       from './pastors.js';
import { notify }            from './notify.js';
import { getLastSync, setLastSync, logSync, bumpDataVersion } from './db.js';

// Must match the second cron in wrangler.toml.
const REMINDER_CRON = '0 14 * * 1-6';
// Must match the third cron in wrangler.toml.
const ENRICHMENT_CRON = '30 * * * *';

// The Pages app holds the Resend key and email template, so it does the work.
async function triggerMessageReminders(env) {
  const res = await fetch('https://cc-pastor-dir.churchtoolbox.app/api/cron/message-reminders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
  });
  console.log(`Message reminders: ${res.status} ${await res.text()}`);
}

// The Pages app builds and emails the monthly backup when one is due. The URL
// is from when this pulled Treasury's Sheet.
async function triggerEnrichmentSync(env) {
  const res = await fetch('https://cc-pastor-dir.churchtoolbox.app/api/cron/enrichment-sync', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
  });
  console.log(`Enrichment backup: ${res.status} ${await res.text()}`);
}

export default {
  // Crons: sync Tue & Fri at 9:00 UTC (4 AM EST / 5 AM EDT); reminders daily;
  // enrichment backup check hourly.
  async scheduled(event, env, ctx) {
    // Every cron lands here, so tell them apart or the sync would run daily.
    if (event.cron === REMINDER_CRON) ctx.waitUntil(triggerMessageReminders(env));
    else if (event.cron === ENRICHMENT_CRON) ctx.waitUntil(triggerEnrichmentSync(env));
    else ctx.waitUntil(runSync(env, false));
  },

  // Manual HTTP trigger for testing / one-off full syncs
  // POST / with Authorization: Bearer <SYNC_SECRET>
  // Add ?full=true to ignore the FROM parameter and sync everything
  async fetch(request, env) {
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }
    const auth = request.headers.get('Authorization') ?? '';
    if (!env.SYNC_SECRET || auth !== `Bearer ${env.SYNC_SECRET}`) {
      return new Response('Unauthorized', { status: 401 });
    }
    const params = new URL(request.url).searchParams;
    const full = params.get('full') === 'true';
    await runSync(env, full);
    return new Response('Sync complete', { status: 200 });
  },
};

async function runSync(env, fullSync = false) {
  const lastSync = fullSync ? null : await getLastSync(env);

  let congregationResult = null;
  let pastorResult       = null;

  try {
    congregationResult = await syncCongregations(env, lastSync);
  } catch (err) {
    await logSync(env, 'congregations', err.rateLimited ? 'rate_limit' : 'error', null, { error: err.message });
    if (err.rateLimited) return;
  }

  try {
    pastorResult = await syncPastors(env);
  } catch (err) {
    await logSync(env, 'pastors', err.rateLimited ? 'rate_limit' : 'error', null, { error: err.message });
    if (err.rateLimited) return;
  }

  // Only advance the cursor if both syncs succeeded
  if (congregationResult && pastorResult) {
    await setLastSync(env);
  }

  // Bump the data version any sync wrote to D1, so client apps' "check for
  // updates" (which compares this value, not the actual data) knows to refetch.
  await bumpDataVersion(env);

  const newChurches       = congregationResult?.newChurches       ?? [];
  const newPastors        = pastorResult?.newPastors              ?? [];
  const unmatchedPastors  = pastorResult?.unmatchedPastors        ?? [];
  const deactivatedPastors = pastorResult?.deactivatedPastors     ?? [];
  if (newChurches.length > 0 || newPastors.length > 0 || unmatchedPastors.length > 0 || deactivatedPastors.length > 0) {
    await notify(env, newChurches, newPastors, unmatchedPastors, deactivatedPastors);
  }
}
