import { json, saveUpload, lastUpload } from '../../../_lib/enrichment.js';

// A CSV of starting balances (NAME, "2026 BALANCE", and EMAIL if there is one).
//   GET  → what the last upload holds
//   POST → { csv } replace it. Loading it into the record is a separate step.
const MAX_BYTES = 1_000_000;

export async function onRequestGet({ env }) {
  return json({ upload: await lastUpload(env.DB) });
}

export async function onRequestPost({ request, env, data }) {
  if (data.treasuryRole !== 'owner') return json({ error: 'Only the Treasury owner can upload balances' }, 403);
  const { csv } = await request.json().catch(() => ({}));
  if (typeof csv !== 'string' || !csv.trim()) return json({ error: 'The file is empty' }, 400);
  if (csv.length > MAX_BYTES) return json({ error: 'The file is too large (1 MB limit)' }, 400);
  try {
    return json(await saveUpload(env, csv.replace(/^﻿/, ''), data.user.email));
  } catch (err) {
    return json({ error: err.message }, 400);
  }
}
