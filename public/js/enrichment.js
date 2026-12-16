// Professional Enrichment — read-only view of enrichment-fund balances kept
// by Treasury in a Google Sheet (see functions/_lib/enrichment.js).
//
//   renderMyEnrichmentView  → profile menu "My Enrichment": your own row only
//   renderTreasuryView      → Treasury tab: All · Sync · Trial editor · Access
//
// The app never edits balances. Corrections happen on Treasury's Sheet. The
// trial editor (enrichment-trial.js) is a separate sandbox.

import { renderTrialEditor } from './enrichment-trial.js';

let container = null;
let treasuryRole = null;          // 'owner' | 'treasury'
let tView = 'all';                // 'all' | 'sync' | 'trial' | 'access'
let tSearch = '';
let tRows = null;

function esc(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = cents => (cents === null || cents === undefined ? '—' : usd.format(cents / 100));

function fmtDate(sqlTime) {
  if (!sqlTime) return 'never';
  return new Date(sqlTime.replace(' ', 'T') + 'Z').toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

async function api(path, opts = {}) {
  const res = await fetch(`/api/enrichment${path}`, {
    cache: 'no-store',
    method: opts.method ?? 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// Where requests are submitted: Start Process → "Professional Enrichment
// Funds Application". The app never takes submissions itself.
const LASERFICHE_URL = 'https://laserfiche.carolinasda.org/forms';

const errBox = msg => `<div class="msg-error-box">${esc(msg)}</div>`;

// CEU flags by year, e.g. [['2027', true]]
const ceuYears = row => Object.entries(row.years ?? {})
  .filter(([, y]) => y.ceu !== undefined)
  .sort(([a], [b]) => a.localeCompare(b));

const ceuLabel = v => (v === true ? 'Documented' : v === false ? 'Not documented yet' : 'Not recorded');
const ceuClass = v => (v === true ? 'enr-pill-ok' : v === false ? 'enr-pill-warn' : '');

// The parts of My Enrichment below the balance. Shared with the trial
// editor's pastor preview so the two always match.
const pastorSections = ({ contactEmail, rules }) => `
    ${contactEmail ? `<div class="detail-cta-row"><a class="support-btn" href="mailto:${esc(contactEmail)}?subject=${encodeURIComponent('Professional Enrichment question')}">Email Treasury with a question</a></div>` : ''}
    <div class="support-section">
      <div class="support-section-title">Submit a request</div>
      <p class="support-section-desc">Your CEU screenshot and your yearly spend-or-accrue request go in through Laserfiche. Choose <strong>Start Process</strong>, then search for <strong>Professional Enrichment Funds Application</strong>.</p>
      <div class="detail-cta-row"><a class="support-btn" href="${LASERFICHE_URL}" target="_blank" rel="noopener">Open Laserfiche Forms</a></div>
    </div>
    <div class="support-section">
      <div class="support-section-title">How the fund works</div>
      <div class="enr-rules">${esc(rules)}</div>
    </div>`;

// ── My Enrichment ────────────────────────────────────────────────────────────
export async function renderMyEnrichmentView(el) {
  el.innerHTML = `
    <div class="list-header"><div class="view-title">My Enrichment</div></div>
    <div class="support-body" id="enr-body"><p class="support-section-desc">Loading…</p></div>
  `;
  const body = el.querySelector('#enr-body');
  let data;
  try {
    data = await api('/me');
  } catch (err) {
    body.innerHTML = err.message === 'Not found'
      ? '<p class="support-section-desc">No Professional Enrichment balance was found for your account.</p>'
      : errBox(err.message);
    return;
  }

  const many = data.rows.length > 1;
  const card = r => `
    <div class="support-section">
      ${many ? `<div class="support-section-title">${esc(r.name)}</div>` : ''}
      <div class="enr-balance-label">Balance${r.currentYear ? ` · ${esc(r.currentYear)}` : ''}</div>
      <div class="enr-balance">${money(r.currentBalanceCents)}</div>
      <div class="enr-facts">
        ${ceuYears(r).map(([year, y]) => `
          <div><span class="enr-fact-label">${esc(year)} CEUs</span>
            <span class="enr-pill ${ceuClass(y.ceu)}">${ceuLabel(y.ceu)}</span></div>`).join('')}
      </div>
    </div>`;

  body.innerHTML = `
    ${data.rows.map(card).join('')}
    <p class="support-section-desc">Last updated from Treasury: ${esc(fmtDate(data.lastSyncedAt))}. Balances are kept by Treasury; this page only shows them.</p>
    ${pastorSections(data)}
  `;
}

// ── Treasury ─────────────────────────────────────────────────────────────────
export function renderTreasuryView(el, role) {
  container = el;
  treasuryRole = role;
  renderTreasuryTop();
}

function renderTreasuryTop() {
  container.innerHTML = `
    <div class="list-header">
      <div class="view-title">Professional Enrichment</div>
      <div class="sort-toggle sort-toggle-3">
        <button type="button" class="sort-btn ${tView === 'all' ? 'active' : ''}" data-enr-view="all">All</button>
        <button type="button" class="sort-btn ${tView === 'sync' ? 'active' : ''}" data-enr-view="sync">Sync</button>
        <button type="button" class="sort-btn ${tView === 'trial' ? 'active' : ''}" data-enr-view="trial">Trial editor</button>
        <button type="button" class="sort-btn ${tView === 'access' ? 'active' : ''}" data-enr-view="access">Access</button>
      </div>
    </div>
    <div class="support-body" id="enr-body"><p class="support-section-desc">Loading…</p></div>
  `;
  container.querySelectorAll('[data-enr-view]').forEach(b => b.addEventListener('click', () => {
    tView = b.dataset.enrView;
    renderTreasuryTop();
  }));
  if (tView === 'all') loadAll();
  else if (tView === 'sync') loadSync();
  else if (tView === 'trial') renderTrialEditor(document.getElementById('enr-body'), { api, esc, money, errBox, fmtDate, pastorSections, ceuLabel, ceuClass });
  else loadAccess();
}

// All ────────────────────────────────────────────────────────────────────────
async function loadAll() {
  const body = document.getElementById('enr-body');
  try {
    const data = await api('/treasury/rows');
    tRows = data.rows;
    body.innerHTML = `
      <input type="search" id="enr-search" class="search-input" placeholder="Search by name" autocomplete="off" value="${esc(tSearch)}">
      <div class="enr-filters">
        <p class="support-section-desc" id="enr-summary"></p>
      </div>
      <div id="enr-list"></div>
      <p class="support-section-desc">Last synced ${esc(fmtDate(data.lastSyncedAt))}. To change a number, edit the Sheet; the app picks it up on the next sync.</p>
    `;
    const search = document.getElementById('enr-search');
    search.addEventListener('input', e => { tSearch = e.target.value; drawAll(); });
    drawAll();
  } catch (err) {
    body.innerHTML = errBox(err.message);
  }
}

function drawAll() {
  const list = document.getElementById('enr-list');
  if (!list || !tRows) return;
  const q = tSearch.trim().toLowerCase();
  const rows = q ? tRows.filter(r => r.name.toLowerCase().includes(q) || (r.matchEmail ?? '').includes(q)) : tRows;
  const unmatched = tRows.filter(r => !r.matchEmail).length;
  document.getElementById('enr-summary').textContent =
    `${tRows.length} on the Sheet · ${unmatched} not linked to a login`;

  if (!tRows.length) {
    list.innerHTML = '<p class="support-section-desc">No rows yet. Run a sync from the Sync tab.</p>';
    return;
  }
  list.innerHTML = rows.map(r => `
    <div class="list-item enr-row" data-row="${r.rowNumber}">
      <div class="item-name">${esc(r.name)}</div>
      <div class="item-sub">
        ${money(r.currentBalanceCents)}${r.currentYear ? ` (${esc(r.currentYear)})` : ''}
        ${ceuYears(r).map(([y, v]) => `· <span class="enr-pill ${ceuClass(v.ceu)}">${esc(y)} CEU ${v.ceu === true ? '✓' : v.ceu === false ? '✗' : '?'}</span>`).join(' ')}
        ${r.matchEmail ? '' : '<span class="enr-pill enr-pill-warn">Not linked</span>'}
      </div>
      <div class="enr-row-detail hidden"></div>
    </div>`).join('') || '<p class="support-section-desc">No matches.</p>';

  list.querySelectorAll('.enr-row').forEach(item => item.addEventListener('click', () => {
    const detail = item.querySelector('.enr-row-detail');
    const r = tRows.find(x => String(x.rowNumber) === item.dataset.row);
    if (!detail.classList.contains('hidden')) { detail.classList.add('hidden'); return; }
    const years = Object.entries(r.years).sort(([a], [b]) => a.localeCompare(b));
    detail.innerHTML = `
      <table class="enr-table">
        <tr><th>Year</th><th>Balance</th><th>CEUs</th></tr>
        ${years.map(([y, v]) => `<tr><td>${esc(y)}</td><td>${money(v.balance)}</td><td>${v.ceu === undefined ? '' : ceuLabel(v.ceu)}</td></tr>`).join('')}
      </table>
      <div class="item-sub">MAX BALANCE on the Sheet: ${money(r.maxBalanceCents)} (not shown to pastors yet) · Year CEU completed: ${esc(r.yearCeuCompleted ?? '—')}</div>
      <div class="item-sub">${r.matchEmail
        ? `Shown to ${esc(r.matchEmail)} (matched by ${esc(MATCH_LABEL[r.matchMethod] ?? r.matchMethod)})`
        : `Not shown to anyone: ${esc(r.matchProblem ?? 'not matched')}. Link it on the Sync tab.`}</div>
    `;
    detail.classList.remove('hidden');
  }));
}

const MATCH_LABEL = {
  eadventist_id: 'eAdventist ID',
  email: 'email on the Sheet',
  manual: 'a Treasury link',
  name: 'name',
};

// Sync ───────────────────────────────────────────────────────────────────────
async function loadSync() {
  const body = document.getElementById('enr-body');
  let s, settings;
  try {
    [s, settings] = await Promise.all([api('/treasury/sync'), api('/treasury/settings')]);
  } catch (err) {
    body.innerHTML = errBox(err.message);
    return;
  }
  const last = s.runs.find(r => r.status === 'ok');
  const latest = s.runs[0];

  body.innerHTML = `
    <div class="support-section">
      <div class="support-section-title">Sheet sync</div>
      ${s.usingSample ? '<p class="support-section-desc"><strong>Using made-up sample data</strong> (development mode).</p>'
        : s.sheetConfigured ? '' : '<p class="support-section-desc"><strong>The Sheet connection isn\'t set up yet.</strong></p>'}
      <p class="support-section-desc">Last good sync: ${esc(fmtDate(last?.started_at))}${last ? ` · ${last.row_count} rows, ${last.matched_count} linked` : ''}</p>
      ${latest && latest.status === 'error' ? errBox(`Last attempt (${fmtDate(latest.started_at)}) failed: ${latest.error}`) : ''}
      <p class="support-section-desc">Reads the "${esc(s.sheetTab)}" tab about every ${s.intervalHours} hour${s.intervalHours === 1 ? '' : 's'}. The app never writes to the Sheet.</p>
      <div class="detail-cta-row"><button type="button" class="support-btn" id="enr-sync-now">Sync now</button></div>
      <p id="enr-sync-msg" class="support-section-desc"></p>
    </div>

    <div class="support-section">
      <div class="support-section-title">Upload a CSV instead</div>
      <p class="support-section-desc">In Google Sheets, open the "${esc(s.sheetTab)}" tab and choose <strong>File → Download → Comma-separated values (.csv)</strong>. Upload that file here. It replaces the app's copy, just like a sync. The file itself isn't kept.</p>
      <div class="enr-inline-form">
        <input type="file" id="enr-csv-file" accept=".csv,text/csv">
        <button type="button" class="support-btn msg-row-btn" id="enr-csv-upload">Upload</button>
      </div>
      <p id="enr-csv-msg" class="support-section-desc"></p>
    </div>

    <div class="support-section" style="gap:0;">
      <div class="support-section-title">Not linked to anyone (${s.unmatched.length})</div>
      <p class="support-section-desc" style="margin:6px 0;">These rows aren't shown to anyone yet. Enter the email the person signs in with. Use this for staff who aren't in the pastor directory, or when two people share a name. An EMAIL column on the Sheet does the same job and takes priority.</p>
      ${s.unmatched.length ? s.unmatched.map(u => `
        <div class="list-item enr-link-row">
          <div class="item-name">${esc(u.sheet_name)} <span class="item-sub">row ${u.row_number}</span></div>
          <div class="item-sub">${esc(u.match_problem ?? '')}</div>
          <div class="enr-inline-form">
            <input type="email" class="search-input" placeholder="their sign-in email" data-link-email="${esc(u.sheet_name)}">
            <button type="button" class="support-btn msg-row-btn" data-link-name="${esc(u.sheet_name)}">Link</button>
          </div>
        </div>`).join('') : '<p class="support-section-desc">Every row is linked.</p>'}
    </div>

    ${s.links.length ? `
    <div class="support-section" style="gap:0;">
      <div class="support-section-title">Treasury links</div>
      ${s.links.map(l => `
        <div class="list-item">
          <div class="item-name">${esc(l.sheet_name ?? l.name_key)} → ${esc(l.email)}</div>
          <div class="item-sub">by ${esc(l.linked_by ?? '')} · ${esc(fmtDate(l.linked_at))}${l.sheet_name ? '' : ' · name no longer on the Sheet'}
            <button type="button" class="support-btn support-btn-alt msg-row-btn" data-unlink="${esc(l.name_key)}">Unlink</button></div>
        </div>`).join('')}
    </div>` : ''}

    <div class="support-section">
      <div class="support-section-title">Settings</div>
      <label class="support-section-desc">Sync every (hours)</label>
      <input type="number" min="1" max="744" id="enr-interval" class="search-input" value="${settings.intervalHours}">
      <label class="support-section-desc">Sheet tab name</label>
      <input type="text" id="enr-tab" class="search-input" value="${esc(settings.sheetTab)}">
      <label class="support-section-desc">Questions go to (email shown to pastors)</label>
      <input type="email" id="enr-contact" class="search-input" value="${esc(settings.contactEmail)}">
      <label class="support-section-desc">Fund rules shown to pastors</label>
      <textarea id="enr-rules" class="feedback-textarea msg-textarea" rows="12">${esc(settings.rules)}</textarea>
      <div class="msg-actions">
        <button type="button" class="support-btn support-btn-alt" id="enr-rules-reset">Reset rules to draft</button>
        <button type="button" class="support-btn" id="enr-settings-save">Save settings</button>
      </div>
      <p id="enr-settings-msg" class="support-section-desc"></p>
    </div>
  `;

  document.getElementById('enr-sync-now').addEventListener('click', async e => {
    const btn = e.currentTarget;
    const msg = document.getElementById('enr-sync-msg');
    btn.disabled = true;
    msg.textContent = 'Syncing…';
    try {
      const r = await api('/treasury/sync', { method: 'POST' });
      msg.textContent = `Done: ${r.rowCount} rows, ${r.matchedCount} linked.`;
      setTimeout(loadSync, 800);
    } catch (err) {
      msg.textContent = '';
      msg.insertAdjacentHTML('afterend', errBox(err.message));
      btn.disabled = false;
    }
  });

  document.getElementById('enr-csv-upload').addEventListener('click', async e => {
    const btn = e.currentTarget;
    const msg = document.getElementById('enr-csv-msg');
    const file = document.getElementById('enr-csv-file').files[0];
    if (!file) { msg.textContent = 'Choose a .csv file first.'; return; }
    if (/\.xlsx?$/i.test(file.name)) { msg.textContent = 'That is an Excel file. Download the tab as CSV instead.'; return; }
    btn.disabled = true;
    msg.textContent = 'Uploading…';
    try {
      const r = await api('/treasury/upload', { method: 'POST', body: { csv: await file.text() } });
      msg.textContent = `Done: ${r.rowCount} rows, ${r.matchedCount} linked.`;
      setTimeout(loadSync, 1200);
    } catch (err) {
      msg.textContent = `Upload failed: ${err.message}`;
      btn.disabled = false;
    }
  });

  body.querySelectorAll('[data-link-name]').forEach(btn => btn.addEventListener('click', async () => {
    const name = btn.dataset.linkName;
    const input = [...body.querySelectorAll('[data-link-email]')].find(i => i.dataset.linkEmail === name);
    btn.disabled = true;
    try {
      await api('/treasury/links', { method: 'POST', body: { name, email: input.value } });
      loadSync();
    } catch (err) {
      alertInline(btn, err.message);
      btn.disabled = false;
    }
  }));

  body.querySelectorAll('[data-unlink]').forEach(btn => btn.addEventListener('click', async e => {
    e.stopPropagation();
    btn.disabled = true;
    try {
      await api(`/treasury/links?name_key=${encodeURIComponent(btn.dataset.unlink)}`, { method: 'DELETE' });
      loadSync();
    } catch (err) {
      alertInline(btn, err.message);
      btn.disabled = false;
    }
  }));

  const saveMsg = document.getElementById('enr-settings-msg');
  document.getElementById('enr-settings-save').addEventListener('click', async () => {
    saveMsg.textContent = 'Saving…';
    try {
      await api('/treasury/settings', {
        method: 'PUT',
        body: {
          intervalHours: Number(document.getElementById('enr-interval').value),
          sheetTab: document.getElementById('enr-tab').value,
          contactEmail: document.getElementById('enr-contact').value,
          rules: document.getElementById('enr-rules').value,
        },
      });
      saveMsg.textContent = 'Saved.';
    } catch (err) {
      saveMsg.textContent = err.message;
    }
  });
  document.getElementById('enr-rules-reset').addEventListener('click', () => {
    document.getElementById('enr-rules').value = settings.defaultRules;
    saveMsg.textContent = 'Draft wording restored. Save to keep it.';
  });
}

function alertInline(anchor, message) {
  const prev = anchor.parentElement.querySelector('.enr-inline-error');
  if (prev) prev.remove();
  anchor.insertAdjacentHTML('afterend', `<span class="enr-inline-error">${esc(message)}</span>`);
}

// Access ─────────────────────────────────────────────────────────────────────
async function loadAccess() {
  const body = document.getElementById('enr-body');
  let data, settings;
  try {
    [data, settings] = await Promise.all([api('/treasury/users'), api('/treasury/settings')]);
  } catch (err) {
    body.innerHTML = errBox(err.message);
    return;
  }
  const isOwner = treasuryRole === 'owner';
  const on = settings.visibleToAll;
  body.innerHTML = `
    <div class="support-section">
      <div class="support-section-title">Pastors see their own balance: ${on ? 'On' : 'Off'}</div>
      <p class="support-section-desc">${on
        ? 'Everyone with a linked row sees "My Enrichment" in their profile menu.'
        : 'Only the people on this page can see anything. Pastors and staff see no change until this is turned on, so the numbers and links can be checked first.'}</p>
      ${isOwner ? `<div class="detail-cta-row"><button type="button" class="support-btn ${on ? 'support-btn-alt' : ''}" id="enr-visible-toggle">${on ? 'Turn off' : 'Turn on for everyone'}</button></div>
      <p id="enr-visible-msg" class="support-section-desc"></p>` : '<p class="support-section-desc">Only the Treasury owner can change this.</p>'}
    </div>
    <div class="support-section" style="gap:0;">
      <div class="support-section-title">Who can see every balance</div>
      <p class="support-section-desc" style="margin:6px 0;">Everyone else sees only their own balance. App admins don't get access unless they're added here.</p>
      ${data.owners.map(e => `
        <div class="list-item"><div class="item-name">${esc(e)}</div><div class="item-sub">Owner</div></div>`).join('')}
      ${data.users.map(u => `
        <div class="list-item">
          <div class="item-name">${esc(u.email)}</div>
          <div class="item-sub">Added by ${esc(u.granted_by ?? '')} · ${esc(fmtDate(u.granted_at))}
            ${isOwner ? `<button type="button" class="support-btn support-btn-alt msg-row-btn" data-revoke="${esc(u.email)}">Remove</button>` : ''}</div>
        </div>`).join('')}
    </div>
    ${isOwner ? `
    <div class="support-section">
      <div class="support-section-title">Add Treasury staff</div>
      <div class="enr-inline-form">
        <input type="email" id="enr-new-user" class="search-input" placeholder="name@carolinasda.org">
        <button type="button" class="support-btn msg-row-btn" id="enr-add-user">Add</button>
      </div>
      <p class="support-section-desc">People without a carolinasda.org address also need sign-in access from an app admin.</p>
    </div>` : '<p class="support-section-desc">Only the Treasury owner can add or remove people.</p>'}
  `;

  const toggle = document.getElementById('enr-visible-toggle');
  toggle?.addEventListener('click', async () => {
    const msg = document.getElementById('enr-visible-msg');
    if (!on && toggle.dataset.armed !== '1') {
      toggle.dataset.armed = '1';
      toggle.textContent = 'Tap again to confirm';
      msg.textContent = 'Every matched person will see their balance the next time they open the app.';
      return;
    }
    toggle.disabled = true;
    try {
      await api('/treasury/settings', { method: 'PUT', body: { visibleToAll: !on } });
      loadAccess();
    } catch (err) {
      msg.textContent = err.message;
      toggle.disabled = false;
    }
  });

  document.getElementById('enr-add-user')?.addEventListener('click', async e => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await api('/treasury/users', { method: 'POST', body: { email: document.getElementById('enr-new-user').value } });
      loadAccess();
    } catch (err) {
      alertInline(btn, err.message);
      btn.disabled = false;
    }
  });
  body.querySelectorAll('[data-revoke]').forEach(btn => btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await api(`/treasury/users?email=${encodeURIComponent(btn.dataset.revoke)}`, { method: 'DELETE' });
      loadAccess();
    } catch (err) {
      alertInline(btn, err.message);
      btn.disabled = false;
    }
  }));
}
