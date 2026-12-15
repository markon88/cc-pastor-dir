// Professional Enrichment — each person's enrichment-fund balance, read from
// Treasury's Google Sheet ("For App" tab). See migrations/026_enrichment.sql.
//
// The Sheet is the record. This module only ever reads it (read-only scope,
// GET only) and keeps a copy in D1 that the app serves from.
//
// Access:
//   • A person sees only the row(s) matched to their own email.
//   • Treasury users see every row. Owners (ENRICHMENT_OWNER_EMAILS env var)
//     manage the Treasury list. ADMIN_EMAILS gives no access at all here.
//
// Secrets / vars (Pages project):
//   ENRICHMENT_OWNER_EMAILS   comma-separated; the treasurer
//   ENRICHMENT_SHEET_ID       spreadsheet id from the Sheet's URL
//   ENRICHMENT_SHEET_SA_KEY   service-account JSON key (secret). The Sheet is
//                             shared view-only with that account's email.
//   ENRICHMENT_USE_SAMPLE     '1' → read the made-up sample instead of the
//                             Sheet (local dev only; never set in production)

import { SAMPLE_FOR_APP_CSV } from './enrichment-sample.js';

export const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

// ── Settings ─────────────────────────────────────────────────────────────────
// Kept in app_settings so Treasury can change them without a code change.
export const SETTING_KEYS = {
  rules: 'enrichment_rules_text',
  contact: 'enrichment_contact_email',
  interval: 'enrichment_sync_interval_hours',
  tab: 'enrichment_sheet_tab',
  // '1' = every matched person sees their own balance. Anything else (the
  // default) = only Treasury sees anything, while the data is being checked.
  visible: 'enrichment_visible_to_all',
};

// Draft 2027 wording (Treasury draft with the Ministerial edit, Dec 2026).
// Not final — Treasury edits the live text from the Treasury tab.
export const DEFAULT_RULES = `Draft — final 2027 wording is still being settled.

Who qualifies: full-time, fully salaried ordained, licensed and commissioned credentialed ministers, plus Administrative Ministries Credentialed and Licensed employees, after one year with the conference.

What it pays for: approved travel, seminars, continuing education and computer purchases for professional and ministerial development.

Annual benefit: $650 for field ministers who complete two CEUs through Adventist Learning Community (ALC).

Proof: a screenshot from ALC showing both CEUs, attached to the Laserfiche form.

Every year: submit the documentation and your request, whether you are spending the money that year or accruing it. Accrual is not automatic.

Forfeit: no CEUs or no request means that year's benefit is lost. There is no partial accrual.

Cap: funds accumulate for up to four years, then accruals freeze until money is spent.`;

const DEFAULT_INTERVAL_HOURS = 24;
const DEFAULT_TAB = 'For App';

export async function getSettings(env) {
  const keys = Object.values(SETTING_KEYS);
  const { results } = await env.DB.prepare(
    `SELECT key, value FROM app_settings WHERE key IN (${keys.map(() => '?').join(',')})`
  ).bind(...keys).all();
  const map = Object.fromEntries(results.map(r => [r.key, r.value]));
  const interval = Number(map[SETTING_KEYS.interval]);
  return {
    rules: map[SETTING_KEYS.rules] ?? DEFAULT_RULES,
    contactEmail: map[SETTING_KEYS.contact] ?? ownerEmails(env)[0] ?? '',
    intervalHours: interval > 0 ? interval : DEFAULT_INTERVAL_HOURS,
    sheetTab: map[SETTING_KEYS.tab] || DEFAULT_TAB,
    visibleToAll: map[SETTING_KEYS.visible] === '1',
  };
}

// Whether this login may see its own balance: always for Treasury, and for
// everyone else only once the owner has switched it on.
export async function canSeeOwn(email, env) {
  if (await getTreasuryRole(email, env)) return true;
  return (await getSettings(env)).visibleToAll;
}

export async function putSetting(env, key, value, by) {
  await env.DB.prepare(`
    INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `).bind(key, value, by).run();
}

// ── Roles ────────────────────────────────────────────────────────────────────
export function ownerEmails(env) {
  return (env.ENRICHMENT_OWNER_EMAILS ?? '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
}

// 'owner' | 'treasury' | null. Deliberately ignores ADMIN_EMAILS.
export async function getTreasuryRole(email, env) {
  if (!email) return null;
  const e = email.toLowerCase();
  if (ownerEmails(env).includes(e)) return 'owner';
  if (!env.DB) return null;
  const row = await env.DB.prepare(
    'SELECT 1 FROM enrichment_treasury_users WHERE email = ? AND revoked_at IS NULL'
  ).bind(e).first();
  return row ? 'treasury' : null;
}

// Emails that identify this login: the login itself plus its directory
// email (allowed_emails.directory_email), if one is set.
export async function identityEmails(email, db) {
  const e = email.toLowerCase();
  const out = new Set([e]);
  const row = await db.prepare('SELECT directory_email FROM allowed_emails WHERE email = ?').bind(e).first();
  if (row?.directory_email) out.add(row.directory_email.toLowerCase());
  return [...out];
}

export async function getOwnRows(email, db) {
  const emails = await identityEmails(email, db);
  const { results } = await db.prepare(
    `SELECT * FROM enrichment_rows WHERE match_email IN (${emails.map(() => '?').join(',')}) ORDER BY row_number`
  ).bind(...emails).all();
  return results;
}

// ── Parsing ──────────────────────────────────────────────────────────────────

// " $ 783.27 " → 78327 · " $ - " / "-" → 0 · "$ (12.00)" / "(12.00)" /
// "-$12.00" / "$-12.00" → -1200 · "" → null. Accounting format puts the
// parentheses after the dollar sign, so strip symbols before looking for them.
export function parseCurrencyCents(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Math.round(raw * 100);
  let s = String(raw).replace(/[$,\s\u00a0]/g, '').replace(/[\u2212\u2013]/g, '-');
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (s.startsWith('-')) {
    if (s === '-' || s === '--') return 0;   // accounting format shows zero as a dash
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return negative ? -cents : cents;
}

export function parseBool(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (['true', 'yes', 'y', '1', 'x', '✓'].includes(s)) return true;
  if (['false', 'no', 'n', '0', ''].includes(s)) return s === '' ? null : false;
  return null;
}

const normHeader = h => String(h ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

// Turns the tab's header row into a column map. Year columns are found by
// pattern, so adding "2030 BALANCE" needs no code change.
export function mapHeaders(headerRow) {
  const cols = { name: -1, email: -1, eadventistId: -1, max: -1, yearCeu: -1, years: {}, extra: [] };
  headerRow.forEach((raw, i) => {
    const h = normHeader(raw);
    if (!h) return;
    let m;
    if (h === 'NAME' || h === 'FULL NAME' || h === 'PASTOR' || h === 'PASTOR NAME') cols.name = i;
    else if (/E-?MAIL/.test(h)) cols.email = i;
    else if (/E-?ADVENTIST/.test(h) || h === 'ID' || h === 'EMPLOYEE ID') cols.eadventistId = i;
    else if (h === 'MAX BALANCE' || h === 'MAXIMUM BALANCE' || h === 'CAP') cols.max = i;
    else if (h === 'YEAR CEU COMPLETED') cols.yearCeu = i;
    else if ((m = h.match(/^(\d{4}) BALANCE$/))) (cols.years[m[1]] ??= {}).balance = i;
    else if ((m = h.match(/^(\d{4}) CEUS? COMPLETED$/))) (cols.years[m[1]] ??= {}).ceu = i;
    else cols.extra.push({ header: String(raw).trim(), index: i });
  });
  return cols;
}

// values: array of rows (first is the header), as the Sheets API returns them.
// Returns { rows, cols } or throws when the tab isn't recognizable — a sync
// must never replace good data with an empty or misread tab.
export function parseForAppTab(values) {
  if (!Array.isArray(values) || values.length < 2) throw new Error('The tab is empty or has only a header row.');
  const cols = mapHeaders(values[0]);
  if (cols.name < 0) throw new Error('No NAME column in the header row.');
  if (!Object.keys(cols.years).length) throw new Error('No "YYYY BALANCE" columns in the header row.');

  const rows = [];
  values.slice(1).forEach((r, idx) => {
    const name = String(r[cols.name] ?? '').trim();
    if (!name) return;   // blank/spacer rows
    const cell = i => (i >= 0 ? r[i] : undefined);
    const years = {};
    for (const [year, c] of Object.entries(cols.years)) {
      const y = {};
      if (c.balance !== undefined) y.balance = parseCurrencyCents(cell(c.balance));
      if (c.ceu !== undefined) y.ceu = parseBool(cell(c.ceu));
      years[year] = y;
    }
    const extra = {};
    for (const { header, index } of cols.extra) {
      const v = cell(index);
      if (v !== undefined && String(v).trim() !== '') extra[header] = String(v).trim();
    }
    const email = String(cell(cols.email) ?? '').trim().toLowerCase();
    const eid = String(cell(cols.eadventistId) ?? '').trim().replace(/\.0+$/, '');
    rows.push({
      rowNumber: idx + 2,
      name,
      email: email.includes('@') ? email : null,
      eadventistId: eid || null,
      maxBalanceCents: parseCurrencyCents(cell(cols.max)),
      yearCeuCompleted: cell(cols.yearCeu) !== undefined ? String(cell(cols.yearCeu)).trim() || null : null,
      years,
      extra,
    });
  });
  if (!rows.length) throw new Error('No rows with a name.');
  return { rows, cols };
}

// Minimal CSV reader for the sample file (quoted fields, commas, newlines).
export function parseCsv(text) {
  const out = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); out.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field); out.push(row); }
  return out.filter(r => r.some(c => c.trim() !== ''));
}

// ── Matching ─────────────────────────────────────────────────────────────────
const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);
const TITLES = new Set(['pastor', 'pr', 'elder', 'dr', 'rev', 'mr', 'mrs', 'ms']);

// "Smith, John A." and "John A Smith" both → "john a smith"
export function normalizeName(raw) {
  let s = String(raw ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const comma = s.indexOf(',');
  if (comma > 0) {
    const last = s.slice(0, comma).trim();
    const rest = s.slice(comma + 1).trim();
    if (rest && !SUFFIXES.has(rest.replace(/\./g, ''))) s = `${rest} ${last}`;
  }
  return s.replace(/[^a-z0-9\s'-]/g, ' ').replace(/['-]/g, '')
    .split(/\s+/).filter(w => w && !SUFFIXES.has(w) && !TITLES.has(w)).join(' ');
}

// first + last only, dropping middle names/initials
const firstLast = key => {
  const w = key.split(' ');
  return w.length > 2 ? `${w[0]} ${w[w.length - 1]}` : key;
};

export function buildPastorIndex(pastors) {
  const byId = new Map(), byEmail = new Map(), byName = new Map();
  const addName = (k, p) => {
    if (!k) return;
    if (!byName.has(k)) byName.set(k, new Set());
    byName.get(k).add(p);
  };
  for (const p of pastors) {
    if (p.eadventist_id) byId.set(String(p.eadventist_id).trim(), p);
    if (p.email) byEmail.set(p.email.toLowerCase(), p);
    const full = normalizeName(`${p.first_name} ${p.last_name}`);
    addName(full, p);
    addName(firstLast(full), p);
    addName(normalizeName(p.display_name), p);
    addName(firstLast(normalizeName(p.display_name)), p);
  }
  return { byId, byEmail, byName };
}

// The one place a sheet row is tied to a person. Order:
//   1. eAdventist ID column (if the tab has one) → directory pastor
//   2. EMAIL column (if the tab has one) → that email, pastor or not
//   3. Treasury's manual link for this name
//   4. Name match against active directory pastors (unique only)
// Returns { email, pastorId, method, problem }.
export function matchRow(row, index, links) {
  const nameKey = normalizeName(row.name);

  if (row.eadventistId) {
    const p = index.byId.get(row.eadventistId);
    if (p?.email) return { email: p.email.toLowerCase(), pastorId: p.id, method: 'eadventist_id' };
  }
  if (row.email) {
    const p = index.byEmail.get(row.email);
    return { email: row.email, pastorId: p?.id ?? null, method: 'email' };
  }
  const link = links.get(nameKey);
  if (link) {
    const p = index.byEmail.get(link);
    return { email: link, pastorId: p?.id ?? null, method: 'manual' };
  }
  const found = index.byName.get(nameKey) ?? index.byName.get(firstLast(nameKey));
  if (!found || !found.size) {
    return { email: null, pastorId: null, method: null, problem: 'No pastor in the directory with this name' };
  }
  if (found.size > 1) {
    return { email: null, pastorId: null, method: null, problem: `${found.size} pastors share this name` };
  }
  const p = [...found][0];
  if (!p.email) return { email: null, pastorId: p.id, method: 'name', problem: 'Matched a pastor with no email on file' };
  return { email: p.email.toLowerCase(), pastorId: p.id, method: 'name' };
}

// ── Google Sheets (service account, read-only) ───────────────────────────────
const b64url = buf => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

async function googleAccessToken(saKeyJson) {
  let key;
  try { key = JSON.parse(saKeyJson); } catch { throw new Error('ENRICHMENT_SHEET_SA_KEY is not valid JSON.'); }
  if (!key.client_email || !key.private_key) throw new Error('ENRICHMENT_SHEET_SA_KEY is missing client_email or private_key.');

  const pem = key.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']
  );
  const now = Math.floor(Date.now() / 1000);
  const enc = new TextEncoder();
  const header = b64url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = b64url(enc.encode(JSON.stringify({
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, enc.encode(`${header}.${claims}`));
  const assertion = `${header}.${claims}.${b64url(sig)}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`Google sign-in failed: ${data.error_description || data.error || res.status}`);
  return data.access_token;
}

async function readSheetValues(env, tab) {
  const token = await googleAccessToken(env.ENRICHMENT_SHEET_SA_KEY);
  const range = encodeURIComponent(`'${tab.replace(/'/g, "''")}'`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.ENRICHMENT_SHEET_ID)}/values/${range}?valueRenderOption=FORMATTED_VALUE`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error?.message || res.status;
    if (res.status === 403) throw new Error(`The Sheet isn't shared with the app's service account (${msg}).`);
    if (res.status === 404) throw new Error(`Sheet or tab "${tab}" not found (${msg}).`);
    throw new Error(`Reading the Sheet failed: ${msg}`);
  }
  return data.values ?? [];
}

// Where the data comes from. The sample is only used when explicitly asked
// for, so a missing secret in production can never load made-up rows.
async function readSource(env, tab) {
  if (env.ENRICHMENT_USE_SAMPLE === '1') return { source: 'sample', values: parseCsv(SAMPLE_FOR_APP_CSV) };
  if (!env.ENRICHMENT_SHEET_ID || !env.ENRICHMENT_SHEET_SA_KEY) {
    throw new Error('The Sheet connection isn\'t set up yet (ENRICHMENT_SHEET_ID / ENRICHMENT_SHEET_SA_KEY).');
  }
  return { source: 'sheet', values: await readSheetValues(env, tab) };
}

// ── Sync ─────────────────────────────────────────────────────────────────────
export async function lastSuccessfulSync(db) {
  return db.prepare("SELECT * FROM enrichment_sync_runs WHERE status = 'ok' ORDER BY id DESC LIMIT 1").first();
}

// Reads the tab, matches rows, and replaces enrichment_rows in one batch.
// On any failure the previous copy stays and the error is logged.
// `upload` = { values } from a CSV Treasury uploaded, used instead of the Sheet.
export async function runEnrichmentSync(env, { trigger, by = null, upload = null }) {
  const db = env.DB;
  const { sheetTab } = await getSettings(env);
  let source = upload ? 'upload' : null;
  try {
    const read = upload ? { source: 'upload', values: upload.values } : await readSource(env, sheetTab);
    source = read.source;
    const { rows } = parseForAppTab(read.values);

    const { results: pastors } = await db.prepare(
      'SELECT id, eadventist_id, first_name, last_name, display_name, email FROM pastors WHERE active = 1'
    ).all();
    const index = buildPastorIndex(pastors);
    const { results: linkRows } = await db.prepare('SELECT name_key, email FROM enrichment_links').all();
    const links = new Map(linkRows.map(l => [l.name_key, l.email.toLowerCase()]));

    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    let matched = 0;
    const stmts = [db.prepare('DELETE FROM enrichment_rows')];
    for (const r of rows) {
      const m = matchRow(r, index, links);
      if (m.email) matched++;
      stmts.push(db.prepare(`
        INSERT INTO enrichment_rows (row_number, sheet_name, name_key, sheet_email, sheet_eadventist_id,
          match_email, pastor_id, match_method, match_problem, max_balance_cents, year_ceu_completed,
          years_json, extra_json, synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        r.rowNumber, r.name, normalizeName(r.name), r.email, r.eadventistId,
        m.email, m.pastorId, m.method, m.email ? null : m.problem, r.maxBalanceCents, r.yearCeuCompleted,
        JSON.stringify(r.years), Object.keys(r.extra).length ? JSON.stringify(r.extra) : null, now,
      ));
    }
    stmts.push(db.prepare(`
      INSERT INTO enrichment_sync_runs (source, trigger_type, status, row_count, matched_count, run_by)
      VALUES (?, ?, 'ok', ?, ?, ?)
    `).bind(source, trigger, rows.length, matched, by));
    await db.batch(stmts);
    return { ok: true, source, rowCount: rows.length, matchedCount: matched };
  } catch (err) {
    await db.prepare(`
      INSERT INTO enrichment_sync_runs (source, trigger_type, status, error, run_by) VALUES (?, ?, 'error', ?, ?)
    `).bind(source, trigger, String(err.message ?? err).slice(0, 500), by).run();
    return { ok: false, error: err.message ?? String(err) };
  }
}

// ── Shaping rows for the client ──────────────────────────────────────────────
// "Current" year = this calendar year's column, else the latest year before
// it, else the earliest year on the tab.
export function shapeRow(r) {
  const years = JSON.parse(r.years_json || '{}');
  const list = Object.keys(years).sort();
  const thisYear = String(new Date().getFullYear());
  const current = years[thisYear] ? thisYear
    : [...list].reverse().find(y => y <= thisYear) ?? list[0] ?? null;
  const balance = current ? years[current].balance ?? null : null;
  return {
    rowNumber: r.row_number,
    name: r.sheet_name,
    matchEmail: r.match_email,
    pastorId: r.pastor_id,
    matchMethod: r.match_method,
    matchProblem: r.match_problem,
    maxBalanceCents: r.max_balance_cents,
    yearCeuCompleted: r.year_ceu_completed,
    years,
    currentYear: current,
    currentBalanceCents: balance,
    atCap: balance !== null && r.max_balance_cents !== null && r.max_balance_cents > 0 && balance >= r.max_balance_cents,
    syncedAt: r.synced_at,
  };
}
