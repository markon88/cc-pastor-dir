// Professional Enrichment — access, settings, and reading a CSV of starting
// balances. The app is the record; the fund math is in enrichment-record.js.
//
// Access:
//   • A person sees only the record with their own email.
//   • Treasury users see everyone. Owners (ENRICHMENT_OWNER_EMAILS env var)
//     manage the Treasury list. ADMIN_EMAILS gives no access at all here.
//
// Secrets / vars (Pages project):
//   ENRICHMENT_OWNER_EMAILS   comma-separated; the treasurer

export const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

// ── Settings ─────────────────────────────────────────────────────────────────
// Kept in app_settings so Treasury can change them without a code change.
export const SETTING_KEYS = {
  rules: 'enrichment_rules_text',
  contact: 'enrichment_contact_email',
  // '1' = every matched person sees their own balance. Anything else (the
  // default) = only Treasury sees anything, while the data is being checked.
  visible: 'enrichment_visible_to_all',
  guide: 'enrichment_guide_visible',        // '1' = pastors see the flow chart too
  backupOn: 'enrichment_backup_on',         // '1' = email the monthly backup
  backupTo: 'enrichment_backup_to',         // JSON list of Treasury emails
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

Cap: the most that can carry into a new year is the total of the previous four years' benefits. Anything over that is lost.`;

export async function getSettings(env) {
  const keys = Object.values(SETTING_KEYS);
  const { results } = await env.DB.prepare(
    `SELECT key, value FROM app_settings WHERE key IN (${keys.map(() => '?').join(',')})`
  ).bind(...keys).all();
  const map = Object.fromEntries(results.map(r => [r.key, r.value]));
  return {
    rules: map[SETTING_KEYS.rules] ?? DEFAULT_RULES,
    contactEmail: map[SETTING_KEYS.contact] ?? ownerEmails(env)[0] ?? '',
    visibleToAll: map[SETTING_KEYS.visible] === '1',
    guideToAll: map[SETTING_KEYS.guide] === '1',
    backupOn: map[SETTING_KEYS.backupOn] === '1',
    backupTo: map[SETTING_KEYS.backupTo] ? JSON.parse(map[SETTING_KEYS.backupTo]) : ownerEmails(env).slice(0, 1),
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
    if (h === 'NAME') cols.name = i;
    else if (cols.name < 0 && ['FULL NAME', 'PASTOR', 'PASTOR NAME', 'EMPLOYEE', 'EMPLOYEE NAME'].includes(h)) cols.name = i;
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

// "Office", "Office worker", "Office staff" → true · "Pastor", "Pastoral" → false
// · blank or anything else → null (not marked)
export function parseRole(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  return /^office\b/.test(s) ? true : /^pastor/.test(s) ? false : null;
}

// The office/pastor column, whatever its heading says: the one where most of
// the filled-in cells read as office or pastor. -1 if there isn't one.
function findRoleColumn(rows, cols) {
  const used = new Set([cols.name, cols.email, cols.eadventistId]);
  const width = Math.max(...rows.map(r => r.length));
  for (let i = 0; i < width; i++) {
    if (used.has(i)) continue;
    const filled = rows.map(r => r[i]).filter(v => String(v ?? '').trim());
    if (filled.length && filled.filter(v => parseRole(v) !== null).length > filled.length / 2) return i;
  }
  return -1;
}

// values: array of rows (first is the header), as the Sheets API returns them.
// Returns { rows, cols } or throws when the tab isn't recognizable — a sync
// must never replace good data with an empty or misread tab.
export function parseForAppTab(values) {
  if (!Array.isArray(values) || values.length < 2) throw new Error('The tab is empty or has only a header row.');
  const cols = mapHeaders(values[0]);
  if (cols.name < 0) throw new Error('No NAME column in the header row.');
  if (!Object.keys(cols.years).length) throw new Error('No "YYYY BALANCE" columns in the header row.');

  const roleCol = findRoleColumn(values.slice(1), cols);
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
      officeWorker: parseRole(cell(roleCol)),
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

// Minimal CSV reader (quoted fields, commas, newlines).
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
//   3. A link Treasury made by hand for this name (enrichment_links, from before
//      the app was the record)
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

// ── Uploaded CSV ─────────────────────────────────────────────────────────────
// Reads the file, ties each name to an email where it can, and replaces
// enrichment_rows in one batch. Nothing reaches the record until Treasury loads
// it (record.js, action 'load'). Throws, changing nothing, on a file it can't read.
export async function saveUpload(env, text, by) {
  const db = env.DB;
  const { rows } = parseForAppTab(parseCsv(text));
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
        years_json, extra_json, synced_at, office_worker)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      r.rowNumber, r.name, normalizeName(r.name), r.email, r.eadventistId,
      m.email, m.pastorId, m.method, m.email ? null : m.problem, r.maxBalanceCents, r.yearCeuCompleted,
      JSON.stringify(r.years), Object.keys(r.extra).length ? JSON.stringify(r.extra) : null, now,
      r.officeWorker === null ? null : Number(r.officeWorker),
    ));
  }
  stmts.push(db.prepare(`
    INSERT INTO enrichment_sync_runs (source, trigger_type, status, row_count, matched_count, run_by)
    VALUES ('upload', 'manual', 'ok', ?, ?, ?)
  `).bind(rows.length, matched, by));
  await db.batch(stmts);
  return { rowCount: rows.length, matchedCount: matched };
}

// What the last upload holds, so it can be checked before loading, or null.
export async function lastUpload(db) {
  const { results } = await db.prepare('SELECT sheet_name, match_email, office_worker, years_json, synced_at FROM enrichment_rows ORDER BY row_number').all();
  if (!results.length) return null;
  const names = f => results.filter(f).map(r => r.sheet_name);
  return {
    at: results[0].synced_at,
    people: results.length,
    office: names(r => r.office_worker === 1).length,
    pastors: names(r => r.office_worker === 0).length,
    unmarked: names(r => r.office_worker === null),
    noEmail: names(r => !r.match_email),
    noBalance: names(r => (JSON.parse(r.years_json)['2026']?.balance ?? null) === null),
  };
}
