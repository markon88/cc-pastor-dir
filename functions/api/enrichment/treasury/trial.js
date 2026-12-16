import { json, parseCsv, parseCurrencyCents, parseForAppTab } from '../../../_lib/enrichment.js';
import { SAMPLE_FOR_APP_CSV } from '../../../_lib/enrichment-sample.js';
import { trialState, putTrialRules, CEUS_NEEDED, FIRST_YEAR, LAST_YEAR } from '../../../_lib/enrichment-trial.js';

// Trial editor (sandbox; see functions/_lib/enrichment-trial.js). Treasury-only
// through this folder's _middleware.js.
//   GET  → the whole trial
//   POST → { action, … } make one change, then return the whole trial
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const MAX_CENTS = 10_000_000;
const usd = cents => `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`;
const validYear = y => Number.isInteger(y) && y >= FIRST_YEAR && y <= LAST_YEAR;

class Invalid extends Error {}

export async function onRequestGet({ env }) {
  return json(await trialState(env.DB));
}

export async function onRequestPost({ request, env, data }) {
  const body = await request.json().catch(() => ({}));
  const handler = Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
  if (!handler) return json({ error: 'Unknown action' }, 400);
  try {
    await handler(env.DB, body, data.user.email, env);
  } catch (err) {
    if (err instanceof Invalid) return json({ error: err.message }, 400);
    throw err;
  }
  return json(await trialState(env.DB));
}

const logStmt = (db, personId, action, by) =>
  db.prepare('INSERT INTO enrichment_trial_log (person_id, action, by_email) VALUES (?, ?, ?)').bind(personId, action, by);

async function person(db, id) {
  const p = await db.prepare('SELECT * FROM enrichment_trial_people WHERE id = ?').bind(Number(id) || 0).first();
  if (!p) throw new Invalid('That person is no longer in the trial');
  return p;
}

function cents(raw, label) {
  const c = parseCurrencyCents(raw);
  if (c === null || Math.abs(c) > MAX_CENTS) throw new Invalid(`${label} must be a dollar amount`);
  return c;
}

function validDate(date) {
  const d = String(date ?? '');
  const parsed = new Date(`${d}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(+parsed) || parsed.toISOString().slice(0, 10) !== d) {
    throw new Invalid('A valid date is required');
  }
  if (!validYear(Number(d.slice(0, 4)))) throw new Invalid(`The date must be in ${FIRST_YEAR} to ${LAST_YEAR}`);
  return d;
}

async function yearSpent(db, personId, year) {
  const row = await db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS total FROM enrichment_trial_spending
    WHERE person_id = ? AND substr(spent_on, 1, 4) = ? AND voided_at IS NULL`).bind(personId, String(year)).first();
  return row.total;
}

const ACTIONS = {
  // from: 'copy' (the app's current copy of the Sheet) | 'sample' (made-up people)
  async start(db, { from }, by) {
    if (await db.prepare('SELECT 1 FROM enrichment_trial_people LIMIT 1').first()) {
      throw new Invalid('The trial already has people in it. Start over first.');
    }
    let rows;
    if (from === 'sample') {
      rows = parseForAppTab(parseCsv(SAMPLE_FOR_APP_CSV)).rows;
    } else if (from === 'copy') {
      const { results } = await db.prepare('SELECT sheet_name, match_email, years_json FROM enrichment_rows ORDER BY row_number').all();
      rows = results.map(r => ({ name: r.sheet_name, email: r.match_email, years: JSON.parse(r.years_json) }));
      if (!rows.length) throw new Invalid('There is no copy of the Sheet yet. Upload a CSV on the Sync tab, or use made-up people.');
    } else throw new Invalid('Choose where to start from');

    const blank = rows.filter(r => (r.years['2026']?.balance ?? null) === null).length;
    const stmts = [];
    rows.forEach((r, i) => {
      const id = i + 1;
      stmts.push(db.prepare('INSERT INTO enrichment_trial_people (id, name, email, opening_cents) VALUES (?, ?, ?, ?)')
        .bind(id, r.name, r.email ?? null, r.years['2026']?.balance ?? 0));
      for (const [year, y] of Object.entries(r.years)) {
        if (y.ceu === true && validYear(Number(year))) {
          stmts.push(db.prepare('INSERT INTO enrichment_trial_ceus (person_id, year, ceus) VALUES (?, ?, ?)').bind(id, Number(year), CEUS_NEEDED));
        }
      }
    });
    stmts.push(logStmt(db, null, `Started with ${rows.length} ${from === 'sample' ? 'made-up people' : 'people from the app\'s copy of the Sheet'}${blank ? ` (${blank} had no 2026 balance and start at $0)` : ''}`, by));
    await db.batch(stmts);
  },

  async reset(db) {
    await db.batch(['people', 'ceus', 'spending', 'log'].map(t => db.prepare(`DELETE FROM enrichment_trial_${t}`))
      .concat(db.prepare("DELETE FROM app_settings WHERE key = 'enrichment_trial_rules'")));
  },

  async person(db, { id, name, email, opening }, by) {
    const n = String(name ?? '').trim().slice(0, 200);
    const e = String(email ?? '').trim().toLowerCase();
    if (!n) throw new Invalid('A name is required');
    if (e && !EMAIL_RE.test(e)) throw new Invalid('That email is not valid');
    const c = cents(opening, 'The starting balance');
    if (!id) {
      const row = await db.prepare('INSERT INTO enrichment_trial_people (name, email, opening_cents) VALUES (?, ?, ?) RETURNING id')
        .bind(n, e || null, c).first();
      await logStmt(db, row.id, `Added with a starting balance of ${usd(c)}`, by).run();
      return;
    }
    const p = await person(db, id);
    const changes = [];
    if (p.name !== n) changes.push(`name ${p.name} → ${n}`);
    if ((p.email ?? '') !== e) changes.push(`email ${p.email ?? 'none'} → ${e || 'none'}`);
    if (p.opening_cents !== c) changes.push(`starting balance ${usd(p.opening_cents)} → ${usd(c)}`);
    if (!changes.length) return;
    await db.batch([
      db.prepare('UPDATE enrichment_trial_people SET name = ?, email = ?, opening_cents = ? WHERE id = ?').bind(n, e || null, c, p.id),
      logStmt(db, p.id, `Changed ${changes.join(', ')}`, by),
    ]);
  },

  async ceus(db, { id, year, ceus }, by) {
    const p = await person(db, id);
    if (!validYear(year)) throw new Invalid('That year is outside the trial');
    if (!Number.isInteger(ceus) || ceus < 0 || ceus > CEUS_NEEDED) throw new Invalid(`CEUs must be 0 to ${CEUS_NEEDED}`);
    const old = await db.prepare('SELECT ceus FROM enrichment_trial_ceus WHERE person_id = ? AND year = ?').bind(p.id, year).first();
    if ((old?.ceus ?? 0) === ceus) return;
    await db.batch([
      db.prepare('INSERT INTO enrichment_trial_ceus (person_id, year, ceus) VALUES (?, ?, ?) ON CONFLICT(person_id, year) DO UPDATE SET ceus = excluded.ceus')
        .bind(p.id, year, ceus),
      logStmt(db, p.id, `${year} CEUs ${old?.ceus ?? 0} → ${ceus}`, by),
    ]);
  },

  async spend(db, { id, date, amount, note }, by) {
    const p = await person(db, id);
    const d = validDate(date);
    const c = cents(amount, 'The amount');
    if (c <= 0) throw new Invalid('The amount must be more than zero');
    const t = String(note ?? '').trim().slice(0, 300);
    await db.batch([
      db.prepare('INSERT INTO enrichment_trial_spending (person_id, spent_on, amount_cents, note, entered_by) VALUES (?, ?, ?, ?, ?)')
        .bind(p.id, d, c, t || null, by),
      logStmt(db, p.id, `Spent ${usd(c)} on ${d}${t ? `: ${t}` : ''}`, by),
    ]);
  },

  // Spreadsheet view: a new total for the year. The difference is recorded as
  // its own entry (negative when the total went down) so the history stays
  // whole. `was` is the total the user was looking at.
  async spentTotal(db, { id, date, total, was }, by) {
    const p = await person(db, id);
    const d = validDate(date);
    const year = d.slice(0, 4);
    const c = String(total ?? '').trim() === '' ? 0 : cents(total, 'Spent');
    if (c < 0) throw new Invalid('Spent can\'t be less than zero');
    const now = await yearSpent(db, p.id, year);
    if (now !== was) throw new Invalid(`someone else just changed it to ${usd(now)}`);
    if (c === now) return;
    await db.batch([
      db.prepare('INSERT INTO enrichment_trial_spending (person_id, spent_on, amount_cents, note, entered_by) VALUES (?, ?, ?, ?, ?)')
        .bind(p.id, d, c - now, c > now ? 'Spreadsheet entry' : 'Spreadsheet correction', by),
      logStmt(db, p.id, `${year} spent ${usd(now)} → ${usd(c)}`, by),
    ]);
  },

  async void(db, { spendingId }, by) {
    const s = await db.prepare('SELECT * FROM enrichment_trial_spending WHERE id = ? AND voided_at IS NULL').bind(Number(spendingId) || 0).first();
    if (!s) throw new Invalid('That entry was already voided');
    if (await yearSpent(db, s.person_id, s.spent_on.slice(0, 4)) - s.amount_cents < 0) {
      throw new Invalid('A later correction depends on this entry. Void the correction first.');
    }
    await db.batch([
      db.prepare("UPDATE enrichment_trial_spending SET voided_by = ?, voided_at = datetime('now') WHERE id = ?").bind(by, s.id),
      logStmt(db, s.person_id, `Voided ${usd(s.amount_cents)} from ${s.spent_on}`, by),
    ]);
  },

  async rules(db, { benefit, capYears }, by, env) {
    const b = cents(benefit, 'The yearly benefit');
    if (b <= 0) throw new Invalid('The yearly benefit must be more than zero');
    if (!Number.isInteger(capYears) || capYears < 1 || capYears > 10) throw new Invalid('The cap must be 1 to 10 years');
    await putTrialRules(env, { benefitCents: b, capYears }, by);
    await logStmt(db, null, `Trial rules set to ${usd(b)} a year, capped at ${capYears} years`, by).run();
  },
};
