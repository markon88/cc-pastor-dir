// Professional Enrichment → Settings: yearly accrual, what pastors see, the
// monthly backup, Treasury access, and the fund rules text.

import { $, api, esc, money, dollars, errBox, fmtDate, toast, confirmTap, saving } from './enrichment-shared.js';
import { passwordLock } from './enrichment-password.js';

const MIN_PASSWORD = 12;

let body, isOwner;
let data;   // { record, settings, access, backup }

export async function renderSettings(el, role) {
  body = el;
  isOwner = role === 'owner';
  try {
    const [record, settings, access, backup] = await Promise.all([
      api('/treasury/record'), api('/treasury/settings'), api('/treasury/users'), isOwner ? api('/treasury/backup') : null,
    ]);
    data = { record, settings, access, backup };
  } catch (err) {
    body.innerHTML = errBox(err.message);
    return;
  }
  if (el.isConnected) draw();
}

const ownerNote = '<p class="support-section-desc">Only the Treasury owner can change this.</p>';
const section = (title, html) => `<div class="support-section"><div class="support-section-title">${title}</div>${html}</div>`;

function draw() {
  body.innerHTML = [
    section('Yearly accrual', accrualHtml()),
    section('What pastors see', visibleHtml()),
    section('Monthly backup', isOwner ? backupHtml() : ownerNote),
    section('Who can see and edit everyone', accessHtml()),
    section('Contact and fund rules', rulesHtml()),
    isOwner && data.record.people.length ? section('Erase the record', eraseHtml()) : '',
  ].join('');
  wireAccrual();
  wireVisible();
  if (isOwner) wireBackup();
  wireAccess();
  wireRules();
  wireErase();
}

// Yearly accrual ─────────────────────────────────────────────────────────────
function accrualHtml() {
  const { accruals, thisYear, ceuYear, lastYear, fund } = data.record;
  const open = Math.max(thisYear, ceuYear);
  return `
    <p class="support-section-desc">What each person earns in a year. To change it, enter the new amount and the first year it applies to. Earlier years keep their amount, and the carryover limit adjusts by itself.</p>
    <table class="enr-table">
      <tr><th>From</th><th>Amount a year</th><th></th></tr>
      ${accruals.map(a => `<tr><td>${a.from_year || `Before ${ceuYear}`}</td><td>${money(a.amount_cents)}</td>
        <td>${isOwner && a.from_year > open ? `<button type="button" class="enrt-void-btn" data-remove-accrual="${a.from_year}">Remove</button>` : ''}</td></tr>`).join('')}
    </table>
    <p class="support-section-desc">Most that can carry in: ${Object.entries(fund).filter(([, f]) => f.cap !== null).map(([y, f]) => `${y} ${money(f.cap)}`).join(' · ')}</p>
    ${isOwner ? `
    <label class="support-section-desc" for="enrs-amount">New yearly amount</label>
    <input type="text" inputmode="decimal" id="enrs-amount" class="search-input" placeholder="0.00">
    <label class="support-section-desc" for="enrs-year">Starting in</label>
    <select id="enrs-year" class="search-input">${Array.from({ length: lastYear - ceuYear + 1 }, (_, i) => ceuYear + i).map(y => `<option ${y === Math.min(open + 1, lastYear) ? 'selected' : ''}>${y}</option>`).join('')}</select>
    <p class="support-section-desc" id="enrs-accrual-note"></p>
    <div class="detail-cta-row"><button type="button" class="support-btn" id="enrs-accrual">Save amount</button></div>` : ownerNote}`;
}

function wireAccrual() {
  if (!isOwner) return;
  const { thisYear } = data.record;
  const year = () => Number($('enrs-year').value);
  const btn = $('enrs-accrual');
  const note = () => {
    $('enrs-accrual-note').textContent = year() <= thisYear ? `${year()} has already started, so this recalculates balances people already have.` : '';
    delete btn.dataset.armed;
    btn.textContent = 'Save amount';
  };
  note();
  $('enrs-year').addEventListener('change', note);
  const send = payload => b => saving(b, async () => {
    data.record = await api('/treasury/record', { method: 'POST', body: payload() });
    draw();
    return 'Yearly accrual saved';
  });
  const save = send(() => ({ action: 'accrual', year: year(), amount: $('enrs-amount').value }));
  btn.addEventListener('click', () => {
    if (year() <= thisYear && btn.dataset.armed !== '1') {
      btn.dataset.armed = '1';
      btn.textContent = 'Tap again to confirm';
    } else save(btn);
  });
  body.querySelectorAll('[data-remove-accrual]').forEach(b => confirmTap(b, () =>
    send(() => ({ action: 'removeAccrual', year: Number(b.dataset.removeAccrual) }))(b)));
}

// What pastors see ───────────────────────────────────────────────────────────
function visibleHtml() {
  const { visibleToAll: on, guideToAll: guide } = data.settings;
  const missing = data.record.people.filter(p => !p.email).length;
  return `
    <p class="support-section-desc"><strong>Their own balance: ${on ? 'On' : 'Off'}.</strong> ${on
      ? 'Everyone in the record sees "My Enrichment" in their profile menu, with only their own balance and transactions.'
      : 'Only the Treasury people listed below see anything. Check the numbers and emails before turning this on.'}${missing ? ` ${missing} in the record have no email, so they ${on ? 'can\'t' : 'won\'t'} see theirs.` : ''}</p>
    ${isOwner ? `<div class="detail-cta-row"><button type="button" class="support-btn ${on ? 'support-btn-alt' : ''}" id="enrs-visible">${on ? 'Turn off' : 'Turn on for everyone'}</button></div>` : ''}
    <p class="support-section-desc"><strong>The flow chart: ${guide ? 'Shown' : 'Hidden'}.</strong> ${guide ? 'Pastors who see their balance see the "How it works" chart under it.' : 'Only Treasury sees the "How it works" chart.'}</p>
    ${isOwner ? `<div class="detail-cta-row"><button type="button" class="support-btn support-btn-alt" id="enrs-guide">${guide ? 'Hide it from pastors' : 'Show it to pastors'}</button></div>` : ownerNote}`;
}

function wireVisible() {
  const put = (b, change, done) => saving(b, async () => {
    const { settings } = await api('/treasury/settings', { method: 'PUT', body: change });
    data.settings = { ...data.settings, ...settings };
    draw();
    return done;
  });
  const { visibleToAll: on, guideToAll: guide } = data.settings;
  const v = $('enrs-visible');
  if (v && on) v.addEventListener('click', () => put(v, { visibleToAll: false }, 'Pastors no longer see their balances'));
  else if (v) confirmTap(v, () => put(v, { visibleToAll: true }, 'Pastors can now see their own balances'));
  $('enrs-guide')?.addEventListener('click', e => put(e.currentTarget, { guideToAll: !guide }, guide ? 'Flow chart hidden from pastors' : 'Pastors can see the flow chart'));
}

// Monthly backup ─────────────────────────────────────────────────────────────
function backupHtml() {
  const b = data.backup;
  return `
    <p class="support-section-desc">Emails an Excel file locked with a password: balances, every transaction with the person's email, CEUs, and the change history. It goes out on the 1st of each month (the next day if that's a Sabbath).</p>
    <p class="support-section-desc"><strong>1. Password: ${b.hasPassword ? 'Set' : 'Not set'}.</strong> The same one opens every month's file until you change it here. Keep it in a password manager: the app doesn't store it, so it can't be looked up. After a change, older files still open with the old one.</p>
    <label class="support-section-desc" for="enrs-pw">${b.hasPassword ? 'New password' : 'Password'} (at least ${MIN_PASSWORD} characters)</label>
    <input type="password" id="enrs-pw" class="search-input" autocomplete="new-password" maxlength="200">
    <label class="support-section-desc" for="enrs-pw2">Type it again</label>
    <input type="password" id="enrs-pw2" class="search-input" autocomplete="new-password" maxlength="200">
    <div class="detail-cta-row"><button type="button" class="support-btn ${b.hasPassword ? 'support-btn-alt' : ''}" id="enrs-pw-save">${b.hasPassword ? 'Change the password' : 'Set the password'}</button></div>
    <p class="support-section-desc"><strong>2. Who receives it.</strong> Only people with Treasury access can be chosen.</p>
    ${b.choices.map(e => `<label class="enrt-tick"><input type="checkbox" data-backup-to value="${esc(e)}" ${b.to.includes(e) ? 'checked' : ''}> ${esc(e)}</label>`).join('')}
    <p class="support-section-desc"><strong>3. Every month: ${b.on ? 'On' : 'Off'}.</strong> ${b.on ? '' : 'Turning it on sends this month\'s within the hour, then on the 1st.'}</p>
    <div class="detail-cta-row enrt-btns">
      ${b.on ? '<button type="button" class="support-btn" id="enrs-backup-save">Save who receives it</button>' : ''}
      <button type="button" class="support-btn ${b.on ? 'support-btn-alt' : ''}" id="enrs-backup-toggle">${b.on ? 'Turn off monthly backup' : 'Turn on monthly backup'}</button>
      <button type="button" class="support-btn support-btn-alt" id="enrs-backup-send">Email one now</button>
      <button type="button" class="support-btn support-btn-alt" id="enrs-backup-download">Download one now</button>
    </div>
    ${b.history.map(x => `<div class="item-sub">${x.status === 'failed' ? '<span class="enr-pill enr-pill-warn">Failed</span>' : x.status === 'sent' ? '<span class="enr-pill enr-pill-ok">Sent</span>' : '<span class="enr-pill">Sending</span>'} ${esc(fmtDate(x.at))}${x.month ? ' · monthly' : ''} · ${esc(x.sent_to || 'nobody')}${x.error ? ` · ${esc(x.error)}` : ''}</div>`).join('')}`;
}

function wireBackup() {
  const post = payload => api('/treasury/backup', { method: 'POST', body: payload });
  const chosen = () => [...body.querySelectorAll('[data-backup-to]:checked')].map(i => i.value);
  const save = async on => { data.backup = await post({ action: 'save', on, to: chosen() }); };

  $('enrs-pw-save').addEventListener('click', e => saving(e.currentTarget, async () => {
    const password = $('enrs-pw').value;
    if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters`);
    if (password !== password.trim()) throw new Error('The password can\'t start or end with a space');
    if (password !== $('enrs-pw2').value) throw new Error('The two passwords don\'t match');
    data.backup = await post({ action: 'password', lock: await passwordLock(password) });
    draw();
    return 'Backup password saved';
  }));
  $('enrs-backup-save')?.addEventListener('click', e => saving(e.currentTarget, async () => { await save(true); draw(); return 'Saved'; }));
  $('enrs-backup-toggle').addEventListener('click', e => saving(e.currentTarget, async () => {
    const on = !data.backup.on;
    await save(on);
    draw();
    return on ? 'Monthly backup is on' : 'Monthly backup is off';
  }));
  // Sends to whoever is ticked, saving that first so the two can't differ.
  $('enrs-backup-send').addEventListener('click', e => saving(e.currentTarget, async () => {
    await save(data.backup.on);
    try {
      const r = await post({ action: 'send' });
      data.backup = r;
      draw();
      return `Emailed to ${r.sentTo.join(', ')}`;
    } catch (err) {
      data.backup = await api('/treasury/backup');
      throw err;
    }
  }));
  $('enrs-backup-download').addEventListener('click', e => saving(e.currentTarget, async () => {
    const res = await fetch('/api/enrichment/treasury/backup?download=1', { cache: 'no-store' });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Download failed (${res.status})`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = res.headers.get('Content-Disposition')?.match(/filename="(.+?)"/)?.[1] ?? 'enrichment-backup.xlsx';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return 'Backup downloaded';
  }));
}

// Treasury access ────────────────────────────────────────────────────────────
function accessHtml() {
  const { owners, users } = data.access;
  return `
    <p class="support-section-desc">Everyone else sees only their own balance. App admins don't get access unless they're added here.</p>
    <div>
    ${owners.map(e => `<div class="list-item"><div class="item-name">${esc(e)}</div><div class="item-sub">Owner</div></div>`).join('')}
    ${users.map(u => `<div class="list-item"><div class="item-name">${esc(u.email)}</div>
      <div class="item-sub">Added by ${esc(u.granted_by ?? '')} · ${esc(fmtDate(u.granted_at))}
        ${isOwner ? `<button type="button" class="support-btn support-btn-alt msg-row-btn" data-revoke="${esc(u.email)}">Remove</button>` : ''}</div></div>`).join('')}
    </div>
    ${isOwner ? `
    <label class="support-section-desc" for="enrs-user">Add Treasury staff</label>
    <div class="enr-inline-form">
      <input type="email" id="enrs-user" class="search-input" placeholder="name@carolinasda.org">
      <button type="button" class="support-btn msg-row-btn" id="enrs-user-add">Add</button>
    </div>
    <p class="support-section-desc">People without a carolinasda.org address also need sign-in access from an app admin.</p>` : ownerNote}`;
}

function wireAccess() {
  const refresh = async () => {
    [data.access, data.backup] = await Promise.all([api('/treasury/users'), api('/treasury/backup')]);
    draw();
  };
  $('enrs-user-add')?.addEventListener('click', e => saving(e.currentTarget, async () => {
    await api('/treasury/users', { method: 'POST', body: { email: $('enrs-user').value } });
    await refresh();
    return 'Added';
  }));
  body.querySelectorAll('[data-revoke]').forEach(b => confirmTap(b, () => saving(b, async () => {
    await api(`/treasury/users?email=${encodeURIComponent(b.dataset.revoke)}`, { method: 'DELETE' });
    await refresh();
    return 'Removed';
  })));
}

// Contact and rules ──────────────────────────────────────────────────────────
function rulesHtml() {
  return `
    <label class="support-section-desc" for="enrs-contact">Questions go to (email shown to pastors)</label>
    <input type="email" id="enrs-contact" class="search-input" value="${esc(data.settings.contactEmail)}">
    <label class="support-section-desc" for="enrs-rules">Fund rules shown to pastors</label>
    <textarea id="enrs-rules" class="feedback-textarea msg-textarea" rows="12">${esc(data.settings.rules)}</textarea>
    <div class="msg-actions">
      <button type="button" class="support-btn support-btn-alt" id="enrs-rules-reset">Use the app's draft wording</button>
      <button type="button" class="support-btn" id="enrs-rules-save">Save</button>
    </div>`;
}

function wireRules() {
  $('enrs-rules-save').addEventListener('click', e => saving(e.currentTarget, async () => {
    const { settings } = await api('/treasury/settings', { method: 'PUT', body: { contactEmail: $('enrs-contact').value, rules: $('enrs-rules').value } });
    data.settings = { ...data.settings, ...settings };
    return 'Contact and rules saved';
  }));
  $('enrs-rules-reset').addEventListener('click', () => {
    $('enrs-rules').value = data.settings.defaultRules;
    toast('Draft wording filled in. Save to keep it.', 4000);
  });
}

// Erase ──────────────────────────────────────────────────────────────────────
function eraseHtml() {
  const inUse = data.settings.visibleToAll || data.backup.on;
  return inUse
    ? '<p class="support-section-desc">Locked while pastors can see their balances or the monthly backup is on.</p>'
    : `<p class="support-section-desc">For clearing practice entries before you start for real. Removes every person, balance, transaction and CEU for all of Treasury. It can't be undone.</p>
    <label class="support-section-desc" for="enrs-erase">Type ERASE to confirm</label>
    <input type="text" id="enrs-erase" class="search-input" autocomplete="off" autocapitalize="characters">
    <div class="detail-cta-row"><button type="button" class="support-btn support-btn-alt" id="enrs-erase-go">Erase everything</button></div>`;
}

function wireErase() {
  $('enrs-erase-go')?.addEventListener('click', e => saving(e.currentTarget, async () => {
    data.record = await api('/treasury/record', { method: 'POST', body: { action: 'erase', confirm: $('enrs-erase').value.trim() } });
    draw();
    return 'The record is empty';
  }));
}
