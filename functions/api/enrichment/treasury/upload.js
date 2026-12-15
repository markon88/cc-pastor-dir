import { json, parseCsv, runEnrichmentSync } from '../../../_lib/enrichment.js';

// POST { csv } → replace the app's copy with a CSV of the For App tab
// (Google Sheets: File → Download → CSV). Same parsing and matching as the
// Sheet sync. The file itself is not stored; only the parsed rows are.
const MAX_BYTES = 1024 * 1024;

export async function onRequestPost({ request, env, data }) {
  const body = await request.json().catch(() => ({}));
  const csv = typeof body.csv === 'string' ? body.csv : '';
  if (!csv.trim()) return json({ error: 'The file is empty' }, 400);
  if (csv.length > MAX_BYTES) return json({ error: 'The file is too large (1 MB limit)' }, 400);
  const result = await runEnrichmentSync(env, {
    trigger: 'upload',
    by: data.user.email,
    upload: { values: parseCsv(csv.replace(/^﻿/, '')) },
  });
  return json(result, result.ok ? 200 : 400);
}
