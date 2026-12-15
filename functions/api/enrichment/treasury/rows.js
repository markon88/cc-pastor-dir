import { json, shapeRow, lastSuccessfulSync } from '../../../_lib/enrichment.js';

// GET → every row on the For App tab, with how (or whether) it matched.
export async function onRequestGet({ env }) {
  const { results } = await env.DB.prepare('SELECT * FROM enrichment_rows ORDER BY sheet_name COLLATE NOCASE').all();
  const last = await lastSuccessfulSync(env.DB);
  return json({ rows: results.map(shapeRow), lastSyncedAt: last?.started_at ?? null });
}
