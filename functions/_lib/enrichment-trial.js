// Professional Enrichment trial editor — the fund math and the sandbox state.
// Sandbox only: reads enrichment_rows once to seed itself, never writes to it.
//
// UNCONFIRMED: these are the rules as Mark understands them; Treasury has not
// signed off yet. Keep the results inside the trial until they do.
//   • Completing the year's 2 CEUs (yes or no; one earns nothing) adds
//     that year's benefit ($500 through 2026, $650 after).
//   • What carries into a year is capped at the previous four years' benefits
//     (2027 $2,000 · 2028 $2,150 · … · 2031 on $2,600). The excess is lost.
//   • 2026 begins from the balance Treasury already has, which includes that
//     year's accrual and spending so far. Only new spending comes off it.
//   • The most anyone can hold during a year is that cap plus the year's benefit.

import { putSetting } from './enrichment.js';

export const FIRST_YEAR = 2026;
export const CEU_YEAR = 2027;      // first year CEUs add a benefit and the cap applies
export const LAST_YEAR = 2032;
export const CEUS_NEEDED = 2;
const BENEFIT_THROUGH_2026 = 50000;
const RULES_KEY = 'enrichment_trial_rules';
export const DEFAULT_RULES = { benefitCents: 65000, capYears: 4 };

const benefitFor = (year, rules) => (year < CEU_YEAR ? BENEFIT_THROUGH_2026 : rules.benefitCents);

export function carryCap(year, rules) {
  let sum = 0;
  for (let y = year - rules.capYears; y < year; y++) sum += benefitFor(y, rules);
  return sum;
}

// ceus: { 2027: 2, … } (stored as a count, 0 or CEUS_NEEDED) · spent: { 2027: cents, … }
// → { 2027: { carriedIn, lost, added, spent, balance, cap, ceus: true|false }, … }
export function computeYears(openingCents, ceus, spent, rules) {
  const out = {};
  const used2026 = spent[FIRST_YEAR] ?? 0;
  let prev = openingCents - used2026;
  out[FIRST_YEAR] = { carriedIn: openingCents, lost: 0, added: 0, spent: used2026, balance: prev, cap: null, ceus: null };
  for (let year = CEU_YEAR; year <= LAST_YEAR; year++) {
    const cap = carryCap(year, rules);
    const carriedIn = Math.min(prev, cap);      // a negative balance carries in full
    const done = (ceus[year] ?? 0) >= CEUS_NEEDED;
    const added = done ? benefitFor(year, rules) : 0;
    const used = spent[year] ?? 0;
    const balance = carriedIn + added - used;
    out[year] = { carriedIn, lost: prev - carriedIn, added, spent: used, balance, cap, ceus: done };
    prev = balance;
  }
  return out;
}

export async function getTrialRules(db) {
  const row = await db.prepare('SELECT value FROM app_settings WHERE key = ?').bind(RULES_KEY).first();
  return row ? { ...DEFAULT_RULES, ...JSON.parse(row.value) } : { ...DEFAULT_RULES };
}

export const putTrialRules = (env, rules, by) => putSetting(env, RULES_KEY, JSON.stringify(rules), by);

export async function trialState(db) {
  const rules = await getTrialRules(db);
  const [people, ceus, spending, log] = (await db.batch([
    db.prepare('SELECT * FROM enrichment_trial_people ORDER BY name COLLATE NOCASE, id'),
    db.prepare('SELECT * FROM enrichment_trial_ceus'),
    db.prepare('SELECT * FROM enrichment_trial_spending ORDER BY spent_on, id'),
    db.prepare('SELECT * FROM enrichment_trial_log ORDER BY id DESC LIMIT 1000'),
  ])).map(r => r.results);

  const byId = new Map(people.map(p => [p.id, { ...p, ceus: {}, spent: {}, spending: [] }]));
  for (const c of ceus) { const p = byId.get(c.person_id); if (p) p.ceus[c.year] = c.ceus; }
  for (const s of spending) {
    const p = byId.get(s.person_id);
    if (!p) continue;
    p.spending.push(s);
    const y = s.spent_on.slice(0, 4);
    if (!s.voided_at) p.spent[y] = (p.spent[y] ?? 0) + s.amount_cents;
  }
  return {
    firstYear: FIRST_YEAR,
    ceuYear: CEU_YEAR,
    lastYear: LAST_YEAR,
    ceusNeeded: CEUS_NEEDED,
    rules,
    people: [...byId.values()].map(p => ({
      id: p.id, name: p.name, email: p.email, openingCents: p.opening_cents,
      spending: p.spending, years: computeYears(p.opening_cents, p.ceus, p.spent, rules),
    })),
    log,
  };
}
