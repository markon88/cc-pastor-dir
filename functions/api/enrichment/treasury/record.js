import { json, getSettings, parseCurrencyCents } from '../../../_lib/enrichment.js';
import { recordState, ceusRequired, CEU_YEAR, FIRST_YEAR, thisYear, lastYear } from '../../../_lib/enrichment-record.js';

// The enrichment record (see functions/_lib/enrichment-record.js). Treasury-only
// through this folder's _middleware.js.
//   GET  → the whole record
//   POST → { action, … } make one change, then return the whole record
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const MAX_CENTS = 10_000_000;
const OWNER_ONLY = new Set(['load', 'erase', 'accrual', 'removeAccrual']);
const usd = cents => `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`;

class Invalid extends Error {}

export async function onRequestGet({ env }) {
  return json(await recordState(env.DB));
}

export async function onRequestPost({ request, env, data }) {
  const body = await request.json().catch(() => ({}));
  const handler = Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
  if (!handler) return json({ error: 'Unknown action' }, 400);
  if (OWNER_ONLY.has(body.action) && data.treasuryRole !== 'owner') {
    return json({ error: 'Only the Treasury owner can do this' }, 403);
  }
  try {
    await handler(env.DB, body, data.user.email, env);
  } catch (err) {
    if (err instanceof Invalid) return json({ error: err.message }, 400);
    throw err;
  }
  return json(await recordState(env.DB));
}

const logStmt = (db, personId, action, by) =>
  db.prepare('INSERT INTO enrichment_log (person_id, action, by_email) VALUES (?, ?, ?)').bind(personId, action, by);

async function person(db, id) {
  const p = await db.prepare('SELECT * FROM enrichment_people WHERE id = ?').bind(Number(id) || 0).first();
  if (!p) throw new Invalid('That person is no longer in the record');
  return p;
}

function cents(raw, label) {
  const c = parseCurrencyCents(raw);
  if (c === null || Math.abs(c) > MAX_CENTS) throw new Invalid(`${label} must be a dollar amount`);
  return c;
}

// Through next year, so early 2027 expenses can go in but a typo like 2062 can't.
function validDate(date) {
  const d = String(date ?? '');
  const parsed = new Date(`${d}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(+parsed) || parsed.toISOString().slice(0, 10) !== d) {
    throw new Invalid('A valid date is required');
  }
  const y = Number(d.slice(0, 4));
  if (y < FIRST_YEAR || y > thisYear() + 1) throw new Invalid(`The date must be in ${FIRST_YEAR} to ${thisYear() + 1}`);
  return d;
}

// CEUs can't be banked for a later year. 2027 is open early so Treasury can
// set up before the first CEU year starts.
function validCeuYear(year) {
  const max = Math.max(thisYear(), CEU_YEAR);
  if (!Number.isInteger(year) || year < CEU_YEAR || year > max) {
    throw new Invalid(max === CEU_YEAR ? `CEUs can only be marked for ${CEU_YEAR}` : `CEUs can be marked for ${CEU_YEAR} to ${max}, not ahead of time`);
  }
  return year;
}

function validRuleYear(year) {
  if (!Number.isInteger(year) || year < CEU_YEAR || year > lastYear()) throw new Invalid(`The year must be ${CEU_YEAR} to ${lastYear()}`);
  return year;
}

const ACTIONS = {
  // Starting balances from the last uploaded CSV (enrichment_rows). Its CEU
  // columns are ignored: 2027's CEUs get marked here.
  async load(db, _, by) {
    if (await db.prepare('SELECT 1 FROM enrichment_people LIMIT 1').first()) {
      throw new Invalid('The record already has people in it');
    }
    const { results } = await db.prepare('SELECT sheet_name, match_email, office_worker, years_json FROM enrichment_rows ORDER BY row_number').all();
    if (!results.length) throw new Invalid('Upload a CSV first');
    const taken = new Set();
    let blank = 0, noEmail = 0, office = 0;
    const stmts = results.flatMap((r, i) => {
      const balance = JSON.parse(r.years_json)[FIRST_YEAR]?.balance ?? null;
      if (balance === null) blank++;
      const email = r.match_email && !taken.has(r.match_email) ? r.match_email : null;
      if (email) taken.add(email); else noEmail++;
      const add = [db.prepare('INSERT INTO enrichment_people (id, name, email, opening_cents) VALUES (?, ?, ?, ?)').bind(i + 1, r.sheet_name, email, balance ?? 0)];
      if (r.office_worker === 1) {
        office++;
        add.push(db.prepare('INSERT INTO enrichment_ceu_rules (person_id, from_year, required) VALUES (?, ?, 0)').bind(i + 1, CEU_YEAR));
      }
      return add;
    });
    stmts.push(logStmt(db, null, `Loaded ${FIRST_YEAR} starting balances for ${results.length} people, ${office} of them office workers`
      + (blank ? `; ${blank} had no balance and start at $0` : '') + (noEmail ? `; ${noEmail} still need an email` : ''), by));
    await db.batch(stmts);
  },

  // For clearing practice entries. Refused once anyone else relies on the record.
  async erase(db, { confirm }, by, env) {
    const s = await getSettings(env);
    if (s.visibleToAll || s.backupOn) throw new Invalid('The record is in use. Turn off the pastors\' view and the monthly backup before erasing it.');
    if (confirm !== 'ERASE') throw new Invalid('Type ERASE to confirm');
    await db.batch(['people', 'ceu_rules', 'ceus', 'spending', 'log'].map(t => db.prepare(`DELETE FROM enrichment_${t}`))
      .concat(logStmt(db, null, 'Erased the record', by)));
  },

  async person(db, { id, name, email, opening, officeWorker }, by) {
    const n = String(name ?? '').trim().slice(0, 200);
    const e = String(email ?? '').trim().toLowerCase();
    if (!n) throw new Invalid('A name is required');
    if (!e && !id) throw new Invalid('An email is required');
    if (e && !EMAIL_RE.test(e)) throw new Invalid('That email is not valid');
    const c = cents(opening, 'The starting balance');
    const p = id ? await person(db, id) : null;
    if (p?.email && !e) throw new Invalid('An email is required');
    if (e) {
      const other = await db.prepare('SELECT name FROM enrichment_people WHERE email = ? AND id != ?').bind(e, p?.id ?? 0).first();
      if (other) throw new Invalid(`${other.name} already has that email`);
    }
    if (!p) {
      const row = await db.prepare('INSERT INTO enrichment_people (name, email, opening_cents) VALUES (?, ?, ?) RETURNING id').bind(n, e, c).first();
      const stmts = [logStmt(db, row.id, `Added with a starting balance of ${usd(c)}${officeWorker === true ? ', as an office worker (CEUs not required)' : ''}`, by)];
      if (officeWorker === true) {
        stmts.push(db.prepare('INSERT INTO enrichment_ceu_rules (person_id, from_year, required) VALUES (?, ?, 0)').bind(row.id, CEU_YEAR));
      }
      await db.batch(stmts);
      return;
    }
    const changes = [];
    if (p.name !== n) changes.push(`name ${p.name} → ${n}`);
    if ((p.email ?? '') !== e) changes.push(`email ${p.email ?? 'none'} → ${e}`);
    if (p.opening_cents !== c) changes.push(`starting balance ${usd(p.opening_cents)} → ${usd(c)}`);
    if (!changes.length) return;
    await db.batch([
      db.prepare('UPDATE enrichment_people SET name = ?, email = ?, opening_cents = ? WHERE id = ?').bind(n, e || null, c, p.id),
      logStmt(db, p.id, `Changed ${changes.join(', ')}`, by),
    ]);
  },

  // The quick fill-in list for people loaded without an email.
  async email(db, { id, email }, by) {
    const p = await person(db, id);
    await ACTIONS.person(db, { id: p.id, name: p.name, email, opening: p.opening_cents / 100 }, by);
  },

  // Whether CEUs are required from `year` on. Earlier years keep what they had.
  async ceuRule(db, { id, year, required }, by) {
    const p = await person(db, id);
    validRuleYear(year);
    if (typeof required !== 'boolean') throw new Invalid('Choose pastor or office worker');
    const { results: rules } = await db.prepare('SELECT from_year, required FROM enrichment_ceu_rules WHERE person_id = ?').bind(p.id).all();
    const laterChange = rules.some(r => r.from_year > year);
    if (ceusRequired(year, rules) === required && !laterChange) return;
    await db.batch([
      db.prepare('DELETE FROM enrichment_ceu_rules WHERE person_id = ? AND from_year >= ?').bind(p.id, year),
      db.prepare('INSERT INTO enrichment_ceu_rules (person_id, from_year, required) VALUES (?, ?, ?)').bind(p.id, year, required ? 1 : 0),
      logStmt(db, p.id, required ? `CEUs required from ${year} on` : `Office worker from ${year} on (CEUs not required)`, by),
    ]);
  },

  async ceus(db, { id, year, done }, by) {
    const p = await person(db, id);
    validCeuYear(year);
    if (typeof done !== 'boolean') throw new Invalid('CEUs must be yes or no');
    const { results: rules } = await db.prepare('SELECT from_year, required FROM enrichment_ceu_rules WHERE person_id = ?').bind(p.id).all();
    if (!ceusRequired(year, rules)) throw new Invalid(`CEUs aren't required for ${p.name} in ${year}`);
    const was = !!(await db.prepare('SELECT 1 FROM enrichment_ceus WHERE person_id = ? AND year = ?').bind(p.id, year).first());
    if (was === done) return;
    await db.batch([
      done
        ? db.prepare('INSERT OR IGNORE INTO enrichment_ceus (person_id, year, marked_by) VALUES (?, ?, ?)').bind(p.id, year, by)
        : db.prepare('DELETE FROM enrichment_ceus WHERE person_id = ? AND year = ?').bind(p.id, year),
      logStmt(db, p.id, `${year} CEUs marked ${done ? 'completed' : 'not completed'}`, by),
    ]);
  },

  async spend(db, { id, date, amount, note }, by) {
    const p = await person(db, id);
    const d = validDate(date);
    const c = cents(amount, 'The amount');
    if (c <= 0) throw new Invalid('The amount must be more than zero');
    const t = String(note ?? '').trim().slice(0, 300);
    if (!t) throw new Invalid('Enter what it was for');
    await db.batch([
      db.prepare('INSERT INTO enrichment_spending (person_id, spent_on, amount_cents, note, entered_by) VALUES (?, ?, ?, ?, ?)').bind(p.id, d, c, t, by),
      logStmt(db, p.id, `Spent ${usd(c)} on ${d}: ${t}`, by),
    ]);
  },

  async void(db, { spendingId }, by) {
    const s = await db.prepare('SELECT * FROM enrichment_spending WHERE id = ? AND voided_at IS NULL').bind(Number(spendingId) || 0).first();
    if (!s) throw new Invalid('That entry was already voided');
    await db.batch([
      db.prepare("UPDATE enrichment_spending SET voided_by = ?, voided_at = datetime('now') WHERE id = ?").bind(by, s.id),
      logStmt(db, s.person_id, `Voided ${usd(s.amount_cents)} from ${s.spent_on}: ${s.note}`, by),
    ]);
  },

  async accrual(db, { year, amount }, by) {
    validRuleYear(year);
    const c = cents(amount, 'The yearly amount');
    if (c <= 0) throw new Invalid('The yearly amount must be more than zero');
    const old = await db.prepare('SELECT amount_cents FROM enrichment_accruals WHERE from_year = ?').bind(year).first();
    if (old?.amount_cents === c) return;
    await db.batch([
      db.prepare(`INSERT INTO enrichment_accruals (from_year, amount_cents, set_by) VALUES (?, ?, ?)
        ON CONFLICT(from_year) DO UPDATE SET amount_cents = excluded.amount_cents, set_by = excluded.set_by, set_at = datetime('now')`).bind(year, c, by),
      logStmt(db, null, `Yearly accrual set to ${usd(c)} from ${year} on${old ? ` (was ${usd(old.amount_cents)})` : ''}`, by),
    ]);
  },

  async removeAccrual(db, { year }, by) {
    const old = await db.prepare('SELECT amount_cents FROM enrichment_accruals WHERE from_year = ?').bind(Number(year) || 0).first();
    if (!old) throw new Invalid('That amount was already removed');
    if (year <= Math.max(thisYear(), CEU_YEAR)) throw new Invalid('Only an amount that hasn\'t started yet can be removed');
    await db.batch([
      db.prepare('DELETE FROM enrichment_accruals WHERE from_year = ?').bind(year),
      logStmt(db, null, `Removed the ${usd(old.amount_cents)} yearly accrual planned for ${year}`, by),
    ]);
  },
};
