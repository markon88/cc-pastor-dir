// Professional Enrichment — Treasury's own copy of the record: a
// password-protected Excel file emailed monthly, with enough in it to rebuild
// everything if the app were ever gone.
//
// An owner sets the password in Settings. Only a one-way key made from it is
// kept (public/js/enrichment-password.js), which is enough to lock each file.
// Nobody can look the password up.

import { getSettings, ownerEmails, putSetting, SETTING_KEYS } from './enrichment.js';
import { recordState, ceusRequired, today, CEU_YEAR } from './enrichment-record.js';
import { workbook, encryptWorkbook, base64 } from './xlsx-encrypted.js';
import { sendEmail, renderEmail } from './email.js';

const LOCK_KEY = 'enrichment_backup_lock';           // { salt, hash }; never part of getSettings
const SEND_HOUR = 8;                                 // on the 1st, conference time

export async function getLock(db) {
  const row = await db.prepare('SELECT value FROM app_settings WHERE key = ?').bind(LOCK_KEY).first();
  return row ? JSON.parse(row.value) : null;
}

export async function setLock(env, { salt, hash } = {}, by) {
  const size = v => { try { return atob(v).length; } catch { return 0; } };
  if (typeof salt !== 'string' || typeof hash !== 'string' || size(salt) !== 16 || size(hash) !== 64) throw new Error('The password could not be saved');
  await putSetting(env, LOCK_KEY, JSON.stringify({ salt, hash }), by);
}

// Only people who can already see every balance may receive the file.
export async function treasuryEmails(env) {
  const { results } = await env.DB.prepare('SELECT email FROM enrichment_treasury_users WHERE revoked_at IS NULL ORDER BY email').all();
  return [...new Set([...ownerEmails(env), ...results.map(r => r.email)])];
}

export async function recipients(env) {
  const allowed = await treasuryEmails(env);
  return (await getSettings(env)).backupTo.filter(e => allowed.includes(e));
}

export function backupSheets(state) {
  const year = state.thisYear;
  const byId = new Map(state.people.map(p => [p.id, p]));
  const who = id => { const p = byId.get(id); return [p?.name ?? '', p?.email ?? '']; };
  const person = [{ label: 'Name', width: 28 }, { label: 'Email', width: 32 }];
  const yesNo = { true: 'Yes', false: 'No', exempt: 'Not required' };
  const transactions = state.people.flatMap(p => p.spending)
    .sort((a, b) => a.spent_on.localeCompare(b.spent_on) || a.id - b.id);
  return [
    {
      name: 'Balances',
      columns: [...person, { label: 'Year', width: 8 }, { label: 'Carried in', width: 14, money: true }, { label: 'CEUs completed', width: 16 },
        { label: 'Accrued', width: 14, money: true }, { label: 'Spent', width: 14, money: true }, { label: 'Balance', width: 14, money: true },
        { label: 'Lost over limit', width: 16, money: true }, { label: 'Office worker', width: 14 }, { label: `${state.firstYear} starting balance`, width: 22, money: true }],
      rows: state.people.map(p => {
        const y = p.years[year];
        return [p.name, p.email, year, y.carriedIn, yesNo[y.ceus] ?? '', y.added, y.spent, y.balance, y.lost,
          ceusRequired(Math.max(year, CEU_YEAR), p.ceuRules) ? 'No' : 'Yes', p.openingCents];
      }),
    },
    {
      name: 'Transactions',
      columns: [{ label: 'Number', width: 9 }, { label: 'Date', width: 12 }, ...person, { label: 'Amount', width: 14, money: true }, { label: 'What it was for', width: 44 },
        { label: 'Entered by', width: 28 }, { label: 'Entered (UTC)', width: 20 }, { label: 'Voided by', width: 28 }, { label: 'Voided (UTC)', width: 20 }],
      rows: transactions.map(s => [s.id, s.spent_on, ...who(s.person_id), s.amount_cents, s.note, s.entered_by, s.entered_at, s.voided_by, s.voided_at]),
    },
    {
      name: 'CEUs',
      columns: [...person, { label: 'Year', width: 8 }, { label: 'Marked complete by', width: 28 }, { label: 'Marked (UTC)', width: 20 }],
      rows: state.ceuMarks.map(c => [...who(c.person_id), c.year, c.marked_by, c.marked_at]),
    },
    {
      name: 'CEU requirement',
      columns: [...person, { label: 'From year', width: 11 }, { label: 'CEUs required', width: 15 }],
      rows: state.people.flatMap(p => p.ceuRules.map(r => [p.name, p.email, r.from_year, r.required ? 'Yes' : 'No (office worker)'])),
    },
    {
      name: 'Yearly accrual',
      columns: [{ label: 'From year', width: 22 }, { label: 'Amount a year', width: 15, money: true }],
      rows: state.accruals.map(a => [a.from_year || `Before ${CEU_YEAR}`, a.amount_cents]),
    },
    {
      name: 'Change history',
      columns: [{ label: 'When (UTC)', width: 20 }, ...person, { label: 'Change', width: 70 }, { label: 'By', width: 28 }],
      rows: state.log.map(l => [l.at, ...who(l.person_id), l.action, l.by_email]),
    },
  ];
}

export async function buildBackup(env) {
  const lock = await getLock(env.DB);
  if (!lock) throw new Error('Set the backup password first.');
  const state = await recordState(env.DB, -1);   // -1 = the whole history
  if (!state.people.length) throw new Error('There is nobody in the record yet.');
  return { filename: `enrichment-backup-${today()}.xlsx`, bytes: await encryptWorkbook(workbook(backupSheets(state)), lock) };
}

async function emailBackup(env, to) {
  const { filename, bytes } = await buildBackup(env);
  const month = new Date(`${today()}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const subject = `Professional Enrichment backup: ${month}`;
  const { html, text } = renderEmail({
    title: subject,
    heading: 'Professional Enrichment backup',
    paragraphs: [
      'Attached is a copy of the full record: balances, every transaction, CEUs and the change history. Keep it somewhere safe.',
      'Open it in Excel and enter the backup password. The Treasury owner set it in the app under Enrichment → Settings.',
    ],
    footer: 'Sent by the CC Pastors app to the Treasury staff chosen in its settings.',
  });
  await sendEmail(env, { to, subject, html, text, attachments: [{ filename, content: base64(bytes) }] });
}

const finish = (db, id, status, error = null) =>
  db.prepare("UPDATE enrichment_backups SET status = ?, error = ?, at = datetime('now') WHERE id = ?").bind(status, error, id).run();

export async function sendBackupNow(env, by) {
  const to = await recipients(env);
  if (!to.length) throw new Error('Choose who receives the backup first.');
  const row = await env.DB.prepare("INSERT INTO enrichment_backups (sent_to, status, by_email) VALUES (?, 'sending', ?) RETURNING id").bind(to.join(', '), by).first();
  try {
    await emailBackup(env, to);
  } catch (err) {
    await finish(env.DB, row.id, 'failed', String(err.message ?? err).slice(0, 500));
    throw err;
  }
  await finish(env.DB, row.id, 'sent');
  return to;
}

// Called hourly. Sends once a month, from the morning of the 1st, and tries
// again the next hour after a failure. Nothing goes out on Sabbath.
export async function runMonthlyBackup(env, now = new Date()) {
  const { backupOn } = await getSettings(env);
  if (!backupOn) return { ok: true, message: 'Skipped: monthly backup is off' };
  const local = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  if (local.getDay() === 6) return { ok: true, message: 'Skipped: Sabbath' };
  if (local.getDate() === 1 && local.getHours() < SEND_HOUR) return { ok: true, message: 'Skipped: too early' };

  const month = today(now).slice(0, 7);
  const to = await recipients(env);
  // Claims the month, so two runs can't both send. 'sending' for over an hour
  // means that run died part-way.
  const row = await env.DB.prepare(`
    INSERT INTO enrichment_backups (month, sent_to, status) VALUES (?, ?, 'sending')
    ON CONFLICT(month) DO UPDATE SET status = 'sending', sent_to = excluded.sent_to, at = datetime('now')
      WHERE status = 'failed' OR (status = 'sending' AND at < datetime('now', '-50 minutes'))
    RETURNING id
  `).bind(month, to.join(', ')).first();
  if (!row) return { ok: true, message: `Skipped: ${month} already sent` };
  try {
    if (!to.length) throw new Error('Nobody is chosen to receive it.');
    await emailBackup(env, to);
  } catch (err) {
    await finish(env.DB, row.id, 'failed', String(err.message ?? err).slice(0, 500));
    return { ok: false, message: `Backup failed: ${err.message}` };
  }
  await finish(env.DB, row.id, 'sent');
  return { ok: true, message: `Sent the ${month} backup` };
}
