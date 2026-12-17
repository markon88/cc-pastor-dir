// Professional Enrichment — the record and the fund math. Tables:
// migrations/028_enrichment_record.sql.
//
// The rules:
//   • Each year has an accrual ($500 through 2026, $650 from 2027, and whatever
//     Treasury enters after that, by the year it takes effect).
//   • Pastors get the year's accrual once Treasury marks that year's 2 CEUs
//     complete. All or nothing; CEUs can't be saved up for another year.
//     Office workers don't need CEUs and get it at the start of the year.
//   • What carries into a year is capped at the previous four years' accruals
//     (2027 $2,000 · 2028 $2,150 · …). The excess is lost. A balance below
//     zero carries in full.
//   • 2026 begins from the balance Treasury already had, which includes that
//     year's accrual and spending so far. Only new spending comes off it.

import { identityEmails } from './enrichment.js';

export const FIRST_YEAR = 2026;
export const CEU_YEAR = 2027;      // first year CEUs, accruals and the cap are worked out here
export const CAP_YEARS = 4;

// Today in the conference's time zone, YYYY-MM-DD.
export const today = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
export const thisYear = () => Number(today().slice(0, 4));
export const lastYear = () => thisYear() + 5;

// accruals: rows { from_year, amount_cents }, any order
export function accrualFor(year, accruals) {
  let best = null;
  for (const a of accruals) if (a.from_year <= year && (!best || a.from_year > best.from_year)) best = a;
  return best?.amount_cents ?? 0;
}

export function carryCap(year, accruals) {
  let sum = 0;
  for (let y = year - CAP_YEARS; y < year; y++) sum += accrualFor(y, accruals);
  return sum;
}

// rules: rows { from_year, required }, any order. Required unless told otherwise.
export function ceusRequired(year, rules) {
  let best = null;
  for (const r of rules) if (r.from_year <= year && (!best || r.from_year > best.from_year)) best = r;
  return best ? !!best.required : true;
}

// person: { openingCents, ceuRules, ceus: Set of years, spent: { 2027: cents } }
// → { 2027: { carriedIn, lost, added, spent, balance, cap, ceus }, … }
// ceus: true | false | 'exempt' | null (before CEU_YEAR)
export function computeYears(person, accruals, through) {
  const out = {};
  const used = person.spent[FIRST_YEAR] ?? 0;
  let prev = person.openingCents - used;
  out[FIRST_YEAR] = { carriedIn: person.openingCents, lost: 0, added: 0, spent: used, balance: prev, cap: null, ceus: null };
  for (let year = CEU_YEAR; year <= through; year++) {
    const cap = carryCap(year, accruals);
    const carriedIn = Math.min(prev, cap);
    const ceus = ceusRequired(year, person.ceuRules) ? person.ceus.has(year) : 'exempt';
    const added = ceus ? accrualFor(year, accruals) : 0;
    const spent = person.spent[year] ?? 0;
    const balance = carriedIn + added - spent;
    out[year] = { carriedIn, lost: prev - carriedIn, added, spent, balance, cap, ceus };
    prev = balance;
  }
  return out;
}

const SPENDING_ORDER = 'ORDER BY spent_on, id';

function assemble(people, rules, ceus, spending, accruals, through) {
  const byId = new Map(people.map(p => [p.id, {
    id: p.id, name: p.name, email: p.email, openingCents: p.opening_cents, ceuRules: [], ceus: new Set(), spent: {}, spending: [],
  }]));
  for (const r of rules) byId.get(r.person_id)?.ceuRules.push({ from_year: r.from_year, required: r.required });
  for (const c of ceus) byId.get(c.person_id)?.ceus.add(c.year);
  for (const s of spending) {
    const p = byId.get(s.person_id);
    if (!p) continue;
    p.spending.push(s);
    const y = s.spent_on.slice(0, 4);
    if (!s.voided_at) p.spent[y] = (p.spent[y] ?? 0) + s.amount_cents;
  }
  const roleYear = Math.max(thisYear(), CEU_YEAR);
  return [...byId.values()].map(({ ceus: c, spent, ...p }) => ({
    ...p, officeWorker: !ceusRequired(roleYear, p.ceuRules), years: computeYears({ ...p, ceus: c, spent }, accruals, through),
  }));
}

// Numbers every screen needs, independent of any person.
function fundInfo(accruals, through) {
  const years = {};
  for (let y = FIRST_YEAR; y <= through; y++) {
    years[y] = { accrual: accrualFor(y, accruals), cap: y >= CEU_YEAR ? carryCap(y, accruals) : null };
  }
  return { firstYear: FIRST_YEAR, ceuYear: CEU_YEAR, thisYear: thisYear(), lastYear: through, capYears: CAP_YEARS, fund: years };
}

export async function recordState(db, logLimit = 1000) {
  const [people, rules, ceus, spending, accruals, log] = (await db.batch([
    db.prepare('SELECT * FROM enrichment_people ORDER BY name COLLATE NOCASE, id'),
    db.prepare('SELECT * FROM enrichment_ceu_rules'),
    db.prepare('SELECT * FROM enrichment_ceus'),
    db.prepare(`SELECT * FROM enrichment_spending ${SPENDING_ORDER}`),
    db.prepare('SELECT * FROM enrichment_accruals ORDER BY from_year'),
    db.prepare('SELECT * FROM enrichment_log ORDER BY id DESC LIMIT ?').bind(logLimit),
  ])).map(r => r.results);
  const through = lastYear();
  return {
    ...fundInfo(accruals, through),
    accruals,
    people: assemble(people, rules, ceus, spending, accruals, through),
    ceuMarks: ceus,
    log,
  };
}

async function ownPeople(email, db) {
  const emails = await identityEmails(email, db);
  const { results } = await db.prepare(
    `SELECT * FROM enrichment_people WHERE email IN (${emails.map(() => '?').join(',')}) ORDER BY id`
  ).bind(...emails).all();
  return results;
}

export const hasOwnRecord = async (email, db) => (await ownPeople(email, db)).length > 0;

// What one login may see: its own record through this year, without who
// entered what or anything voided. Reads no one else's rows.
export async function ownState(email, db) {
  const people = await ownPeople(email, db);
  if (!people.length) return null;
  const inIds = `person_id IN (${people.map(() => '?').join(',')})`;
  const ids = people.map(p => p.id);
  const [rules, ceus, spending, accruals] = (await db.batch([
    db.prepare(`SELECT * FROM enrichment_ceu_rules WHERE ${inIds}`).bind(...ids),
    db.prepare(`SELECT * FROM enrichment_ceus WHERE ${inIds}`).bind(...ids),
    db.prepare(`SELECT id, person_id, spent_on, amount_cents, note FROM enrichment_spending WHERE ${inIds} AND voided_at IS NULL ${SPENDING_ORDER}`).bind(...ids),
    db.prepare('SELECT * FROM enrichment_accruals'),
  ])).map(r => r.results);
  const through = thisYear();
  return {
    ...fundInfo(accruals, Math.max(through, CEU_YEAR)),
    lastYear: through,
    people: assemble(people, rules, ceus, spending.filter(s => Number(s.spent_on.slice(0, 4)) <= through), accruals, through)
      .map(({ openingCents, ceuRules, ...p }) => p),
  };
}
