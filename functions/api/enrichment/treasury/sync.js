import { json, runEnrichmentSync, getSettings } from '../../../_lib/enrichment.js';

// GET  → sync status: recent runs, the interval, and unmatched rows.
// POST → "Sync now".
export async function onRequestGet({ env }) {
  const { results: runs } = await env.DB.prepare(
    'SELECT * FROM enrichment_sync_runs ORDER BY id DESC LIMIT 10'
  ).all();
  const { results: unmatched } = await env.DB.prepare(
    'SELECT row_number, sheet_name, name_key, match_problem FROM enrichment_rows WHERE match_email IS NULL ORDER BY sheet_name COLLATE NOCASE'
  ).all();
  const { results: links } = await env.DB.prepare(
    `SELECT l.name_key, l.email, l.linked_by, l.linked_at, r.sheet_name
       FROM enrichment_links l LEFT JOIN enrichment_rows r ON r.name_key = l.name_key
      ORDER BY l.linked_at DESC`
  ).all();
  const settings = await getSettings(env);
  return json({
    runs,
    unmatched,
    links,
    intervalHours: settings.intervalHours,
    sheetTab: settings.sheetTab,
    sheetConfigured: !!(env.ENRICHMENT_SHEET_ID && env.ENRICHMENT_SHEET_SA_KEY),
    usingSample: env.ENRICHMENT_USE_SAMPLE === '1',
  });
}

export async function onRequestPost({ env, data }) {
  const result = await runEnrichmentSync(env, { trigger: 'manual', by: data.user.email });
  return json(result, result.ok ? 200 : 502);
}
